// Types of expressions, and what a path names: the same answers for the checks (build.ts) and the generators.
import type * as ir from './ir.js';
import { columnType, exprText, freeNames, isPlace, isPlan, readField, typeText } from './ir.js';

export interface Scope {
    context: ir.ContextIR;
    /** The aggregate whose state plain names read (a command on it, an invariant, a row rule). */
    aggregate?: ir.AggregateIR;
    /** An entity whose state plain names read first (an entity's invariant). */
    entity?: ir.EntityIR;
    inputs: ir.FieldIR[];
    /** A creating command: there is no state yet. */
    creating: boolean;
    params?: { name: string, type: ir.TypeIR }[];
    /** The event a reaction maps (event.x, event.stream). */
    event?: ir.EventIR;
    /** A row rule: the aggregate and the caller, no input, no clock. */
    rowRule?: boolean;
    /** The aggregates a command reads ([Read]): their fields as <Aggregate>.<field>. */
    reads?: ir.ReadIR[];
    /** The aggregates whose state a rollup's condition reads through a copied column (D-59): their states by name. */
    stateOwners?: string[];
    /** The data a command loads (loads name: T by …). */
    loads?: { name: string, type: ir.TypeIR };
    /** The values a command computed before (let name = …, D-76). */
    lets?: ir.FieldIR[];
    /** The one entity a command's events are on (`emits Damage.Repaired at input.damage`): its members as <entity>.<member>. */
    existing?: ExistingEntity;
    /** A record whose fields plain names read (its derived members and checks). */
    record?: ir.RecordIR;
    /**
     * A finding: <item> names the aggregate's item, and a reference is followed to the referenced aggregate's fields and state
     * (`r.station.name`, read through a copied column, D-34).
     */
    about?: { item: string, aggregate: ir.AggregateIR };
    /**
     * A command's guard (D-58): `this` names the command's aggregate in a reverse question (`not any(Components where system ==
     * this and state == Active)`), answered by a count of the list's rows the change reads before it decides (Tarol-Net N-37).
     */
    self?: ir.AggregateIR;
    /** Paths compared with null before (`x.system != null and …`): present where this scope reads them. */
    narrowed?: string[];
    /** Every context of the model: a record another context's event carries is read through its members (a fan-out over it). */
    others?: ir.ContextIR[];
    /** A fan-out over a list's rows (N-8): the row's name, its columns read as `<name>.<column>` and `<name>.id`. */
    rowItem?: { name: string, list: ir.ListIR, context: ir.ContextIR };
}

/** An entity that is there already: what a command's expressions call it (`damage`), and the path with its id. */
export interface ExistingEntity { name: string, entity: ir.EntityIR, at: ir.ExprIR }

/** The entities a command's events are on, each once, in the order of the events. */
export function existingEntities(a: ir.AggregateIR, cmd: ir.CommandIR): ExistingEntity[] {
    const found = new Map<string, ExistingEntity>();
    for (const e of cmd.emits) {
        const entity = e.at && a.entities.find(x => x.name === e.entity);
        if (!entity || entity.events.find(x => x.name === e.event)?.role === 'creates') continue;
        const key = `${entity.name} ${exprText(e.at!)}`;
        if (!found.has(key)) found.set(key, { name: entity.name[0]!.toLowerCase() + entity.name.slice(1), entity, at: e.at! });
    }
    return [...found.values()];
}

/** The entity a command's expressions may name: only when its events are on one. */
export const existingEntity = (a: ir.AggregateIR, cmd: ir.CommandIR): ExistingEntity | undefined => {
    const all = existingEntities(a, cmd);
    return all.length === 1 ? all[0] : undefined;
};

export type PathTarget =
    | { kind: 'input', field: ir.FieldIR }
    | { kind: 'field', field: ir.FieldIR, entity?: string }
    | { kind: 'param', name: string, type: ir.TypeIR }
    | { kind: 'event', field: ir.FieldIR }
    | { kind: 'eventStream' }
    | { kind: 'now' }
    | { kind: 'today' }
    | { kind: 'currentUser' }
    | { kind: 'state' }
    /** A state value: of the aggregate in scope, or of a read aggregate (`aggregate`). */
    | { kind: 'stateName', name: string, aggregate?: string }
    | { kind: 'enumMember', enumName: string, member: string }
    | { kind: 'id' }
    | { kind: 'read', aggregate: string, field: ir.FieldIR }
    | { kind: 'data', name: string }
    | { kind: 'let', field: ir.FieldIR }
    /** The entity a command's events are on (`damage.place`). */
    | { kind: 'existing' }
    | { kind: 'constant', csharp: string }
    | { kind: 'collection', collection: string, entity: string }
    /** A finding's item (about Rental r): its members are the aggregate's fields, followed through references. */
    | { kind: 'item' }
    /** A column of a row a fan-out reads (`a.type`, `a.id`; N-8). */
    | { kind: 'row', column: string };

/** The members of a record or entity type: its fields and derived members (a derived one as a field of its type). */
export function membersOf(t: ir.TypeIR, c: ir.ContextIR, others: ir.ContextIR[] = []): ir.FieldIR[] | undefined {
    const own = ownMembersOf(t, c);
    if (own) return own;
    for (const o of others) { if (o === c) continue; const m = ownMembersOf(t, o); if (m) return m; }
    return undefined;
}

function ownMembersOf(t: ir.TypeIR, c: ir.ContextIR): ir.FieldIR[] | undefined {
    const asField = (d: ir.DerivedIR): ir.FieldIR => ({ name: d.name, type: d.type, pii: false, constraints: [], labels: {}, docs: d.docs });
    if (t.kind === 'record') {
        const r = c.records.find(x => x.name === t.name);
        if (r) return [...r.fields, ...r.derived.map(asField)];
        for (const a of c.aggregates) {
            const e = a.entities.find(x => x.name === t.name);
            if (e) return [...e.fields, ...e.derived.map(asField)];
        }
    }
    if (t.kind === 'value') return [{ name: 'value', type: { kind: 'builtin', name: t.base, optional: false }, pii: false, constraints: [], labels: {}, docs: [] }];
    return undefined;
}

/** A finding follows a reference to the aggregate's fields, derived members and state. */
function aggregateMembers(name: string, c: ir.ContextIR): ir.FieldIR[] | undefined {
    const a = c.aggregates.find(x => x.name === name);
    return a && [...a.fields, ...a.derived.map(derivedField), ...(a.states.length > 0 ? [stateField(a)] : [])];
}

/** An aggregate's state as a field of a read aggregate (Child.state). */
const stateField = (a: ir.AggregateIR): ir.FieldIR => ({ name: 'state', type: { kind: 'enum', name: `${a.name}State`, optional: false }, pii: false, constraints: [], labels: {}, docs: [] });

const derivedField = (d: ir.DerivedIR): ir.FieldIR => ({ name: d.name, type: d.type, pii: false, constraints: [], labels: {}, docs: d.docs });

const b = (name: ir.Builtin | 'Null', optional = false): ir.TypeIR => ({ kind: 'builtin', name: name as ir.Builtin, optional });

/** Why a read at an optional id may be absent, and what would make it always there. */
const maybeAt = (reads: ir.ReadIR[], aggregate: string) => {
    const field = reads.filter(r => r.aggregate === aggregate && !r.optional).map(readField).find(f => f);
    return field ? `${field}, which is optional and may be absent; make the field required` : 'an optional input and may be absent; make the input required';
};

/**
 * What a path names: its first part (an input, a field, a parameter, …) as `target`, and the members after it (`b.open`,
 * `input.at.station`) as `members`, which the generators append as C# member accesses.
 */
export function resolvePath(e: Extract<ir.ExprIR, { kind: 'path' }>, s: Scope): { target: PathTarget, type: ir.TypeIR, members: string[], last?: ir.FieldIR } | { error: string } {
    // the longest prefix that names something, then members of its type
    let first: { error: string } | undefined;
    for (let take = e.segments.length; take >= 0; take--) {
        const head = resolveHead({ kind: 'path', head: e.head, segments: e.segments.slice(0, take) }, s);
        if ('error' in head) { first ??= head; if (take === 0) return first; continue; }
        const narrowed = (n: number) => s.narrowed?.includes([e.head, ...e.segments.slice(0, n)].join('.')) ?? false;
        let type = head.type.optional && narrowed(take) ? { ...head.type, optional: false } : head.type;
        let last: ir.FieldIR | undefined;
        const members = e.segments.slice(take);
        for (const [i, m] of members.entries()) {
            const prefix = [e.head, ...e.segments.slice(0, take + i)].join('.');
            if (isPlace(type) || isPlan(type)) return { error: `${[e.head, ...e.segments].join('.')}: ${isPlace(type) ? 'a place\'s spot isn\'t' : 'a plan\'s sheets aren\'t'} read in the model` };
            if (type.optional) return { error: `${[e.head, ...e.segments].join('.')}: ${prefix} (${typeText(type)}) may be absent; compare it with null first (${prefix} != null and …)` };
            // a finding's row copies what its item's references hold, one value each (D-34); an element of a list has no such copy
            if (type.kind === 'id' && s.about && head.target.kind !== 'item')
                return { error: `${[e.head, ...e.segments].join('.')}: ${prefix} is a reference in an element of a list, and a finding's row copies only what ${s.about.item}'s own references hold; keep the value in the element (copy it when the element is added) or write the finding implemented in code` };
            const fields = type.kind === 'id' && s.about ? aggregateMembers(type.aggregate, s.context) : membersOf(type, s.context, s.others);
            const f = fields?.find(x => x.name === m);
            if (!f) return { error: `${typeText(type)} has no ${type.kind === 'id' ? 'field' : 'member'} ${m}` };
            type = f.type.optional && narrowed(take + i + 1) ? { ...f.type, optional: false } : f.type;
            last = f;
        }
        return { target: head.target, type, members, last };
    }
    return { error: `unknown name ${e.head}` };
}

/** The contexts of each context's model, so an expression may name another context's enum member; the IR stays plain data. */
const peers = new WeakMap<ir.ContextIR, ir.ContextIR[]>();

/** Registers the model's contexts for <c>context</c> (the builder does it as it builds each one). */
export function registerContexts(context: ir.ContextIR, contexts: ir.ContextIR[]): void {
    peers.set(context, contexts);
}

/** The model's contexts, as registered for one of them. */
export const contextsWith = (context: ir.ContextIR): ir.ContextIR[] => peers.get(context) ?? [context];

/** The claims of the model's roles, in every context (a person's claims count in each, D-83): what isRole compares with. */
export function roleClaims(s: Scope): string[] {
    return [...new Set([s.context, ...(s.others ?? peers.get(s.context) ?? [])].flatMap(c => c.roles.map(r => r.claim)))].sort();
}

/** mark(text) (D-95), unless the model has a rule of its own of that name. */
export const asksMark = (e: ir.ExprIR, c: ir.ContextIR): boolean => e.kind === 'call' && e.fn === 'mark' && !c.rules.some(r => r.name === 'mark');

/** isRole(x) (D-90), unless the model has a rule of its own of that name. */
export const asksRole = (e: ir.ExprIR, c: ir.ContextIR): boolean => e.kind === 'call' && e.fn === 'isRole' && !c.rules.some(r => r.name === 'isRole');

/** The aggregate (and its context) that raises the event a reaction reads, found among the model's contexts. */
export function eventOwner(s: Scope): { aggregate: string, context: string } | undefined {
    if (!s.event) return undefined;
    for (const c of [s.context, ...(s.others ?? peers.get(s.context) ?? [])])
        for (const a of c.aggregates) if (a.events.includes(s.event)) return { aggregate: a.name, context: c.name };
    return undefined;
}

function resolveHead(e: Extract<ir.ExprIR, { kind: 'path' }>, s: Scope): { target: PathTarget, type: ir.TypeIR } | { error: string } {
    const text = [e.head, ...e.segments].join('.');
    if (s.rowItem && e.head === s.rowItem.name) return rowColumn(e, s.rowItem);
    if (e.head === 'input') {
        if (s.rowRule) return { error: `a row rule reads no input (${text})` };
        const f = s.inputs.find(x => x.name === e.segments[0]);
        if (!f || e.segments.length !== 1) return { error: `no input ${text}` };
        return { target: { kind: 'input', field: f }, type: f.type };
    }
    if (e.head === 'event') {
        if (!s.event) return { error: `event is only known in a reaction (${text})` };
        if (e.segments[0] === 'stream' && e.segments.length === 1) {
            // the id of the aggregate that raised it, so `if … then event.stream else parent` types
            const owner = eventOwner(s);
            return { target: { kind: 'eventStream' }, type: owner ? { kind: 'id', aggregate: owner.aggregate, context: owner.context, optional: false } : b('Guid') };
        }
        const f = s.event.fields.find(x => x.name === e.segments[0]);
        if (!f || e.segments.length !== 1) return { error: `${s.event.name} has no field ${e.segments.join('.')}` };
        return { target: { kind: 'event', field: f }, type: f.type };
    }
    if (e.segments.length === 1 && s.reads?.some(r => r.aggregate === e.head)) {
        const agg = s.context.aggregates.find(x => x.name === e.head);
        const name = e.segments[0]!;
        // Child.Closed: a state value of the read aggregate, compared with Child.state
        if (agg?.states.some(x => x.name === name)) return { target: { kind: 'stateName', name, aggregate: agg.name }, type: { kind: 'enum', name: `${agg.name}State`, optional: false } };
        if (s.reads.filter(r => r.aggregate === e.head).every(r => r.optional)) return { error: `${text}: ${e.head} is read optional and may be missing; read it without optional to use its fields` };
        if (s.reads.filter(r => r.aggregate === e.head).every(r => r.optional || r.maybe)) return { error: `${text}: ${e.head} is read at ${maybeAt(s.reads, e.head)} to use its fields` };
        const f = name === 'state' && agg && agg.states.length > 0 ? stateField(agg) : agg?.fields.find(x => x.name === name);
        if (!f) return { error: `${e.head} has no field ${name}` };
        return { target: { kind: 'read', aggregate: e.head, field: f }, type: f.type };
    }
    if (s.about && e.head === s.about.item && e.segments.length === 0)
        return { target: { kind: 'item' }, type: { kind: 'id', aggregate: s.about.aggregate.name, context: s.context.name, optional: false } };
    if (e.segments.length > 0) {
        // SoftwareSystem.Retired: a state of an aggregate a finding reads
        const owner = (s.about || s.stateOwners?.includes(e.head)) && e.segments.length === 1 ? s.context.aggregates.find(x => x.name === e.head && x.states.some(y => y.name === e.segments[0])) : undefined;
        if (owner) return { target: { kind: 'stateName', name: e.segments[0]!, aggregate: owner.name }, type: { kind: 'enum', name: `${owner.name}State`, optional: false } };
        const en = s.context.enums.find(x => x.name === e.head);
        if (en && e.segments.length === 1 && en.members.some(m => m.name === e.segments[0])) {
            return { target: { kind: 'enumMember', enumName: en.name, member: e.segments[0]! }, type: { kind: 'enum', name: en.name, optional: false } };
        }
        // Fleet.Kind.Reefer: a member of another context's enum (each context's namespace is imported, so it is written Kind.Reefer)
        const other = e.segments.length === 2 ? (s.others ?? peers.get(s.context) ?? []).find(x => x.name === e.head && x !== s.context) : undefined;
        const foreign = other?.enums.find(x => x.name === e.segments[0]);
        if (foreign?.members.some(m => m.name === e.segments[1])) {
            return { target: { kind: 'enumMember', enumName: foreign.name, member: e.segments[1]! }, type: { kind: 'enum', name: foreign.name, optional: false } };
        }
        return { error: `unknown name ${text}` };
    }
    if (e.head === 'now') return s.rowRule ? { error: 'a row rule has no clock (now)' } : { target: { kind: 'now' }, type: b('DateTime') };
    if (e.head === 'today') return s.rowRule ? { error: 'a row rule has no clock (today)' } : { target: { kind: 'today' }, type: b('Date') };
    if (e.head === 'currentUser') return { target: { kind: 'currentUser' }, type: b('User') };
    if (s.existing && e.head === s.existing.name) return { target: { kind: 'existing' }, type: { kind: 'record', name: s.existing.entity.name, optional: false } };
    if (s.loads && e.head === s.loads.name) return { target: { kind: 'data', name: e.head }, type: s.loads.type };
    const k = s.context.constants.find(x => x.name === e.head);
    if (k) return { target: { kind: 'constant', csharp: k.csharp }, type: k.type };
    const p = s.params?.find(x => x.name === e.head);
    if (p) return { target: { kind: 'param', name: p.name, type: p.type }, type: p.type };
    const l = s.lets?.find(x => x.name === e.head);
    if (l) return { target: { kind: 'let', field: l }, type: l.type };
    const a = s.aggregate;
    if (e.head === 'state') {
        if (!a || a.states.length === 0) return { error: 'state: the aggregate has no states' };
        if (s.creating) return { error: 'state: a creating command has no state yet' };
        return { target: { kind: 'state' }, type: { kind: 'enum', name: `${a.name}State`, optional: false } };
    }
    if (e.head === 'id' && a && !s.creating) return { target: { kind: 'id' }, type: { kind: 'id', aggregate: a.name, context: s.context.name, optional: false } };
    const rf = s.record && [...s.record.fields, ...s.record.derived.map(derivedField)].find(x => x.name === e.head);
    if (rf) return { target: { kind: 'field', field: rf }, type: rf.type };
    const ef = s.entity && [...s.entity.fields, ...s.entity.derived.map(derivedField)].find(x => x.name === e.head);
    if (ef) return { target: { kind: 'field', field: ef, entity: s.entity!.name }, type: ef.type };
    const f = a && [...a.fields, ...a.derived.map(derivedField)].find(x => x.name === e.head);
    const ent = a?.entities.find(x => x.collection === e.head);
    if (ent && !s.creating) return { target: { kind: 'collection', collection: ent.collection, entity: ent.name }, type: { kind: 'list', element: { kind: 'record', name: ent.name, optional: false }, optional: false } };
    if (f) {
        if (s.creating) return { error: `${e.head}: a creating command has no state yet; use input.${e.head}` };
        return { target: { kind: 'field', field: f }, type: f.type };
    }
    if (a?.states.some(x => x.name === e.head)) return { target: { kind: 'stateName', name: e.head }, type: { kind: 'enum', name: `${a.name}State`, optional: false } };
    for (const en of s.context.enums) {
        if (en.members.some(m => m.name === e.head)) return { target: { kind: 'enumMember', enumName: en.name, member: e.head }, type: { kind: 'enum', name: en.name, optional: false } };
    }
    // a state of exactly one read aggregate (Child.state == Closed), or of one a finding's item refers to; one the aggregate in
    // scope has too is its own
    if (s.about?.aggregate.states.some(x => x.name === e.head)) return { target: { kind: 'stateName', name: e.head, aggregate: s.about.aggregate.name }, type: { kind: 'enum', name: `${s.about.aggregate.name}State`, optional: false } };
    const referenced = s.about ? s.about.aggregate.fields.flatMap(f => f.type.kind === 'id' ? [f.type.aggregate] : []) : [];
    const owners = [...new Set([...(s.reads ?? []).map(r => r.aggregate), ...referenced, ...(s.stateOwners ?? [])])].map(n => s.context.aggregates.find(x => x.name === n))
        .filter(x => x?.states.some(y => y.name === e.head));
    if (owners.length === 1) return { target: { kind: 'stateName', name: e.head, aggregate: owners[0]!.name }, type: { kind: 'enum', name: `${owners[0]!.name}State`, optional: false } };
    if (owners.length > 1) return { error: `${e.head} is a state of ${owners.map(x => x!.name).join(' and ')}; say which (${owners[0]!.name}.${e.head})` };
    return { error: `unknown name ${e.head}` };
}

const baseOf = (t: ir.TypeIR): string => t.kind === 'value' ? t.base : t.kind === 'builtin' ? t.name : t.kind === 'enum' ? `enum:${t.name}`
    : t.kind === 'record' ? `record:${t.name}` : t.kind;
const texts = (t: string) => t === 'String' || t === 'Text';
const isNumeric = (t: string) => t === 'Int' || t === 'Long' || t === 'Decimal';

export function typeOf(e: ir.ExprIR, s: Scope): { type: ir.TypeIR } | { error: string } {
    switch (e.kind) {
        case 'literal': {
            const l = e.literal;
            const name = { int: 'Int', decimal: 'Decimal', duration: 'Duration', string: 'String', bool: 'Bool', null: 'Null', date: 'Date', datetime: 'DateTime' }[l.kind];
            return { type: b(name as ir.Builtin) };
        }
        case 'path': {
            const r = resolvePath(e, s);
            return 'error' in r ? r : { type: r.type };
        }
        case 'stateIn': {
            const a = s.aggregate;
            if (!a || a.states.length === 0) return { error: 'state in: the aggregate has no states' };
            const bad = e.states.find(x => !a.states.some(y => y.name === x));
            return bad ? { error: `${bad} is no state of ${a.name}` } : { type: b('Bool') };
        }
        case 'not': {
            const t = typeOf(e.operand, s);
            if ('error' in t) return t;
            return baseOf(t.type) === 'Bool' ? { type: b('Bool') } : { error: `not needs a condition, not ${typeText(t.type)}` };
        }
        case 'call': {
            if (['any', 'all', 'count', 'sum', 'map', 'filter'].includes(e.fn)) return collectionCall(e, s);
            if (e.args.some(a => a.kind === 'lambda')) return { error: `${e.fn} takes no condition (x => …); any, all, count, sum and map do` };
            // addWorkingDays(now, 2, WorkshopCalendar): in a calendar the command reads (reads WorkshopCalendar optional, N-45)
            if (e.fn === 'addWorkingDays' && e.args.length === 3) {
                const cal = e.args[2]!;
                const name = cal.kind === 'path' && cal.segments.length === 0 ? cal.head : undefined;
                const calendar = s.context.calendars?.find(c => c.aggregate === name);
                if (!calendar) return { error: `addWorkingDays: ${exprText(cal)} is no calendar's aggregate (${(s.context.calendars ?? []).map(c => c.aggregate).join(', ') || 'calendar Workshop { … } writes WorkshopCalendar'})` };
                if (!s.reads?.some(r => r.aggregate === calendar.aggregate && !r.at)) return { error: `addWorkingDays: the command must read the calendar (reads ${calendar.aggregate} optional)` };
                return typeOf({ ...e, args: e.args.slice(0, 2) }, s);
            }
            const args = e.args.map(a => typeOf(a, s));
            const bad = args.find(a => 'error' in a);
            if (bad) return bad;
            const types = args.map(a => (a as { type: ir.TypeIR }).type);
            if (e.fn === 'min' || e.fn === 'max') {
                if (types.length !== 2) return { error: `${e.fn} takes two values` };
                const [x, y] = types.map(baseOf);
                if (x === y && (isNumeric(x!) || x === 'Duration' || x === 'DateTime' || x === 'Date')) return { type: b(x as ir.Builtin) };
                if (isNumeric(x!) && isNumeric(y!)) return { type: b('Decimal') };
                return { error: `${e.fn} of ${types.map(typeText).join(' and ')}` };
            }
            // days(n): n whole days as a duration (a date + days(r.graceDays))
            if (e.fn === 'days') {
                if (types.length !== 1) return { error: 'days takes one whole number (days(r.graceDays))' };
                const t = types[0]!;
                if (t.optional) return { error: `days(${exprText(e.args[0]!)}): ${typeText(t)} may be absent; compare it with null first` };
                return baseOf(t) === 'Int' || baseOf(t) === 'Long' ? { type: b('Duration') } : { error: `days takes a whole number, not ${typeText(t)}` };
            }
            // addWorkingDays(now, 3): 3 working days later, Monday to Friday, at the same time of day (Tarol.Kernel's WorkingCalendar, N-45)
            if (e.fn === 'addWorkingDays') {
                if (types.length !== 2) return { error: 'addWorkingDays takes a time and a whole number of days (addWorkingDays(now, 3))' };
                const [at, n] = types as [ir.TypeIR, ir.TypeIR];
                const absent = [at, n].findIndex(t => t.optional);
                if (absent >= 0) return { error: `addWorkingDays: ${exprText(e.args[absent]!)} is ${typeText(types[absent]!)} and may be absent; compare it with null first` };
                if (baseOf(at) !== 'DateTime') return { error: `addWorkingDays counts from a DateTime, not ${typeText(at)}` };
                if (baseOf(n) !== 'Int') return { error: `addWorkingDays adds a whole number of days (Int), not ${typeText(n)}` };
                return { type: b('DateTime') };
            }
            // isRole(input.key): whether a text is the claim of a role of the model, in any context (D-90)
            if (asksRole(e, s.context)) {
                if (types.length !== 1) return { error: 'isRole takes one text (isRole(input.key))' };
                const [t] = types as [ir.TypeIR], what = exprText(e.args[0]!);
                if (!texts(baseOf(t))) return { error: `isRole(${what}): a role's claim is a text, and this is ${typeText(t)}` };
                if (t.optional) return { error: `isRole(${what}): ${typeText(t)} may be absent; compare it with null first (${what} != null and …)` };
                if (e.args[0]!.kind === 'literal') return { error: `isRole(${what}): the model says already which roles there are; ask it of a value` };
                if (roleClaims(s).length === 0) return { error: `isRole(${what}): the model declares no role` };
                return { type: b('Bool') };
            }
            // mark(text): the short text that changes with a formatted text (D-95); a form sends the one it started from
            if (asksMark(e, s.context)) {
                if (types.length !== 1) return { error: 'mark takes one formatted text (mark(text))' };
                const [t] = types as [ir.TypeIR], what = exprText(e.args[0]!);
                if (baseOf(t) !== 'FormattedText') return { error: `mark(${what}): only a formatted text has a mark, and this is ${typeText(t)}` };
                if (t.optional) return { error: `mark(${what}): ${typeText(t)} may be absent; compare it with null first (${what} != null and …)` };
                return { type: b('String') };
            }
            const rule = s.context.rules.find(r => r.name === e.fn);
            if (!rule) return { error: `unknown rule ${e.fn}` };
            if (rule.params.length !== types.length) return { error: `${e.fn} takes ${rule.params.length} values` };
            for (let i = 0; i < types.length; i++) {
                const want = baseOf(rule.params[i]!.type), have = baseOf(types[i]!);
                if (want !== have && !(want === 'Decimal' && isNumeric(have))) return { error: `${e.fn}: ${rule.params[i]!.name} is ${typeText(rule.params[i]!.type)}, the value is ${typeText(types[i]!)}` };
            }
            return { type: rule.returns };
        }
        case 'lambda':
            return { error: 'a condition (x => …) stands only as the second value of any, all, count or sum' };
        case 'across': {
            if (!s.about && !s.self) return { error: `${exprText(e)}: a reverse question (${e.fn}(<List> where …)) stands only in a finding's when or a command's guard (${e.fn}(${e.list} where <column> == this …)); a list counts the rows that refer to its row with a column (count ${e.list} by <column> as <name>)` };
            const q = s.about ? reverseQuestion(e, s.context, s.about.item, s.about.aggregate) : reverseQuestion(e, s.context, 'this', s.self!);
            if ('error' in q) return q;
            return { type: b(e.fn === 'count' ? 'Int' : 'Bool') };
        }
        case 'if': {
            const c = typeOf(e.condition, s);
            if ('error' in c) return c;
            if (c.type.kind !== 'builtin' || c.type.name !== 'Bool' || c.type.optional) return { error: `if needs a condition, not ${typeText(c.type)}` };
            // if x != null then x else d: x is present in then
            const t = typeOf(e.then, { ...s, narrowed: [...(s.narrowed ?? []), ...presentAfter(e.condition)] }), f = typeOf(e.else, s);
            if ('error' in t) return t;
            if ('error' in f) return f;
            if (typeText({ ...t.type, optional: false }) !== typeText({ ...f.type, optional: false })) return { error: `if: then is ${typeText(t.type)}, else is ${typeText(f.type)}` };
            return { type: { ...t.type, optional: t.type.optional || f.type.optional } };
        }
        case 'binary': {
            const l = typeOf(e.left, s);
            // x != null and x.member: the right reads x as present
            // x != null and x.member, x == null or x.member: the right reads x as present
            const r = typeOf(e.right, { ...s, narrowed: [...(s.narrowed ?? []), ...presentRight(e.op, e.left)] });
            if ('error' in l) return l;
            if ('error' in r) return r;
            const x = baseOf(l.type), y = baseOf(r.type);
            const optional = l.type.optional || r.type.optional;
            switch (e.op) {
                case 'and': case 'or':
                    return x === 'Bool' && y === 'Bool' ? { type: b('Bool') } : { error: `${e.op} needs two conditions` };
                case '==': case '!=':
                    // a photo is there or not (D-69): two references to stored files say nothing about the pictures
                    if (x === 'Photo' && y !== 'Null' || y === 'Photo' && x !== 'Null') return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}: a photo is compared with null only` };
                    // the one a request brings with the stored one, which may be absent: two records, compared as they are
                    for (const [name, text] of [['PlaceOnPlan', 'a place with a place or null'], ['PlanSheets', 'a plan with a plan or null']] as const) {
                        if (x !== name && y !== name) continue;
                        return (x === name || x === 'Null') && (y === name || y === 'Null') ? { type: b('Bool') } : { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}: compare ${text}` };
                    }
                    if (x !== 'Null' && y !== 'Null' && optional) return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}: compare an optional value with null` };
                    // two lists hold equal elements in the same order; lists of different elements are never equal
                    if (l.type.kind === 'list' && r.type.kind === 'list' && typeText(l.type.element) !== typeText(r.type.element)) return { error: `compares ${typeText(l.type)} with ${typeText(r.type)}` };
                    if (x === y || x === 'Null' || y === 'Null' || (isNumeric(x) && isNumeric(y)) || (texts(x) && texts(y))
                        || ((x === 'User' || x === 'String') && (y === 'User' || y === 'String'))) return { type: b('Bool') };
                    return { error: `compares ${typeText(l.type)} with ${typeText(r.type)}` };
                case '<': case '<=': case '>': case '>=':
                    if (optional) return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}: an optional value can't be ordered` };
                    if ((x === y && ['Int', 'Long', 'Decimal', 'Date', 'DateTime', 'Time', 'Duration'].includes(x)) || (isNumeric(x) && isNumeric(y))) return { type: b('Bool') };
                    return { error: `orders ${typeText(l.type)} and ${typeText(r.type)}` };
                case '+': case '-': {
                    if (optional) return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}: arithmetic on an optional value` };
                    // text joined with text or a number: "Trailer · " + n
                    if (e.op === '+' && ((texts(x) && (texts(y) || isNumeric(y))) || (isNumeric(x) && texts(y)))) return { type: b('String') };
                    if (x === 'DateTime' && y === 'Duration') return { type: b('DateTime') };
                    if (x === 'Date' && y === 'Duration') return { type: b('Date') };
                    if (x === 'Duration' && y === 'Duration') return { type: b('Duration') };
                    if (e.op === '-' && x === 'DateTime' && y === 'DateTime') return { type: b('Duration') };
                    if (isNumeric(x) && isNumeric(y)) return { type: b(x === 'Decimal' || y === 'Decimal' ? 'Decimal' : x === 'Long' || y === 'Long' ? 'Long' : 'Int') };
                    return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}` };
                }
                case '*': case '/': {
                    if (optional) return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}: arithmetic on an optional value` };
                    if (x === 'Duration' && isNumeric(y)) return { type: b('Duration') };
                    if (isNumeric(x) && isNumeric(y)) return { type: b(e.op === '/' || x === 'Decimal' || y === 'Decimal' ? 'Decimal' : x === 'Long' || y === 'Long' ? 'Long' : 'Int') };
                    return { error: `${typeText(l.type)} ${e.op} ${typeText(r.type)}` };
                }
            }
        }
    }
}

/** The paths a condition proves present when it fails: `p == null`, and those of both sides of an `or`. */
export function presentUnless(e: ir.ExprIR): string[] {
    if (e.kind === 'binary' && e.op === 'or') return [...presentUnless(e.left), ...presentUnless(e.right)];
    if (e.kind === 'not') return presentAfter(e.operand);
    if (e.kind === 'binary' && e.op === '==') {
        const [p, n] = e.left.kind === 'path' ? [e.left, e.right] : [e.right, e.left];
        if (p.kind === 'path' && n.kind === 'literal' && n.literal.kind === 'null') return [[p.head, ...p.segments].join('.')];
    }
    return [];
}

/** The paths a condition proves present when it holds: `p != null`, and those of both sides of an `and`. */
export function presentAfter(e: ir.ExprIR): string[] {
    if (e.kind === 'binary' && e.op === 'and') return [...presentAfter(e.left), ...presentAfter(e.right)];
    if (e.kind === 'not') return presentUnless(e.operand);
    if (e.kind === 'binary' && e.op === '!=') {
        const [p, n] = e.left.kind === 'path' ? [e.left, e.right] : [e.right, e.left];
        if (p.kind === 'path' && n.kind === 'literal' && n.literal.kind === 'null') return [[p.head, ...p.segments].join('.')];
    }
    return [];
}

/** A command's let as the scope reads it, once the checks have typed it. */
export const letField = (l: ir.LetIR): ir.FieldIR => ({ name: l.name, type: l.type!, pii: l.pii, constraints: [], labels: {}, docs: l.docs });

/**
 * The paths into a command's lets that its first `guards` prove present (D-76): `guard readable: parsed.definition != null`. Only
 * lets: a field may be changed by the command's own events. A guard the user can confirm proves nothing.
 */
export function presentLets(c: ir.ContextIR, cmd: ir.CommandIR, guards = cmd.guards.length): string[] {
    const confirm = (g: ir.GuardIR) => c.errors.some(e => e.name === g.error.name && e.aggregate === g.error.aggregate && e.kind === 'confirm');
    return cmd.guards.slice(0, guards).flatMap(g => g.condition && !confirm(g) ? presentAfter(g.condition) : [])
        .filter(p => cmd.lets.some(l => l.name === p.split('.')[0]));
}

/** The columns a list's row holds, by their names in the model (a forCaller column too). */
function listColumns(l: ir.ListIR): string[] {
    return [...l.columns.map(c => c.name), ...(l.forCaller && !l.columns.some(c => c.name === l.forCaller) ? [l.forCaller] : [])];
}

/**
 * What a column of a row is to a fan-out over the rows (N-8): its type, or why the fan-out can't use it. `filter`: compared for
 * equality in `where` (Tarol-Net's ColumnFilter: one stored value, no array, no personal data); else read as `<row>.<column>`.
 */
export function rowColumnType(c: ir.ContextIR, l: ir.ListIR, column: string, use: 'filter' | 'read'): { type: ir.TypeIR } | { error: string } {
    if (column === 'id' && use === 'read') return { type: { kind: 'id', aggregate: l.aggregate, context: c.name, optional: false } };
    const t = listColumns(l).includes(column) ? columnType(c, l, column) : undefined;
    if (!t) return { error: `${l.name} has no column ${column}${use === 'filter' ? ` (its columns: ${listColumns(l).join(', ')})` : ''}` };
    if (t.pii) return { error: `${l.name}.${column} is personal data; a fan-out over rows ${use === 'filter' ? 'is filtered' : 'reads'} by other columns` };
    if (t.type.kind === 'list') return { error: `${l.name}.${column} holds several values; a fan-out over rows ${use === 'filter' ? 'compares a column of one value' : 'reads columns of one value'}` };
    if (t.type.kind === 'record') return { error: `${l.name}.${column} is a record (kept in the row's JSON); a fan-out over rows ${use === 'filter' ? 'compares' : 'reads'} columns of one value` };
    if (use === 'filter' && t.type.kind === 'builtin' && t.type.name === 'Duration') return { error: `${l.name}.${column} is a duration, which Tarol-Net stores in no column it filters` };
    if (use === 'read' && t.type.optional) return { error: `${l.name}.${column} may be absent; a fan-out over rows reads columns that always hold a value (filter by it, or map the row's id)` };
    return { type: t.type };
}

function rowColumn(e: Extract<ir.ExprIR, { kind: 'path' }>, r: NonNullable<Scope['rowItem']>): { target: PathTarget, type: ir.TypeIR } | { error: string } {
    if (e.segments.length !== 1) return { error: `${r.name} is a row of ${r.list.name}; read one of its columns (${r.name}.id, ${r.name}.<column>)` };
    const t = rowColumnType(r.context, r.list, e.segments[0]!, 'read');
    return 'error' in t ? t : { target: { kind: 'row', column: e.segments[0]! }, type: t.type };
}

/** A fan-out over the rows of a list (N-8): the list, its context, and the columns `where` compares with a value. */
export interface RowsSource {
    list: ir.ListIR;
    context: ir.ContextIR;
    filters: { column: string, type: ir.TypeIR, value: ir.ExprIR }[];
}

/**
 * Whether a fan-out's source names a list (`for each a in Assets`, `for each g in LogisticsFlow.ProfiledGoodsList`): its rows,
 * filtered by `where <column> == <value> [and …]`, the values read from the event. Undefined: the source is a list the event
 * carries. The value scope reads the event, and states of the list's aggregate when it is the context's own.
 */
export function rowsSource(s: Scope, f: ir.ForEachIR): RowsSource | { error: string } | undefined {
    const x = f.list;
    if (x.kind !== 'path' || ['event', 'input', 'now', 'today', 'currentUser'].includes(x.head) || x.segments.length > 1) return undefined;
    const all = [s.context, ...(s.others ?? peers.get(s.context) ?? []).filter(o => o !== s.context)];
    let found: { list: ir.ListIR, context: ir.ContextIR } | undefined;
    if (x.segments.length === 1) {
        const other = all.find(o => o.name === x.head);
        const list = other?.lists.find(l => l.name === x.segments[0]);
        if (!other || !list) return undefined;
        found = { list, context: other };
    } else {
        const own = s.context.lists.find(l => l.name === x.head);
        const elsewhere = all.flatMap(o => o.lists.filter(l => l.name === x.head).map(list => ({ list, context: o })));
        if (own) found = { list: own, context: s.context };
        else if (elsewhere.length > 1) return { error: `for each … in ${x.head}: ${elsewhere.map(o => o.context.name).join(' and ')} have a list ${x.head}; say which (${elsewhere[0]!.context.name}.${x.head})` };
        else found = elsewhere[0];
        if (!found) return undefined;
    }
    const { list, context } = found;
    const text = exprText(x);
    if (f.times || f.number) return { error: `for each … in ${text}: a fan-out over a list's rows takes no times or numbered (one change per row)` };
    const parts = (e: ir.ExprIR): ir.ExprIR[] => e.kind === 'binary' && e.op === 'and' ? [...parts(e.left), ...parts(e.right)] : [e];
    const filters: RowsSource['filters'] = [];
    const aggregate = context === s.context ? s.context.aggregates.find(a => a.name === list.aggregate) : undefined;
    for (const p of f.where ? parts(f.where) : []) {
        const column = p.kind === 'binary' && p.op === '==' && p.left.kind === 'path' && p.left.segments.length === 0 ? p.left.head : undefined;
        if (!column || p.kind !== 'binary') return { error: `for each … in ${text} where ${exprText(p)}: compare a column of ${list.name} with a value (<column> == event.x), joined by and` };
        if (filters.some(y => y.column === column)) return { error: `for each … in ${text}: ${column} is compared twice` };
        const ct = rowColumnType(context, list, column, 'filter');
        if ('error' in ct) return { error: `for each … in ${text} where: ${ct.error}` };
        if (freeNames(p.right).includes(f.item)) return { error: `for each … in ${text} where: the value reads the row ${f.item}; compare a column with a value of the event` };
        const right = p.right;
        if (right.kind === 'path' && right.segments.length === 0 && listColumns(list).includes(right.head) && !aggregate?.states.some(y => y.name === right.head))
            return { error: `for each … in ${text} where: ${exprText(p)} compares two columns; compare a column with a value of the event` };
        filters.push({ column, type: ct.type, value: p.right });
    }
    return { list, context, filters };
}

/** The scope a row filter's value is read in: the event, and the states of the list's aggregate in the context's own list. */
export function valueScopeOf(s: Scope, aggregate: ir.AggregateIR | undefined): Scope {
    return aggregate ? { ...s, aggregate, creating: true } : s;
}

/**
 * The scope of a fan-out's mappings (for each item in list where … times … numbered n): `item` is one element, read as present
 * where `where` compared it with null, and `n` counts the changes from 1. Over a list's rows (`for each a in Assets where …`)
 * `item` is a row: its columns are read as `item.<column>`.
 */
export function fanOutScope(s: Scope, f: ir.ForEachIR): { scope: Scope } | { error: string } {
    for (const name of [f.item, f.number].filter((x): x is string => !!x)) {
        if (name === 'e' || name === 'recorded' || name === 'repeat') return { error: `for each: ${name} is a name of the generated factory; call it something else` };
        if (s.inputs.some(i => i.name === name) || s.event?.fields.some(x => x.name === name)) return { error: `for each: ${name} is already a field's name; call it something else` };
    }
    const rows = rowsSource(s, f);
    if (rows && 'error' in rows) return rows;
    if (rows) {
        if (f.item === 'rows') return { error: 'for each: rows is a name of the generated factory; call it something else' };
        return { scope: { ...s, rowItem: { name: f.item, list: rows.list, context: rows.context } } };
    }
    if (f.number && f.number === f.item) return { error: `for each: ${f.item} names both the element and the count` };
    const lt = typeOf(f.list, s);
    if ('error' in lt) return { error: `for each: ${lt.error}` };
    if (lt.type.kind !== 'list' || lt.type.optional) return { error: `for each takes a list, not ${typeText(lt.type)}` };
    let inner = lambdaScope(lt.type, f.item, s);
    if (f.where) {
        const w = typeOf(f.where, inner);
        if ('error' in w) return { error: `for each … where: ${w.error}` };
        if (baseOf(w.type) !== 'Bool' || w.type.optional) return { error: `for each … where needs a condition, not ${typeText(w.type)}` };
        inner = { ...inner, narrowed: [...(inner.narrowed ?? []), ...presentAfter(f.where)] };
    }
    if (f.times) {
        const t = typeOf(f.times, inner);
        if ('error' in t) return { error: `for each … times: ${t.error}` };
        if (!['Int', 'Long'].includes(baseOf(t.type)) || t.type.optional) return { error: `for each … times needs a whole number, not ${typeText(t.type)}` };
    }
    if (f.number) inner = { ...inner, params: [...(inner.params ?? []), { name: f.number, type: b('Int') }] };
    return { scope: inner };
}

/** What the right side of `left and …` (left held) or `left or …` (left failed) reads as present. */
export function presentRight(op: string, left: ir.ExprIR): string[] {
    return op === 'and' ? presentAfter(left) : op === 'or' ? presentUnless(left) : [];
}

/** The element scope of a lambda over a list: its parameter is one element. */
export function lambdaScope(list: ir.TypeIR, param: string, s: Scope): Scope {
    const element = list.kind === 'list' ? list.element : list;
    return { ...s, params: [...(s.params ?? []), { name: param, type: element }] };
}

function collectionCall(e: Extract<ir.ExprIR, { kind: 'call' }>, s: Scope): { type: ir.TypeIR } | { error: string } {
    const [list, fn] = e.args;
    if (!list) return { error: `${e.fn} takes a list` };
    const lt = typeOf(list, s);
    if ('error' in lt) return lt;
    if (lt.type.kind !== 'list') return { error: `${e.fn} takes a list, not ${typeText(lt.type)}` };
    if (e.fn === 'count' && !fn) return { type: b('Int') };
    if (e.fn === 'any' && !fn) return { type: b('Bool') };             // any(list): it has an element
    if (e.fn === 'map') {
        // map(list, x => value): the value of each element, in order (D-30)
        if (!fn || fn.kind !== 'lambda' || e.args.length !== 2) return { error: 'map(list, x => …) takes a list and a value of its element' };
        const value = typeOf(fn.body, lambdaScope(lt.type, fn.param, s));
        if ('error' in value) return value;
        if (value.type.optional) return { error: `map: the value may be absent (${typeText(value.type)}); a list holds values` };
        if (value.type.kind === 'list') return { error: 'map: the value is a list; a list holds no lists' };
        return { type: { kind: 'list', element: value.type, optional: false } };
    }
    if (!fn || fn.kind !== 'lambda' || e.args.length !== 2) return { error: `${e.fn}(list, x => …) takes a list and a condition` };
    const body = typeOf(fn.body, lambdaScope(lt.type, fn.param, s));
    if ('error' in body) return body;
    // filter(list, x => condition): the elements that meet it, in order
    if (e.fn === 'filter') return baseOf(body.type) === 'Bool' && !body.type.optional ? { type: lt.type } : { error: `filter: x => … must be a condition, not ${typeText(body.type)}` };
    if (e.fn === 'sum') return (isNumeric(baseOf(body.type)) || baseOf(body.type) === 'Duration') && !body.type.optional ? { type: b(baseOf(body.type) as ir.Builtin) } : { error: `sum adds numbers or durations, not ${typeText(body.type)}` };
    if (baseOf(body.type) !== 'Bool') return { error: `${e.fn}: x => … must be a condition, not ${typeText(body.type)}` };
    return { type: b(e.fn === 'count' ? 'Int' : 'Bool') };
}

/**
 * A finding's reverse question (N-23, D-50): `any(Invoices where rental == r and state == Open)` asks about the rows of the list
 * `Invoices` whose reference column `rental` holds the item; the rest of the condition reads only that list's columns. Answered
 * by a rollup column of the finding's row (`count Invoices by rental where state == Open`).
 */
export function reverseQuestion(e: Extract<ir.ExprIR, { kind: 'across' }>, c: ir.ContextIR, item: string, about: ir.AggregateIR):
    { list: ir.ListIR, by: string, where?: ir.ExprIR } | { error: string } {
    const text = exprText(e);
    if (e.fn !== 'any' && e.fn !== 'count') return { error: `${text}: a reverse question is any(<List> where …) or count(<List> where …)` };
    const list = c.lists.find(x => x.name === e.list);
    if (!list) return { error: `${text}: ${e.list} is no list of ${c.name}; a reverse question reads the rows of a list (${e.fn}(<List> where <column> == ${item}))` };
    const parts = (x: ir.ExprIR): ir.ExprIR[] => x.kind === 'binary' && x.op === 'and' ? [...parts(x.left), ...parts(x.right)] : [x];
    const isItem = (x: ir.ExprIR) => x.kind === 'path' && x.head === item && x.segments.length === 0;
    const ties = parts(e.where).filter(x => x.kind === 'binary' && x.op === '==' && (isItem(x.left) || isItem(x.right)));
    if (ties.length !== 1) return { error: `${text}: name the one column of ${list.name} that refers to ${item} (${e.fn}(${list.name} where <column> == ${item} and …))` };
    const tie = ties[0] as Extract<ir.ExprIR, { kind: 'binary' }>;
    const other = isItem(tie.left) ? tie.right : tie.left;
    if (other.kind !== 'path' || other.segments.length > 0) return { error: `${text}: ${exprText(tie)}: compare a column of ${list.name} with ${item}` };
    const by = other.head;
    const t = columnType(c, list, by)?.type;
    if (!t) return { error: `${text}: ${list.name} has no column ${by}` };
    if (t.kind === 'list') return { error: `${text}: ${by} is a list of references; a reverse question by one isn't offered yet (a list may count by it: count ${list.name} by ${by} as …)` };
    if (t.kind !== 'id' || t.aggregate !== about.name) return { error: `${text}: ${by} doesn't refer to a ${about.name} (it is ${typeText(t)})` };
    const rest = parts(e.where).filter(x => x !== tie);
    const where = rest.length === 0 ? undefined : rest.reduce((x, y): ir.ExprIR => ({ kind: 'binary', op: 'and', left: x, right: y }));
    if (where && freeNames(where).includes(item)) return { error: `${text}: the condition reads ${item}, which the rows of ${list.name} don't hold; only ${by} == ${item} ties them to it` };
    return { list, by, ...(where ? { where } : {}) };
}

