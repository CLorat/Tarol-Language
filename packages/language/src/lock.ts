// Event and projection versions (decision L-8): what is stored is forever. tarol.lock.json records every event's stored alias,
// version and fields and every list's columns; a later model is checked against it.
import type { ContextIR, EventIR, ListIR, ModelIR, TypeIR } from './ir.js';
import { columnType, exprText, listColumn, typeText } from './ir.js';

/** A stored field; a list column also records how it is stored (an array column, or `json`: D-29), a derived column its value (D-30). */
export interface LockedField { name: string, type: string, pii: boolean, column?: string, derived?: string, copied?: string }
export interface Lock {
    events: Record<string, { version: number, fields: LockedField[] }>;
    lists: Record<string, { version: number, columns: LockedField[] }>;
    /** A finding's row (FD-1): its columns and what it computes (absent while a model has no finding). */
    findings?: Record<string, { version: number, columns: LockedField[] }>;
    /** Contract events (D-46) by <topic>@<version>: their fields, which receivers rely on (absent while a model has none). */
    contracts?: Record<string, { fields: LockedField[] }>;
    /** Contract queries (D-47) by <Context>.<Name>@<version>: their parameters and row, which askers rely on (absent while a model has none). */
    queries?: Record<string, { params: LockedField[], columns: LockedField[] }>;
}

/**
 * tarol.lock.json: the model's shapes now, and those of the last release (`tarol release`), which an installation may have
 * stored. `released: null` says nothing is released yet (a prototype without stored data); a lock without `released` was
 * written before releases were recorded, and counts as released as a whole.
 */
export interface LockFile extends Lock { released?: Lock | null }

/** What a model is checked against: the last release, nothing before the first, or the whole lock of an older file. */
export function baselineOf(file: LockFile | undefined): Lock | undefined {
    if (!file) return undefined;
    if (!('released' in file)) return file;
    return file.released ?? undefined;
}

/** The lock file written for a model: its shapes, keeping the baseline the file had (if it recorded one). */
export function lockFileOf(current: Lock, before: LockFile | undefined, released?: Lock | null): LockFile {
    if (released !== undefined) return { ...current, released };
    if (before && 'released' in before) return { ...current, released: before.released ?? null };
    return current;
}

/** Tarol-Net's snake case (Tarol.Primitives.Generators Discovery.Snake): OrderLine → order_line, HTTPServer → http_server. */
export function snake(name: string): string {
    let out = '';
    for (let i = 0; i < name.length; i++) {
        const c = name[i]!;
        if (c >= 'A' && c <= 'Z') {
            const prev = name[i - 1], next = name[i + 1];
            if (i > 0 && ((prev! >= 'a' && prev! <= 'z') || (next !== undefined && next >= 'a' && next <= 'z' && prev! >= 'A' && prev! <= 'Z'))) out += '_';
            out += c.toLowerCase();
        } else out += c;
    }
    return out;
}

/** The stored alias of an event, as Tarol-Net names it: snake(root)[.snake(entity)].snake(event). */
export function eventAlias(aggregate: string, ev: EventIR): string {
    return [aggregate, ...(ev.entity ? [ev.entity] : []), ev.name].map(snake).join('.');
}

const field = (name: string, type: TypeIR, pii: boolean): LockedField => ({ name, type: typeText(type), pii });

/** The stored shapes of a model: the events of its generated aggregates and its lists. */
export function lockOf(model: ModelIR): Lock {
    const lock: Lock = { events: {}, lists: {} };
    for (const c of model.contexts) {
        for (const a of c.aggregates.filter(x => !x.extern)) {
            const events = [...a.events, ...a.entities.flatMap(e => e.events)];
            if (c.commands.some(x => x.aggregate === a.name && x.kind === 'orStart' && !x.key) && !events.some(e => e.name === 'Started'))
                lock.events[`${c.name}/${snake(a.name)}.started`] = { version: 1, fields: [] };
            for (const e of events) lock.events[`${c.name}/${eventAlias(a.name, e)}`] = { version: e.version, fields: e.fields.map(f => field(f.name, f.type, f.pii)) };
        }
        for (const l of c.lists) lock.lists[`${c.name}/${l.name}`] = { version: l.version, columns: rowColumns(c, l) };
        for (const f of c.findings) {
            if (!f.plan) continue;
            const row: ListIR = { name: f.code, aggregate: f.aggregate, version: f.version, columns: f.plan.columns, filters: [], labels: {}, docs: [], picker: false };
            // the condition without the clock and a list's earliest or latest date are computed into the row: stored too
            const computed: LockedField[] = [
                ...(f.plan.holds.length > 0 ? [{ name: 'holds', type: 'Bool', pii: false, derived: f.plan.holds.map(exprText).join(' and ') }] : []),
                ...f.plan.extremes.map(x => ({ name: x.name, type: x.type, pii: false, derived: `${x.fn}(${x.list}, ${x.param} => ${x.param}.${x.member})` })),
                ...f.plan.computed.map(x => ({ name: x.name, type: x.type, pii: false, derived: exprText(x.value) }))
            ];
            (lock.findings ??= {})[`${c.name}/${f.code}`] = { version: f.version, columns: [...rowColumns(c, row), ...computed] };
        }
        for (const k of c.contracts) (lock.contracts ??= {})[`${k.topic}@${k.version}`] = { fields: k.fields.map(f => field(f.field.name, f.field.type, false)) };
        // a contract command (D-48) is a message too: its fields are what senders fill
        for (const k of c.contractCommands) (lock.contracts ??= {})[`${k.topic}@${k.version}`] = { fields: k.fields.map(f => field(f.name, f.type, false)) };
        for (const q of c.queries) (lock.queries ??= {})[`${c.name}.${q.name}@${q.version}`] = { params: q.params.map(p => field(p.name, p.type, false)), columns: q.columns.map(x => field(x.name, x.type, false)) };
    }
    return sortLock(lock);
}

/** A row's stored columns: its own, then its copies. */
function rowColumns(c: ContextIR, l: ListIR): LockedField[] {
    return [
        ...columnsOf(c, l.aggregate, l.columns.filter(x => !x.copy).map(x => x.name), l.forCaller),
        // a copy (D-34) is a column of the row: where it comes from is part of what the read table stores
        ...l.columns.filter(x => x.copy).map(x => {
            const t = columnType(c, l, x.name);
            return { ...(t ? field(x.name, t.type, false) : { name: x.name, type: '?', pii: false }), copied: `${x.copy!.reference}.${x.copy!.member} from ${x.copy!.list ?? '?'}` };
        })
    ];
}

function columnsOf(c: ContextIR, aggregate: string, columns: string[], forCaller?: string): LockedField[] {
    const a = c.aggregates.find(x => x.name === aggregate);
    return [...(forCaller && !columns.includes(forCaller) ? [forCaller] : []), ...columns].map(name => {
        if (name === 'state') return { name, type: `${aggregate}State`, pii: false };
        const f = a?.fields.find(x => x.name === name);
        const x = a?.derived.find(y => y.name === name);
        if (!f && x) {
            // a derived column is computed from the row: its value is part of what the read table stores
            const column = listColumn(x.type);
            return { ...field(name, x.type, false), ...(column ? { column } : {}), derived: exprText(x.value) };
        }
        if (!f) return { name, type: '?', pii: false };
        // a list's storage follows its element's base type, which its type text doesn't show (List<Tag> of String or of Long)
        const column = listColumn(f.type);
        return column ? { ...field(name, f.type, f.pii), column } : field(name, f.type, f.pii);
    });
}

function sortLock(l: Lock): Lock {
    const sort = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => x.localeCompare(y)));
    return { events: sort(l.events), lists: sort(l.lists), ...(l.findings ? { findings: sort(l.findings) } : {}), ...(l.contracts ? { contracts: sort(l.contracts) } : {}), ...(l.queries ? { queries: sort(l.queries) } : {}) };
}

const same = (a: LockedField[], b: LockedField[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a model changes against the lock that a stored stream or a read table can't take. An event may gain optional fields (old
 * payloads read null); any other change of its fields needs the next version with an upcast. A list's columns change with a
 * new version (it rebuilds), and so does how a list column is stored (its array type, or the row's JSON).
 */
export function compareLock(locked: Lock, current: Lock): string[] {
    const problems: string[] = [];
    for (const [key, old] of Object.entries(locked.events)) {
        const now = current.events[key];
        if (!now) { problems.push(`${key} is stored and gone from the model: an event is forever (keep it, or pin its name with a new one)`); continue; }
        if (now.version === old.version) {
            const kept = old.fields.every(f => now.fields.some(g => g.name === f.name && g.type === f.type && g.pii === f.pii));
            const added = now.fields.filter(g => !old.fields.some(f => f.name === g.name));
            const safe = kept && added.every(g => g.type.endsWith('?')) && now.fields.length === old.fields.length + added.length;
            if (!safe) problems.push(`${key} changed (${describe(old.fields, now.fields)}) at version ${old.version}: stored payloads wouldn't read; make it version ${old.version + 1} with upcast from ${old.version} { … }`);
        } else if (now.version !== old.version + 1) {
            problems.push(`${key} is stored at version ${old.version}; the next is ${old.version + 1}, not ${now.version}`);
        }
    }
    for (const [kind, locks, nows] of [['list', locked.lists, current.lists], ['finding', locked.findings ?? {}, current.findings ?? {}]] as const) {
        for (const [key, old] of Object.entries(locks)) {
            const now = nows[key];
            const name = kind === 'finding' ? `finding ${key}` : key;
            if (now && now.version === old.version && !same(old.columns, now.columns)) problems.push(`${name}'s ${kind === 'finding' ? 'row' : 'columns'} changed at version ${old.version}: make it version ${old.version + 1} (the projection rebuilds)`);
            if (now && now.version < old.version) problems.push(`${name} is at version ${old.version}; a version never goes back`);
        }
    }
    // a released contract version is what receivers read: a change is the next version, published beside it (gap 54)
    for (const [key, old] of Object.entries(locked.contracts ?? {})) {
        const now = current.contracts?.[key];
        const [topic, version] = key.split('@');
        if (!now) problems.push(`contract ${topic} v${version} is released and gone from the model: other contexts may still read it (keep it beside the next version)`);
        else if (!same(old.fields, now.fields)) problems.push(`contract ${topic} v${version} changed (${describe(old.fields, now.fields)}): a released contract doesn't change; declare v${Number(version) + 1} beside it`);
    }
    // a released query version is what askers read: a change is the next version, answered beside it
    for (const [key, old] of Object.entries(locked.queries ?? {})) {
        const now = current.queries?.[key];
        const [name, version] = key.split('@');
        if (!now) problems.push(`contract query ${name} v${version} is released and gone from the model: other contexts may still ask it (keep it beside the next version)`);
        else if (!same(old.params, now.params) || !same(old.columns, now.columns))
            problems.push(`contract query ${name} v${version} changed (${describe([...old.params, ...old.columns], [...now.params, ...now.columns])}): a released contract doesn't change; declare v${Number(version) + 1} beside it`);
    }
    return problems;
}

function describe(old: LockedField[], now: LockedField[]): string {
    const parts: string[] = [];
    for (const f of old) {
        const g = now.find(x => x.name === f.name);
        if (!g) parts.push(`${f.name} removed`);
        else if (g.type !== f.type) parts.push(`${f.name} ${f.type} → ${g.type}`);
        else if (g.pii !== f.pii) parts.push(`${f.name} ${g.pii ? 'now' : 'no longer'} personal data`);
    }
    for (const g of now) if (!old.some(f => f.name === g.name) && !g.type.endsWith('?')) parts.push(`${g.name} added as required`);
    return parts.join(', ') || 'fields reordered';
}
