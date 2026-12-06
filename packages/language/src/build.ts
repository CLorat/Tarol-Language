// From parsed files to the IR (ir.ts), with the checks a generator relies on. A diagnostic names its file and line.
import { AstUtils, type AstNode, type LangiumDocument } from 'langium';
import * as ast from './language/generated/ast.js';
import type * as ir from './ir.js';
import { columnType, freeNames, hasEndpoint, listColumn, pickerLabel, pickerOf, referenceOf, required, sameType, testEvent, typeText } from './ir.js';
import { typeOf, type Scope } from './typing.js';

export interface Diagnostic { severity: 'error' | 'warning', message: string, file: string, line: number }

export class Diagnostics {
    readonly items: Diagnostic[] = [];
    constructor(private readonly fileOf: (node: AstNode) => string) {}
    error(node: AstNode, message: string) { this.add('error', node, message); }
    warning(node: AstNode, message: string) { this.add('warning', node, message); }
    private add(severity: Diagnostic['severity'], node: AstNode, message: string) {
        this.items.push({ severity, message, file: this.fileOf(node), line: (node.$cstNode?.range.start.line ?? 0) + 1 });
    }
    get errors() { return this.items.filter(d => d.severity === 'error'); }
}

const labels = (l: ast.Labels | undefined): ir.Labels => Object.fromEntries((l?.texts ?? []).map(t => [t.lang, unquote(t.text)]));
const unquote = (s: string) => (s.startsWith('"') ? JSON.parse(s) as string : s);
const docs = (d: string[] | undefined) => (d ?? []).map(x => x.replace(/^\/\/\/ ?/, ''));

export function durationMs(text: string): number {
    const m = /^(\d+) ?(ms|s|min|h|d)$/.exec(text);
    if (!m) throw new Error(`bad duration ${text}`);
    const n = Number(m[1]);
    return n * { ms: 1, s: 1000, min: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'ms'];
}

export function literal(l: ast.Literal): ir.LiteralIR {
    const v = l.$cstNode?.text ?? String(l.value);
    if (v === 'true' || v === 'false') return { kind: 'bool', value: v === 'true' };
    if (v === 'null') return { kind: 'null' };
    if (v.startsWith('"')) return { kind: 'string', value: unquote(v) };
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return { kind: 'date', value: v };
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return { kind: 'datetime', value: v };
    if (/^\d+ ?(ms|s|min|h|d)$/.test(v)) return { kind: 'duration', value: v, ms: durationMs(v) };
    if (v.includes('.')) return { kind: 'decimal', value: v };
    return { kind: 'int', value: v };
}

export function expression(e: ast.Expression): ir.ExprIR {
    if (ast.isBinaryExpression(e)) return { kind: 'binary', op: e.op as never, left: expression(e.left), right: expression(e.right) };
    if (ast.isNotExpression(e)) return { kind: 'not', operand: expression(e.operand) };
    if (ast.isCall(e)) return { kind: 'call', fn: e.function, args: e.args.map(expression) };
    if (ast.isInExpression(e)) return { kind: 'stateIn', states: e.states };
    if (ast.isPathExpression(e)) {
        const [head, ...segments] = e.path.split('.');
        return { kind: 'path', head: head!, segments };
    }
    if (ast.isLiteralExpression(e)) return { kind: 'literal', literal: literal(e.literal) };
    if (ast.isLambda(e)) return { kind: 'lambda', param: e.param, body: expression(e.body) };
    if (ast.isIfExpression(e)) return { kind: 'if', condition: expression(e.condition), then: expression(e.then), else: expression(e.else) };
    throw new Error(`unknown expression ${(e as AstNode).$type}`);
}

const constraint = (c: ast.Constraint): ir.ConstraintIR => {
    if (ast.isLengthConstraint(c)) return { kind: 'length', min: c.min === undefined ? undefined : Number(c.min), max: Number(c.max) };
    if (ast.isRangeConstraint(c)) return { kind: 'range', min: c.min, max: c.max };
    if (ast.isMinConstraint(c)) return { kind: 'min', value: c.value };
    if (ast.isMaxConstraint(c)) return { kind: 'max', value: c.value };
    if (ast.isScaleConstraint(c)) return { kind: 'scale', digits: Number(c.digits) };
    if (ast.isCountConstraint(c)) return { kind: 'count', min: Number(c.min), max: Number(c.max) };
    if (ast.isPatternConstraint(c)) return { kind: 'pattern', pattern: unquote(c.pattern) };
    return { kind: (c as ast.KeywordConstraint).keyword } as ir.ConstraintIR;
};

const contextOf = (node: AstNode) => AstUtils.getContainerOfType(node, ast.isFile)!.context;

function type(t: ast.TypeRef, d: Diagnostics): ir.TypeIR {
    const optional = t.optional;
    if (t.list) return { kind: 'list', element: type(t.element!, d), optional };
    if (t.builtin) return { kind: 'builtin', name: t.builtin as ir.Builtin, optional };
    const target = t.ref?.ref;
    if (!target) {
        d.error(t, `unknown type ${t.ref?.$refText}`);
        return { kind: 'builtin', name: 'String', optional };
    }
    if (ast.isValueDecl(target)) return { kind: 'value', name: target.name, base: target.base as ir.Builtin, optional };
    if (ast.isRecordDecl(target)) return { kind: 'record', name: target.name, optional };
    if (ast.isEnumDecl(target)) return { kind: 'enum', name: target.name, optional };
    if (ast.isAggregateDecl(target)) return { kind: 'id', aggregate: target.name, context: contextOf(target), optional };
    d.error(t, `${target.name} is an entity: refer to it through its aggregate`);
    return { kind: 'builtin', name: 'Guid', optional };
}

function field(f: ast.Field, d: Diagnostics): ir.FieldIR {
    const t = type(f.type, d);
    if (f.pii && !t.optional) d.error(f, `personal data must be optional (${f.name}: ${typeText(t)}?): an erased subject reads as null`);
    return {
        name: f.name, type: t, pii: f.pii, piiSubject: f.subject, extern: f.extern || undefined, constraints: f.constraints.map(constraint), labels: labels(f.labels), docs: docs(f.docs),
        initial: f.initial ? literal(f.initial) : f.initialName ? { kind: 'name', name: f.initialName } : undefined
    };
}

function route(r: ast.RouteDecl | undefined): ir.RouteIR | undefined {
    return r ? { verb: r.verb as ir.RouteIR['verb'], path: unquote(r.path) } : undefined;
}

function errorRef(ref: { ref?: ast.ErrorDecl, $refText: string }, node: AstNode, d: Diagnostics): ir.ErrorRef {
    const e = ref.ref;
    if (!e) {
        d.error(node, `unknown error ${ref.$refText}`);
        return { context: contextOf(node), name: ref.$refText };
    }
    const aggregate = AstUtils.getContainerOfType(e.$container, ast.isAggregateDecl);
    return { context: contextOf(e), aggregate: aggregate?.name, name: e.name };
}

function event(e: ast.EventDecl, entity: string | undefined, d: Diagnostics): ir.EventIR {
    return {
        name: e.name, entity, role: e.role as ir.EventIR['role'], version: e.version === undefined ? 1 : Number(e.version),
        fields: e.fields.map(f => field(f, d)), to: e.to, docs: docs(e.docs),
        applies: e.statements.filter(ast.isApply).map(a => ({ field: a.field, value: expression(a.value) })),
        statements: e.statements.map((x): ir.EventStatementIR => {
            if (ast.isApply(x)) return { kind: 'apply', field: x.field, value: expression(x.value) };
            if (ast.isAddItem(x)) return { kind: 'add', collection: x.collection, mappings: x.mappings.map(m => ({ field: m.field, value: expression(m.value) })) };
            if (ast.isUpdateItems(x)) return {
                kind: 'update', collection: x.collection, param: x.where.param, where: expression(x.where.body), mappings: x.mappings.map(m => ({ field: m.field, value: expression(m.value) })),
                adds: x.adds.map(a => ({ collection: a.collection, mappings: a.mappings.map(m => ({ field: m.field, value: expression(m.value) })) }))
            };
            const r = x as ast.RemoveItems;
            return { kind: 'remove', collection: r.collection, param: r.where.param, where: expression(r.where.body) };
        }),
        upcasts: e.upcasts.map(u => ({
            from: Number(u.version),
            steps: u.steps.map(st => ast.isUpcastSet(st) ? { kind: 'set' as const, field: st.field, value: literal(st.value) } : { kind: 'rename' as const, from: (st as ast.UpcastRename).from, to: (st as ast.UpcastRename).to })
        }))
    };
}

function derived(x: ast.DerivedDecl, d: Diagnostics): ir.DerivedIR {
    return { name: x.name, type: type(x.type, d), value: expression(x.value), hidden: x.hidden, docs: docs(x.docs) };
}

function invariant(i: ast.InvariantDecl, d: Diagnostics): ir.InvariantIR {
    return { name: i.name, condition: expression(i.condition), error: errorRef(i.error, i, d), docs: docs(i.docs) };
}

function aggregate(a: ast.AggregateDecl, d: Diagnostics): ir.AggregateIR {
    const states = a.members.filter(ast.isStatesDecl).flatMap(s => s.states)
        .map(s => ({ name: s.name, initial: s.initial, labels: labels(s.labels) }));
    if (states.length > 0 && !states.some(s => s.initial)) states[0]!.initial = true;
    const retention = a.members.find(ast.isRetentionDecl);
    let retentionDays: number | undefined;
    if (retention) {
        const ms = durationMs(retention.duration);
        if (ms % 86_400_000 !== 0) d.error(retention, 'retention is whole days (3650 d)');
        retentionDays = Math.round(ms / 86_400_000);
    }
    return {
        name: a.name, perTenant: a.perTenant, retentionDays,
        key: a.members.filter(ast.isKeyDecl).flatMap(k => k.fields),
        unique: a.members.filter(ast.isUniqueDecl).map(u => ({
            fields: u.fields, ignoreCase: u.ignoreCase, error: errorRef(u.error, u, d), released: u.released, docs: docs(u.docs)
        })),
        frozen: (() => {
            const f = a.members.filter(ast.isFrozenDecl);
            if (f.length > 1) d.error(f[1]!, `${a.name}: one frozen declaration (frozen in A, B raises E)`);
            return f[0] ? { states: f[0].states, error: errorRef(f[0].error, f[0], d), docs: docs(f[0].docs) } : undefined;
        })(),
        extern: a.extern,
        partial: a.partial,
        keyParams: a.members.filter(ast.isKeyDecl).flatMap(k => k.params).map(p => ({ name: p.name, type: type(p.type, d) })),
        behaviours: a.members.filter(ast.isBehaviourDecl).map(b => ({ name: b.name, params: b.params.map(p => ({ name: p.name, type: type(p.type, d) })) })),
        fields: a.members.filter(ast.isField).map(f => field(f, d)),
        states,
        entities: a.members.filter(ast.isEntityDecl).map(e => ({
            name: e.name, collection: e.collection,
            fields: e.members.filter(ast.isField).map(f => field(f, d)),
            events: e.members.filter(ast.isEventDecl).map(x => event(x, e.name, d)),
            invariants: e.members.filter(ast.isInvariantDecl).map(i => invariant(i, d)),
            derived: e.members.filter(ast.isDerivedDecl).map(x => derived(x, d)),
            docs: docs(e.docs)
        })),
        events: a.members.filter(ast.isEventDecl).map(x => event(x, undefined, d)),
        invariants: a.members.filter(ast.isInvariantDecl).map(i => invariant(i, d)),
        derived: a.members.filter(ast.isDerivedDecl).map(x => derived(x, d)),
        docs: docs(a.docs)
    };
}

/** The declarations of a partial aggregate (one may come from tarol import -p) are one aggregate, like C#'s partial classes. */
function mergePartials(decls: ast.AggregateDecl[], d: Diagnostics): ir.AggregateIR[] {
    const out: ir.AggregateIR[] = [];
    for (const decl of decls) {
        const a = aggregate(decl, d);
        const first = out.find(x => x.name === a.name);
        if (!first) { out.push(a); continue; }
        if (!first.partial || !a.partial) { out.push(a); continue; }       // the duplicate check reports it
        first.perTenant ||= a.perTenant;
        first.retentionDays ??= a.retentionDays;
        first.key.push(...a.key);
        first.unique.push(...a.unique);
        first.keyParams.push(...a.keyParams);
        first.behaviours.push(...a.behaviours);
        first.fields.push(...a.fields);
        first.states.push(...a.states);
        first.entities.push(...a.entities);
        first.events.push(...a.events);
        first.invariants.push(...a.invariants);
        first.derived.push(...a.derived);
        first.docs = first.docs.length > 0 ? first.docs : a.docs;
    }
    return out;
}

function error(e: ast.ErrorDecl): ir.ErrorIR {
    const aggregate = AstUtils.getContainerOfType(e.$container, ast.isAggregateDecl);
    const owner = aggregate?.name ?? contextOf(e);
    return {
        name: e.name, aggregate: aggregate?.name, code: e.code ? unquote(e.code) : `${owner}.${e.name}`,
        kind: e.kind as ir.ErrorKind, labels: labels(e.labels), docs: docs(e.docs)
    };
}

function command(c: ast.CommandDecl, d: Diagnostics): ir.CommandIR {
    const transitions = c.members.find(ast.isTransitionsDecl);
    const reacts = c.members.find(ast.isReactsToDecl);
    const schedule = c.members.find(ast.isScheduleDecl);
    return {
        name: c.name, aggregate: c.aggregate.ref?.name ?? c.aggregate.$refText,
        kind: c.creates ? 'create' : c.orStart ? 'orStart' : 'change', inCode: c.code, internal: c.internal, unfreezes: c.unfreezes,
        inputs: c.members.filter(ast.isField).map(f => field(f, d)),
        route: route(c.members.find(ast.isRouteDecl)),
        reads: c.members.filter(ast.isReadDecl).map(r => ({
            aggregate: r.aggregate.ref?.name ?? r.aggregate.$refText,
            context: r.aggregate.ref ? contextOf(r.aggregate.ref) : contextOf(r),
            at: expression({ $type: 'PathExpression', path: r.path } as ast.PathExpression), optional: r.optional
        })),
        key: c.key.length > 0 ? c.key.map(expression) : undefined,
        implements: c.members.filter(ast.isImplementsDecl).flatMap(x => x.names),
        loads: (() => { const l = c.members.find(ast.isLoadsDecl); return l ? { name: l.name, type: type(l.type, d), function: unquote(l.function) } : undefined; })(),
        does: (() => { const x = c.members.find(ast.isDoesDecl); return x ? { behaviour: x.behaviour, args: x.args.map(expression) } : undefined; })(),
        transitions: transitions ? { from: transitions.from, to: transitions.to } : undefined,
        skips: c.members.filter(ast.isSkipDecl).map(x => expression(x.condition)),
        guards: c.members.filter(ast.isGuardDecl).map(g => ({
            name: g.name, condition: g.condition ? expression(g.condition) : undefined, inCode: g.code,
            error: errorRef(g.error, g, d), docs: docs(g.docs), field: g.field
        })),
        emits: c.members.filter(ast.isEmitDecl).map(e => {
            const [first, second] = e.event.split('.');
            return {
                event: second ?? first!, entity: second ? first : undefined,
                at: e.at ? expression({ $type: 'PathExpression', path: e.at } as ast.PathExpression) : undefined,
                mappings: e.mappings.map(m => ({ field: m.field, value: expression(m.value) }))
            };
        }),
        reactsTo: reacts ? {
            aggregate: reacts.event.split('.').slice(-2)[0]!, event: reacts.event.split('.').at(-1)!, due: reacts.due,
            mappings: reacts.mappings.map(m => ({ field: m.field, value: expression(m.value) }))
        } : undefined,
        schedule: schedule ? { cron: unquote(schedule.cron), zone: schedule.zone ? unquote(schedule.zone) : undefined, perTenant: schedule.perTenant } : undefined,
        labels: labels(c.members.find(ast.isLabelDecl)?.labels),
        docs: docs(c.docs)
    };
}

function rule(r: ast.RuleDecl, d: Diagnostics): ir.RuleIR {
    return {
        name: r.name, params: r.params.map(p => ({ name: p.name, type: type(p.type, d) })), returns: type(r.returns, d),
        formula: r.formula ? expression(r.formula) : undefined, inCode: r.code,
        examples: r.examples.map(e => ({ args: e.args.map(literal), result: literal(e.result) })), docs: docs(r.docs)
    };
}

function testValues(input: ast.TestInput | undefined) {
    return (input?.values ?? []).map(v => ({
        field: v.field, literal: v.literal ? literal(v.literal) : undefined, binding: v.binding,
        items: v.list ? v.items.map(i => ({ literal: i.literal ? literal(i.literal) : undefined, binding: i.binding })) : undefined
    }));
}

function testStep(s: ast.TestStep, d: Diagnostics): ir.TestStepIR {
    if (ast.isGivenStep(s) || ast.isWhenStep(s)) {
        return {
            kind: ast.isGivenStep(s) ? 'given' : 'when', command: s.command.ref?.name ?? s.command.$refText, values: testValues(s.input),
            target: s.target, user: s.user, time: s.time, bind: s.bind
        };
    }
    if (ast.isThenEmits(s)) {
        const [first, second] = s.event.split('.');
        return { kind: 'emits', event: second ?? first!, entity: second ? first : undefined, values: testValues(s.input) };
    }
    if (ast.isThenError(s)) return { kind: 'error', error: s.error ? errorRef(s.error, s, d) : undefined, code: s.code ? unquote(s.code) : undefined };
    if (ast.isThenNothing(s)) return { kind: 'nothing' };
    if (ast.isThenState(s)) return { kind: 'state', state: s.state, target: s.target };
    return { kind: 'ok' };
}

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/** Builds the IR of every context in the files and checks what the generators rely on. */
export function buildModel(documents: LangiumDocument[], d: Diagnostics): ir.ModelIR {
    const files = documents.map(doc => doc.parseResult.value).filter(ast.isFile);
    const byContext = new Map<string, ast.File[]>();
    for (const f of files) byContext.set(f.context, [...(byContext.get(f.context) ?? []), f]);
    const contexts: ir.ContextIR[] = [];
    for (const [name, group] of [...byContext].sort(([a], [b]) => a.localeCompare(b))) {
        const bodies = group.filter(f => f.body);
        if (bodies.length > 1) d.error(bodies[1]!, `context ${name} has a second context block; keep one`);
        const body = bodies[0]?.body?.statements ?? [];
        const decls = group.flatMap(f => f.declarations);
        const of = <T extends ast.Declaration>(is: (n: unknown) => n is T) => decls.filter(is);
        const aggregates = of(ast.isAggregateDecl);
        const context: ir.ContextIR = {
            name,
            namespace: body.filter(ast.isNamespaceStmt).map(n => unquote(n.value))[0] ?? name,
            tenancy: (body.find(ast.isTenancyStmt)?.mode as ir.ContextIR['tenancy']) ?? 'perTenant',
            partial: body.some(ast.isPartialStmt),
            routePrefix: body.filter(ast.isRoutePrefixStmt).map(n => unquote(n.value))[0],
            docs: docs(bodies[0]?.docs),
            terms: body.filter(ast.isTermDecl).map(t => ({ name: t.name, text: unquote(t.text) })),
            settings: body.filter(ast.isSettingDecl).map(s => ({ name: s.name, type: type(s.type, d), default: s.default ? literal(s.default) : undefined, docs: docs(s.docs) })),
            values: of(ast.isValueDecl).map(v => ({ name: v.name, base: v.base as ir.Builtin, constraints: v.constraints.map(constraint), labels: labels(v.labels), docs: docs(v.docs), extern: v.extern })),
            records: of(ast.isRecordDecl).map(r => ({
                name: r.name, fields: r.fields.map(f => field(f, d)), docs: docs(r.docs), extern: r.extern,
                derived: r.derived.map(x => derived(x, d)),
                checks: r.checks.map(k => ({ condition: expression(k.condition), error: errorRef(k.error, k, d), field: k.field, docs: docs(k.docs) }))
            })),
            constants: of(ast.isConstantDecl).map(k => ({ name: k.name, type: type(k.type, d), csharp: unquote(k.csharp), docs: docs(k.docs) })),
            uses: body.filter(ast.isUsesStmt).map(u => unquote(u.value)),
            enums: of(ast.isEnumDecl).map(e => ({ name: e.name, members: e.members.map(m => ({ name: m.name, labels: labels(m.labels) })), docs: docs(e.docs), extern: e.extern })),
            aggregates: mergePartials(aggregates, d),
            errors: [...of(ast.isErrorDecl), ...aggregates.flatMap(a => a.members.filter(ast.isErrorDecl))].map(error),
            commands: of(ast.isCommandDecl).map(c => command(c, d)),
            views: of(ast.isViewDecl).map(v => {
                const shows = v.members.find(ast.isShowsDecl);
                const agg = v.aggregate.ref;
                const all = agg ? [...agg.members.filter(ast.isField).map(f => f.name),
                    ...(agg.members.some(ast.isStatesDecl) ? ['state'] : []),
                    ...agg.members.filter(ast.isEntityDecl).map(e => e.collection)] : [];
                return {
                    name: v.name, aggregate: agg?.name ?? v.aggregate.$refText, restricted: v.restricted,
                    route: route(v.members.find(ast.isRouteDecl)),
                    fields: !shows || shows.all ? all : shows.fields,
                    labels: labels(v.members.find(ast.isLabelDecl)?.labels), docs: docs(v.docs)
                };
            }),
            lists: of(ast.isListDecl).map(l => ({
                name: l.name, aggregate: l.aggregate.ref?.name ?? l.aggregate.$refText,
                version: l.version === undefined ? 1 : Number(l.version),
                route: route(l.members.find(ast.isRouteDecl)),
                columns: l.members.filter(ast.isColumnsDecl).flatMap(c => c.columns)
                    .map(c => ({
                        name: c.member ? c.alias ?? c.name + c.member[0]!.toUpperCase() + c.member.slice(1) : c.name,
                        sort: c.sort, descending: c.descending, defaultSort: c.default,
                        ...(c.member ? { copy: { reference: c.name, member: c.member, ...(c.list ? { list: c.list.$refText } : {}) } } : {})
                    })),
                filters: l.members.filter(ast.isFilterDecl).flatMap(f => f.fields),
                forCaller: l.members.find(ast.isForCallerDecl)?.field,
                picker: l.members.some(ast.isPickerDecl),
                labels: labels(l.members.find(ast.isLabelDecl)?.labels), docs: docs(l.docs)
            })),
            roles: of(ast.isRoleDecl).map(r => ({
                name: r.name, claim: r.claim ? unquote(r.claim) : kebab(r.name), labels: labels(r.labels), docs: docs(r.docs),
                grants: r.grants.map(g => ({
                    action: g.action as 'execute' | 'read',
                    targets: g.targets.map(t => {
                        const n = t.ref;
                        const kind = ast.isCommandDecl(n) ? 'command' : ast.isAggregateDecl(n) ? 'aggregate'
                            : ast.isViewDecl(n) ? 'view' : ast.isListDecl(n) ? 'list' : undefined;
                        if (!kind) d.error(g, `unknown grant target ${t.$refText}`);
                        return { kind: kind ?? 'command', name: n?.name ?? t.$refText };
                    }),
                    condition: g.condition ? expression(g.condition) : undefined,
                    error: g.error ? errorRef(g.error, g, d) : undefined
                }))
            })),
            rules: of(ast.isRuleDecl).map(r => rule(r, d)),
            screens: of(ast.isScreenDecl).map(s => ({
                name: s.name,
                route: s.members.filter(ast.isScreenRoute).map(r => unquote(r.path))[0] ?? `/${kebab(s.name.replace(/Screen$/, ''))}`,
                title: labels(s.members.find(ast.isScreenTitle)?.labels),
                shows: s.members.filter(ast.isScreenShows).flatMap(x => x.reads).map(r => ({
                    kind: ast.isViewDecl(r.ref) ? 'view' as const : 'list' as const, name: r.ref?.name ?? r.$refText
                })),
                actions: s.members.filter(ast.isScreenActions).flatMap(x => x.commands).map(c => c.ref?.name ?? c.$refText),
                navigation: {
                    hidden: s.members.filter(ast.isScreenNavigation).some(n => n.hidden),
                    group: s.members.filter(ast.isScreenNavigation).map(n => n.group).filter(g => g).map(g => unquote(g!))[0]
                },
                docs: docs(s.docs)
            })),
            tests: of(ast.isTestDecl).map(t => ({ name: t.name, docs: docs(t.docs), steps: t.steps.map(s => testStep(s, d)) }))
        };
        contexts.push(context);
        check(context, group, d);
    }
    return { contexts };
}

// ---- checks ----

function check(c: ir.ContextIR, files: ast.File[], d: Diagnostics) {
    const node = <T extends AstNode>(is: (n: unknown) => n is T, name: string): AstNode =>
        files.flatMap(f => AstUtils.streamAllContents(f).filter(is).toArray()).find(n => (n as { name?: string }).name === name) ?? files[0]!;
    const names = new Map<string, string>();
    for (const [kind, list] of [['value', c.values], ['enum', c.enums], ['aggregate', c.aggregates], ['command', c.commands],
        ['view', c.views], ['list', c.lists], ['role', c.roles], ['screen', c.screens]] as const) {
        for (const x of list as { name: string }[]) {
            if (names.has(x.name)) d.error(files[0]!, `${c.name}.${x.name} is declared twice (${names.get(x.name)} and ${kind})`);
            names.set(x.name, kind);
        }
    }
    // A type of the context's namespace (or nested in an aggregate) named like a namespace the generated C# names in full
    // (System.Text.Json…, Tarol.Changes…, the context's own namespace in its tests) hides that namespace there, and the
    // generated code no longer compiles. Extern types are left alone: their C# exists, and so does their name.
    const roots = [...new Set(['System', 'Tarol', c.namespace.split('.')[0]!])];
    const types: [string, string, AstNode][] = [
        ...c.values.filter(x => !x.extern).map(x => ['value', x.name, node(ast.isValueDecl, x.name)] as [string, string, AstNode]),
        ...c.enums.filter(x => !x.extern).map(x => ['enum', x.name, node(ast.isEnumDecl, x.name)] as [string, string, AstNode]),
        ...c.records.filter(x => !x.extern).map(x => ['record', x.name, node(ast.isRecordDecl, x.name)] as [string, string, AstNode]),
        ...c.aggregates.filter(x => !x.extern).flatMap(a => [
            ['aggregate', a.name, node(ast.isAggregateDecl, a.name)] as [string, string, AstNode],
            ...a.entities.map(x => [`entity of ${a.name}`, x.name, node(ast.isAggregateDecl, a.name)] as [string, string, AstNode]),
            ...[...a.events, ...a.entities.flatMap(x => x.events)].map(x => [`event of ${a.name}`, x.name, node(ast.isAggregateDecl, a.name)] as [string, string, AstNode]),
        ]),
        ...c.commands.map(x => ['command', x.name, node(ast.isCommandDecl, x.name)] as [string, string, AstNode]),
        ...c.views.map(x => ['view', x.name, node(ast.isViewDecl, x.name)] as [string, string, AstNode]),
        ...c.lists.map(x => ['list', x.name, node(ast.isListDecl, x.name)] as [string, string, AstNode]),
    ];
    for (const [kind, name, at] of types) {
        if (roots.includes(name)) d.error(at, `${c.name}.${name}: ${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind} named ${name} hides the namespace ${name} that the generated C# uses; rename it to say what it is (${name === 'System' ? 'SoftwareSystem' : c.name + name}, for example)`);
    }
    const agg = (name: string) => c.aggregates.find(a => a.name === name);
    for (const a of c.aggregates) {
        const at = node(ast.isAggregateDecl, a.name);
        for (const e of [...a.events, ...a.entities.flatMap(x => x.events)]) {
            const target = e.entity ? a.entities.find(x => x.name === e.entity)!.fields : a.fields;
            for (const f of e.fields) {
                const s = target.find(x => x.name === f.name);
                if (s && !sameType(s.type, f.type)) d.error(at, `${a.name}.${e.name}.${f.name} is ${typeText(f.type)} but the state field is ${typeText(s.type)}`);
                if (s && s.pii !== f.pii) d.error(at, `${a.name}.${e.name}.${f.name}: mark it pii as the state field ${s.name} is (or neither)`);
            }
            const targetFields = e.entity ? a.entities.find(x => x.name === e.entity)!.fields : a.fields;
            const evScope: Scope = { context: c, aggregate: a, entity: e.entity ? a.entities.find(x => x.name === e.entity) : undefined, inputs: [], creating: false, event: e };
            const valueOk = (where: string, value: ir.ExprIR, target: ir.FieldIR, scope: Scope) => {
                const t = typeOf(value, scope);
                if ('error' in t) d.error(at, `${a.name}.${e.name}: ${where}: ${t.error}`);
                else if (!assignable(t.type, target.type)) d.error(at, `${a.name}.${e.name}: ${where} is ${typeText(target.type)}, the value is ${typeText(t.type)}`);
            };
            for (const st of e.statements) {
                if (st.kind === 'apply') {
                    const target = targetFields.find(x => x.name === st.field);
                    if (!target) { d.error(at, `${a.name}.${e.name}: apply ${st.field}: no such state field`); continue; }
                    valueOk(`apply ${st.field}`, st.value, target, evScope);
                    continue;
                }
                const list = targetFields.find(x => x.name === st.collection);
                const element = list?.type.kind === 'list' ? list.type.element : undefined;
                const record = element?.kind === 'record' ? c.records.find(r => r.name === element.name) : undefined;
                if (!record || !element) { d.error(at, `${a.name}.${e.name}: ${st.kind} ${st.collection}: no list of records in the state`); continue; }
                const inner: Scope = st.kind === 'add' ? evScope : { ...evScope, params: [{ name: st.param, type: element }] };
                if (st.kind !== 'add') {
                    const w = typeOf(st.where, inner);
                    if ('error' in w) d.error(at, `${a.name}.${e.name}: ${st.kind} ${st.collection} where: ${w.error}`);
                    else if (w.type.kind !== 'builtin' || w.type.name !== 'Bool') d.error(at, `${a.name}.${e.name}: ${st.kind} ${st.collection} where needs a condition`);
                }
                if (st.kind === 'remove') continue;
                for (const m of st.mappings) {
                    const f = record.fields.find(x => x.name === m.field);
                    if (!f) { d.error(at, `${a.name}.${e.name}: ${record.name} has no field ${m.field}`); continue; }
                    valueOk(`${st.collection}.${m.field}`, m.value, f, inner);
                }
                if (st.kind === 'add') for (const f of record.fields) {
                    if (!f.type.optional && f.type.kind !== 'list' && !st.mappings.some(m => m.field === f.name)) d.error(at, `${a.name}.${e.name}: add ${st.collection} gives ${f.name} no value`);
                }
                if (st.kind === 'update') for (const x of st.adds) {
                    const sub = record.fields.find(f => f.name === x.collection);
                    const subElement = sub?.type.kind === 'list' ? sub.type.element : undefined;
                    const subRecord = subElement?.kind === 'record' ? c.records.find(r => r.name === subElement.name) : undefined;
                    if (!subRecord) { d.error(at, `${a.name}.${e.name}: add ${x.collection}: ${record.name} has no list of records ${x.collection}`); continue; }
                    if (st.mappings.some(m => m.field === x.collection)) d.error(at, `${a.name}.${e.name}: ${st.collection}.${x.collection} is set and added to`);
                    for (const m of x.mappings) {
                        const f = subRecord.fields.find(y => y.name === m.field);
                        if (!f) { d.error(at, `${a.name}.${e.name}: ${subRecord.name} has no field ${m.field}`); continue; }
                        valueOk(`${st.collection}.${x.collection}.${m.field}`, m.value, f, inner);
                    }
                    for (const f of subRecord.fields) {
                        if (!f.type.optional && f.type.kind !== 'list' && !x.mappings.some(m => m.field === f.name)) d.error(at, `${a.name}.${e.name}: add ${x.collection} gives ${f.name} no value`);
                    }
                }
            }
            for (const u of e.upcasts) {
                if (u.from !== e.version - 1) d.error(at, `${a.name}.${e.name}: version ${e.version} upcasts from ${e.version - 1}, not ${u.from}`);
                for (const st of u.steps) {
                    const name = st.kind === 'set' ? st.field : st.to;
                    if (!e.fields.some(f => f.name === name)) d.error(at, `${a.name}.${e.name}: upcast ${name}: no field of the event`);
                }
            }
            if (e.version > 1 && !e.upcasts.some(u => u.from === e.version - 1)) d.error(at, `${a.name}.${e.name} is version ${e.version}: say how version ${e.version - 1} reads (upcast from ${e.version - 1} { … })`);
            if (e.to && !a.states.some(s => s.name === e.to)) d.error(at, `${a.name}.${e.name} moves to ${e.to}, which is no state of ${a.name}`);
            if (e.to && e.entity) d.error(at, `${a.name}.${e.entity}.${e.name}: only the aggregate's own events move its state`);
        }
        for (const ent of a.entities) {
            if (!ent.events.some(e => e.role === 'creates')) d.error(at, `entity ${ent.name} needs an event that creates it (event Added creates { … })`);
        }
        for (const k of a.key) if (!a.fields.some(f => f.name === k)) d.error(at, `key ${k} is no field of ${a.name}`);
        if (!a.partial) for (const f of a.fields.filter(x => x.extern)) d.error(at, `${a.name}.${f.name}: extern marks a hand-written field of a partial aggregate (partial aggregate ${a.name})`);
        if (a.partial) {
            if (a.states.length > 0 || a.entities.length > 0 || a.invariants.length > 0) d.error(at, `partial aggregate ${a.name}: states, entities and invariants stay in its hand-written part`);
            if (a.key.length > 0) d.error(at, `partial aggregate ${a.name}: name its key's parameters, key (child: Guid, day: Date)`);
        }
        const subjects = (owner: string, fields: ir.FieldIR[]) => {
            for (const f of fields.filter(x => x.piiSubject)) {
                const s = fields.find(x => x.name === f.piiSubject);
                if (!f.pii) d.error(at, `${owner}.${f.name}: of ${f.piiSubject} needs pii`);
                else if (!s) d.error(at, `${owner}.${f.name}: pii of ${f.piiSubject}: no field ${f.piiSubject} beside it`);
            }
        };
        subjects(a.name, a.fields);
        if (a.frozen) {
            for (const st of a.frozen.states)
                if (!a.states.some(x => x.name === st)) d.error(at, `${a.name}: frozen in ${st}, which is no state of ${a.name}`);
            if (a.extern || a.partial) d.error(at, `${a.name}: frozen needs a generated aggregate; ${a.name} is ${a.extern ? 'extern' : 'partial'} (check the state in its behaviour)`);
            const fe = c.errors.find(e => e.name === a.frozen!.error.name && e.aggregate === a.frozen!.error.aggregate);
            if (fe && fe.kind !== 'conflict') d.error(at, `${a.name}: frozen raises ${fe.name} (${fe.kind}); a frozen stream is a conflict (error ${fe.name} conflict)`);
        }
        for (const e of [...a.events, ...a.entities.flatMap(x => x.events)]) subjects(`${a.name}.${e.name}`, e.fields);
    }
    for (const cmd of c.commands) {
        const at = node(ast.isCommandDecl, cmd.name);
        const a = agg(cmd.aggregate);
        if (!a) { d.error(at, `${cmd.name}: unknown aggregate ${cmd.aggregate}`); continue; }
        if (cmd.kind === 'orStart' && !a.perTenant && !cmd.key) d.error(at, `${cmd.name}: orStart needs a perTenant aggregate or a key (on ${a.name} key (…) orStart)`);
        if (cmd.unfreezes && !a.frozen) d.error(at, `${cmd.name} unfreezes, but ${a.name} is frozen in no state (frozen in S raises E)`);
        else if (cmd.unfreezes && cmd.kind === 'create') d.error(at, `${cmd.name} creates ${a.name}; a new stream is in no frozen state, drop unfreezes`);
        if (a.frozen && !cmd.unfreezes && cmd.kind !== 'create') {
            const from = cmd.transitions?.from.filter(st => a.frozen!.states.includes(st)) ?? [];
            if (from.length > 0) d.error(at, `${cmd.name} transitions from ${from.join(', ')}, where ${a.name} is frozen; say that it may: command ${cmd.name} on ${a.name} unfreezes`);
            if (cmd.inCode) d.error(at, `${cmd.name} is implemented in code on ${a.name}, which is frozen in ${a.frozen.states.join(', ')}; write unfreezes and check the state in your code`);
        }
        const scope0: Scope = { context: c, aggregate: a, inputs: cmd.inputs, creating: true, reads: cmd.reads, loads: cmd.loads };
        for (const r of cmd.reads) {
            // an optional input is read as [Read] Option<Id<X>>: none reads nothing, an id must exist (Tarol-Net N-21)
            const t = typeOf(r.at, scope0);
            if (!('error' in t) && t.type.optional) r.maybe = true;
            const same = cmd.reads.filter(x => x.aggregate === r.aggregate);
            if (same.length > 1 && same[0] === r && new RegExp(`"head":"${r.aggregate}"`).test(JSON.stringify([cmd.guards, cmd.emits, cmd.does])))
                d.error(at, `${cmd.name} reads ${same.length} ${r.aggregate}s; ${r.aggregate}.<field> can't say which (read them only to check they exist)`);
        }
        if (cmd.key) {
            const params = a.extern || a.partial ? a.keyParams : a.key.map(k => ({ name: k, type: a.fields.find(f => f.name === k)?.type ?? { kind: 'builtin', name: 'Guid', optional: false } as ir.TypeIR }));
            if (params.length === 0) d.error(at, `${cmd.name}: ${a.name} has no key (key child, day)`);
            else if (params.length !== cmd.key.length) d.error(at, `${cmd.name}: ${a.name}'s key takes ${params.length} values`);
            else cmd.key.forEach((k, i) => {
                const t = typeOf(k, scope0);
                if ('error' in t) d.error(at, `${cmd.name}: key: ${t.error}`);
                else if (!passable(t.type, params[i]!.type)) d.error(at, `${cmd.name}: key ${params[i]!.name} is ${typeText(params[i]!.type)}, the value is ${typeText(t.type)}`);
            });
            if (cmd.kind === 'create') d.error(at, `${cmd.name}: a creating command has no key target; use on ${a.name} key (…) orStart`);
            if (cmd.kind === 'orStart' && !a.extern && !a.partial && !a.events.some(e => e.name === 'Started' && params.every(p => e.fields.some(f => f.name === p.name))))
                d.error(at, `${cmd.name}: starting ${a.name} by its key needs an event Started with the key fields (${params.map(p => p.name).join(', ')})`);
        }
        if ((a.extern || a.partial) && !cmd.does && !cmd.inCode) { d.error(at, `${cmd.name}: ${a.name} is ${a.extern ? 'extern' : 'partial'}; call its behaviour (does Method(…))`); continue; }
        if (cmd.does) {
            const b = a.behaviours.find(x => x.name === cmd.does!.behaviour);
            if (!a.extern && !a.partial) d.error(at, `${cmd.name}: does calls the behaviour of an extern or partial aggregate; ${a.name} is generated (emits …)`);
            else if (!b) d.error(at, `${cmd.name}: ${a.name} has no behaviour ${cmd.does.behaviour}`);
            else if (b.params.length !== cmd.does.args.length) d.error(at, `${cmd.name}: ${b.name} takes ${b.params.length} values, not ${cmd.does.args.length}`);
            else cmd.does.args.forEach((x, i) => {
                const t = typeOf(x, { ...scope0, creating: false });
                if ('error' in t) d.error(at, `${cmd.name}: ${b.name}: ${t.error}`);
                else if (!passable(t.type, b.params[i]!.type)) d.error(at, `${cmd.name}: ${b.name}'s ${b.params[i]!.name} is ${typeText(b.params[i]!.type)}, the value is ${typeText(t.type)}`);
            });
            continue;
        }
        if (cmd.inCode) continue;
        if (cmd.emits.length === 0) d.error(at, `${cmd.name} emits no event: say what changed, or write the behaviour in code (implemented in code)`);
        if (cmd.transitions) {
            for (const s of [...cmd.transitions.from, cmd.transitions.to]) {
                if (!a.states.some(x => x.name === s)) d.error(at, `${cmd.name}: ${s} is no state of ${a.name}`);
            }
            const moving = cmd.emits.filter(e => !e.entity).map(e => a.events.find(x => x.name === e.event)?.to).filter(x => x);
            if (!moving.includes(cmd.transitions.to)) d.error(at, `${cmd.name} transitions to ${cmd.transitions.to}, but none of its events moves there`);
        }
        if (cmd.kind === 'create') {
            const first = cmd.emits[0];
            if (!first || first.entity) d.error(at, `${cmd.name} creates ${a.name}: its first event must be one of ${a.name}'s own events`);
        }
        const scope: Scope = { context: c, aggregate: a, inputs: cmd.inputs, creating: cmd.kind === 'create' };
        // a guard may read the fields of an aggregate the command reads: the behaviour then receives it (D-25, D-28)
        const guardScope: Scope = { ...scope, reads: cmd.reads };
        for (const g of cmd.guards) {
            if (g.condition) {
                const t = typeOf(g.condition, guardScope);
                if ('error' in t) d.error(at, `${cmd.name}.${g.name}: ${t.error}`);
                else if (t.type.kind !== 'builtin' || t.type.name !== 'Bool') d.error(at, `${cmd.name}.${g.name} is ${typeText(t.type)}, not a condition`);
            }
            if (!c.errors.some(e => e.name === g.error.name && e.aggregate === g.error.aggregate) && g.error.context === c.name) d.error(at, `${cmd.name}.${g.name}: unknown error ${g.error.name}`);
        }
        for (const sk of cmd.skips) {
            const t = typeOf(sk, scope);
            if ('error' in t) d.error(at, `${cmd.name}: skip when: ${t.error}`);
            else if (t.type.kind !== 'builtin' || t.type.name !== 'Bool') d.error(at, `${cmd.name}: skip when needs a condition`);
        }
        for (const e of cmd.emits) {
            const entity = e.entity ? a.entities.find(x => x.name === e.entity) : undefined;
            if (e.entity && !entity) { d.error(at, `${cmd.name}: ${a.name} has no entity ${e.entity}`); continue; }
            const ev = (entity?.events ?? a.events).find(x => x.name === e.event);
            if (!ev) { d.error(at, `${cmd.name} emits ${e.entity ? e.entity + '.' : ''}${e.event}, which ${entity?.name ?? a.name} doesn't declare`); continue; }
            if (entity && ev.role !== 'creates' && !e.at) d.error(at, `${cmd.name} emits ${entity.name}.${ev.name} on an existing ${entity.name}: say which one (at input.${lowerFirst(entity.name)})`);
            for (const f of ev.fields) {
                const m = e.mappings.find(x => x.field === f.name);
                if (!m) { if (!f.type.optional) d.error(at, `${cmd.name}: ${ev.name}.${f.name} has no value (${f.name} <- …)`); continue; }
                const t = typeOf(m.value, scope);
                if ('error' in t) { d.error(at, `${cmd.name}: ${ev.name}.${f.name}: ${t.error}`); continue; }
                if (!assignable(t.type, f.type)) d.error(at, `${cmd.name}: ${ev.name}.${f.name} is ${typeText(f.type)}, the value is ${typeText(t.type)}`);
            }
            for (const m of e.mappings) if (!ev.fields.some(f => f.name === m.field)) d.error(at, `${cmd.name}: ${ev.name} has no field ${m.field}`);
        }
        if (cmd.reactsTo) {
            const source = agg(cmd.reactsTo.aggregate);
            const ev = source?.events.find(e => e.name === cmd.reactsTo!.event);
            if (!ev) d.error(at, `${cmd.name} reacts to ${cmd.reactsTo.aggregate}.${cmd.reactsTo.event}, which isn't declared`);
            for (const i of cmd.inputs) {
                if (!cmd.reactsTo.mappings.some(m => m.field === i.name) && !i.type.optional) d.error(at, `${cmd.name}: the reaction gives ${i.name} no value`);
            }
        }
    }
    // Tarol-Net refuses to start a host with an entry no role grants (VA-3): say it here, with the model's words.
    const granted = (name: string, aggregate?: string) => c.roles.some(r => r.grants.some(g => g.targets.some(t =>
        t.name === name || (aggregate !== undefined && t.kind === 'aggregate' && t.name === aggregate && g.action === 'read'))));
    for (const cmd of c.partial ? [] : c.commands) {
        const entry = !cmd.internal && !cmd.reactsTo && !cmd.schedule;
        if (entry && !granted(cmd.name)) d.error(node(ast.isCommandDecl, cmd.name), `${cmd.name} has an HTTP entry but no role may run it: grant it (can execute ${cmd.name}) or make it internal (run by jobs, reactions, sagas)`);
    }
    for (const r of c.partial ? [] : [...c.views, ...c.lists]) {
        if (!granted(r.name, r.aggregate)) d.error(node((n): n is AstNode => ast.isViewDecl(n) || ast.isListDecl(n), r.name), `${r.name}: no role may read it (can read ${r.aggregate}, or can read ${r.name})`);
    }
    // derived members and record checks
    const errorOf = (r: ir.ErrorRef) => c.errors.find(e => e.name === r.name && e.aggregate === r.aggregate);
    const derivedChecks = (owner: string, list: ir.DerivedIR[], scope: Scope) => {
        for (const x of list) {
            const t = typeOf(x.value, scope);
            if ('error' in t) d.error(files[0]!, `${owner}.${x.name}: ${t.error}`);
            else if (!assignable(t.type, x.type)) d.error(files[0]!, `${owner}.${x.name} is ${typeText(x.type)}, the value is ${typeText(t.type)}`);
        }
    };
    for (const r of c.records) {
        derivedChecks(r.name, r.derived, { context: c, inputs: [], creating: false, record: r });
        for (const k of r.checks) {
            const t = typeOf(k.condition, { context: c, inputs: [], creating: false, record: r });
            if ('error' in t) d.error(files[0]!, `${r.name}: check: ${t.error}`);
            else if (t.type.kind !== 'builtin' || t.type.name !== 'Bool') d.error(files[0]!, `${r.name}: check needs a condition`);
            if (!r.fields.some(f => f.name === k.field)) d.error(files[0]!, `${r.name}: check … at ${k.field}: no such field`);
            const e = errorOf(k.error);
            if (e && e.kind !== 'invalid') d.error(files[0]!, `${r.name}: a check raises an invalid error (error ${e.name} invalid), not ${e.kind}`);
        }
    }
    for (const a of c.aggregates) {
        derivedChecks(a.name, a.derived, { context: c, aggregate: a, inputs: [], creating: false });
        for (const u of a.unique) {
            const at = node(ast.isAggregateDecl, a.name);
            const key = `${a.name}: unique ${u.fields.length > 1 ? `(${u.fields.join(', ')})` : u.fields[0]}`;
            if (a.extern || a.partial) d.error(at, `${key}: ${a.name} is ${a.extern ? 'extern' : 'partial'}; declare [Unique] on the hand-written class`);
            for (const name of u.fields) {
                const f = a.fields.find(x => x.name === name);
                if (!f) d.error(at, `${key}: no field ${name}`);
                else if (f.type.kind === 'list') d.error(at, `${key}: ${name} is a list; a key is made of single values`);
                else if (f.pii) d.error(at, `${key}: ${name} is personal data; a key is stored in clear`);
                else if (f.type.optional) d.error(at, `${key}: ${name} is optional; a key's fields are required`);
            }
            if (new Set(u.fields).size < u.fields.length) d.error(at, `${key}: a field twice`);
            const e = errorOf(u.error);
            if (e && e.kind !== 'conflict') d.error(at, `${key} raises ${e.name} (${e.kind}); a taken key is a conflict (error ${e.name} conflict)`);
            if (e && e.aggregate !== a.name) d.error(at, `${key} raises ${e.name}; declare the error in ${a.name}`);
            for (const s of u.released) {
                if (!a.states.some(x => x.name === s)) d.error(at, `${key}: released in ${s}: ${a.name} has no state ${s}`);
            }
        }
        for (const e of a.entities) derivedChecks(`${a.name}.${e.name}`, e.derived, { context: c, aggregate: a, entity: e, inputs: [], creating: false });
    }
    for (const cmd of c.commands) {
        for (const g of cmd.guards) {
            const e = errorOf(g.error);
            if (e?.kind === 'invalid' && !g.field) d.error(node(ast.isCommandDecl, cmd.name), `${cmd.name}.${g.name} raises the invalid ${e.name}: say at which input (raises ${e.name} at <input>)`);
            if (g.field && e && e.kind !== 'invalid') d.error(node(ast.isCommandDecl, cmd.name), `${cmd.name}.${g.name}: only an invalid error names an input (at ${g.field})`);
            if (g.field && !cmd.inputs.some(f => f.name === g.field)) d.error(node(ast.isCommandDecl, cmd.name), `${cmd.name}.${g.name}: no input ${g.field}`);
        }
    }
    for (const v of c.views) {
        const a = agg(v.aggregate);
        if (!a) continue;
        for (const f of v.fields) {
            if (f !== 'state' && !a.fields.some(x => x.name === f) && !a.entities.some(x => x.collection === f)) d.error(node(ast.isViewDecl, v.name), `${v.name}: ${a.name} has no field ${f}`);
        }
    }
    // a copied column's list (D-34): the one list of the referenced aggregate with that column, unless `from` names it
    for (const l of c.lists) {
        const a = agg(l.aggregate);
        for (const col of l.columns) {
            if (!col.copy || col.copy.list) continue;
            const r = a?.fields.find(x => x.name === col.copy!.reference);
            const found = r?.type.kind === 'id' ? c.lists.filter(x => x.aggregate === (r.type as { aggregate: string }).aggregate && x.columns.some(y => y.name === col.copy!.member)) : [];
            if (found.length === 1) col.copy.list = found[0]!.name;
        }
    }
    for (const l of c.lists) {
        const a = agg(l.aggregate);
        const at = node(ast.isListDecl, l.name);
        if (!a) continue;
        for (const col of l.columns.filter(x => x.copy)) {
            const { reference, member, list } = col.copy!;
            const what = `${l.name}: ${reference}.${member}`;
            const r = a.fields.find(x => x.name === reference);
            if (!r) { d.error(at, `${what}: ${a.name} has no field ${reference}`); continue; }
            if (r.type.kind !== 'id') { d.error(at, `${what}: ${reference} is no reference to an aggregate; a column is copied through one`); continue; }
            if (!l.columns.some(x => x.name === reference && !x.copy)) d.error(at, `${what}: the copy follows ${reference}; add ${reference} to the columns`);
            const target = r.type.aggregate;
            const lists = c.lists.filter(x => x.aggregate === target);
            const from = list ? lists.find(x => x.name === list) : undefined;
            if (!from) {
                const having = lists.filter(x => x.columns.some(y => y.name === member));
                if (list) d.error(at, `${what} from ${list}: ${list} is no list of ${target}`);
                else if (having.length > 1) d.error(at, `${what}: ${having.map(x => x.name).join(' and ')} of ${target} have a column ${member}; name one (${reference}.${member} from ${having[0]!.name})`);
                else d.error(at, `${what}: no list of ${target} has a column ${member}; add it to one, the copy reads that list's row`);
                continue;
            }
            if (from === l) { d.error(at, `${what}: a list copies from another list's row, not its own`); continue; }
            if (!from.columns.some(y => y.name === member)) { d.error(at, `${what} from ${from.name}: ${from.name} has no column ${member}`); continue; }
            const t = columnType(c, l, col.name);
            if (!t) d.error(at, `${what}: the copies lead in a circle`);
            else if (t.derived) d.error(at, `${what}: ${from.name}.${member} is derived (computed in the row); copy a stored column`);
            else if (t.type.kind === 'list') d.error(at, `${what}: ${from.name}.${member} is a list; a copy is one value`);
            else if (t.pii) d.error(at, `${what}: ${from.name}.${member} is personal data; a copy holds none`);
            else if (col.sort && t.type.optional) d.error(at, `${l.name}: sort column ${col.name} must be required and not personal data`);
            if (a.fields.some(x => x.name === col.name) || a.derived.some(x => x.name === col.name) || l.columns.filter(x => x.name === col.name).length > 1)
                d.error(at, `${what}: ${l.name} has a column ${col.name} already; name the copy (${reference}.${member} as …)`);
        }
        const columns = [...l.columns.filter(x => !x.copy).map(x => x.name), ...(l.forCaller ? [l.forCaller] : [])];
        for (const col of columns) {
            const derivedColumn = col !== l.forCaller && a.derived.some(x => x.name === col);
            if (col !== 'state' && !a.fields.some(x => x.name === col) && !derivedColumn) d.error(at, `${l.name}: ${a.name} has no field ${col}`);
        }
        rowColumnChecks(d, at, a, l.name, columns);
        for (const f of l.filters) {
            const type = columnType(c, l, f)?.type;
            const kind = type && listColumn(type);
            if (!columns.includes(f) && !l.columns.some(x => x.copy && x.name === f)) d.error(at, `${l.name}: filter ${f} is no column`);
            else if (kind === 'json') d.error(at, `${l.name}: filter ${f}: ${f} is a ${typeText(type!)}, kept in the row's JSON only; it can't be filtered`);
        }
        for (const s of l.columns.filter(x => x.sort)) {
            const f = a.fields.find(x => x.name === s.name);
            if (a.derived.some(x => x.name === s.name)) d.error(at, `${l.name}: ${s.name} is derived; a derived column is computed, never a sort`);
            else if (f?.type.kind === 'list') d.error(at, `${l.name}: ${s.name} is a list; a list column is never a sort`);
            else if (f?.type.optional || f?.pii) d.error(at, `${l.name}: sort column ${s.name} must be required and not personal data`);
        }
        if (l.columns.filter(x => x.defaultSort).length > 1) d.error(at, `${l.name}: one default sort`);
        if (l.forCaller) {
            const f = a.fields.find(x => x.name === l.forCaller);
            if (f && !(f.type.kind === 'builtin' && f.type.name === 'User')) d.error(at, `${l.name}: forCaller ${l.forCaller} must be a User field`);
        }
    }
    // picker: the list a form searches for a reference; one per aggregate, and one wherever a command takes a reference
    for (const a of c.aggregates) {
        const marked = c.lists.filter(l => l.aggregate === a.name && l.picker);
        if (marked.length > 1) d.error(node(ast.isListDecl, marked[1]!.name), `${marked.map(l => l.name).join(' and ')} of ${a.name} both say picker; keep it on the list a form searches`);
    }
    for (const cmd of c.commands.filter(hasEndpoint)) {
        for (const f of cmd.inputs) {
            const target = referenceOf(f.type);
            if (!target) continue;
            const lists = c.lists.filter(l => l.aggregate === target);
            const picker = pickerOf(c, target);
            const at = node(ast.isCommandDecl, cmd.name);
            // warnings: the C# is right either way; a form without a picker asks for the id as text
            if (lists.length > 1 && !picker) d.warning(at, `${cmd.name}.${f.name}: ${lists.map(l => l.name).join(' and ')} list ${target}; say which one a form's picker searches (picker in that list), or the form asks for the id as text`);
            else if (picker && !pickerLabel(c, picker)) d.warning(at, `${cmd.name}.${f.name}: the picker list ${picker.name} has no text column to name its rows; add one to its columns (name, for example), or the form asks for the id as text`);
        }
    }
    for (const r of c.roles) {
        for (const g of r.grants) {
            if (!g.condition) continue;
            for (const t of g.targets) {
                const a = t.kind === 'aggregate' ? agg(t.name) : t.kind === 'command' ? agg(c.commands.find(x => x.name === t.name)?.aggregate ?? '') : undefined;
                if (t.kind === 'view' || t.kind === 'list') d.error(node(ast.isRoleDecl, r.name), `${r.name}: a where on a ${t.kind} isn't supported; grant its aggregate with where`);
                if (t.kind === 'command' && c.commands.find(x => x.name === t.name)?.kind === 'create') d.error(node(ast.isRoleDecl, r.name), `${r.name}: ${t.name} creates its aggregate; a where has nothing to read`);
                if (!a) continue;
                const res = typeOf(g.condition, { context: c, aggregate: a, inputs: [], creating: false, rowRule: true });
                if ('error' in res) d.error(node(ast.isRoleDecl, r.name), `${r.name}: ${res.error}`);
            }
        }
    }
    // then emits names an event of the aggregate the command before it acts on (two aggregates may share an event's name)
    for (const t of c.tests) {
        let current: string | undefined;
        for (const s of t.steps) {
            if (s.kind === 'given' || s.kind === 'when') { current = c.commands.find(x => x.name === s.command)?.aggregate; continue; }
            if (s.kind !== 'emits' || !current) continue;
            const found = testEvent(c, current, s.event, s.entity);
            if ('error' in found) { d.error(node(ast.isTestDecl, t.name), `${t.name}: then emits ${found.error}`); continue; }
            for (const v of s.values) {
                if (!found.event.fields.some(f => f.name === v.field)) d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.entity ? s.entity + '.' : ''}${s.event} has no field ${v.field}`);
            }
        }
    }
    for (const rl of c.rules) {
        if (rl.formula) {
            const res = typeOf(rl.formula, { context: c, inputs: [], creating: false, params: rl.params });
            if ('error' in res) d.error(node(ast.isRuleDecl, rl.name), `${rl.name}: ${res.error}`);
        }
    }
}

const lowerFirst = (s: string) => s[0]!.toLowerCase() + s.slice(1);

/** Whether a value may be passed where a parameter of a C# method expects `to`: as assignable, and an id where its Guid is, a value object
 * where its base value is, an optional value where a nullable one is. */
export function passable(from: ir.TypeIR, to: ir.TypeIR): boolean {
    if (assignable(from, to)) return true;
    if (from.kind === 'id' && to.kind === 'builtin' && to.name === 'Guid') return !from.optional || to.optional;
    if (from.kind === 'value' && to.kind === 'builtin' && (from.base === to.name || (from.base === 'Text' && to.name === 'String') || (from.base === 'String' && to.name === 'Text')))
        return !from.optional || to.optional;
    if (from.optional && to.optional) return passable({ ...from, optional: false }, { ...to, optional: false });
    return false;
}

/** Whether a value of type `from` may stand where `to` is expected (a primitive where a value object of that base is). */
export function assignable(from: ir.TypeIR, to: ir.TypeIR): boolean {
    if (from.kind === 'builtin' && (from.name as string) === 'Null') return to.optional;
    if (from.optional && !to.optional) return false;
    if (sameType(from, to)) return true;
    const base = (t: ir.TypeIR) => t.kind === 'value' ? t.base : t.kind === 'builtin' ? t.name : undefined;
    if (to.kind === 'value' && from.kind === 'builtin') return numeric(from.name) && numeric(to.base) || from.name === to.base
        || (from.name === 'String' && to.base === 'Text') || (from.name === 'Text' && to.base === 'String');
    if (to.kind === 'builtin' && from.kind === 'value') return base(from) === to.name;
    if (to.kind === 'builtin' && from.kind === 'builtin') return (numeric(from.name) && to.name === 'Decimal')
        || ((from.name === 'String' || from.name === 'Text') && (to.name === 'String' || to.name === 'Text'))
        || (from.name === 'User' && (to.name === 'String'));
    void required;
    return false;
}

const numeric = (b: ir.Builtin) => b === 'Int' || b === 'Long' || b === 'Decimal';

/**
 * A row's columns (D-29, D-30). The row's When methods replay the events' apply, add, update and remove on a column, and a derived
 * column is computed from the row: so they read only the event, names that are no state (an enum member, a constant) and the
 * columns the row holds as the aggregate does (a builtin, an enum, a list of records), and never one the event changed before.
 * A list column holds no personal data.
 */
function rowColumnChecks(d: Diagnostics, at: AstNode, a: ir.AggregateIR, list: string, columns: string[]) {
    const stateNames = new Set([...a.fields.map(f => f.name), ...a.derived.map(x => x.name), ...a.entities.map(e => e.collection), 'state', 'id', 'now', 'today', 'currentUser']);
    const rowSafe = (n: string) => {
        if (!columns.includes(n)) return false;
        if (n === 'state') return true;
        const f = a.fields.find(x => x.name === n);
        if (!f || f.pii) return false;
        return ((f.type.kind === 'builtin' || f.type.kind === 'enum') && !f.type.optional) || listColumn(f.type) === 'json';
    };
    const reads = (e: ir.ExprIR, params: string[]) => [...new Set(freeNames(e, params).filter(n => stateNames.has(n)))];
    const advice = 'a row has only its columns; read the event, or a column it holds as the aggregate does (a builtin, an enum or a list of records)';
    for (const col of columns) {
        const derived = a.derived.find(x => x.name === col);
        if (derived && !a.fields.some(x => x.name === col)) {
            const bad = reads(derived.value, []).filter(n => !rowSafe(n));
            if (bad.length > 0) d.error(at, `${list}: derived column ${col} reads ${bad.join(', ')}: ${advice.replace('read the event, or ', 'read ')}`);
            continue;
        }
        const f = a.fields.find(x => x.name === col);
        if (!f) continue;
        if (f.pii && f.type.kind === 'list') d.error(at, `${list}: ${f.name} is personal data in a list; a list column holds none yet`);
        for (const e of a.events) {
            const own = e.statements.filter(st => (st.kind === 'apply' ? st.field : st.collection) === f.name);
            if (own.length > 1) d.error(at, `${list}: column ${f.name} follows ${a.name}.${e.name}, which changes ${f.name} ${own.length} times: the row takes one statement per event; split the event or make it one`);
            if (e.fields.some(x => x.name === f.name) && own.length > 0) d.error(at, `${list}: column ${f.name} follows ${a.name}.${e.name}, which sets ${f.name} and changes it again: give the event's field another name`);
            for (const st of own) {
                const params = st.kind === 'update' || st.kind === 'remove' ? [st.param] : [];
                const exprs = st.kind === 'apply' ? [st.value] : st.kind === 'remove' ? [st.where]
                    : [...(st.kind === 'update' ? [st.where, ...st.adds.flatMap(x => x.mappings.map(m => m.value))] : []), ...st.mappings.map(m => m.value)];
                const names = [...new Set(exprs.flatMap(x => reads(x, params)))];
                const bad = names.filter(n => !rowSafe(n));
                const what = `${list}: column ${f.name} follows ${a.name}.${e.name}, whose ${st.kind} ${f.name} reads`;
                if (bad.length > 0) { d.error(at, `${what} ${bad.join(', ')}: ${advice}`); continue; }
                // the aggregate applies same-name fields, then the statements in order; the row's `with` reads the row before the event
                const before = new Set([...e.fields.map(x => x.name), ...e.statements.slice(0, e.statements.indexOf(st)).map(x => x.kind === 'apply' ? x.field : x.collection)]);
                const stale = names.filter(n => before.has(n));
                if (stale.length > 0) d.error(at, `${what} ${stale.join(', ')}, which the event changes before: the row would read the old value; take it from the event`);
            }
        }
    }
}
