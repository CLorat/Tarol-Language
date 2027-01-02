// C# names, types and expressions for the Tarol-Net generator.
import type { AggregateIR, ContextIR, ExprIR, FieldIR, LiteralIR, Scope, TypeIR } from '@tarol/language';
import { asksMark, asksRole, declaredIn, eventOwner, isFormatted, lambdaScope, listColumn, onPlans, presentAfter, presentRight, resolvePath, roleClaims, rowColumnType, typeOf } from '@tarol/language';

export const pascal = (s: string) => s[0]!.toUpperCase() + s.slice(1);
export const camel = (s: string) => s[0]!.toLowerCase() + s.slice(1);
export { kebab, plural } from '@tarol/language';

const csharpKeywords = new Set(['abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class',
    'const', 'continue', 'decimal', 'default', 'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit', 'extern', 'false',
    'finally', 'fixed', 'float', 'for', 'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface', 'internal', 'is', 'lock',
    'long', 'namespace', 'new', 'null', 'object', 'operator', 'out', 'override', 'params', 'private', 'protected', 'public',
    'readonly', 'ref', 'return', 'sbyte', 'sealed', 'short', 'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch',
    'this', 'throw', 'true', 'try', 'typeof', 'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'virtual', 'void',
    'volatile', 'while']);
/** A local or parameter name. */
export const local = (s: string) => csharpKeywords.has(camel(s)) ? '@' + camel(s) : camel(s);

const builtin: Record<string, string> = {
    String: 'string', Text: 'string', Int: 'int', Long: 'long', Decimal: 'decimal', Bool: 'bool', Date: 'DateOnly',
    DateTime: 'DateTimeOffset', Time: 'TimeOnly', Duration: 'TimeSpan', Guid: 'Guid', User: 'string', Photo: 'FileRef', FormattedText: 'FormattedText',
    PlanSheets: 'PlanSheets', PlaceOnPlan: 'PlaceOnPlan'
};
const referenceTypes = new Set(['string', 'FileRef', 'FormattedText', 'PlanSheets', 'PlaceOnPlan']);

/** A photo (D-69): Tarol.Files' FileRef, a record; absent it is null (`FileRef?`) wherever it stands, as Tarol-Net's [File] member is. */
export const isPhoto = (t: TypeIR) => t.kind === 'builtin' && t.name === 'Photo';
/** Types of a Tarol package that are absent as null (`FileRef?`, `FormattedText?`) wherever they stand. */
export const isNullable = (t: TypeIR) => isPhoto(t) || isFormatted(t);
/** Absent as null, not as an Option: personal data, photos and formatted texts. */
export const nullable = (f: { pii: boolean, type: TypeIR }) => f.pii || isNullable(f.type);

/**
 * Where a type stands decides how its absence is written:
 * - state, event, input, view: `Option<T>`, except personal data, which is `T?` (an erased subject reads as null);
 * - row: `T?` (a nullable scalar is a column), a value object stored as its base type, a list of values as an array;
 * - param: as the input it comes from.
 */
export type Position = 'state' | 'event' | 'input' | 'view' | 'row';

/** The context being generated and every context's namespace: an id of another context's aggregate is written in full (L-7). */
const current = { context: '', namespaces: new Map<string, string>() };
export function useContext(context: string, namespaces: Map<string, string>) { current.context = context; current.namespaces = namespaces; }

export function baseType(t: TypeIR): string {
    switch (t.kind) {
        case 'builtin': return builtin[t.name]!;
        case 'value': case 'enum': return t.name;
        case 'id': return t.context !== current.context && current.namespaces.has(t.context) ? `Id<global::${current.namespaces.get(t.context)}.${t.aggregate}>` : `Id<${t.aggregate}>`;
        case 'list': return `IReadOnlyList<${csType({ ...t.element }, 'event', false)}>`;
        case 'record': return t.name;
    }
}

export function csType(t: TypeIR, position: Position, pii: boolean): string {
    if (position === 'row') {
        // a value object is its base value, an aggregate reference its Guid: both are columns Tarol.Queries can filter;
        // a list of them an array of them (an array column), any other list stays as it is, in the row's JSON (D-29)
        const base = t.kind === 'value' ? builtin[t.base]! : t.kind === 'id' ? 'Guid'
            : t.kind === 'list' && listColumn(t) !== 'json' ? `${csType({ ...t.element, optional: false }, 'row', false)}[]` : baseType(t);
        return t.optional || pii ? base + '?' : base;
    }
    const base = baseType(t);
    if (!t.optional) return base;
    if (pii || isNullable(t)) return base + '?';
    // an input's absent primitive or enum is T? (bound as JSON null or missing), a value object or record Option<T>
    if (position === 'input' && (t.kind === 'builtin' || t.kind === 'enum')) return base + '?';
    return `Option<${base}>`;
}

export const isReference = (t: TypeIR) => referenceTypes.has(baseType(t)) || t.kind === 'list';

/** Where a starting value is written: the context that declares the member, the model's contexts, and how to write a type's name there. */
export interface StartContext {
    context: ContextIR;
    contexts: ContextIR[];
    /** `owner` declares the type, `declaring` the member; `create` is `new Name(…)`, where no member can hide the name. */
    typeName: (name: string, owner: ContextIR, declaring: ContextIR, create: boolean) => string;
}

/**
 * The value a member holds before an event sets it: the model's `= value`, else its type's. A record that is always there is
 * made of its members' starting values (tarol check refuses one whose members it doesn't know). startText (tarol.lock.json)
 * says the same in the model's words.
 */
export function startValue(f: Pick<FieldIR, 'type' | 'pii' | 'initial'>, position: Position, c: StartContext): string {
    const t = f.type, start = f.initial, owner = declaredIn(t, c.context, c.contexts);
    const typeName = (create = false) => c.typeName(baseType(t), owner, c.context, create);
    if (start?.kind === 'name') return `${typeName()}.${start.name}`;
    // a row holds a value object's base value
    const value = t.kind === 'value' && position !== 'row' ? owner.values.find(v => v.name === t.name) : undefined;
    if (start && start.kind !== 'null') {
        if (!value) return literal(start);
        // tarol check holds the value to the rules; without any, Tarol.Validations writes no Create
        return value.extern || value.constraints.length > 0 ? `${typeName()}.Create(${literal(start)}).GetValueOrThrow()` : `new ${typeName(true)}(${literal(start)})`;
    }
    // a formatted text that is always there starts without parts
    if (isFormatted(t) && !t.optional) return 'FormattedText.Empty';
    if (t.optional || nullable(f)) return position === 'row' || nullable(f) ? 'null' : 'Option.None';
    if (t.kind === 'list') return '[]';
    if (t.kind === 'builtin' && (t.name === 'String' || t.name === 'Text' || t.name === 'User')) return '""';
    if (position === 'row' && t.kind === 'value' && (t.base === 'String' || t.base === 'Text')) return '""';
    if (t.kind === 'enum') {
        const e = owner === c.context ? owner.enums.find(x => x.name === t.name) : undefined;
        if (e) return `${typeName()}.${e.members[0]!.name}`;
    }
    const record = t.kind === 'record' ? owner.records.find(r => r.name === t.name) : undefined;
    if (record && !record.extern) return `new ${typeName(true)}(${record.fields.map(m => startValue(m, 'event', { ...c, context: owner })).join(', ')})`;
    return 'default';
}

export function literal(l: LiteralIR): string {
    switch (l.kind) {
        case 'int': return l.value;
        case 'decimal': return l.value + 'm';
        case 'string': return JSON.stringify(l.value);
        case 'bool': return String(l.value);
        case 'null': return 'null';
        case 'date': { const [y, m, d] = l.value.split('-').map(Number); return `new DateOnly(${y}, ${m}, ${d})`; }
        case 'datetime': {
            const [date, time] = l.value.split('T');
            const [y, m, d] = date!.split('-').map(Number);
            const [h, min] = time!.split(':').map(Number);
            return `new DateTimeOffset(${y}, ${m}, ${d}, ${h}, ${min}, 0, TimeSpan.Zero)`;
        }
        case 'duration': {
            const [n, unit] = [Number(/^\d+/.exec(l.value)![0]), /[a-z]+$/.exec(l.value)![0]];
            const f = { ms: 'FromMilliseconds', s: 'FromSeconds', min: 'FromMinutes', h: 'FromHours', d: 'FromDays' }[unit as 'ms'];
            return `TimeSpan.${f}(${n})`;
        }
    }
}

/** map(list, x => value) as the Select it is, without the list it becomes (`[.. …]` or `.ToList()` where it stands). */
export function mapped(e: Extract<ExprIR, { kind: 'call' }>, c: ExprContext): string {
    const lt = typeOf(e.args[0]!, c.scope);
    if ('error' in lt) throw new Error(lt.error);
    const fn = e.args[1] as Extract<ExprIR, { kind: 'lambda' }>;
    return `${expr(e.args[0]!, c, 7)}.Select(${expr(fn, { ...c, scope: lambdaScope(lt.type, fn.param, c.scope) })})`;
}

/** How names in an expression are written where it stands. */
export interface ExprContext {
    scope: Scope;
    /** The then-branch of an if: a narrowed nullable is unwrapped, not only compared. */
    unwrapNarrowed?: boolean;
    /** The aggregate's state: `Field` inside the aggregate, `rental.Field` in a row rule. */
    self: string;
    now: string;
    actor: string;
    today?: string;
    /** An input: its parameter (behaviour) or member (change). */
    input: (f: FieldIR) => string;
    event?: string;
    stream?: string;
    /** A field of a [Read] aggregate: context.Read<X>().Field. */
    read?: (aggregate: string, field: string) => string;
    /** The variable of an aggregate the command reads (a calendar for addWorkingDays). */
    readAggregate?: (aggregate: string) => string;
    /** The loaded data (ILoads<T, TData>). */
    data?: string;
    /** The local variable of a command's let (D-76). */
    letName?: (name: string) => string;
    /** A finding's item (`r.dueOn`, `r.station.name`): the member of its row the path reads, from the path's members. */
    item?: (members: string[]) => string;
    /** The local variable of the entity the command's events are on (`damage.place`). */
    existing?: string;
    /** An absent value is null (a row's T?), not Option&lt;T&gt;. */
    nullable?: boolean;
    rulesClass: string;
}

/**
 * A finding's list of the item that its row keeps as an array column (`string[]`, `Guid[]`: csType's row position): its count is
 * `Length`; any other list (an aggregate's, a record's, one the row keeps as JSON) is an IReadOnlyList with `Count`.
 */
function rowArray(e: ExprIR, c: ExprContext): boolean {
    const about = c.scope.about;
    if (!c.item || !about || e.kind !== 'path' || e.head !== about.item || e.segments.length === 0) return false;
    // the item's own list, or a list a reference's copy holds (r.station.tags): a column of the row, not a record's member
    const first = about.aggregate.fields.find(f => f.name === e.segments[0]);
    if (!first || (e.segments.length > 1 && first.type.kind !== 'id')) return false;
    const t = typeOf(e, c.scope);
    return !('error' in t) && t.type.kind === 'list' && listColumn(t.type) !== 'json';
}

/** A projection's name as Tarol.Queries takes it (^[a-z][a-z0-9-]{0,39}$, TQRY001; the table rm_<name>_v<n> and its indexes
 * stay within PostgreSQL's 63): a longer one is its first 31 characters and a hash of the whole (FNV-1a, 8 hex digits), so it is
 * the same on every machine and two long names that share a start stay apart. A name that fits is kept (no projection rebuilds). */
export function projectionName(name: string): string {
    if (name.length <= 40) return name;
    let h = 0x811c9dc5;
    for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return `${name.slice(0, 31).replace(/-+$/, '')}-${h.toString(16).padStart(8, '0')}`;
}

const precedence: Record<string, number> = { or: 1, and: 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6 };
const opText: Record<string, string> = { or: '||', and: '&&' };
const negated: Record<string, string> = { '==': '!=', '!=': '==', '<': '>=', '<=': '>', '>': '<=', '>=': '<' };

const isNull = (e: ExprIR) => e.kind === 'literal' && e.literal.kind === 'null';

/** What every aggregate and entity has by itself (Tarol.Primitives' AggregateRoot and Entity). */
const inherited = { aggregate: ['Id', 'Version', 'IsBroken', 'UncommittedChanges'], entity: ['Id', 'Root'] };

/**
 * `global::Namespace.` where a member of the aggregate, entity or record the code stands in, also an inherited one (`Version`),
 * has the name of an enum or a value object and another type: inside `Account`, `Credential.Certificate` would read the property
 * `Option<Credential> Credential`.
 * C#'s "Color Color" rule only resolves it when the property's type is the type itself, so an optional field or another type
 * needs the namespace.
 */
export function typeQualifier(name: string, scope: Scope, self = ''): string {
    // read through a variable, the code stands outside the aggregate; a record's check reads its value, but stands in the record
    if (self && !scope.record) return '';
    // a finding's row holds its item's fields (Authentication? Authentication in a link's row)
    const holders = [scope.entity, scope.aggregate, scope.about?.aggregate];
    // a change's code has the aggregate too, but stands outside it: the namespace is written only where it is surely this one
    const own = [...scope.context.enums, ...scope.context.values].some(e => e.name === name && !e.extern);
    const members = [...holders.flatMap(h => [...h?.fields ?? [], ...own ? h?.derived ?? [] : []]), ...scope.record?.fields ?? [], ...scope.record?.derived ?? []];
    const clash = (scope.entity ? inherited.entity : scope.aggregate ? inherited.aggregate : []).includes(name)
        || (!scope.entity && name === 'State' && (scope.aggregate?.states.length ?? 0) > 0)
        || members.some(f => pascal(f.name) === name && !((f.type.kind === 'enum' || f.type.kind === 'value') && f.type.name === name && !f.type.optional));
    return clash ? `global::${scope.context.namespace}.` : '';
}

export function expr(e: ExprIR, c: ExprContext, outer = 0): string {
    const wrap = (text: string, p: number) => (p < outer ? `(${text})` : text);
    switch (e.kind) {
        // null as a value is `default`: an Option's None, or null where the type is nullable (a comparison with null is below)
        case 'literal': return e.literal.kind === 'null' ? 'default' : literal(e.literal);
        case 'path': {
            const r = resolvePath(e, c.scope);
            if ('error' in r) throw new Error(r.error);
            const t = r.target;
            const at = (name: string) => c.self ? `${c.self}.${pascal(name)}` : pascal(name);
            const head = ((): string => { switch (t.kind) {
                case 'input': return c.input(t.field);
                case 'field': return at(t.field.name);
                case 'param': return local(t.name);
                case 'event': return `${c.event ?? 'e'}.${pascal(t.field.name)}`;
                case 'eventStream': {
                    const owner = eventOwner(c.scope);
                    const stream = c.stream ?? 'recorded.StreamId';
                    return owner ? `(${baseType({ kind: 'id', aggregate: owner.aggregate, context: owner.context, optional: false })})${stream}` : stream;
                }
                case 'now': return c.now;
                case 'today': return c.today ?? `DateOnly.FromDateTime(${c.now}.UtcDateTime)`;
                case 'currentUser': return c.actor;
                case 'state': return at('state');
                case 'stateName': return `${t.aggregate ?? c.scope.aggregate!.name}State.${t.name}`;
                case 'enumMember': return `${typeQualifier(t.enumName, c.scope, c.self)}${t.enumName}.${t.member}`;
                case 'id': return at('id');
                case 'read': return c.read ? c.read(t.aggregate, pascal(t.field.name)) : `context.Read<${t.aggregate}>().${pascal(t.field.name)}`;
                case 'data': return c.data ?? 'data';
                case 'existing': return c.existing!;
                case 'let': return c.letName ? c.letName(t.field.name) : local(t.field.name);
                case 'constant': return t.csharp;
                case 'collection': return at(t.collection);
                case 'item': return '';
                case 'row': {
                    // a row's stored value as the model's type: a reference from its Guid, a value object from its base value
                    const row = c.scope.rowItem!;
                    const column = rowColumnType(row.context, row.list, t.column, 'read');
                    if ('error' in column) throw new Error(column.error);
                    const value = `${local(row.name)}.${pascal(t.column)}`;
                    const type = column.type;
                    return type.kind === 'id' ? `(${baseType(type)})${value}` : type.kind === 'value' ? `new ${type.name}(${value})` : value;
                }
            } })();
            if (t.kind === 'item') {
                if (!c.item) throw new Error('a finding\'s item outside a finding');
                return c.item(r.members);
            }
            // a lambda's parameter is written as is (b => b.Open), anything else as its C# name
            const own = e.segments.length - r.members.length;
            const text = r.members.reduce((so, m, i) => {
                // a member of an optional record checked before (found != null, then found.items): the Option is unwrapped first
                const part = resolvePath({ ...e, segments: e.segments.slice(0, own + i) }, c.scope);
                const f = 'error' in part ? undefined : part.last ?? ('field' in part.target ? part.target.field : undefined);
                const option = !!f?.type.optional && !nullable(f) && (!c.nullable || t.kind === 'param')
                    && !(t.kind === 'input' && i === 0 && (f.type.kind === 'builtin' || f.type.kind === 'enum'));
                return `${so}${option ? '.GetValueOrThrow()' : ''}.${pascal(m)}`;
            }, head);
            // x != null and x < y: x is present on the right; an Option (not a nullable row value or input) is unwrapped
            const declared = r.last ?? ('field' in t ? t.field : undefined);
            const path = [e.head, ...e.segments].join('.');
            const throughParam = t.kind === 'param';
            // an input is T? for a builtin or enum, an Option<T> for anything else (csType)
            const optionInput = t.kind === 'input' && !declared?.pii && !(declared?.type.kind === 'builtin' || declared?.type.kind === 'enum');
            const nullableHere = (c.nullable && !throughParam) || (declared && nullable(declared)) || (t.kind === 'input' && !optionInput);
            if (declared?.type.optional && !r.type.optional && c.scope.narrowed?.includes(path)) {
                if (!nullableHere) return `${text}.GetValueOrThrow()`;
                // if x != null then x else d: a nullable input or row value is the value itself
                if (c.unwrapNarrowed) {
                    const t = declared.type;
                    // a nullable reference (string?) is the value itself; a nullable struct (decimal?, a value object) its .Value
                    return t.kind === 'builtin' && (t.name === 'String' || isFormatted(t) || onPlans(t)) ? `${text}!` : `${text}.Value`;
                }
            }
            return text;
        }
        case 'lambda': {
            return `${local(e.param)} => ${expr(e.body, c)}`;
        }
        case 'if':
            const then = { ...c, unwrapNarrowed: true, scope: { ...c.scope, narrowed: [...(c.scope.narrowed ?? []), ...presentAfter(e.condition)] } };
            return wrap(`${expr(e.condition, c, 1)} ? ${expr(e.then, then, 1)} : ${expr(e.else, c, 1)}`, 0);
        case 'stateIn': {
            const states = e.states.map(s => `${c.scope.aggregate!.name}State.${s}`);
            return wrap(`${c.self ? c.self + '.' : ''}State is ${states.join(' or ')}`, 3);
        }
        case 'not': {
            return negate(e.operand, c, outer);
        }
        case 'across':
            throw new Error(`${e.fn}(${e.list} where …) needs rollup columns, which the generator doesn't write yet (N-23)`);
        case 'call': {
            if (['any', 'all', 'count', 'sum', 'map', 'filter'].includes(e.fn)) {
                const list = expr(e.args[0]!, c, 7);
                const fn = e.args[1];
                if (e.fn === 'map') return `${mapped(e, c)}.ToList()`;
                if (!fn) return e.fn === 'any' ? `${list}.Any()` : `${list}.${rowArray(e.args[0]!, c) ? 'Length' : 'Count'}`;
                const lt = typeOf(e.args[0]!, c.scope);
                if ('error' in lt) throw new Error(lt.error);
                const inner = { ...c, scope: lambdaScope(lt.type, (fn as { param: string }).param, c.scope) };
                if (e.fn === 'filter') return `${list}.Where(${expr(fn, inner)}).ToList()`;
                if (e.fn === 'sum') {
                    // LINQ has no Sum over TimeSpan: durations add up as ticks
                    const f = fn as { param: string; body: ExprIR };
                    const body = typeOf(f.body, inner.scope);
                    if (!('error' in body) && baseType(body.type) === 'TimeSpan') {
                        return `TimeSpan.FromTicks(${list}.Sum(${f.param} => (${expr(f.body, inner)}).Ticks))`;
                    }
                }
                const method = { any: 'Any', all: 'All', count: 'Count', sum: 'Sum' }[e.fn as 'any'];
                return `${list}.${method}(${expr(fn, inner)})`;
            }
            if (e.fn === 'days') return `TimeSpan.FromDays(${expr(e.args[0]!, c)})`;
            if (e.fn === 'addWorkingDays') {
                // in a calendar the command reads (the tenant's, or the model's defaults when it has none yet), else Monday to Friday
                const cal = e.args[2] as { head: string } | undefined;
                const calendar = cal ? `${cal.head}.WorkingCalendarOf(${c.readAggregate ? c.readAggregate(cal.head) : local(cal.head)})` : 'Tarol.Kernel.WorkingCalendar.MondayToFriday';
                return `${calendar}.AddWorkingDays(${expr(e.args[0]!, c)}, ${expr(e.args[1]!, c)})`;
            }
            if (asksRole(e, c.scope.context)) return wrap(isRole(e, c, 'is'), 3);
            if (asksMark(e, c.scope.context)) return `${expr(e.args[0]!, c, 7)}.Mark()`;
            const args = e.args.map(a => expr(a, c));
            if (e.fn === 'min' || e.fn === 'max') {
                const t = typeOf(e.args[0]!, c.scope);
                const numeric = !('error' in t) && (t.type.kind === 'value' || (t.type.kind === 'builtin' && ['Int', 'Long', 'Decimal'].includes(t.type.name)));
                if (numeric) return `Math.${pascal(e.fn)}(${args.join(', ')})`;
                const [a, b] = args;
                return `(${a} ${e.fn === 'min' ? '<=' : '>='} ${b} ? ${a} : ${b})`;
            }
            return `${c.rulesClass}.${pascal(e.fn)}(${args.join(', ')})`;
        }
        case 'binary': {
            const p = precedence[e.op]!;
            if ((e.op === '==' || e.op === '!=') && (isNull(e.left) || isNull(e.right))) {
                const other = isNull(e.left) ? e.right : e.left;
                // compared with null again after a check: still the value that may be absent
                const path = other.kind === 'path' ? [other.head, ...other.segments].join('.') : undefined;
                if (path && c.scope.narrowed?.includes(path)) c = { ...c, scope: { ...c.scope, narrowed: c.scope.narrowed.filter(p => p !== path) } };
                const t = typeOf(other, c.scope);
                // an input's absent enum or primitive is T? (csType), not Option<T>
                const nullableInput = other.kind === 'path' && other.head === 'input' && other.segments.length === 1 && !('error' in t)
                    && (t.type.kind === 'enum' || t.type.kind === 'builtin');
                // a record's member (through a lambda's parameter) is an Option even in a row, whose own columns are T?
                const throughParam = other.kind === 'path' && (() => { const r = resolvePath(other, c.scope); return !('error' in r) && r.target.kind === 'param'; })();
                const isOption = (!c.nullable || throughParam) && !('error' in t) && t.type.optional && !piiOf(other, c.scope) && !nullableInput;
                const text = expr(other, c, 7);
                if (isOption) return e.op === '==' ? `${text}.IsNone` : `${text}.IsSome`;
                return wrap(`${text} ${e.op === '==' ? 'is null' : 'is not null'}`, 3);
            }
            if (e.op === '==' || e.op === '!=') {
                // two lists are equal when they hold equal elements in the same order: C#'s == on IReadOnlyList<T> asks whether
                // they are the same object, which a list bound from a request never is (skip when tags == input.tags)
                const lt = typeOf(e.left, c.scope), rt = typeOf(e.right, c.scope);
                if (!('error' in lt) && !('error' in rt) && lt.type.kind === 'list' && rt.type.kind === 'list') {
                    const same = `${expr(e.left, c, 7)}.SequenceEqual(${expr(e.right, c)})`;
                    return e.op === '==' ? same : wrap(`!${same}`, 6);
                }
                // a place or a plan that may be null (an optional input, personal data) beside a stored one: null isn't an Option<T>
                const sides = [[e.left, lt], [e.right, rt]] as const;
                if (sides.every(([, t]) => !('error' in t) && onPlans(t.type) && t.type.optional)) {
                    // a record's member is an Option wherever the record stands: in an input, in an element of a row's list
                    const ofParam = (x: ExprIR) => x.kind === 'path' && (() => { const r = resolvePath(x, c.scope); return !('error' in r) && r.target.kind === 'param' && r.members.length > 0; })();
                    const option = (x: ExprIR) => (!c.nullable || ofParam(x)) && !piiOf(x, c.scope) && !(x.kind === 'path' && x.head === 'input' && x.segments.length === 1);
                    if (sides.some(([x]) => option(x)) && !sides.every(([x]) => option(x)))
                        return wrap(sides.map(([x]) => `${expr(x, c, 7)}${option(x) ? '.ToNullable()' : ''}`).join(` ${e.op} `), p);
                }
            }
            let left = expr(e.left, c, p);
            // text joined: a value object is its Value ("Trailer · " + n)
            if (e.op === '+') {
                const whole = typeOf(e, c.scope);
                if (!('error' in whole) && whole.type.kind === 'builtin' && whole.type.name === 'String') {
                    const side = (x: ExprIR, q: number) => { const t = typeOf(x, c.scope); return `${expr(x, c, q)}${!('error' in t) && t.type.kind === 'value' ? '.Value' : ''}`; };
                    return wrap(`${side(e.left, p)} + ${side(e.right, 7)}`, p);
                }
            }
            // x != null and x.member: the right reads x as present
            let right = expr(e.right, { ...c, scope: { ...c.scope, narrowed: [...(c.scope.narrowed ?? []), ...presentRight(e.op, e.left)] } }, p + 1);
            if (e.op === '+' || e.op === '-') {
                // a date and a duration: whole days from the date (DateOnly has no + TimeSpan)
                const lt = typeOf(e.left, c.scope);
                if (!('error' in lt) && lt.type.kind === 'builtin' && lt.type.name === 'Date') {
                    const sign = e.op === '-' ? '-' : '';
                    if (e.right.kind === 'literal' && e.right.literal.kind === 'duration') return `${expr(e.left, c, 7)}.AddDays(${sign}${Math.trunc(e.right.literal.ms / 86_400_000)})`;
                    if (e.right.kind === 'call' && e.right.fn === 'days') return `${expr(e.left, c, 7)}.AddDays(${sign}${expr(e.right.args[0]!, c, 6)})`;
                    return `DateOnly.FromDateTime(${expr(e.left, c, 7)}.ToDateTime(TimeOnly.MinValue) ${e.op} ${expr(e.right, c, 6)})`;
                }
            }
            if (e.op === '/') {
                const lt = typeOf(e.left, c.scope);
                if (!('error' in lt) && lt.type.kind === 'builtin' && (lt.type.name === 'Int' || lt.type.name === 'Long')) left = `(decimal)${left}`;
            }
            return wrap(`${left} ${opText[e.op] ?? e.op} ${right}`, p);
        }
    }
    throw new Error('unreachable');
}

/** isRole(x) (D-90): the claims are written out, so a role added to the model changes the line. */
function isRole(e: Extract<ExprIR, { kind: 'call' }>, c: ExprContext, is: 'is' | 'is not'): string {
    const t = typeOf(e.args[0]!, c.scope);
    if ('error' in t) throw new Error(t.error);
    const claims = roleClaims(c.scope).map(r => JSON.stringify(r)).join(' or ');
    return `${expr(e.args[0]!, { ...c, unwrapNarrowed: t.type.kind === 'value' }, 7)}${t.type.kind === 'value' ? '.Value' : ''} ${is} ${is === 'is not' && claims.includes(' or ') ? `(${claims})` : claims}`;
}

function piiOf(e: ExprIR, scope: Scope): boolean {
    if (e.kind !== 'path') return false;
    const r = resolvePath(e, scope);
    if ('error' in r) return false;
    if (r.last) return nullable(r.last);
    return (r.target.kind === 'field' || r.target.kind === 'input' || r.target.kind === 'event' || r.target.kind === 'let') && nullable(r.target.field);
}

/** The condition's opposite, written as a person would (a >= b rather than !(a < b)). */
export function negate(e: ExprIR, c: ExprContext, outer = 0): string {
    if (e.kind === 'binary' && negated[e.op] && !((e.op === '==' || e.op === '!=') && (isNull(e.left) || isNull(e.right)))) {
        return expr({ ...e, op: negated[e.op] as never }, c, outer);
    }
    if (e.kind === 'binary' && (e.op === '==' || e.op === '!=')) return expr({ ...e, op: e.op === '==' ? '!=' : '==' }, c, outer);
    if (e.kind === 'not') return expr(e.operand, c, outer);
    if (e.kind === 'stateIn') {
        const states = e.states.map(s => `${c.scope.aggregate!.name}State.${s}`);
        const text = `${c.self ? c.self + '.' : ''}State is not ${states.length > 1 ? `(${states.join(' or ')})` : states[0]}`;
        return 3 < outer ? `(${text})` : text;
    }
    if (e.kind === 'call' && asksRole(e, c.scope.context)) return 3 < outer ? `(${isRole(e, c, 'is not')})` : isRole(e, c, 'is not');
    return `!${expr(e, c, 7)}`;
}

/** Fields of an aggregate or entity in declaration order. */
export const fieldsOf = (a: AggregateIR, entity?: string) => entity ? a.entities.find(e => e.name === entity)!.fields : a.fields;

/** A C# string for a doc comment, escaped for XML. */
export const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
