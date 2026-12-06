// Event and projection versions (decision L-8): what is stored is forever. tarol.lock.json records every event's stored alias,
// version and fields and every list's columns; a later model is checked against it.
import type { ContextIR, EventIR, ModelIR, TypeIR } from './ir.js';
import { columnType, exprText, listColumn, typeText } from './ir.js';

/** A stored field; a list column also records how it is stored (an array column, or `json`: D-29), a derived column its value (D-30). */
export interface LockedField { name: string, type: string, pii: boolean, column?: string, derived?: string, copied?: string }
export interface Lock {
    events: Record<string, { version: number, fields: LockedField[] }>;
    lists: Record<string, { version: number, columns: LockedField[] }>;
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
        for (const l of c.lists) lock.lists[`${c.name}/${l.name}`] = {
            version: l.version,
            columns: [
                ...columnsOf(c, l.aggregate, l.columns.filter(x => !x.copy).map(x => x.name), l.forCaller),
                // a copy (D-34) is a column of the row: where it comes from is part of what the read table stores
                ...l.columns.filter(x => x.copy).map(x => {
                    const t = columnType(c, l, x.name);
                    return { ...(t ? field(x.name, t.type, false) : { name: x.name, type: '?', pii: false }), copied: `${x.copy!.reference}.${x.copy!.member} from ${x.copy!.list ?? '?'}` };
                })
            ]
        };
    }
    return sortLock(lock);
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
    return { events: sort(l.events), lists: sort(l.lists) };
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
    for (const [key, old] of Object.entries(locked.lists)) {
        const now = current.lists[key];
        if (now && now.version === old.version && !same(old.columns, now.columns)) problems.push(`${key}'s columns changed at version ${old.version}: make it version ${old.version + 1} (the projection rebuilds)`);
        if (now && now.version < old.version) problems.push(`${key} is at version ${old.version}; a version never goes back`);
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
