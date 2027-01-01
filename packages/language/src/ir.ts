// The model as plain data: what the generators read. Built from the parsed files by build.ts; nothing here refers to
// Langium, so a generator never walks the syntax tree.

export type Builtin = 'String' | 'Text' | 'Int' | 'Long' | 'Decimal' | 'Bool' | 'Date' | 'DateTime' | 'Time' | 'Duration'
    | 'Guid' | 'User' | 'Photo' | 'FormattedText' | 'PlanSheets' | 'PlaceOnPlan';

/** `context` of a value object, an enum or a record: the context that declares it, where that isn't the one that names it. */
export type TypeIR =
    | { kind: 'builtin', name: Builtin, optional: boolean }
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

/**
 * What a stored FormattedText allows (D-95), as Tarol.RichText's TextRules writes it in JSON: a member that is missing allows
 * nothing, no `max` means no limit of its own. In the order below, whatever the model's is.
 */
export interface TextRulesIR {
    headings?: number[];
    lists?: true;
    tables?: true;
    images?: true;
    bold?: true;
    italic?: true;
    webLinks?: true;
    targets?: string[];
    paragraphStyles?: string[];
    textStyles?: string[];
    blocks?: string[];
    inlines?: string[];
    max?: number;
}

/** What a stored plan allows: at most `max` sheets (Tarol.Plans' 50 when the model says nothing). */
export interface PlanRulesIR { max?: number }

/**
 * Something a stored place may be on, and where its sheets are. `path` are the references from the record to it, none for `this`, the
 * aggregate that holds the record; `fromEntity`: the first one is the entity's own field, not the aggregate's.
 */
export interface PlaceThingIR {
    path: string[];
    fromEntity?: true;
    aggregate: string;
    /** What a stored place names it by (its aggregate's name), where the things are of several aggregates; else the place says no kind. */
    kind?: string;
    /** Whose field the sheets are: `path` are the references from the thing to it, none for the thing itself. */
    sheets: { path: string[], aggregate: string, field: string };
}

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
    /** The value a state field, or a record's field in a state that starts with the record, starts with (a literal, or an enum member's name). */
    initial?: LiteralIR | { kind: 'name', name: string };
    /** `scan`: a command input that is typed or scanned; the barcode formats the camera reads, [] for every one (D-68). */
    scan?: string[];
    /** A stored FormattedText's rules, or that the application's code has them (`rules in code`, D-95). */
    text?: TextRulesIR | 'code';
    /** What a stored PlanSheets allows. */
    plan?: PlanRulesIR;
    /** What a stored PlaceOnPlan may be on, nearest first, or that the application's code says it (`rules in code`). */
    place?: PlaceThingIR[] | 'code';
}

/** `scan`: every command input of the value is typed or scanned; the barcode formats, [] for every one (D-68). */
export interface ValueIR { name: string, base: Builtin, constraints: ConstraintIR[], labels: Labels, docs: string[], extern: boolean, scan?: string[] }

/** The barcode formats a `scan` may name: the Barcode Detection API's (D-68). */
export const barcodeFormats = ['aztec', 'codabar', 'code_128', 'code_39', 'code_93', 'data_matrix', 'ean_13', 'ean_8', 'itf', 'pdf417', 'qr_code', 'upc_a', 'upc_e'] as const;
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
    /** How a stored payload of each older version reads as the next (from n: version n as n + 1), by version: read one after the other. */
    upcasts: UpcastIR[];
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
    /** `searchable …`: the members global search finds the entity by; undefined when it says none. */
    search?: SearchMemberIR[];
    docs: string[];
}

/** One member of `searchable title name, notes weight C, owner exact` ([Searchable], [SearchTitle]). */
export interface SearchMemberIR {
    /** A field or derived member of the aggregate or entity. */
    name: string;
    /** The hit's heading ([SearchTitle]). */
    title: boolean;
    /** A to D; a title defaults to A, any other member to B. */
    weight: 'A' | 'B' | 'C' | 'D';
    /** Only the whole value matches ([Searchable(Exact = true)]): the one way personal data is searchable. */
    exact: boolean;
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
    /** The texts of the state field itself (`states en "Status" … Open initial, …`): `field.<Aggregate>.state`. */
    stateLabels: Labels;
    entities: EntityIR[];
    events: EventIR[];
    invariants: InvariantIR[];
    derived: DerivedIR[];
    /** `searchable …`: the members global search finds the aggregate by; undefined when it says none. */
    search?: SearchMemberIR[];
    /**
     * Who finds a searchable aggregate that a role reads only where it owns it (set by the checks): the owner fields' users and
     * the claims of the roles that read every one ([SearchAudience]).
     */
    searchAudience?: { owners: string[], roles: string[] };
    docs: string[];
}

/** frozen in Retired, Archived raises SystemRetired */
export interface FrozenIR { states: string[], error: ErrorRef, docs: string[] }

/** unique (system, name) ignoring case raises NameTaken released in Decommissioned */
export interface UniqueIR { fields: string[], ignoreCase: boolean, error: ErrorRef, released: string[], docs: string[] }

export type ErrorKind = 'conflict' | 'forbidden' | 'notFound' | 'unprocessable' | 'confirm' | 'invalid' | 'unavailable';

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
    /** `else emits E`: raised when the condition of the emits right before it didn't hold (D-71). */
    otherwise?: true;
}

/** for each item in list [where …] [times …] [numbered n]: the element is `item`, the running count from 1 is `number`. */
export interface ForEachIR { item: string, list: ExprIR, where?: ExprIR, times?: ExprIR, number?: string }

export interface RouteIR { verb: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string }

/** `optional`: the aggregate may be missing; `maybe`: the input or field with its id is optional, none reads nothing (Tarol-Net N-21). */
/** A read of another aggregate: `at` an input, or without one the tenant's perTenant aggregate ([Reads<X>]). */
/** A working calendar: the model's week (Mon … Sun), zone and region; the tenant's settings live in `aggregate`. */
export interface CalendarIR { name: string, aggregate: string, week: string[], zone: string, region: string, docs: string[] }

export interface ReadIR { aggregate: string, context: string, at?: ExprIR, optional: boolean, maybe?: boolean }

/** The input a read takes its id from (`reads Room at input.room`); none for the tenant's one and for a stored one. */
export const readInput = (r: ReadIR): string | undefined => r.at?.kind === 'path' && r.at.head === 'input' ? r.at.segments[0] : undefined;

/**
 * The field of the command's aggregate a read takes its id from (`reads Room at room`, D-96). It is never an input of the
 * change: who sends the command doesn't say which one is read.
 */
export const readField = (r: ReadIR): string | undefined => r.at?.kind === 'path' && r.at.head !== 'input' ? r.at.head : undefined;

/** The one read of a command whose id its aggregate stores: the change loads it after the aggregate. */
export const storedRead = (c: CommandIR): ReadIR | undefined => c.reads.find(r => readField(r) !== undefined);

/** `let parsed = parseDraft(draft)`: a value of a command, read by its name; type and pii are set by the checks. */
export interface LetIR { name: string, value: ExprIR, type?: TypeIR, /** Absent as null (a copy of personal data or a photo). */ pii: boolean, docs: string[] }

/** Where the model declares something: the file and line a diagnostic names. */
export interface SourceIR { file: string, line: number }

/**
 * What a generator can't write for a model: the CLI reports it as a diagnostic at `source`, as `tarol check` does its own.
 * A refusal the model's author can't act on without it (a mistake in the generator) keeps its cause.
 */
export class GeneratorRefusal extends Error {
    constructor(message: string, readonly source?: SourceIR, options?: ErrorOptions) { super(message, options); this.name = 'GeneratorRefusal'; }
}

/** Runs a generator's work on one declaration: what it throws names where the model declares it. */
export function refusingAt<T>(source: SourceIR | undefined, run: () => T): T {
    try { return run(); } catch (e) {
        if (e instanceof GeneratorRefusal && (e.source || !source)) throw e;
        throw new GeneratorRefusal(e instanceof Error ? e.message : String(e), source, { cause: e });
    }
}

export interface CommandIR {
    name: string;
    /** Where the model declares it. */
    source?: SourceIR;
    aggregate: string;
    kind: 'create' | 'change' | 'orStart';
    /** The behaviour is written by hand (a hole). */
    inCode: boolean;
    /** No HTTP entry: only jobs, reactions and sagas run it, in process. */
    internal: boolean;
    /** The command runs in the aggregate's frozen states (frozen … raises …). */
    unfreezes: boolean;
    /** Who runs it signed in at most `maxAgeMs` ago (`signIn within …`), with a second factor or one of `factors` (`amr` values). */
    signIn?: { maxAgeMs: number, secondFactor: boolean, factors: string[] };
    inputs: FieldIR[];
    route?: RouteIR;
    reads: ReadIR[];
    /** The target found by key (IdOf(…)) instead of an id input. */
    key?: ExprIR[];
    implements: string[];
    /** Data for the decision, read in the load by a hand-written function. */
    loads?: { name: string, type: TypeIR, function: string };
    /**
     * A guard's reverse question (D-58, `not any(Components where system == this and state == Active)`): the change counts the
     * rows of `rollup.list` whose column `rollup.by` holds the command's aggregate before it decides (Tarol-Net's IReads and
     * QueryRows.Count, N-37); the behaviour receives the count as `name` (`componentsCount`). Set by the checks.
     */
    count?: { name: string, guard: string, rollup: RollupIR };
    /** The behaviour is an extern aggregate's method. */
    does?: { behaviour: string, args: ExprIR[] };
    /** The from-states and the states the command may move to (one, or several its events choose between, D-67). */
    transitions?: { from: string[], to: string[] };
    /** Values computed once, after the transition check and before the first guard, in their order (D-76). */
    lets: LetIR[];
    guards: GuardIR[];
    /** Conditions under which the command succeeds without an event. */
    skips: ExprIR[];
    emits: EmitIR[];
    reactsTo?: {
        aggregate: string, event: string, due?: string, mappings: MappingIR[], /** another context's published event (L-7) */ context?: string,
        /** A fan-out (N-8): one change per element of a list the event carries. */
        forEach?: ForEachIR
    };
    schedule?: { cron: string, zone?: string, perTenant: boolean };
    labels: Labels;
    /** What its form says above the inputs (`help en "…"`, D-91). */
    help: Labels;
    docs: string[];
}

/**
 * `operation X implemented in code` (D-75): an HTTP entry that neither changes an aggregate nor reads stored data. Its
 * behaviour is a hand-written partial class (a hole); it changes nothing by itself and has no idempotency.
 */
export interface OperationIR {
    name: string;
    /** The input, in the model's order; `initial` is the value of an input the client leaves out. */
    inputs: FieldIR[];
    route?: RouteIR;
    /** Aggregates loaded and authorized before the code runs, each at an input. */
    reads: ReadIR[];
    /** A JSON value, a file made for the request with its content type, or nothing (204). */
    returns?: { kind: 'value', type: TypeIR } | { kind: 'file', contentType: string };
    /** The errors the code may answer with. */
    raises: ErrorRef[];
    docs: string[];
}

export interface ViewIR {
    name: string;
    aggregate: string;
    restricted: boolean;
    route?: RouteIR;
    /** The aggregate's members it shows; `all` lists every field, the state and the entities, and a derived title (L6). */
    fields: string[];
    /** Commands on the rows of a list of records it shows (D-43). */
    rowActions: RowActionIR[];
    /** Lists of rows that refer to the record through a reference column the list filters (D-45). */
    related: { list: string, column: string, labels: Labels, /** `on plan`: its rows stand on the record's plan. */ plan?: OnPlanIR }[];
    /** `damages on plan en "…"`: the view's entities that stand on the record's plan. */
    entries: { field: string, labels: Labels, plan: OnPlanIR }[];
    /** `title reason`: the member the view shows that heads its detail (S-16), a field, the state or a derived member (L6). */
    title?: string;
    labels: Labels;
    docs: string[];
}

/** How rows or entries stand on the plan of a view's record (set by the checks). */
export interface OnPlanIR {
    /** The column, or the entity's field, that holds the place. */
    place: string;
    /** Which of the place's things the view's record is: an index into the stored field's `place`. */
    on: number;
    /** Per thing the column of the row (or the view's member) that names it; `id`: the view's own record. */
    things: string[];
    /** The entity's member that names an entry, if it has a text. */
    name?: string;
    /** The command that puts a row or an entry on the plan, and the one that takes it off. */
    put?: string;
    takeOff?: string;
    /** The commands' input that names the entity. */
    entry?: string;
}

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
    /** The row carries it, the default list doesn't show it (D-91): said in the manifest only, to nobody's protection. */
    hidden?: true,
    /** What the place in the column `place` is on, and its sheet there: read from the place, so that a list is filtered by them. */
    spot?: { place: string, part: 'of' | 'sheet' },
    /** A column copied from the row of the list `list` of the aggregate the field `reference` refers to ([From], D-34). */
    copy?: { reference: string, member: string, list?: string },
    /** A rollup over the rows of `list` whose column `by` holds this row's id ([Count] / [Collect] / [Max] / [Min], N-23, D-50, D-59). */
    rollup?: RollupIR
}

/**
 * `count Invoices by rental where state == Open as openInvoices`: the number of rows of `list` whose column `by` holds this
 * row's id (where `where` holds); `collect Invoices.id by rental as invoices`: the distinct values of its column `member`;
 * `max Invoices.amount by rental as largest` / `min …`: its highest / lowest value, absent when no row has one (D-59).
 * `whereColumn` (set by the checks) is the Bool column of `list`'s row that Tarol-Net filters by: the condition's own column
 * when it names one, else a computed column the generator adds to that row.
 */
export interface RollupIR {
    kind: 'count' | 'collect' | 'max' | 'min';
    list: string;
    by: string;
    member?: string;
    where?: ExprIR;
    whereColumn?: string;
    /**
     * `max Needs.protection by space within parent [where state == Active]` (D-63, Tarol-Net's `Within`): the column of this list's
     * own row holding the row it lies inside; the max or min also reads the rows referencing every row below, to any depth.
     */
    within?: string;
    /** The condition a row below must meet to be entered (Tarol-Net's `WithinWhere`), over this list's own columns. */
    withinWhere?: ExprIR;
    /** The Bool column of this list's row for `withinWhere` (set by the checks): its own column, or a computed one. */
    withinWhereColumn?: string;
    /**
     * `by spaceType on type` (D-64, Tarol-Net's `On`): the column of this list's own row that `by` holds, instead of the row's id.
     */
    on?: string;
    /** `and sites on site` (D-64, Tarol-Net's `AndReference`): a second column of the other list that must hold `andOn` too. */
    andBy?: string;
    /** The column of this list's own row `andBy` must hold (Tarol-Net's `AndOn`). */
    andOn?: string;
    labels: Labels;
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

/**
 * How a stored payload of version `from` reads as the next version; of `event`, an older name of the event (D-92). An older name's
 * newest block reads as version 1 of the event that has it, and goes on through that event's own blocks.
 */
export interface UpcastIR { event?: string, from: number, code: boolean, steps: UpcastStepIR[] }
export type UpcastStepIR =
    | { kind: 'set', field: string, value: LiteralIR }
    | { kind: 'empty', field: string }
    | { kind: 'rename', from: string, to: string }
    /** field <- event.from: the payload as stored, before any step. */
    | { kind: 'copy', field: string, from: string }
    /** field <- High: a member of the field's enum, stored as its name. */
    | { kind: 'member', field: string, member: string };

/** The field a step writes. */
export const upcastTarget = (st: UpcastStepIR): string => st.kind === 'rename' ? st.to : st.field;

/** The block a payload goes on to after `u`; undefined after the one that reads as the event of today. */
export function nextUpcast(ev: EventIR, u: UpcastIR): UpcastIR | undefined {
    const own = (from: number) => ev.version > from ? ev.upcasts.find(x => x.event === undefined && x.from === from) : undefined;
    return u.event === undefined ? own(u.from + 1) : ev.upcasts.find(x => x.event === u.event && x.from === u.from + 1) ?? own(1);
}

/** The event and version a block reads its payload as. */
export function upcastInto(ev: EventIR, u: UpcastIR): { event: string, version: number } {
    if (u.event === undefined) return { event: ev.name, version: u.from + 1 };
    return ev.upcasts.some(x => x.event === u.event && x.from === u.from + 1) ? { event: u.event, version: u.from + 1 } : { event: ev.name, version: 1 };
}

/** The event's fields that hold in the end what `u` writes to `name`, after the later blocks' renames and copies; none when code stands between. */
export function upcastFields(ev: EventIR, u: UpcastIR, name: string): FieldIR[] {
    const next = nextUpcast(ev, u);
    if (!next) return ev.fields.filter(f => f.name === name);
    if (next.code) return [];
    const kept = !next.steps.some(st => upcastTarget(st) === name || (st.kind === 'rename' && st.from === name));
    const moved = next.steps.flatMap(st => (st.kind === 'copy' || st.kind === 'rename') && st.from === name ? [upcastTarget(st)] : []);
    return [...(kept ? [name] : []), ...moved].flatMap(x => upcastFields(ev, next, x));
}

/**
 * The stored event a name means: one of today's, or an older name that an event of the same owner reads (`old`, D-92).
 * `Facet.Defined`, `Rental.Damage.Reported`.
 */
export function storedEvent(c: ContextIR, aggregate: string, event: string, entity?: string):
    { aggregate: AggregateIR, entity?: EntityIR, event: EventIR, old?: string } | { error: string } {
    const found = testEvent(c, aggregate, event, entity);
    if (!('error' in found)) return found;
    const a = c.aggregates.find(x => x.name === aggregate), e = a?.entities.find(x => x.name === entity);
    const reads = (entity ? e?.events : a?.events)?.find(x => x.upcasts.some(u => u.event === event));
    return a && reads ? { aggregate: a, ...(e ? { entity: e } : {}), event: reads, old: event } : found;
}

/** The calls inside an expression, itself included. */
export function callsIn(e: ExprIR): Extract<ExprIR, { kind: 'call' }>[] {
    switch (e.kind) {
        case 'call': return [e, ...e.args.flatMap(callsIn)];
        case 'lambda': return callsIn(e.body);
        case 'binary': return [...callsIn(e.left), ...callsIn(e.right)];
        case 'not': return callsIn(e.operand);
        case 'if': return [...callsIn(e.condition), ...callsIn(e.then), ...callsIn(e.else)];
        case 'across': return callsIn(e.where);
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
    /** The text columns `?q=` searches by part of a text (`search name, key`, D-94); empty: the list has no search. */
    search: string[];
    forCaller?: string;
    /** The list a reference picker of a form searches for the aggregate (`picker`), when the aggregate has several. */
    picker: boolean;
    labels: Labels;
    docs: string[];
}

export interface GrantIR {
    action: 'execute' | 'read';
    targets: { kind: 'command' | 'aggregate' | 'view' | 'list' | 'operation', name: string }[];
    condition?: ExprIR;
    /** The error a failed condition answers; Auth.Forbidden without one. */
    error?: ErrorRef;
}

export interface RoleIR { name: string, claim: string, labels: Labels, grants: GrantIR[], docs: string[] }

/** person <name>: <Role>, … (D-83): somebody of the tests. `roles`: the roles' names (`Context.Role` in another context); `claims`: what the principal holds. */
export interface PersonIR { name: string, roles: string[], claims: string[], docs: string[] }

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
    /**
     * A start page's figures: the backend's count of a list's rows with fixed filter values (`where`, as a tab's), and with
     * `by` per value of one of its filters (Tarol-Net's facets). `key` is the kebab-case of `name` (`figure.<Screen>.<key>`).
     */
    figures: { key: string, name: string, list: string, where: { field: string, literal?: LiteralIR, name?: string }[], by?: string, labels: Labels }[];
    /**
     * `group`: the navigation group's name; `labels`: its heading's texts (`nav.<group>`), on one of its screens at least.
     * `under`: the screen whose page it is a tab of; `group` is then that screen's.
     */
    navigation: { hidden: boolean, group?: string, labels?: Labels, under?: string };
    /** `implemented in code`: the app writes the page; what it `shows` only says who may open it. */
    code?: true;
    /** The navigation entry's icon (`icon "server"`): a kebab-case name the app maps to a picture. */
    icon?: string;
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
    /** `user` is a declared person: the claims of their roles, which the step's access is decided with. Absent: it runs unchecked. */
    claims?: string[];
    time?: string;
    bind?: string;
}

export type TestStepIR =
    | ({ kind: 'given' | 'when' } & TestRunIR)
    /** then emits <Event> { … } [-> name]: `bind` names the aggregate a reaction's event is of, for the steps after it (D-86). */
    | { kind: 'emits', event: string, entity?: string, values: TestValueIR[], bind?: string }
    | { kind: 'error', error?: ErrorRef, code?: string }
    | { kind: 'state', state: string, target?: string }
    | { kind: 'ok' }
    | { kind: 'nothing' }
    /** then reactions: runs the due reactions until none is due (D-66); every one must succeed. */
    | { kind: 'reactions' }
    /** later <duration>: moves the clock on, then runs the due reactions as `then reactions` does (D-66). */
    | { kind: 'later', ms: number, text: string }
    /** then waits <Command>: the reaction is due and has not run (D-84). */
    | { kind: 'waits', command: string }
    /** then runs <Command>: its due rows run and nothing else; each must succeed (D-84). */
    | { kind: 'runs', command: string }
    /** then [no] finding <code> [on <binding>] [at <time>]: evaluated at `time`, or the time of the last step. */
    | { kind: 'finding', code: string, no: boolean, target?: string, time?: string }
    /** when upcast <Aggregate>[.<Entity>].<Event> from <n> { … }: a payload as version n stored it (literals), read through the upcasters. */
    | { kind: 'upcast', aggregate: string, entity?: string, event: string, from: number, values: TestValueIR[] }
    /** then reads { … }: the fields of the event the upcast before it read. */
    | { kind: 'reads', values: TestValueIR[] }
    /**
     * then list <List> [row [<binding>]] [where <column> <op> <value> and …] ({ … } | count <n>): the list projected from the test's
     * store, searched by its filters; one row's columns, or the number of rows.
     */
    | { kind: 'list', list: string, row: boolean, target?: string, conditions: ListConditionIR[], values: TestValueIR[], count?: number };

/** A condition of a list step: a column compared with a literal, an enum member or a bound aggregate. */
export interface ListConditionIR { column: string, op: '==' | '>=' | '<=' | '>' | '<', literal?: LiteralIR, binding?: string }

/** Whether the lines after step `i`, up to the next command, expect an error: a creation that is refused has no id to name. */
export const refusedStep = (steps: TestStepIR[], i: number): boolean => {
    for (const s of steps.slice(i + 1)) {
        if (s.kind === 'given' || s.kind === 'when') return false;
        if (s.kind === 'error') return true;
    }
    return false;
};

/** A test; with `from` (D-87) its first `from.steps` steps are those of that test, in full. */
export interface TestIR { name: string, from?: { test: string, steps: number }, steps: TestStepIR[], docs: string[], /** Where the model declares it. */ source?: SourceIR }

export interface SettingIR { name: string, type: TypeIR, default?: LiteralIR, docs: string[] }

export interface ContextIR {
    name: string;
    namespace: string;
    tenancy: 'perTenant' | 'global';
    /** The project is hand-written; the model owns only what it declares. */
    partial: boolean;
    routePrefix?: string;
    /** `seed` (D-62): a generated seed loader and the JSON schema of its file; its docs head the loader. */
    seed?: { docs: string[] };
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
    operations: OperationIR[];
    views: ViewIR[];
    lists: ListIR[];
    roles: RoleIR[];
    /** The people this context declares; a test of any context may name them (`by rita`). */
    people: PersonIR[];
    /** The tenant's working calendars (N-45): each is the perTenant aggregate `aggregate`, written by its expansion. */
    calendars: CalendarIR[];
    rules: RuleIR[];
    screens: ScreenIR[];
    /** `navigation order "A", "B"`: the order of the navigation groups across the model; one context of the model says it. */
    navigationOrder?: string[];
    tests: TestIR[];
    findings: FindingIR[];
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
    /** For one implemented in code: the owner column its row needs, as `plan.owner`; set by the checks. */
    owner?: string;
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
    /** `column bound value`: a reverse question (`not any(Invoices where rental == r)`) as a range of a rollup column of the row (D-50). */
    counts: { column: string, bound: 'AtLeast' | 'AtMost' | 'Above' | 'Below', value: number }[];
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

// ---- routes ----

/** RentalInvoice → rental-invoice. */
export const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
export const plural = (s: string) => /(ss|x|ch|sh)$/.test(s) ? s + 'es' : /s$/.test(s) ? s : /[^aeiou]y$/.test(s) ? s.slice(0, -1) + 'ies' : s + 's';
const lowerFirst = (s: string) => s[0]!.toLowerCase() + s.slice(1);

/** The HTTP entry of a command, view, list or operation: the route it says, else the default below the context's `routePrefix`. */
export const routeOf = {
    command(c: ContextIR, cmd: CommandIR): string {
        if (cmd.route) return `${cmd.route.verb} ${cmd.route.path}`;
        const base = `${c.routePrefix ?? ''}/${kebab(plural(cmd.aggregate))}`;
        if (cmd.kind === 'create') return `POST ${base}`;
        if (c.aggregates.find(a => a.name === cmd.aggregate)?.perTenant || cmd.key) return `POST ${base}/${kebab(cmd.name)}`;
        return `POST ${base}/{${lowerFirst(cmd.aggregate)}}/${kebab(cmd.name)}`;
    },
    view(c: ContextIR, v: ViewIR): string {
        if (v.route) return `${v.route.verb} ${v.route.path}`;
        const base = `${c.routePrefix ?? ''}/${kebab(plural(v.aggregate))}`;
        const tail = c.views.find(x => x.aggregate === v.aggregate) === v ? '' : `/${kebab(v.name)}`;
        return c.aggregates.find(a => a.name === v.aggregate)?.perTenant ? `GET ${base}${tail}` : `GET ${base}/{${lowerFirst(v.aggregate)}}${tail}`;
    },
    list(c: ContextIR, l: ListIR): string {
        return l.route ? `${l.route.verb} ${l.route.path}` : `GET ${c.routePrefix ?? ''}/${kebab(l.name)}`;
    },
    operation(c: ContextIR, o: OperationIR): string {
        return o.route ? `${o.route.verb} ${o.route.path}` : `POST ${c.routePrefix ?? ''}/${kebab(o.name)}`;
    }
};

// ---- access ----

/** A role's grants to read an aggregate's rows, with or without a condition (`can read A`, not `can read <View>`). */
export const readsOf = (r: RoleIR, aggregate: string) =>
    r.grants.filter(g => g.action === 'read' && g.targets.some(t => t.kind === 'aggregate' && t.name === aggregate));

/** Whether a role reads an aggregate, and only where a condition holds: its views of it then show those rows and no others. */
export function readsOnlyWhere(r: RoleIR, aggregate: string): boolean {
    const reads = readsOf(r, aggregate);
    return reads.length > 0 && reads.every(g => g.condition);
}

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

/**
 * Whether a read condition allows every row a `forCaller` list shows: the rows whose column holds the caller. True for
 * `f == currentUser`, for `any(f, x => x == currentUser)` over a list column, for an `or` with such a side, and for an `and`
 * with such a side whose other side is such or `f != null` (D-65's `assignee != null and assignee == currentUser`).
 */
export function callerRowsOnly(condition: ExprIR, column: string): boolean {
    const isPath = (x: ExprIR, head: string) => x.kind === 'path' && x.head === head && x.segments.length === 0;
    const own = (x: ExprIR): boolean => {
        if (x.kind === 'binary' && x.op === '==') return (isPath(x.left, column) && isPath(x.right, 'currentUser')) || (isPath(x.right, column) && isPath(x.left, 'currentUser'));
        if (x.kind === 'call' && x.fn === 'any' && x.args.length === 2 && isPath(x.args[0]!, column) && x.args[1]!.kind === 'lambda') {
            const { param, body } = x.args[1]!;
            return body.kind === 'binary' && body.op === '==' && [body.left, body.right].some(y => isPath(y, param)) && [body.left, body.right].some(y => isPath(y, 'currentUser'));
        }
        if (x.kind === 'binary' && x.op === 'or') return own(x.left) || own(x.right);
        if (x.kind === 'binary' && x.op === 'and') return (own(x.left) && implied(x.right)) || (implied(x.left) && own(x.right));
        return false;
    };
    const implied = (x: ExprIR): boolean => own(x) || (x.kind === 'binary' && x.op === '!=' && isPath(x.left, column) && x.right.kind === 'literal' && x.right.literal.kind === 'null');
    return own(condition);
}

/** The context that declares a type that stands in `c`: what its name means there, as two contexts may use one name. */
export const declaredIn = (t: TypeIR, c: ContextIR, contexts: ContextIR[]): ContextIR =>
    (t.kind === 'value' || t.kind === 'enum' || t.kind === 'record') && t.context !== undefined ? contexts.find(x => x.name === t.context) ?? c : c;

/**
 * What a member that is always there starts with, where that isn't its type's own start (no text, 0, false, an enum's first
 * member, an empty list): the model's `= value`, or a record with such members (`Area { open = true }`). tarol.lock.json records it.
 */
export function startText(f: { type: TypeIR, initial?: FieldIR['initial'] }, c: ContextIR, contexts: ContextIR[], within: RecordIR[] = []): string | undefined {
    const t = f.type, start = f.initial, owner = declaredIn(t, c, contexts);
    if (start && start.kind !== 'null') {
        const text = start.kind === 'name' ? start.name : exprText({ kind: 'literal', literal: start });
        if (t.optional) return text;
        switch (start.kind) {
            case 'name': return owner.enums.find(e => t.kind === 'enum' && e.name === t.name)?.members[0]?.name === start.name ? undefined : text;
            case 'bool': return start.value ? text : undefined;
            case 'int': case 'decimal': return Number(start.value) === 0 ? undefined : text;
            case 'string': return start.value === '' ? undefined : text;
            case 'duration': return start.ms === 0 ? undefined : text;
            default: return text;
        }
    }
    if (t.optional || t.kind !== 'record') return undefined;
    const record = owner.records.find(r => r.name === t.name);
    if (record && within.includes(record)) return undefined;
    const members = record?.fields.flatMap(m => {
        const text = startText(m, owner, contexts, [...within, record]);
        // a record inside that starts as its type says adds nothing
        return text === undefined || (m.type.kind === 'record' && !m.initial && text === m.type.name) ? [] : [`${m.name} = ${text}`];
    }) ?? [];
    return members.length > 0 ? `${t.name} { ${members.join(', ')} }` : t.name;
}

export const isOptional = (t: TypeIR) => t.optional;
export const required = <T extends TypeIR>(t: T): T => ({ ...t, optional: false });
export const typeText = (t: TypeIR): string => {
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' || t.kind === 'enum' ? t.name
        : t.kind === 'id' ? t.aggregate : t.kind === 'record' ? t.name : `List<${typeText(t.element)}>`;
    return base + (t.optional ? '?' : '');
};
export const sameType = (a: TypeIR, b: TypeIR) => typeText(required(a)) === typeText(required(b));

/** A plan of sheets (Tarol.Plans). */
export const isPlan = (t: TypeIR) => t.kind === 'builtin' && t.name === 'PlanSheets';
/** Where something is on a plan (Tarol.Plans). */
export const isPlace = (t: TypeIR) => t.kind === 'builtin' && t.name === 'PlaceOnPlan';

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
 * An event a test's `then emits` reads after `then reactions` or `later` (D-66): the reactions may have changed any aggregate,
 * so the event is found by its name in every aggregate (`Escalated`), or named with its aggregate (`Ticket.Escalated`) when
 * two have it.
 */
export function drainedEvent(c: ContextIR, event: string, qualifier?: string):
    { aggregate: AggregateIR, entity?: EntityIR, event: EventIR } | { error: string } {
    if (qualifier && c.aggregates.some(a => a.name === qualifier)) return testEvent(c, qualifier, event);
    const found = c.aggregates.flatMap(a => qualifier
        ? a.entities.filter(e => e.name === qualifier).flatMap(e => e.events.filter(x => x.name === event).map(x => ({ aggregate: a, entity: e as EntityIR | undefined, event: x })))
        : a.events.filter(x => x.name === event).map(x => ({ aggregate: a, entity: undefined as EntityIR | undefined, event: x })));
    if (found.length === 1) return found[0]!;
    if (found.length === 0) return { error: `${qualifier ? qualifier + '.' : ''}${event} is no event of ${c.name}` };
    return { error: `${event}: ${found.map(x => x.aggregate.name).join(' and ')} have an event ${event}; name it with its aggregate (${found[0]!.aggregate.name}.${event})` };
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
    if (column?.rollup) {
        const r = column.rollup;
        if (r.kind === 'count') return { type: { kind: 'builtin', name: 'Int', optional: false }, pii: false, derived: false };
        const from = c.lists.find(x => x.name === r.list);
        const key = `${list.name}.${name}`;
        if (!from || seen.has(key) || !r.member) return undefined;
        if (r.kind === 'max' || r.kind === 'min') {
            // the other list's column, absent when no row has a value (D-59); the checks keep it to an orderable scalar
            const t = r.member === 'id' ? undefined : columnType(c, from, r.member, new Set([...seen, key]))?.type;
            return t && { type: { ...t, optional: true }, pii: false, derived: false };
        }
        const element = rollupElement(c, from, r.member, new Set([...seen, key]));
        return element && { type: { kind: 'list', element, optional: false }, pii: false, derived: false };
    }
    if (column?.copy) {
        const key = `${list.name}.${name}`;
        const from = c.lists.find(x => x.name === column.copy!.list);
        if (seen.has(key) || !from) return undefined;
        return columnType(c, from, column.copy.member, new Set([...seen, key]));
    }
    if (column?.spot) return { type: { kind: 'builtin', name: 'Guid', optional: true }, pii: false, derived: true };
    if (name === 'state') return { type: { kind: 'enum', name: `${a.name}State`, optional: false }, pii: false, derived: false };
    const f = a.fields.find(x => x.name === name);
    if (f) return { type: f.type, pii: f.pii, derived: false };
    const x = a.derived.find(y => y.name === name);
    return x && { type: x.type, pii: false, derived: true };
}

/**
 * The aggregate behind the rows of `list` as a rollup's condition reads them (D-59): its fields, derived members and state, and
 * the list's copied columns as fields of their type (the row holds them as members, kept in step by Tarol-Net's [From]).
 */
export function rowAggregate(c: ContextIR, list: ListIR): AggregateIR | undefined {
    const a = c.aggregates.find(x => x.name === list.aggregate);
    if (!a) return undefined;
    const copies = list.columns.filter(x => x.copy && !a.fields.some(f => f.name === x.name) && !a.derived.some(d => d.name === x.name)).flatMap(x => {
        const t = columnType(c, list, x.name);
        return t ? [{ name: x.name, type: t.type, pii: t.pii, constraints: [], labels: {}, docs: [] } as FieldIR] : [];
    });
    return copies.length === 0 ? a : { ...a, fields: [...a.fields, ...copies] };
}

/**
 * The aggregates whose state a list's row holds through a copied column (`rental.state as rentalState`, D-59): a rollup's
 * condition over that row compares the copy with their states by name (`rentalState != Returned`).
 */
export function copiedStateOwners(c: ContextIR, row: AggregateIR): string[] {
    const enums = new Set(row.fields.flatMap(f => f.type.kind === 'enum' ? [f.type.name] : []));
    return c.aggregates.filter(x => x.name !== row.name && x.states.length > 0 && enums.has(`${x.name}State`)).map(x => x.name);
}

/**
 * The member of an event that names the one item of a list the event is about (D-93), as Tarol-Net's change log needs it
 * ([AuditItem]); `removes`: the event does nothing but take that item out ([AuditRemoved]). A list of records has a key when its
 * events find items by one member of the record, and by no other: `update` or `remove … where x => x.key == event.key`, also beside
 * other conditions. An `add` that fills this member from the event names the new item. Undefined for an event about none, several or two
 * items, for one that deletes its entity, and for personal data (the log keeps an item as plain text). A list has no key when an event about one of its items sets a field
 * of the object too: the log compares every value of a marked event with the item's last one, which would be wrong for that field.
 */
export function auditItem(c: ContextIR, a: AggregateIR, ev: EventIR): { member: string, removes: boolean } | undefined {
    const owner = ev.entity ? a.entities.find(e => e.name === ev.entity) : a;
    if (!owner || ev.role === 'deletes') return undefined;
    const memberOf = (x: ExprIR, head: string) => x.kind === 'path' && x.head === head && x.segments.length === 1 ? x.segments[0] : undefined;
    /** The members of the record a condition compares with one of the event's, each with that one. */
    const compared = (e: ExprIR, param: string): { key: string, member: string }[] => {
        if (e.kind !== 'binary') return [];
        if (e.op === 'and') return [...compared(e.left, param), ...compared(e.right, param)];
        const key = memberOf(e.left, param) ?? memberOf(e.right, param), member = memberOf(e.left, 'event') ?? memberOf(e.right, 'event');
        return e.op === '==' && key !== undefined && member !== undefined ? [{ key, member }] : [];
    };
    /** The members of an event that name an item of the list by its key. */
    const naming = (x: EventIR, list: string, key: string): string[] => x.statements.flatMap(st => {
        if (st.kind === 'apply' || st.collection !== list) return [];
        if (st.kind !== 'add') return compared(st.where, st.param).map(m => m.member);
        return st.forEach ? [] : st.mappings.flatMap(m => m.field === key ? memberOf(m.value, 'event') ?? [] : []);
    });
    const setsState = (x: EventIR) => x.fields.some(f => owner.fields.some(s => s.name === f.name))
        || x.statements.some(st => st.kind === 'apply' && memberOf(st.value, 'event') !== undefined);
    const personal = (list: string, key: string) => {
        const t = owner.fields.find(f => f.name === list)?.type;
        const element = t?.kind === 'list' && t.element.kind === 'record' ? t.element.name : undefined;
        return c.records.find(r => r.name === element)?.fields.some(f => f.name === key && f.pii) ?? false;
    };
    const keyOf = (list: string) => {
        const keys = new Set(owner.events.flatMap(x => x.statements.flatMap(st => (st.kind === 'update' || st.kind === 'remove') && st.collection === list ? compared(st.where, st.param).map(m => m.key) : [])));
        const [key] = keys;
        return keys.size !== 1 || personal(list, key!) || owner.events.some(x => setsState(x) && naming(x, list, key!).length > 0) ? undefined : key;
    };
    const lists = new Set(ev.statements.flatMap(st => st.kind === 'apply' ? [] : [st.collection]));
    const named = new Set([...lists].flatMap(list => { const key = keyOf(list); return key === undefined ? [] : naming(ev, list, key); }));
    const [member] = named;
    const field = ev.fields.find(f => f.name === member);
    if (named.size !== 1 || !field || field.pii) return undefined;
    const [only] = ev.statements;
    return { member: field.name, removes: ev.statements.length === 1 && only!.kind === 'remove' && only.where.kind === 'binary' && only.where.op === '==' && ev.fields.length === 1 && !ev.to };
}

/** Whether a type has an order a max or min keeps (D-59): an enum, a whole number, a decimal, a date or point in time, a text. */
export function orderable(t: TypeIR): boolean {
    if (t.kind === 'enum') return true;
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' ? t.base : undefined;
    return base === 'Int' || base === 'Long' || base === 'Decimal' || base === 'Date' || base === 'DateTime' || base === 'String' || base === 'Text';
}

/**
 * The conditions the rollups of other rows (lists' and findings', D-50) and guards' counts (D-58) filter the rows of the list `list` by, each a computed
 * Bool column of its row: `column` (the rollup's `whereColumn`) = `where`. A condition that is a Bool column itself is none.
 * In the model's order: the lists, then the findings.
 */
export function rollupWheres(c: ContextIR, list: string): { column: string, where: ExprIR, of: string, within?: true }[] {
    const rollups = [
        ...c.lists.flatMap(l => l.columns.map(x => ({ x, of: `${l.name}.${x.name}` }))),
        ...c.findings.flatMap(f => (f.plan?.columns ?? []).map(x => ({ x, of: `the finding ${f.code}` }))),
        ...c.commands.flatMap(cmd => cmd.count ? [{ x: { rollup: cmd.count.rollup } as { rollup?: RollupIR }, of: `the guard ${cmd.name}.${cmd.count.guard}` }] : [])
    ].flatMap(({ x, of }) => x.rollup ? [{ r: x.rollup, of }] : []);
    const plain = (e: ExprIR, column: string) => e.kind === 'path' && e.segments.length === 0 && e.head === column;
    // a hierarchy's condition (D-63) is a column of the list's own row
    const within = c.lists.filter(l => l.name === list).flatMap(l => l.columns.flatMap(x => x.rollup?.withinWhere && x.rollup.withinWhereColumn
        && !plain(x.rollup.withinWhere, x.rollup.withinWhereColumn) ? [{ column: x.rollup.withinWhereColumn, where: x.rollup.withinWhere, of: `${l.name}.${x.name}`, within: true as const }] : []));
    return [...rollups.filter(({ r }) => r.list === list && r.where && r.whereColumn && !plain(r.where, r.whereColumn))
        .map(({ r, of }) => ({ column: r.whereColumn!, where: r.where!, of })), ...within];
}

/**
 * What a collect gathers of a row of `from` (D-50): its id (`id`, a reference to its aggregate), or one value of its column
 * `member` (the element of a list column; a value that may be absent is left out, so the element is required).
 */
export function rollupElement(c: ContextIR, from: ListIR, member: string, seen: Set<string> = new Set()): TypeIR | undefined {
    if (member === 'id') return { kind: 'id', aggregate: from.aggregate, context: c.name, optional: false };
    const t = columnType(c, from, member, seen)?.type;
    if (!t) return undefined;
    return { ...(t.kind === 'list' ? t.element : t), optional: false };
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

/**
 * The column that labels a picker list's options (S-19): the title of the aggregate's first titled view when the list has it
 * as a column and it is a text or a reference to one aggregate (then `labelRef` names that aggregate, whose picker names it);
 * else the list's first text column; else none.
 */
export function pickerName(c: ContextIR, l: ListIR): { label: string, labelRef?: string } | undefined {
    const title = c.views.find(v => v.aggregate === l.aggregate && v.title !== undefined)?.title;
    const column = title === undefined ? undefined : l.columns.find(x => x.name === title && !x.copy && !x.rollup);
    const t = column && columnType(c, l, column.name)?.type;
    if (t && isText(t)) return { label: column.name };
    if (t?.kind === 'id') return { label: column!.name, labelRef: t.aggregate };
    const text = l.columns.find(col => { const x = columnType(c, l, col.name)?.type; return !!x && isText(x); })?.name;
    return text === undefined ? undefined : { label: text };
}

/** The column that labels a picker list's options: see pickerName. */
export function pickerLabel(c: ContextIR, l: ListIR): string | undefined {
    return pickerName(c, l)?.label;
}

/** Whether a command has an HTTP entry (a form can run it): not internal, not run by a reaction or a schedule only. */
export function hasEndpoint(cmd: CommandIR): boolean {
    return !!cmd.route || (!cmd.reactsTo && !cmd.schedule && !cmd.internal);
}

/** The aggregate a reference input points to (`Id<X>`, `X?`, `List<Id<X>>`), or none. */
export function referenceOf(t: TypeIR): string | undefined {
    return t.kind === 'id' ? t.aggregate : t.kind === 'list' && t.element.kind === 'id' ? t.element.aggregate : undefined;
}
