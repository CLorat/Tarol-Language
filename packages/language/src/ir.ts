// The model as plain data: what the generators read. Built from the parsed files by build.ts; nothing here refers to
// Langium, so a generator never walks the syntax tree.

export type Builtin = 'String' | 'Text' | 'Int' | 'Long' | 'Decimal' | 'Bool' | 'Date' | 'DateTime' | 'Time' | 'Duration'
    | 'Guid' | 'User';

export type TypeIR =
    | { kind: 'builtin', name: Builtin, optional: boolean }
    // context: the context that declares the type, where a reference names it (absent for a context's own state enum)
    | { kind: 'value', name: string, base: Builtin, optional: boolean, context?: string }
    | { kind: 'enum', name: string, optional: boolean, context?: string }
    | { kind: 'id', aggregate: string, context: string, optional: boolean }
    | { kind: 'list', element: TypeIR, optional: boolean }
    | { kind: 'record', name: string, optional: boolean, context?: string };

export type Labels = Record<string, string>;

export type ConstraintIR =
    | { kind: 'length', min?: number, max: number }
    | { kind: 'range', min: string, max: string }
    | { kind: 'min', value: string }
    | { kind: 'max', value: string }
    | { kind: 'scale', digits: number }
    | { kind: 'count', min: number, max: number }
    | { kind: 'pattern', pattern: string }
    | { kind: 'email' }
    | { kind: 'notEmpty' };

export interface FieldIR {
    name: string;
    type: TypeIR;
    pii: boolean;
    /** pii of <field>: the field naming whose key seals it ([PersonalData(Subject = …)]). */
    piiSubject?: string;
    /** In a partial aggregate: the hand-written part has it. */
    extern?: boolean;
    constraints: ConstraintIR[];
    labels: Labels;
    docs: string[];
    /** The value a state field starts with (a literal, or an enum member's name). */
    initial?: LiteralIR | { kind: 'name', name: string };
}

export interface ValueIR { name: string, base: Builtin, constraints: ConstraintIR[], labels: Labels, docs: string[], extern: boolean }
export interface DerivedIR { name: string, type: TypeIR, value: ExprIR, hidden: boolean, docs: string[] }
export interface CheckIR { condition: ExprIR, error: ErrorRef, field: string, docs: string[] }
export interface RecordIR { name: string, fields: FieldIR[], derived: DerivedIR[], checks: CheckIR[], docs: string[], extern: boolean }
/** A value the C# code already has (extern constant): its type and its C# text. */
export interface ConstantIR { name: string, type: TypeIR, csharp: string, docs: string[] }
export interface BehaviourIR { name: string, params: { name: string, type: TypeIR }[] }
export interface EnumIR { name: string, members: { name: string, labels: Labels }[], docs: string[], extern: boolean }

export interface EventIR {
    name: string;
    /** The entity the event targets, or undefined for the root. */
    entity?: string;
    role?: 'creates' | 'deletes';
    /** Published: other contexts may react to it (L-7). */
    published: boolean;
    version: number;
    fields: FieldIR[];
    /** The state the event moves its aggregate to. */
    to?: string;
    /** The event's texts per language (the change history's `event.<Aggregate>[.<Entity>].<Event>` messages). */
    labels: Labels;
    /** State fields the event sets under another name (apply field <- event.x). */
    applies: MappingIR[];
    /** What the event changes beyond its same-name fields, in order (apply, add, update, remove). */
    statements: EventStatementIR[];
    /** How a stored payload of an older version reads as this one. */
    upcasts: { from: number, steps: ({ kind: 'set', field: string, value: LiteralIR } | { kind: 'empty', field: string } | { kind: 'rename', from: string, to: string })[] }[];
    docs: string[];
}

export type EventStatementIR =
    | { kind: 'apply', field: string, value: ExprIR }
    | { kind: 'add', collection: string, mappings: MappingIR[], forEach?: { item: string, list: ExprIR } }
    | { kind: 'update', collection: string, param: string, where: ExprIR, mappings: MappingIR[], adds: { collection: string, mappings: MappingIR[] }[] }
    | { kind: 'remove', collection: string, param: string, where: ExprIR };

export interface InvariantIR { name: string, condition: ExprIR, error: ErrorRef, docs: string[] }

export interface EntityIR {
    name: string;
    collection: string;
    fields: FieldIR[];
    events: EventIR[];
    invariants: InvariantIR[];
    derived: DerivedIR[];
    docs: string[];
}

export interface StateIR { name: string, initial: boolean, /** A creation may also start in it (N-26). */ entry: boolean, labels: Labels }

export interface AggregateIR {
    name: string;
    perTenant: boolean;
    retentionDays?: number;
    key: string[];
    /** Keys unique across the aggregate's streams in a tenant ([Unique], claimed in the commit). */
    unique: UniqueIR[];
    /** frozen in Retired raises E: commands refuse these states first, unless they unfreeze. */
    frozen?: FrozenIR;
    /** The aggregate exists in C# (extern): the model names its fields, key and behaviours, the generator writes nothing for it. */
    extern: boolean;
    /** The root is hand-written; the generator writes the fields and events the model owns (not marked extern). */
    partial: boolean;
    /** An extern aggregate's key: the parameters of its IdOf(…) and Begin(…). */
    keyParams: { name: string, type: TypeIR }[];
    behaviours: BehaviourIR[];
    fields: FieldIR[];
    states: StateIR[];
    entities: EntityIR[];
    events: EventIR[];
    invariants: InvariantIR[];
    derived: DerivedIR[];
    docs: string[];
}

/** frozen in Retired, Archived raises SystemRetired */
export interface FrozenIR { states: string[], error: ErrorRef, docs: string[] }

/** unique (system, name) ignoring case raises NameTaken released in Decommissioned */
export interface UniqueIR { fields: string[], ignoreCase: boolean, error: ErrorRef, released: string[], docs: string[] }

export type ErrorKind = 'conflict' | 'forbidden' | 'notFound' | 'unprocessable' | 'confirm' | 'invalid';

export interface ErrorIR {
    name: string;
    /** The aggregate it is declared in, or undefined for a context-level error. */
    aggregate?: string;
    code: string;
    kind: ErrorKind;
    labels: Labels;
    docs: string[];
}

export interface ErrorRef { context: string, aggregate?: string, name: string }

export interface GuardIR { name: string, condition?: ExprIR, inCode: boolean, error: ErrorRef, docs: string[], field?: string }

export interface MappingIR { field: string, value: ExprIR }

export interface EmitIR {
    event: string;
    entity?: string;
    /** For an entity's event other than its creation: the path naming the entity (input.damage). */
    at?: ExprIR;
    /** `from input`: the builder has added `f <- input.f` for every event field without a mapping that has an input f. */
    fromInput: boolean;
    mappings: MappingIR[];
    /** `emits E when c`: raised only when c holds, read after the events emitted before it. */
    when?: ExprIR;
}

/** for each item in list [where …] [times …] [numbered n]: the element is `item`, the running count from 1 is `number`. */
export interface ForEachIR { item: string, list: ExprIR, where?: ExprIR, times?: ExprIR, number?: string }

export interface RouteIR { verb: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string }

/** `optional`: the aggregate may be missing; `maybe`: the id input is optional, none reads nothing (Tarol-Net N-21). */
export interface ReadIR { aggregate: string, context: string, at: ExprIR, optional: boolean, maybe?: boolean }

export interface CommandIR {
    name: string;
    aggregate: string;
    kind: 'create' | 'change' | 'orStart';
    /** The behaviour is written by hand (a hole). */
    inCode: boolean;
    /** No HTTP entry: only jobs, reactions and sagas run it, in process. */
    internal: boolean;
    /** The command runs in the aggregate's frozen states (frozen … raises …). */
    unfreezes: boolean;
    inputs: FieldIR[];
    route?: RouteIR;
    reads: ReadIR[];
    /** The target found by key (IdOf(…)) instead of an id input. */
    key?: ExprIR[];
    implements: string[];
    /** Data for the decision, read in the load by a hand-written function. */
    loads?: { name: string, type: TypeIR, function: string };
    /** The behaviour is an extern aggregate's method. */
    does?: { behaviour: string, args: ExprIR[] };
    transitions?: { from: string[], to: string };
    guards: GuardIR[];
    /** Conditions under which the command succeeds without an event. */
    skips: ExprIR[];
    emits: EmitIR[];
    reactsTo?: {
        aggregate: string, event: string, due?: string, mappings: MappingIR[],
        /** Another context: the one whose contract event the command reacts to (D-46). */
        context?: string,
        /** The contract event of `context` (then aggregate and event name the context and the contract, for messages). */
        contract?: string,
        /** A fan-out (N-8): one change per element of a list the event carries. */
        forEach?: ForEachIR
    };
    schedule?: { cron: string, zone?: string, perTenant: boolean };
    labels: Labels;
    docs: string[];
}

export interface ViewIR {
    name: string;
    aggregate: string;
    restricted: boolean;
    route?: RouteIR;
    /** The aggregate's fields it shows; `all` lists every field, the state and the entities. */
    fields: string[];
    /** Commands on the rows of a list of records it shows (D-43). */
    rowActions: RowActionIR[];
    /** Lists of rows that refer to the record through a reference column the list filters (D-45). */
    related: { list: string, column: string, labels: Labels }[];
    /** Another context's contract queries it asks (D-47), each shown under its member. */
    asks: AskIR[];
    labels: Labels;
    docs: string[];
}

/** `asks QualityEvents.FlowQualityEvents(flow) as qualityEvents`: the latest version of the query, its arguments the aggregate's fields or id. */
export interface AskIR { context: string, query: string, version: number, args: string[], member: string, labels: Labels }

/** `on placements when startConflict: ResolveStartConflict { asset <- row.asset  start choose row.start, row.tmsStart }` */
export interface RowActionIR {
    /** The view's field holding the records. */
    field: string;
    /** A Bool member of the row: the command is offered on the rows where it holds. */
    when?: string;
    command: string;
    /** Input → the row's member that fills it (hidden in the form). */
    fill: Record<string, string>;
    /** Input → the row's members offered as its only choice. */
    choose: Record<string, string[]>;
}

export interface ColumnIR {
    name: string, sort: boolean, descending: boolean, defaultSort: boolean,
    /** A column copied from the row of the list `list` of the aggregate the field `reference` refers to ([From], D-34). */
    copy?: { reference: string, member: string, list?: string }
}

/**
 * How a list column is stored (D-29): a list of values Tarol.Queries keeps as an array column (its Discovery.ArrayColumn: Guid,
 * string, short, int, long or an int enum), anything else only in the row's JSON. Undefined for a type that is no list.
 */
export function listColumn(t: TypeIR): 'text[]' | 'int[]' | 'bigint[]' | 'uuid[]' | 'json' | undefined {
    if (t.kind !== 'list') return undefined;
    const e = t.element;
    if (e.optional) return 'json';
    if (e.kind === 'enum') return 'int[]';
    if (e.kind === 'id') return 'uuid[]';
    switch (e.kind === 'builtin' ? e.name : e.kind === 'value' ? e.base : undefined) {
        case 'String': case 'Text': case 'User': return 'text[]';
        case 'Int': return 'int[]';
        case 'Long': return 'bigint[]';
        case 'Guid': return 'uuid[]';
        default: return 'json';
    }
}

/** An expression as the model writes it (tarol.lock.json records a derived column's value with it). */
export function exprText(e: ExprIR): string {
    const inner = (x: ExprIR) => x.kind === 'binary' || x.kind === 'if' || x.kind === 'lambda' ? `(${exprText(x)})` : exprText(x);
    switch (e.kind) {
        case 'path': return [e.head, ...e.segments].join('.');
        case 'lambda': return `${e.param} => ${exprText(e.body)}`;
        case 'binary': return `${inner(e.left)} ${e.op} ${inner(e.right)}`;
        case 'not': return `not ${inner(e.operand)}`;
        case 'call': return `${e.fn}(${e.args.map(exprText).join(', ')})`;
        case 'if': return `if ${exprText(e.condition)} then ${exprText(e.then)} else ${exprText(e.else)}`;
        case 'stateIn': return `state in (${e.states.join(', ')})`;
        case 'across': return `${e.fn}(${e.list} where ${exprText(e.where)})`;
        case 'literal': {
            const l = e.literal;
            return l.kind === 'string' ? JSON.stringify(l.value) : l.kind === 'null' ? 'null' : String(l.value);
        }
    }
}

/** The parameters of the lambdas inside an expression. */
export function lambdaParams(e: ExprIR): string[] {
    switch (e.kind) {
        case 'lambda': return [e.param, ...lambdaParams(e.body)];
        case 'binary': return [...lambdaParams(e.left), ...lambdaParams(e.right)];
        case 'not': return lambdaParams(e.operand);
        case 'call': return e.args.flatMap(lambdaParams);
        case 'if': return [...lambdaParams(e.condition), ...lambdaParams(e.then), ...lambdaParams(e.else)];
        case 'across': return lambdaParams(e.where);
        case 'path': case 'stateIn': case 'literal': return [];
    }
}

/** The names an expression reads that no lambda inside it binds (a path's head). */
export function freeNames(e: ExprIR, bound: string[] = []): string[] {
    switch (e.kind) {
        case 'path': return bound.includes(e.head) ? [] : [e.head];
        case 'lambda': return freeNames(e.body, [...bound, e.param]);
        case 'binary': return [...freeNames(e.left, bound), ...freeNames(e.right, bound)];
        case 'not': return freeNames(e.operand, bound);
        case 'call': return e.args.flatMap(x => freeNames(x, bound));
        case 'if': return [...freeNames(e.condition, bound), ...freeNames(e.then, bound), ...freeNames(e.else, bound)];
        case 'stateIn': return ['state'];
        case 'across': return freeNames(e.where, bound);
        case 'literal': return [];
    }
}

export interface ListIR {
    name: string;
    aggregate: string;
    version: number;
    route?: RouteIR;
    columns: ColumnIR[];
    filters: string[];
    forCaller?: string;
    /** The list a reference picker of a form searches for the aggregate (`picker`), when the aggregate has several. */
    picker: boolean;
    labels: Labels;
    docs: string[];
}

export interface GrantIR {
    action: 'execute' | 'read';
    targets: { kind: 'command' | 'aggregate' | 'view' | 'list', name: string }[];
    condition?: ExprIR;
    /** The error a failed condition answers; Auth.Forbidden without one. */
    error?: ErrorRef;
}

export interface RoleIR { name: string, claim: string, labels: Labels, grants: GrantIR[], docs: string[] }

export interface RuleIR {
    name: string;
    params: { name: string, type: TypeIR }[];
    returns: TypeIR;
    formula?: ExprIR;
    inCode: boolean;
    examples: { args: LiteralIR[], result: LiteralIR }[];
    docs: string[];
}

export interface ScreenIR {
    name: string;
    route: string;
    title: Labels;
    shows: { kind: 'view' | 'list', name: string }[];
    actions: string[];
    /** A list with fixed filter values, a tab of the list's page (D-44): `where field = value` (a literal, or a member's name). */
    tabs: { key: string, list: string, where: { field: string, literal?: LiteralIR, name?: string }[], labels: Labels }[];
    /** `group`: the navigation group's name; `labels`: its heading's texts (`nav.<group>`), on one of its screens at least. */
    navigation: { hidden: boolean, group?: string, labels?: Labels };
    docs: string[];
}

/** A value of a test step: a literal, a binding (or an enum member), or a list of them (`[Maker, Support]`). */
export interface TestValueIR {
    field: string;
    literal?: LiteralIR;
    binding?: string;
    items?: { literal?: LiteralIR, binding?: string }[];
}

export interface TestRunIR {
    command: string;
    values: TestValueIR[];
    target?: string;
    user?: string;
    time?: string;
    bind?: string;
}

export type TestStepIR =
    | ({ kind: 'given' | 'when' } & TestRunIR)
    | { kind: 'emits', event: string, entity?: string, values: TestValueIR[] }
    | { kind: 'error', error?: ErrorRef, code?: string }
    | { kind: 'state', state: string, target?: string }
    | { kind: 'ok' }
    | { kind: 'nothing' }
    /** then [no] finding <code> [on <binding>] [at <time>]: evaluated at `time`, or the time of the last step. */
    | { kind: 'finding', code: string, no: boolean, target?: string, time?: string };

export interface TestIR { name: string, steps: TestStepIR[], docs: string[] }

export interface SettingIR { name: string, type: TypeIR, default?: LiteralIR, docs: string[] }

export interface ContextIR {
    name: string;
    namespace: string;
    tenancy: 'perTenant' | 'global';
    /** The project is hand-written; the model owns only what it declares. */
    partial: boolean;
    routePrefix?: string;
    docs: string[];
    terms: { name: string, text: string }[];
    settings: SettingIR[];
    values: ValueIR[];
    records: RecordIR[];
    constants: ConstantIR[];
    /** Namespaces the generated files import. */
    uses: string[];
    enums: EnumIR[];
    aggregates: AggregateIR[];
    errors: ErrorIR[];
    commands: CommandIR[];
    views: ViewIR[];
    lists: ListIR[];
    roles: RoleIR[];
    rules: RuleIR[];
    screens: ScreenIR[];
    tests: TestIR[];
    findings: FindingIR[];
    /** The context's public interface (D-46): contract events other contexts react to. */
    contracts: ContractIR[];
    /** The questions it answers other contexts (D-47), from its lists. */
    queries: ContractQueryIR[];
    /** The requests other contexts send it (D-48), each mapped to one of its internal changes. */
    contractCommands: ContractCommandIR[];
    /** The requests it sends other contexts when its events commit (D-48). */
    sends: SendIR[];
}

/**
 * contract command CheckBike v1 -> RequestBikeCheck (D-48): a versioned request named <context>.<name>, owned by the context
 * that does the work. Its fields are the change's: the target's id (a change of one aggregate, named after it) and the inputs.
 * Generated as the record and a port (I<Name>V<n>Port) in Contracts, the owner's adapter (sync, in process) and a [Consumes]
 * factory on the change (async, through the inbox).
 */
export interface ContractCommandIR {
    name: string;
    version: number;
    /** Its name as a message: kebab(context).kebab(name); a sender publishes it as kebab(sender).<topic>. */
    topic: string;
    /** The internal change it runs. */
    change: string;
    /** The target's id field (the aggregate's name in camel case), when the change targets one aggregate. */
    target?: string;
    fields: FieldIR[];
    docs: string[];
}

/** The latest version of a context's contract command of that name (a sender fills it). */
export function contractCommandOf(context: ContextIR | undefined, name: string): ContractCommandIR | undefined {
    return context?.contractCommands.filter(x => x.name === name).sort((a, b) => b.version - a.version)[0];
}

/** send Workshop.CheckBike from Rental.CheckAsked { … } (D-48): the latest version of the command, filled from the event and state. */
export interface SendIR {
    context: string;
    command: string;
    version: number;
    /** The message type: kebab(sender).kebab(receiver).kebab(command), under the sender's prefix. */
    topic: string;
    aggregate: string;
    event: string;
    fields: { field: FieldIR, value: ExprIR }[];
    docs: string[];
}

/**
 * contract query FlowQualityEvents v1 (flow) from QualityEvents { start  end } (D-47): a versioned question another context
 * asks, answered from the list's rows. Generated as the query record, its row and a port (I<Name>V<n>Port) in Contracts, and
 * the owner's adapter over the list's read store.
 */
export interface ContractQueryIR {
    name: string;
    version: number;
    list: string;
    /** Each parameter is a filter of the list: its column's type (a value object travels as its base value, as in the row). */
    params: { name: string, type: TypeIR }[];
    /** The row's columns: the list's, a value object as its base value, the state as its name (state). */
    columns: { name: string, type: TypeIR, state: boolean }[];
    docs: string[];
}

/** The latest version of a context's contract query of that name (an asker reads it). */
export function queryOf(context: ContextIR | undefined, name: string): ContractQueryIR | undefined {
    return context?.queries.filter(x => x.name === name).sort((a, b) => b.version - a.version)[0];
}

/**
 * contract event QualityEventEnded v1 from QualityEvent.Ended { … } (D-46): a versioned record named <context>.<name>, mapped
 * from a domain event and the aggregate's state right after it. Other contexts react to it through the outbox and the inbox.
 */
export interface ContractIR {
    kind: 'event';
    name: string;
    version: number;
    /** The message type: kebab(context).kebab(name), e.g. quality-events.quality-event-ended. */
    topic: string;
    aggregate: string;
    event: string;
    /** Each field and the value it is filled with: event.x (the event's), x (the state's) or an expression over both. */
    fields: { field: FieldIR, value: ExprIR }[];
    labels: Labels;
    docs: string[];
}

/** A contract event as the event a reaction reads (event.x): its fields, nothing stored. */
export function contractEvent(c: ContractIR): EventIR {
    return { name: c.name, published: false, version: c.version, fields: c.fields.map(f => f.field), labels: c.labels, applies: [], statements: [], upcasts: [], docs: c.docs };
}

/** The latest version of a context's contract event of that name (a receiver reads it). */
export function contractOf(context: ContextIR | undefined, name: string): ContractIR | undefined {
    return context?.contracts.filter(x => x.name === name).sort((a, b) => b.version - a.version)[0];
}

export type Severity = 'error' | 'warning' | 'info';

/** A finding's severity: one, or one per item (`severity if … then error else warning`). */
export type SeverityIR = { kind: 'fixed', severity: Severity } | { kind: 'if', condition: ExprIR, then: SeverityIR, else: SeverityIR };

/**
 * finding <code> <severity> about <Aggregate> <item> when <condition> names …: a state the domain allows but that should not
 * stay so (D-39). Its expressions read the item through <item> (`r.dueOn`, `r.system.state`).
 */
export interface FindingIR {
    code: string;
    aggregate: string;
    item: string;
    /** The version of the finding's row: a change of what the row stores rebuilds it with the next one (like a list's). */
    version: number;
    severity: SeverityIR;
    /** Absent for a finding implemented in code. */
    condition?: ExprIR;
    inCode: boolean;
    /** The message's values: {name} placeholders. */
    names: { name: string, value: ExprIR }[];
    labels: Labels;
    docs: string[];
    /** How it is read (FD-1), set by the checks for a finding they accept: undefined for one in code or with errors. */
    plan?: FindingPlan;
}

/**
 * A finding as Tarol-Net reads it (FD-1): its own projection row with the columns it reads, a clock-free condition the row
 * computes (`Holds`), and the comparisons with today (or now) as range filters of the list query, so the server evaluates it
 * at read time with today as a parameter.
 */
export interface FindingPlan {
    /** The row's stored columns: the aggregate's fields (or `state`) and copies through references (D-34). */
    columns: ColumnIR[];
    /** The conjunction that doesn't read the clock, with the reads of null-checked references. */
    holds: ExprIR[];
    /** `column bound clock ± offset`: the row's column compared with today (Date) or now (DateTime). */
    ranges: { column: string, bound: 'AtLeast' | 'AtMost' | 'Above' | 'Below', clock: 'today' | 'now', offsetMs: number }[];
    /** A computed column for any/all over a list of records with a date: its earliest or latest (empty: the value that never matches). */
    extremes: { name: string, list: string, param: string, member: string, fn: 'min' | 'max', type: 'Date' | 'DateTime', empty: 'MinValue' | 'MaxValue' }[];
    /**
     * A computed column for a date the item's fields give (`a.rotatedOn + days(a.rotationDays)`), compared with today as a range;
     * absent (no range matches) unless `present`, the null checks of when before it, hold.
     */
    computed: { name: string, value: ExprIR, type: 'Date' | 'DateTime', present: string[] }[];
    /** The column a role's `can read X where <column> == currentUser` restricts the findings by. */
    owner?: string;
}

export interface ModelIR { contexts: ContextIR[] }

// ---- expressions ----

export type LiteralIR =
    | { kind: 'int', value: string }
    | { kind: 'decimal', value: string }
    | { kind: 'duration', value: string, ms: number }
    | { kind: 'string', value: string }
    | { kind: 'bool', value: boolean }
    | { kind: 'null' }
    | { kind: 'date', value: string }
    | { kind: 'datetime', value: string };

export type ExprIR =
    | { kind: 'binary', op: '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '*' | '/' | 'and' | 'or', left: ExprIR, right: ExprIR }
    | { kind: 'not', operand: ExprIR }
    | { kind: 'call', fn: string, args: ExprIR[] }
    | { kind: 'stateIn', states: string[] }
    | { kind: 'path', head: string, segments: string[] }
    | { kind: 'literal', literal: LiteralIR }
    | { kind: 'lambda', param: string, body: ExprIR }
    | { kind: 'if', condition: ExprIR, then: ExprIR, else: ExprIR }
    /** any(Links where target == c): a reverse question over another aggregate's list (Tarol-Net's rollup columns, N-23); refused until the generator writes them. */
    | { kind: 'across', fn: string, list: string, where: ExprIR };

export const isOptional = (t: TypeIR) => t.optional;
export const required = <T extends TypeIR>(t: T): T => ({ ...t, optional: false });
export const typeText = (t: TypeIR): string => {
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' || t.kind === 'enum' ? t.name
        : t.kind === 'id' ? t.aggregate : t.kind === 'record' ? t.name : `List<${typeText(t.element)}>`;
    return base + (t.optional ? '?' : '');
};
export const sameType = (a: TypeIR, b: TypeIR) => typeText(required(a)) === typeText(required(b));

/**
 * The event a test's `then emits E` (or `X.E`) names: an event of the aggregate the step before ran a command on, or of one
 * of its entities. `X` is that aggregate's name or one of its entities. Two aggregates may declare events of one name.
 */
export function testEvent(c: ContextIR, aggregate: string, event: string, qualifier?: string):
    { aggregate: AggregateIR, entity?: EntityIR, event: EventIR } | { error: string } {
    const a = c.aggregates.find(x => x.name === aggregate);
    if (!a) return { error: `unknown aggregate ${aggregate}` };
    if (qualifier && qualifier !== a.name) {
        const entity = a.entities.find(e => e.name === qualifier);
        const ev = entity?.events.find(e => e.name === event);
        if (!entity || !ev) return { error: `${qualifier}.${event} is no event of ${a.name} or its entities (the command before acts on ${a.name})` };
        return { aggregate: a, entity, event: ev };
    }
    const ev = a.events.find(e => e.name === event);
    if (ev) return { aggregate: a, event: ev };
    return { error: `${event} is no event of ${a.name} (the command before acts on ${a.name})` };
}

/**
 * The column of a list of `aggregate` that copies `reference.member` (`system.state` in Components: its `systemState`, or the
 * name `as` gives it): what a finding reads two references away (`l.target.system.state`, D-34). The lists in declaration order.
 */
export function copyColumn(c: ContextIR, aggregate: string, reference: string, member: string): { list: string, column: string } | undefined {
    for (const l of c.lists.filter(x => x.aggregate === aggregate)) {
        const col = l.columns.find(x => x.copy?.reference === reference && x.copy.member === member);
        if (col) return { list: l.name, column: col.name };
    }
    return undefined;
}

/**
 * The type of a list's column: a field, a derived member, the state, or a copy of the referenced list's column (D-34; its list
 * resolved by the checks; the checks refuse a copy of personal data). Undefined for a name that is none of these, or a copy that leads in a circle.
 */
export function columnType(c: ContextIR, list: ListIR, name: string, seen: Set<string> = new Set()): { type: TypeIR, pii: boolean, derived: boolean } | undefined {
    const a = c.aggregates.find(x => x.name === list.aggregate);
    if (!a) return undefined;
    const column = list.columns.find(x => x.name === name);
    if (column?.copy) {
        const key = `${list.name}.${name}`;
        const from = c.lists.find(x => x.name === column.copy!.list);
        if (seen.has(key) || !from) return undefined;
        return columnType(c, from, column.copy.member, new Set([...seen, key]));
    }
    if (name === 'state') return { type: { kind: 'enum', name: `${a.name}State`, optional: false }, pii: false, derived: false };
    const f = a.fields.find(x => x.name === name);
    if (f) return { type: f.type, pii: f.pii, derived: false };
    const x = a.derived.find(y => y.name === name);
    return x && { type: x.type, pii: false, derived: true };
}

/**
 * The list a form's reference picker searches for an aggregate: the one marked `picker`, else its only list; none when it
 * has no list or several and none is marked (a check refuses that for a reference a command takes over HTTP).
 */
export function pickerOf(c: ContextIR, aggregate: string): ListIR | undefined {
    const lists = c.lists.filter(l => l.aggregate === aggregate);
    const marked = lists.filter(l => l.picker);
    return marked.length === 1 ? marked[0] : lists.length === 1 ? lists[0] : undefined;
}

/** Whether a type is one text value (String, Text, or a value on them): what labels a picker's options. */
export function isText(t: TypeIR): boolean {
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' ? t.base : undefined;
    return base === 'String' || base === 'Text';
}

/** The column that labels a picker list's options: its first text column, or none. */
export function pickerLabel(c: ContextIR, l: ListIR): string | undefined {
    return l.columns.find(col => { const t = columnType(c, l, col.name)?.type; return !!t && isText(t); })?.name;
}

/** Whether a command has an HTTP entry (a form can run it): not internal, not run by a reaction or a schedule only. */
export function hasEndpoint(cmd: CommandIR): boolean {
    return !!cmd.route || (!cmd.reactsTo && !cmd.schedule && !cmd.internal);
}

/** The aggregate a reference input points to (`Id<X>`, `X?`, `List<Id<X>>`), or none. */
export function referenceOf(t: TypeIR): string | undefined {
    return t.kind === 'id' ? t.aggregate : t.kind === 'list' && t.element.kind === 'id' ? t.element.aggregate : undefined;
}

/** A type in the Contracts project (D-46): a value, enum or record another context or a contract names, or an aggregate's id marker. */
export interface SharedType { context: string, name: string, kind: 'value' | 'enum' | 'record' | 'marker' }

/**
 * What the Contracts project holds (D-46): each context's project references only it, so every type a context names of
 * another context lives there, and so does every type a contract event carries. An aggregate named by id from outside (or
 * by a contract) gets a marker class of its name there (Id<Contracts.Assets.Asset>). A shared record's fields share their
 * types too. Found by walking each context's model for references whose context is another one.
 */
export function sharedTypes(model: ModelIR): Map<string, SharedType> {
    const out = new Map<string, SharedType>();
    const owner = (context: string) => model.contexts.find(x => x.name === context);
    const add = (t: SharedType) => {
        const key = `${t.context}/${t.name}${t.kind === 'marker' ? '#' : ''}`;
        if (out.has(key)) return;
        out.set(key, t);
        if (t.kind !== 'record') return;
        // a shared record's own types go with it; its other contexts' types are found by the walk of its context
        const r = owner(t.context)?.records.find(x => x.name === t.name);
        for (const f of r?.fields ?? []) share(f.type, t.context, true);
    };
    const share = (t: TypeIR, from: string, sameToo: boolean) => {
        if (t.kind === 'list') return share(t.element, from, sameToo);
        if (t.kind === 'builtin') return;
        const context = t.kind === 'id' ? t.context : t.context;
        if (!context || (context === from && !sameToo)) return;
        if (t.kind === 'id') add({ context, name: t.aggregate, kind: 'marker' });
        else add({ context, name: t.name, kind: t.kind });
    };
    for (const c of model.contexts) {
        const seen = new Set<object>();
        const walk = (x: unknown) => {
            if (x === null || typeof x !== 'object' || seen.has(x)) return;
            seen.add(x);
            if (Array.isArray(x)) { x.forEach(walk); return; }
            const o = x as Record<string, unknown>;
            if (typeof o.kind === 'string' && ['value', 'enum', 'record', 'id'].includes(o.kind) && typeof o.context === 'string' && typeof o.optional === 'boolean')
                share(o as TypeIR, c.name, false);
            // Fleet.Kind.Reefer: another context's enum member in an expression
            if (o.kind === 'path' && typeof o.head === 'string' && Array.isArray(o.segments) && o.segments.length === 2 && o.head !== c.name) {
                const en = owner(o.head)?.enums.find(e => e.name === (o.segments as string[])[0]);
                if (en) add({ context: o.head, name: en.name, kind: 'enum' });
            }
            for (const [k, v] of Object.entries(o)) if (k !== 'contracts' && k !== 'queries' && k !== 'contractCommands' && k !== 'sends') walk(v);
        };
        walk(c);
        for (const k of c.contracts) for (const f of k.fields) share(f.field.type, c.name, true);
        // a query's values travel as their base values: only its enums and ids are shared (D-47)
        for (const q of c.queries) for (const f of [...q.params, ...q.columns]) if (f.type.kind === 'enum' || f.type.kind === 'id') share(f.type, c.name, true);
        for (const k of c.contractCommands) for (const f of k.fields) share(f.type, c.name, true);
    }
    return new Map([...out].sort(([a], [b]) => a.localeCompare(b)));
}

/** The Contracts project's namespace: <Root>.Contracts, Root the first part of the contexts' namespaces. */
export function contractsNamespace(model: ModelIR): string {
    const root = model.contexts[0]?.namespace.split('.')[0] ?? 'App';
    return `${root}.Contracts`;
}
