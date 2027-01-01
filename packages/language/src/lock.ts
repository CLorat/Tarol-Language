// Event and projection versions (decision L-8): what is stored is forever. tarol.lock.json records every event's stored alias,
// version and fields and every list's columns; a later model is checked against it. It also counts the search index's version
// (D-78): what global search finds a context's aggregates by, and a version that goes up when that changes.
import type { AggregateIR, Builtin, ContextIR, EventIR, FieldIR, ListIR, ModelIR, RollupIR, SearchMemberIR, TypeIR } from './ir.js';
import { columnType, exprText, isPlace, listColumn, rollupWheres, startText, typeText, upcastFields, upcastTarget } from './ir.js';
import { setBy } from './texts.js';

/**
 * A stored field; a list column also records how it is stored (an array column, or `json`: D-29), a derived column its value
 * (D-30), and a column what it starts with, where that isn't its type's own start (`start`: the model's `= value`, a record).
 * `kinds`: a place that says the kind of what it is on (its things are of several).
 */
export interface LockedField { name: string, type: string, pii: boolean, column?: string, start?: string, derived?: string, copied?: string, rollup?: string, kinds?: true }
export interface Lock {
    /** `was`: the events gone from the model that this one reads, by their stored alias, and up to which version (D-92). */
    events: Record<string, { version: number, fields: LockedField[], was?: Record<string, number> }>;
    lists: Record<string, { version: number, columns: LockedField[] }>;
    /** A finding's row (FD-1): its columns and what it computes (absent while a model has no finding). */
    findings?: Record<string, { version: number, columns: LockedField[] }>;
    /**
     * A context's search index (D-78; absent while a model has nothing searchable): what each document type (`Rental`,
     * `Rental.Damage`) is found by, as the model writes it, and the index version the generated `Add<Context>()` raises
     * Tarol.Search's `Version` to. The version is counted here, not written in the model.
     */
    search?: Record<string, LockedSearch>;
}
export interface LockedSearch { version: number, types: Record<string, string[]> }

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

/** Whether stored places say the kind of what they are on: one without it, where the things are of several kinds, counts nowhere. */
const kindsOf = (fields: FieldIR[]): { kinds?: true } => fields.some(f => isPlace(f.type) && Array.isArray(f.place) && f.place.some(t => t.kind !== undefined)) ? { kinds: true } : {};
const ownerOf = (a: AggregateIR, e: EventIR) => a.entities.find(x => x.name === e.entity) ?? a;
const kinds = (owner: { fields: FieldIR[] }, e: EventIR, member: FieldIR) => isPlace(member.type) ? kindsOf(setBy(owner.fields, e, member.name, isPlace)) : {};

/**
 * What global search finds a context's generated aggregates and entities by: per document type its members as the model
 * writes them, with their types, and who finds a hit. Tarol.Search stores documents of this shape, so a change needs a new index.
 * A searchable aggregate also names all its entities, searchable or not: Tarol.Search's fingerprint (Tarol.Search.Generators,
 * Discovery) walks every entity set by its property's name, so adding, renaming or removing any of them is another index too.
 */
function searchTypes(c: ContextIR): Record<string, string[]> {
    const types: Record<string, string[]> = {};
    const members = (search: SearchMemberIR[], of: { fields: { name: string, type: TypeIR }[], derived: { name: string, type: TypeIR }[] }) => search.map(m => {
        const type = (of.fields.find(f => f.name === m.name) ?? of.derived.find(x => x.name === m.name))?.type;
        return `${m.title ? 'title ' : ''}${m.name}: ${type ? typeText(type) : '?'} ${m.exact ? 'exact' : `weight ${m.weight}`}`;
    });
    for (const a of c.aggregates.filter(x => !x.extern && (x.search || x.entities.some(e => e.search)))) {
        types[a.name] = [
            ...members(a.search ?? [], a),
            ...(a.searchAudience ? [`audience ${[...a.searchAudience.owners, ...a.searchAudience.roles.map(r => JSON.stringify(r))].join(', ')}`] : []),
            ...(a.entities.length > 0 ? [`entities ${a.entities.map(e => `${e.collection}: ${e.name}`).sort().join(', ')}`] : [])
        ];
        for (const e of a.entities.filter(x => x.search)) types[`${a.name}.${e.name}`] = members(e.search!, e);
    }
    return types;
}

/**
 * The search index version of each context (D-78): 1 at first, the next one when what the index stores differs from what
 * the lock file recorded, now or at its last release. A context that was searchable keeps its entry, so its count never
 * starts again. A context that becomes searchable beside others the lock file already counts starts at 2: a host has one
 * index for all its contexts (the registry's version is 1 plus every context's steps past 1), and the new context's types
 * change it. The same model and lock file give the same version.
 */
function searchOf(model: ModelIR, before: LockFile | undefined): Record<string, LockedSearch> | undefined {
    const earlier = [before?.search, before?.released?.search].filter(x => x !== undefined);
    const search: Record<string, LockedSearch> = {};
    const names = new Set([...model.contexts.map(c => c.name), ...earlier.flatMap(s => Object.keys(s))]);
    for (const name of names) {
        const context = model.contexts.find(c => c.name === name);
        const types = sortKeys(context ? searchTypes(context) : {});
        const versions = earlier.flatMap(s => s[name] ? [s[name]] : []).map(old => JSON.stringify(sortKeys(old.types)) === JSON.stringify(types) ? old.version : old.version + 1);
        const beside = earlier.some(s => Object.keys(s).some(other => other !== name));
        if (versions.length > 0) search[name] = { version: Math.max(...versions), types };
        else if (Object.keys(types).length > 0) search[name] = { version: beside ? 2 : 1, types };
    }
    return Object.keys(search).length > 0 ? search : undefined;
}

/**
 * The stored shapes of a model: the events of its generated aggregates, its lists and what its search index holds.
 * `before` is the project's lock file as it is: the search index versions count on from it (1 each without one).
 */
export function lockOf(model: ModelIR, before?: LockFile): Lock {
    const lock: Lock = { events: {}, lists: {} };
    const search = searchOf(model, before);
    if (search) lock.search = search;
    for (const c of model.contexts) {
        for (const a of c.aggregates.filter(x => !x.extern)) {
            const events = [...a.events, ...a.entities.flatMap(e => e.events)];
            if (c.commands.some(x => x.aggregate === a.name && x.kind === 'orStart' && !x.key) && !events.some(e => e.name === 'Started'))
                lock.events[`${c.name}/${snake(a.name)}.started`] = { version: 1, fields: [] };
            for (const e of events) {
                const was: Record<string, number> = {};
                for (const u of e.upcasts) {
                    if (u.event === undefined) continue;
                    const old = `${c.name}/${eventAlias(a.name, { ...e, name: u.event })}`;
                    was[old] = Math.max(was[old] ?? 0, u.from);
                }
                lock.events[`${c.name}/${eventAlias(a.name, e)}`] = { version: e.version, fields: e.fields.map(f => ({ ...field(f.name, f.type, f.pii), ...kinds(ownerOf(a, e), e, f) })), ...(Object.keys(was).length > 0 ? { was: sortKeys(was) } : {}) };
            }
        }
        for (const l of c.lists) lock.lists[`${c.name}/${l.name}`] = { version: l.version, columns: rowColumns(c, l, model.contexts) };
        for (const f of c.findings) {
            if (!f.plan) continue;
            const row: ListIR = { name: f.code, aggregate: f.aggregate, version: f.version, columns: f.plan.columns, filters: [], search: [], labels: {}, docs: [], picker: false };
            // the condition without the clock and a list's earliest or latest date are computed into the row: stored too
            const computed: LockedField[] = [
                ...(f.plan.holds.length > 0 ? [{ name: 'holds', type: 'Bool', pii: false, derived: f.plan.holds.map(exprText).join(' and ') }] : []),
                ...f.plan.extremes.map(x => ({ name: x.name, type: x.type, pii: false, derived: `${x.fn}(${x.list}, ${x.param} => ${x.param}.${x.member})` })),
                ...f.plan.computed.map(x => ({ name: x.name, type: x.type, pii: false, derived: exprText(x.value) }))
            ];
            (lock.findings ??= {})[`${c.name}/${f.code}`] = { version: f.version, columns: [...rowColumns(c, row, model.contexts), ...computed] };
        }
    }
    return sortLock(lock);
}

/**
 * A row's stored columns: its own, then its copies, its rollups (D-50: what they count or collect, over which column, where),
 * and the conditions other rows' rollups filter its rows by (a computed column of this row).
 */
function rowColumns(c: ContextIR, l: ListIR, contexts: ContextIR[]): LockedField[] {
    return [
        ...columnsOf(c, contexts, l.aggregate, l.columns.filter(x => !x.copy && !x.rollup && !x.spot).map(x => x.name), l.forCaller),
        // a copy (D-34) is a column of the row: where it comes from is part of what the read table stores
        ...l.columns.filter(x => x.copy).map(x => {
            const t = columnType(c, l, x.name);
            return { ...(t ? field(x.name, t.type, false) : { name: x.name, type: '?', pii: false }), copied: `${x.copy!.reference}.${x.copy!.member} from ${x.copy!.list ?? '?'}` };
        }),
        ...l.columns.filter(x => x.rollup).map(x => {
            const t = columnType(c, l, x.name);
            return { ...(t ? field(x.name, t.type, false) : { name: x.name, type: '?', pii: false }), rollup: rollupText(x.rollup!) };
        }),
        ...rollupWheres(c, l.name).map(w => ({ name: w.column, type: 'Bool', pii: false, derived: exprText(w.where) }))
    ];
}

/** A rollup as the model writes it: `count Invoices by rental where state == Open`. */
const rollupText = (r: RollupIR) => `${r.kind} ${r.list}${r.member ? '.' + r.member : ''} by ${r.by}${r.on ? ` on ${r.on}` : ''}`
    + `${r.andBy ? ` and ${r.andBy} on ${r.andOn}` : ''}${r.where ? ` where ${exprText(r.where)}` : ''}`
    + `${r.within ? ` within ${r.within}${r.withinWhere ? ` where ${exprText(r.withinWhere)}` : ''}` : ''}`;

function columnsOf(c: ContextIR, contexts: ContextIR[], aggregate: string, columns: string[], forCaller?: string): LockedField[] {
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
        // what a row holds until an event sets the column: a row stored with another start is wrong until the list is built again
        const start = startText(f, c, contexts);
        return { ...field(name, f.type, f.pii), ...(column ? { column } : {}), ...(start !== undefined ? { start } : {}), ...kindsOf([f]) };
    });
}

const sortKeys = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([x], [y]) => x.localeCompare(y)));

function sortLock(l: Lock): Lock {
    return { events: sortKeys(l.events), lists: sortKeys(l.lists), ...(l.findings ? { findings: sortKeys(l.findings) } : {}), ...(l.search ? { search: sortKeys(l.search) } : {}) };
}

const same = (a: LockedField[], b: LockedField[]) => JSON.stringify(a) === JSON.stringify(b);
const unstarted = ({ start: _, ...f }: LockedField): LockedField => f;

/**
 * What a model changes against the lock that a stored stream or a read table can't take. An event may gain optional fields (old
 * payloads read null); any other change of its fields needs the next version with an upcast. A list's columns change with a
 * new version (it rebuilds), and so does how a list column is stored (its array type, or the row's JSON). An event may leave the
 * model when another one reads what it stored (`upcast from Defined 1 { … }`, D-92), and that one reads it from then on.
 */
export function compareLock(locked: Lock, current: Lock): string[] {
    const problems: string[] = [];
    /** Up to which version the model reads an event that is no longer in it. */
    const read = (key: string) => Math.max(0, ...Object.values(current.events).map(e => e.was?.[key] ?? 0));
    for (const [key, old] of Object.entries(locked.events)) {
        const now = current.events[key];
        // what an event of the release read already: by the one that reads it now, or by itself, back under a version it never had
        for (const [name, version] of Object.entries(old.was ?? {}))
            if (read(name) < version && (current.events[name]?.version ?? 0) <= version)
                problems.push(`${key} no longer reads ${name}, which is stored up to version ${version}: keep its upcast (upcast from <its old name> ${version} { … })`);
        if (!now) {
            const reads = read(key);
            if (reads === 0) problems.push(`${key} is stored and gone from the model: an event is forever (keep it, or read it in the event that takes its place: upcast from <its old name> ${old.version} { … })`);
            else if (reads < old.version) problems.push(`${key} is stored at version ${old.version} and gone from the model, whose upcasts read it up to version ${reads}; add upcast from <its old name> ${old.version} { … }`);
            continue;
        }
        if (now.version === old.version) {
            const kept = old.fields.every(f => now.fields.some(g => g.name === f.name && g.type === f.type && g.pii === f.pii && g.kinds === f.kinds));
            const added = now.fields.filter(g => !old.fields.some(f => f.name === g.name));
            const safe = kept && added.every(g => g.type.endsWith('?')) && now.fields.length === old.fields.length + added.length;
            if (!safe) problems.push(`${key} changed (${describe(old.fields, now.fields)}) at version ${old.version}: stored payloads wouldn't read; make it version ${old.version + 1} with upcast from ${old.version} ${old.fields.some(f => now.fields.some(g => g.name === f.name && g.kinds !== f.kinds)) ? 'implemented in code' : '{ … }'}`);
        } else if (now.version !== old.version + 1) {
            problems.push(`${key} is stored at version ${old.version}; the next is ${old.version + 1}, not ${now.version}`);
        }
    }
    for (const [kind, locks, nows] of [['list', locked.lists, current.lists], ['finding', locked.findings ?? {}, current.findings ?? {}]] as const) {
        for (const [key, old] of Object.entries(locks)) {
            const now = nows[key];
            const name = kind === 'finding' ? `finding ${key}` : key;
            if (now && now.version === old.version && !same(old.columns, now.columns)) {
                // only what a column starts with: say which, the columns look as they did
                const starts = same(old.columns.map(unstarted), now.columns.map(unstarted)) ? now.columns.filter((x, i) => x.start !== old.columns[i]!.start).map(x => x.name) : [];
                problems.push(starts.length > 0
                    ? `${name}'s ${kind === 'finding' ? 'row' : 'rows'} started with another ${starts.join(', ')} at version ${old.version}: make it version ${old.version + 1} (the projection rebuilds)`
                    : `${name}'s ${kind === 'finding' ? 'row' : 'columns'} changed at version ${old.version}: make it version ${old.version + 1} (the projection rebuilds)`);
            }
            if (now && now.version < old.version) problems.push(`${name} is at version ${old.version}; a version never goes back`);
        }
    }
    return problems;
}

/** The refusal of a personal value that an upcast would put into a plain field. */
export const unsealed = (block: string, from: string, to: string) =>
    `${block}: ${from} is personal data and ${to} isn't: it would be stored and shown unsealed; mark ${to} pii`;

/** How a built-in type stands in a payload (Tarol-Net's JSON): a number is read from a number only, a text from a text only. */
const builtinJson: Readonly<Record<Builtin, string>> = {
    String: 'text', Text: 'text', Date: 'text', DateTime: 'text', Time: 'text', Duration: 'text', Guid: 'text', User: 'text',
    Int: 'number', Long: 'number', Decimal: 'number', Bool: 'bool', Photo: 'object', FormattedText: 'object',
    // words of their own: another record, or a photo, copied into one would leave a stream nobody can read
    PlanSheets: 'plan', PlaceOnPlan: 'place'
};

/**
 * How a stored type stands in a payload, by its text in the lock (`String?`, `List<Code>`); undefined for a name that the model
 * doesn't have, or that means different things in two contexts.
 */
function storedJson(type: string, c: ContextIR, contexts: ContextIR[]): string | undefined {
    const text = type.replace(/\?$/, ''), element = /^List<(.*)>$/.exec(text)?.[1];
    if (element !== undefined) { const of = storedJson(element, c, contexts); return of && `List<${of}>`; }
    if (Object.hasOwn(builtinJson, text)) return builtinJson[text as Builtin];
    const known = (x: ContextIR) => {
        const value = x.values.find(v => v.name === text);
        return value ? [builtinJson[value.base]] : x.records.some(r => r.name === text) ? ['object']
            : x.enums.some(e => e.name === text) || x.aggregates.some(a => a.name === text || `${a.name}State` === text) ? ['text'] : [];
    };
    const own = known(c), all = own.length > 0 ? own : [...new Set(contexts.flatMap(known))];
    return all.length === 1 ? all[0] : undefined;
}

/** How a field's type stands in a payload. */
const typeJson = (t: TypeIR): string => t.kind === 'builtin' ? builtinJson[t.name] : t.kind === 'value' ? builtinJson[t.base] : t.kind === 'record' ? 'object'
    : t.kind === 'list' ? `List<${typeJson(t.element)}>` : 'text';

/**
 * What an upcast makes of a payload that the last release describes (D-92): `event.x` is a field it stored, and fits the field it goes
 * to; personal data goes to personal data only (the codec opens it before the upcasters run), also where no step names it. A version
 * older than the release's isn't in the lock, so it isn't checked: a `when upcast` test reads it.
 */
export function compareUpcasts(locked: Lock, model: ModelIR): string[] {
    const problems: string[] = [];
    for (const c of model.contexts) for (const a of c.aggregates.filter(x => !x.extern)) for (const e of [...a.events, ...a.entities.flatMap(x => x.events)]) for (const u of e.upcasts) {
        const stored = locked.events[`${c.name}/${eventAlias(a.name, { ...e, name: u.event ?? e.name })}`];
        if (stored?.version !== u.from || u.code) continue;
        const block = `${a.name}.${e.entity ? e.entity + '.' : ''}${e.name}: upcast from ${u.event ? u.event + ' ' : ''}${u.from}`;
        // a field that no step writes or renames goes on as it is stored
        for (const f of stored.fields.filter(x => x.pii && !u.steps.some(st => upcastTarget(st) === x.name || (st.kind === 'rename' && st.from === x.name)))) {
            const open = upcastFields(e, u, f.name).find(x => !x.pii);
            if (open) problems.push(unsealed(block, f.name, open.name));
        }
        // a place goes on as it is stored: without the kind it needs now, or with one that nothing has any more
        for (const f of stored.fields.filter(x => x.type.startsWith('PlaceOnPlan'))) {
            const kept = !u.steps.some(st => upcastTarget(st) === f.name || (st.kind === 'rename' && st.from === f.name));
            const moved = u.steps.flatMap(st => (st.kind === 'copy' || st.kind === 'rename') && st.from === f.name ? [upcastTarget(st)] : []);
            for (const end of [...kept ? [f.name] : [], ...moved].flatMap(x => upcastFields(e, u, x)).filter(x => isPlace(x.type))) {
                const now = kinds(ownerOf(a, e), e, end).kinds;
                if (now !== f.kinds) problems.push(`${block}: ${end.name} ${now ? 'says the kind of what it is on, and what is stored says none' : 'says no kind of what it is on, and what is stored says one'}, so it would count nowhere; write it implemented in code, which ${now ? `gives ${end.name} its member kind (the aggregate ${end.name} is on)` : `removes the member kind of ${end.name}`}`);
            }
        }
        for (const st of u.steps) {
            if (st.kind !== 'copy' && st.kind !== 'rename') continue;
            const to = upcastTarget(st), what = `${block}: ${to} <- event.${st.from}`;
            const from = stored.fields.find(f => f.name === st.from), ends = upcastFields(e, u, to), f = ends[0], open = ends.find(x => !x.pii);
            if (!from) {
                if (st.kind === 'copy') problems.push(`${what}: what is stored has no field ${st.from} (it has ${stored.fields.map(x => x.name).join(', ') || 'none'})`);
                continue;
            }
            if (!f) continue;
            if (from.pii && open) { problems.push(unsealed(block, st.from, open.name)); continue; }
            if (st.kind === 'rename') continue;
            const optional = from.type.endsWith('?'), list = from.type.startsWith('List<'), json = storedJson(from.type, c, model.contexts);
            if (list !== (f.type.kind === 'list') || (json !== undefined && json !== typeJson(f.type))) problems.push(`${what}: ${from.type} is stored, and ${to} is ${typeText(f.type)}`);
            else if (optional && !list && !f.type.optional) problems.push(`${what}: ${from.type} may be absent, and ${to} is required`);
        }
    }
    return problems;
}

function describe(old: LockedField[], now: LockedField[]): string {
    const parts: string[] = [];
    for (const f of old) {
        const g = now.find(x => x.name === f.name);
        if (!g) parts.push(`${f.name} removed`);
        else if (g.type !== f.type) parts.push(`${f.name} ${f.type} → ${g.type}`);
        else if (g.kinds !== f.kinds) parts.push(`${f.name} ${g.kinds ? 'now says the kind of what it is on, and a stored place without one would count nowhere' : 'no longer says the kind of what it is on, and a stored place with one would count nowhere'}`);
        else if (g.pii !== f.pii) parts.push(`${f.name} ${g.pii ? 'now' : 'no longer'} personal data`);
    }
    for (const g of now) if (!old.some(f => f.name === g.name) && !g.type.endsWith('?')) parts.push(`${g.name} added as required`);
    return parts.join(', ') || 'fields reordered';
}
