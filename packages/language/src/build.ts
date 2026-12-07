// From parsed files to the IR (ir.ts), with the checks a generator relies on. A diagnostic names its file and line.
import { AstUtils, GrammarUtils, type AstNode, type LangiumDocument } from 'langium';
import * as ast from './language/generated/ast.js';
import type * as ir from './ir.js';
import { columnType, contractCommandOf, contractEvent, contractOf, queryOf, copyColumn, exprText, freeNames, hasEndpoint, lambdaParams, listColumn, pickerLabel, pickerOf, referenceOf, required, sameType, sharedTypes, testEvent, typeText } from './ir.js';
import { fanOutScope, presentAfter, presentRight, registerContexts, resolvePath, typeOf, type Scope } from './typing.js';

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
    if (ast.isCall(e) && e.source) return { kind: 'across', fn: e.function, list: e.source, where: expression(e.where!) };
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
    if (ast.isValueDecl(target)) return { kind: 'value', name: target.name, base: target.base as ir.Builtin, optional, context: contextOf(target) };
    if (ast.isRecordDecl(target)) return { kind: 'record', name: target.name, optional, context: contextOf(target) };
    if (ast.isEnumDecl(target)) return { kind: 'enum', name: target.name, optional, context: contextOf(target) };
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
    if (e.published) {
        const a = AstUtils.getContainerOfType(e.$container, ast.isAggregateDecl)?.name ?? '<Aggregate>';
        d.error(e, `event ${e.name} published: other contexts react to contract events, not to domain events (D-46); declare \`contract event ${a}${e.name} v1 from ${a}.${e.name} { … }\` and remove published`);
    }
    return {
        name: e.name, entity, role: e.role as ir.EventIR['role'], published: e.published, version: e.version === undefined ? 1 : Number(e.version),
        fields: e.fields.map(f => field(f, d)), to: e.to, labels: labels(e.labels), docs: docs(e.docs),
        applies: e.statements.filter(ast.isApply).map(a => ({ field: a.field, value: expression(a.value) })),
        statements: e.statements.map((x): ir.EventStatementIR => {
            if (ast.isApply(x)) return { kind: 'apply', field: x.field, value: expression(x.value) };
            if (ast.isAddItem(x)) return {
                kind: 'add', collection: x.collection, mappings: x.mappings.map(m => ({ field: m.field, value: expression(m.value) })),
                ...(x.item && x.list ? { forEach: { item: x.item, list: expression(x.list) } } : {})
            };
            if (ast.isUpdateItems(x)) return {
                kind: 'update', collection: x.collection, param: x.where.param, where: expression(x.where.body), mappings: x.mappings.map(m => ({ field: m.field, value: expression(m.value) })),
                adds: x.adds.map(a => {
                    if (a.item) d.error(a, `update ${x.collection}: add ${a.collection} for each: add one element per element only outside an update`);
                    return { collection: a.collection, mappings: a.mappings.map(m => ({ field: m.field, value: expression(m.value) })) };
                })
            };
            const r = x as ast.RemoveItems;
            return { kind: 'remove', collection: r.collection, param: r.where.param, where: expression(r.where.body) };
        }),
        upcasts: e.upcasts.map(u => ({
            from: Number(u.version),
            steps: u.steps.map(st => ast.isUpcastSet(st) ? { kind: 'set' as const, field: st.field, value: literal(st.value) }
                : ast.isUpcastEmpty(st) ? { kind: 'empty' as const, field: st.field }
                : { kind: 'rename' as const, from: (st as ast.UpcastRename).from, to: (st as ast.UpcastRename).to })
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
        .map(s => ({ name: s.name, initial: s.initial, entry: s.entry, labels: labels(s.labels) }));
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
                fromInput: e.fromInput, when: e.when ? expression(e.when) : undefined,
                mappings: e.mappings.map(m => ({ field: m.field, value: expression(m.value) }))
            };
        }),
        reactsTo: reacts ? {
            aggregate: reacts.event.split('.').slice(-2)[0]!, event: reacts.event.split('.').at(-1)!, due: reacts.due,
            context: reacts.event.split('.').length === 3 && reacts.event.split('.')[0] !== contextOf(c) ? reacts.event.split('.')[0] : undefined,
            mappings: reacts.mappings.map(m => ({ field: m.field, value: expression(m.value) })),
            forEach: reacts.forEach ? {
                item: reacts.forEach.item, list: expression(reacts.forEach.list),
                where: reacts.forEach.where ? expression(reacts.forEach.where) : undefined,
                times: reacts.forEach.times ? expression(reacts.forEach.times) : undefined, number: reacts.forEach.number
            } : undefined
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
    if (ast.isThenFinding(s)) return { kind: 'finding', code: s.code, no: s.no, target: s.target, time: s.time };
    return { kind: 'ok' };
}

function finding(f: ast.FindingDecl, d: Diagnostics): ir.FindingIR {
    const severity = (e: ast.Expression): ir.SeverityIR => {
        if (ast.isIfExpression(e)) return { kind: 'if', condition: expression(e.condition), then: severity(e.then), else: severity(e.else) };
        const name = ast.isPathExpression(e) ? e.path : '';
        if (name === 'error' || name === 'warning' || name === 'info') return { kind: 'fixed', severity: name };
        d.error(e, `finding ${f.name}: a severity is error, warning, info or if … then … else … of them, not ${e.$cstNode?.text ?? '?'}`);
        return { kind: 'fixed', severity: 'warning' };
    };
    if (f.severity && f.severityExpr) d.error(f, `finding ${f.name}: one severity (${f.severity}, or severity if … then … else …)`);
    if (!f.severity && !f.severityExpr) d.error(f, `finding ${f.name}: say its severity (finding ${f.name} warning about …, or severity if … then … else …)`);
    return {
        code: f.name, aggregate: f.aggregate.ref?.name ?? f.aggregate.$refText, item: f.item,
        version: f.version === undefined ? 1 : Number(f.version),
        severity: f.severityExpr ? severity(f.severityExpr) : { kind: 'fixed', severity: (f.severity ?? 'warning') as ir.Severity },
        condition: f.condition ? expression(f.condition) : undefined, inCode: f.inCode,
        names: f.names.map(n => {
            const value = expression(n.value);
            return { name: n.name ?? (value.kind === 'path' ? value.segments.at(-1) ?? value.head : ''), value };
        }),
        labels: labels(f.labels), docs: docs(f.docs)
    };
}

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const camelCase = (s: string) => s[0]!.toLowerCase() + s.slice(1);

/** Builds the IR of every context in the files and checks what the generators rely on. */
export function buildModel(documents: LangiumDocument[], d: Diagnostics): ir.ModelIR {
    const files = documents.map(doc => doc.parseResult.value).filter(ast.isFile);
    const byContext = new Map<string, ast.File[]>();
    for (const f of files) byContext.set(f.context, [...(byContext.get(f.context) ?? []), f]);
    const contexts: ir.ContextIR[] = [];
    const built: [ir.ContextIR, Parameters<typeof check>[1]][] = [];
    const contractDecls = new Map<string, ast.ContractDecl[]>();
    const sendDecls = new Map<string, ast.SendDecl[]>();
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
                    rowActions: v.members.filter(ast.isRowActionDecl).map(r => ({
                        field: r.field, ...(r.condition ? { when: r.condition } : {}),
                        command: r.command.ref?.name ?? r.command.$refText,
                        fill: Object.fromEntries(r.inputs.filter(i => !i.choose).map(i => [i.field, i.value!])),
                        choose: Object.fromEntries(r.inputs.filter(i => i.choose).map(i => [i.field, i.choices]))
                    })),
                    related: v.members.filter(ast.isRelatedDecl).map(r => ({
                        list: r.list.ref?.name ?? r.list.$refText, column: r.column, labels: labels(r.labels)
                    })),
                    asks: v.members.filter(ast.isAsksDecl).map(x => ({
                        context: x.query.split('.')[0]!, query: x.query.split('.').slice(1).join('.'), version: 0,
                        args: x.args, member: x.member, labels: labels(x.labels)
                    })),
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
                tabs: s.members.filter(ast.isScreenTab).map(t => ({
                    key: unquote(t.key), list: t.list.ref?.name ?? t.list.$refText, labels: labels(t.labels),
                    where: t.conditions.map(w => ({ field: w.field, ...(w.literal ? { literal: literal(w.literal) } : { name: w.name! }) }))
                })),
                navigation: {
                    hidden: s.members.filter(ast.isScreenNavigation).some(n => n.hidden),
                    group: s.members.filter(ast.isScreenNavigation).map(n => n.group).filter(g => g).map(g => unquote(g!))[0],
                    ...(s.members.some(n => ast.isScreenNavigation(n) && n.labels)
                        ? { labels: labels(s.members.filter(ast.isScreenNavigation).find(n => n.labels)?.labels) } : {})
                },
                docs: docs(s.docs)
            })),
            tests: of(ast.isTestDecl).map(t => ({ name: t.name, docs: docs(t.docs), steps: t.steps.map(s => testStep(s, d)) })),
            findings: of(ast.isFindingDecl).map(f => finding(f, d)),
            contracts: [],
            queries: [],
            contractCommands: [],
            sends: []
        };
        contractDecls.set(name, of(ast.isContractDecl));
        sendDecls.set(name, of(ast.isSendDecl));
        contexts.push(context);
        registerContexts(context, contexts);
        built.push([context, group]);
    }
    // contract events (D-46) read their aggregate's events and state; reactions name them as <Context>.<Contract>
    for (const c of contexts) c.contracts = (contractDecls.get(c.name) ?? []).filter(x => !x.query && !x.command).map(x => contract(c, x, d)).filter(x => x !== undefined);
    resolveContractReactions(contexts, files, d);
    // contract queries (D-47) are answered from the context's lists; views of other contexts ask them
    for (const c of contexts) c.queries = (contractDecls.get(c.name) ?? []).filter(x => x.query).map(x => contractQuery(c, x, d)).filter(x => x !== undefined);
    resolveAsks(contexts, files, d);
    // contract commands (D-48) run the receiver's internal changes; senders fill them from their events
    for (const c of contexts) c.contractCommands = (contractDecls.get(c.name) ?? []).filter(x => x.command).map(x => contractCommand(c, x, d)).filter(x => x !== undefined);
    for (const c of contexts) c.sends = (sendDecls.get(c.name) ?? []).map(x => send(c, contexts, x, d)).filter(x => x !== undefined);
    for (const c of contexts) {
        const topics = new Set<string>();
        for (const t of [...c.contracts, ...c.contractCommands].map(k => `${k.name} v${k.version}`)) {
            if (c.queries.some(q => `${q.name} v${q.version}` === t)) topics.add(t);
            if (topics.has(t)) d.error(files.flatMap(f => f.declarations).find(x => ast.isContractDecl(x) && `${x.name} ${x.version}` === t && contextOf(x) === c.name) ?? files[0]!, `${c.name}: contract ${t} is declared twice`);
            topics.add(t);
        }
    }
    // checked once every context is built: an expression may name another context's enum member (Fleet.Kind.Reefer)
    for (const [context, group] of built) { elementNames(context); check(context, group, d); }
    checkAcross(contexts, files, d);
    checkProjects(contexts, files, d);
    checkReactionMappings(contexts, files, d);
    checkNavigationGroups(contexts, files, d);
    checkTabsAndRelated(contexts, files, d);
    // a code is the client's key of the finding's message and a filter of GET /findings: one finding per code
    const codes = new Map<string, string>();
    for (const c of contexts) for (const f of c.findings) {
        const other = codes.get(f.code);
        if (other !== undefined) d.error(findingNode(files, f.code, c.name), `finding ${f.code} is declared twice (${other === c.name ? `in ${c.name}` : `in ${other} and ${c.name}`}); a code names one finding`);
        else codes.set(f.code, c.name);
    }
    return { contexts };
}

// ---- contracts (D-46) ----

/** contract event Name vN from Aggregate.Event { … }: each field typed from the event and the aggregate's state after it. */
function contract(c: ir.ContextIR, x: ast.ContractDecl, d: Diagnostics): ir.ContractIR | undefined {
    const where = `contract event ${x.name}`;
    if (!/^v[1-9]\d*$/.test(x.version)) d.error(x, `${where}: a contract's version is v1, v2, … (not ${x.version})`);
    const version = /^v[1-9]\d*$/.test(x.version) ? Number(x.version.slice(1)) : 1;
    const mapped = mappedFields(c, x, x.event!, x.fields, where, d);
    if (!mapped) return undefined;
    const { a, ev, fields } = mapped;
    return { kind: 'event', name: x.name, version, topic: `${kebab(c.name)}.${kebab(x.name)}`, aggregate: a.name, event: ev.name, fields, labels: labels(x.labels), docs: docs(x.docs) };
}

/** The fields of a contract event or a send, filled from an event of an aggregate of the context and its state right after it. */
function mappedFields(c: ir.ContextIR, x: AstNode, event: string, given: ast.ContractField[], where: string, d: Diagnostics) {
    const [aggregate, eventName, ...rest] = event.split('.');
    const a = c.aggregates.find(y => y.name === aggregate);
    const ev = a?.events.find(e => e.name === eventName && !e.entity);
    if (rest.length > 0 || !a || !ev) {
        d.error(x, `${where} from ${event}: a contract is mapped from an event of an aggregate of ${c.name} (<Aggregate>.<Event>)`);
        return undefined;
    }
    const scope: Scope = { context: c, aggregate: a, event: ev, creating: false, inputs: [] };
    const fields: ir.ContractIR['fields'] = [];
    for (const f of given) {
        if (fields.some(y => y.field.name === f.name)) { d.error(f, `${where}: ${f.name} is named twice`); continue; }
        const own = ev.fields.some(y => y.name === f.name);
        if (!f.value && !own && !a.fields.some(y => y.name === f.name) && !a.derived.some(y => y.name === f.name) && !(f.name === 'state' && a.states.length > 0)) {
            d.error(f, `${where}: ${a.name}.${ev.name} and ${a.name} have no ${f.name} to fill it with; give it a value (${f.name} <- …)`);
            continue;
        }
        const value: ir.ExprIR = f.value ? expression(f.value) : own ? { kind: 'path', head: 'event', segments: [f.name] } : { kind: 'path', head: f.name, segments: [] };
        const clock = ['now', 'today', 'currentUser'].find(h => JSON.stringify(value).includes(`"head":"${h}"`));
        if (clock) { d.error(f, `${where}: ${f.name} reads ${clock}, which a publication doesn't know (it runs later, as a system); put it in ${a.name}.${ev.name}`); continue; }
        const t = typeOf(value, scope);
        if ('error' in t) { d.error(f, `${where}: ${f.name}: ${t.error}`); continue; }
        if (value.kind === 'path') {
            const r = resolvePath(value, scope);
            const pii = !('error' in r) && (r.last?.pii || ('field' in r.target && (r.target.field as ir.FieldIR).pii));
            if (pii) { d.error(f, `${where}: ${f.name} is personal data; a contract carries no personal data (send the id it belongs to)`); continue; }
        }
        if (t.type.kind === 'list' && t.type.element.kind === 'list') { d.error(f, `${where}: ${f.name} is a list of lists`); continue; }
        fields.push({ field: { name: f.name, type: t.type, pii: false, constraints: [], labels: {}, docs: docs(f.docs) }, value });
    }
    return { a, ev, fields };
}

/**
 * contract command Name vN -> Change (D-48): the change is one of the context's internal ones, which a system actor runs; the
 * fields are its target's id and its inputs, none personal data.
 */
function contractCommand(c: ir.ContextIR, x: ast.ContractDecl, d: Diagnostics): ir.ContractCommandIR | undefined {
    const where = `contract command ${x.name}`;
    if (!/^v[1-9]\d*$/.test(x.version)) d.error(x, `${where}: a contract's version is v1, v2, … (not ${x.version})`);
    const version = /^v[1-9]\d*$/.test(x.version) ? Number(x.version.slice(1)) : 1;
    const parts = x.change!.split('.');
    const name = parts.length === 2 && parts[0] === c.name ? parts[1]! : parts.length === 1 ? parts[0]! : undefined;
    const cmd = name === undefined ? undefined : c.commands.find(y => y.name === name);
    if (!cmd) { d.error(x, `${where} -> ${x.change}: ${c.name} has no command ${x.change}; a contract command runs one of the receiver's own changes`); return undefined; }
    const a = c.aggregates.find(y => y.name === cmd.aggregate);
    if (!cmd.internal) { d.error(x, `${where} -> ${cmd.name}: a contract command runs as a system actor, as a reaction does; make ${cmd.name} internal`); return undefined; }
    const unsupported = cmd.key ? 'finds its aggregate by key' : cmd.reads.length > 0 ? 'reads other aggregates' : cmd.loads ? 'loads data' : cmd.schedule ? 'is scheduled' : cmd.inCode ? 'is implemented in code' : undefined;
    if (unsupported) { d.error(x, `${where} -> ${cmd.name}: ${cmd.name} ${unsupported}; a contract command maps to a change of an id and inputs for now (D-48)`); return undefined; }
    const pii = cmd.inputs.find(f => f.pii);
    if (pii) { d.error(x, `${where} -> ${cmd.name}: ${pii.name} is personal data; a contract carries no personal data (send the id it belongs to)`); return undefined; }
    const target = cmd.kind !== 'create' && a && !a.perTenant ? camelCase(a.name) : undefined;
    if (target && cmd.inputs.some(f => f.name === target)) { d.error(x, `${where} -> ${cmd.name}: the input ${target} is named as the target's id`); return undefined; }
    const fields: ir.FieldIR[] = [
        ...(target ? [{ name: target, type: { kind: 'id', aggregate: a!.name, context: c.name, optional: false } as ir.TypeIR, pii: false, constraints: [], labels: {}, docs: [] }] : []),
        ...cmd.inputs.map(f => ({ ...f, labels: {} }))];
    return { name: x.name, version, topic: `${kebab(c.name)}.${kebab(x.name)}`, change: cmd.name, ...(target ? { target } : {}), fields, docs: docs(x.docs) };
}

/**
 * send Ctx.Name from Aggregate.Event { … } (D-48): the latest version of another context's contract command, each of its
 * required fields filled from the event and the state, with a value of its type.
 */
function send(c: ir.ContextIR, contexts: ir.ContextIR[], x: ast.SendDecl, d: Diagnostics): ir.SendIR | undefined {
    const where = `send ${x.command}`;
    const [ctx, name, ...rest] = x.command.split('.');
    const other = contexts.find(y => y.name === ctx);
    if (rest.length > 0 || !name || !other || other === c) { d.error(x, `${where}: send names another context's contract command (<Context>.<Command>)`); return undefined; }
    const k = contractCommandOf(other, name);
    if (!k) { d.error(x, `${where}: ${other.name} has no contract command ${name}`); return undefined; }
    const mapped = mappedFields(c, x, x.event, x.fields, where, d);
    if (!mapped) return undefined;
    for (const f of mapped.fields) {
        const want = k.fields.find(y => y.name === f.field.name);
        if (!want) d.error(x, `${where}: ${other.name}.${k.name} v${k.version} has no field ${f.field.name} (${k.fields.map(y => y.name).join(', ')})`);
        else if (!sameType(f.field.type, want.type) && !(want.type.optional && sameType(f.field.type, { ...want.type, optional: false } as ir.TypeIR)))
            d.error(x, `${where}: ${f.field.name} is a ${typeText(f.field.type)}, but ${other.name}.${k.name} takes a ${typeText(want.type)}`);
    }
    const missing = k.fields.filter(y => !y.type.optional && !mapped.fields.some(f => f.field.name === y.name));
    if (missing.length > 0) d.error(x, `${where}: fill ${missing.map(y => y.name).join(', ')} (${other.name}.${k.name} v${k.version} requires ${missing.length === 1 ? 'it' : 'them'})`);
    // the sender publishes it under its own prefix, which the receiver trusts as the source (Tarol-Net TMSG005)
    return { context: other.name, command: k.name, version: k.version, topic: `${kebab(c.name)}.${k.topic}`, aggregate: mapped.a.name, event: mapped.ev.name, fields: mapped.fields, docs: docs(x.docs) };
}

/**
 * contract query Name vN (filter, …) from List { column … } (D-47): the parameters are filters of the list, the columns its
 * columns; both travel as the list's row stores them (an id as its id, a value object as its base value, the state as its name).
 */
function contractQuery(c: ir.ContextIR, x: ast.ContractDecl, d: Diagnostics): ir.ContractQueryIR | undefined {
    const where = `contract query ${x.name}`;
    if (!/^v[1-9]\d*$/.test(x.version)) d.error(x, `${where}: a contract's version is v1, v2, … (not ${x.version})`);
    const version = /^v[1-9]\d*$/.test(x.version) ? Number(x.version.slice(1)) : 1;
    const l = c.lists.find(y => y.name === x.list);
    if (!l) { d.error(x, `${where} from ${x.list}: ${c.name} has no list ${x.list}; a contract query is answered from a list of its context`); return undefined; }
    const travels = (name: string, what: string): { type: ir.TypeIR, state: boolean } | undefined => {
        const t = columnType(c, l, name);
        if (!t) return undefined;
        if (t.pii) { d.error(x, `${where}: ${what} ${name} is personal data; a contract carries no personal data (send the id it belongs to)`); return undefined; }
        if (t.type.kind === 'list' || t.type.kind === 'record') { d.error(x, `${where}: ${what} ${name} is a ${t.type.kind}; a contract query carries single values for now (D-47)`); return undefined; }
        return name === 'state' ? { type: { kind: 'builtin', name: 'String', optional: false }, state: true } : { type: t.type, state: false };
    };
    const params: ir.ContractQueryIR['params'] = [];
    for (const p of x.params) {
        if (params.some(y => y.name === p)) { d.error(x, `${where}: the parameter ${p} is named twice`); continue; }
        if (!l.filters.includes(p)) { d.error(x, `${where}: ${p} is no filter of ${l.name}; a parameter is one of its filters (${l.filters.join(', ') || 'it has none'})`); continue; }
        if (p === 'state') { d.error(x, `${where}: the state is no parameter of a contract query for now; ask for the rows and read their state (D-47)`); continue; }
        const t = travels(p, 'the parameter');
        if (!t) continue;
        if (t.type.optional) { d.error(x, `${where}: the parameter ${p} is optional; a parameter is a value the asker always gives`); continue; }
        params.push({ name: p, type: t.type });
    }
    const columns: ir.ContractQueryIR['columns'] = [];
    for (const n of x.columns) {
        if (columns.some(y => y.name === n)) { d.error(x, `${where}: the column ${n} is named twice`); continue; }
        if (!l.columns.some(y => y.name === n) && n !== l.forCaller) { d.error(x, `${where}: ${n} is no column of ${l.name} (${l.columns.map(y => y.name).join(', ')})`); continue; }
        const t = travels(n, 'the column');
        if (t) columns.push({ name: n, ...t });
    }
    if (x.columns.length === 0) d.error(x, `${where}: name the columns the asker reads ({ column … })`);
    return { name: x.name, version, list: l.name, params, columns, docs: docs(x.docs) };
}

/**
 * asks Context.Query(arg, …) as member: in a view, the latest version of another context's contract query, its arguments the
 * aggregate's fields (or id) of the parameters' types. In a command never (D-46): a reaction keeps a projection of the other
 * context's contract events; a person's command doesn't ask either, for now (D-47).
 */
function resolveAsks(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const decls = files.flatMap(f => f.declarations);
    for (const c of contexts) {
        const seen = new Set<string>();
        for (const q of c.queries) {
            const key = `${q.name} v${q.version}`;
            if (seen.has(key) || c.contracts.some(k => k.name === q.name)) d.error(decls.find(x => ast.isContractDecl(x) && x.query && x.name === q.name && contextOf(x) === c.name) ?? files[0]!, `${c.name}: contract ${key} is declared twice`);
            seen.add(key);
        }
        for (const cmd of decls.filter(ast.isCommandDecl).filter(x => contextOf(x) === c.name)) {
            const asks = cmd.members.find(ast.isAsksDecl);
            if (!asks) continue;
            d.error(asks, cmd.members.some(ast.isReactsToDecl)
                ? `${cmd.name}: a reaction never asks another context (D-46): keep a projection of its contract events in ${c.name}`
                : `${cmd.name}: only views ask another context for now (D-47); show the answer in a view and let the person decide`);
        }
        for (const v of c.views) {
            const node = decls.find(x => ast.isViewDecl(x) && x.name === v.name && contextOf(x) === c.name) as ast.ViewDecl | undefined;
            const a = c.aggregates.find(x => x.name === v.aggregate);
            for (const [i, ask] of v.asks.entries()) {
                const at = node?.members.filter(ast.isAsksDecl)[i] ?? node ?? files[0]!;
                const where = `${v.name} asks ${ask.context}.${ask.query}`;
                const other = contexts.find(x => x.name === ask.context);
                if (!other || other === c) { d.error(at, `${where}: ${other ? 'a view reads its own context\'s lists directly' : `there is no context ${ask.context}`}; asks names another context's contract query (<Context>.<Query>)`); continue; }
                const q = queryOf(other, ask.query);
                if (!q) { d.error(at, `${where}: ${ask.context} has no contract query ${ask.query}`); continue; }
                ask.version = q.version;
                if (ask.args.length !== q.params.length) { d.error(at, `${where}: it takes ${q.params.length} argument${q.params.length === 1 ? '' : 's'} (${q.params.map(p => p.name).join(', ')}), not ${ask.args.length}`); continue; }
                if (v.fields.includes(ask.member) || v.asks.filter(y => y.member === ask.member).length > 1) d.error(at, `${where}: the view already has a member ${ask.member}`);
                for (const [k, arg] of ask.args.entries()) {
                    const p = q.params[k]!;
                    const t: ir.TypeIR | undefined = arg === 'id' && a ? { kind: 'id', aggregate: a.name, context: c.name, optional: false } : a?.fields.find(f => f.name === arg)?.type;
                    if (!t) { d.error(at, `${where}: ${arg} is no field of ${v.aggregate}; an argument is a field of the view's aggregate or its id`); continue; }
                    const norm = (x: ir.TypeIR, owner: string) => JSON.stringify(x.kind === 'id' ? [x.kind, x.context, x.aggregate] : x.kind === 'list' ? [x.kind] : [x.kind, 'name' in x ? x.name : '', 'context' in x ? x.context ?? owner : owner]);
                    if (t.optional) d.error(at, `${where}: ${arg} is optional; an argument is a value the view always has`);
                    else if (norm(t, c.name) !== norm(p.type, other.name)) d.error(at, `${where}: ${arg} is a ${typeText(t)}, but ${p.name} is a ${typeText(p.type)}`);
                }
            }
        }
    }
}

/** reactsTo QualityEvents.QualityEventEnded: <Context>.<Contract> where the first name isn't an own aggregate. */
function resolveContractReactions(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const c of contexts) {
        const seen = new Set<string>();
        for (const k of c.contracts) {
            const key = `${k.name} v${k.version}`;
            if (seen.has(key)) d.error(files.flatMap(f => f.declarations).find(x => ast.isContractDecl(x) && x.name === k.name && contextOf(x) === c.name) ?? files[0]!, `${c.name}: contract event ${key} is declared twice`);
            seen.add(key);
        }
        for (const cmd of c.commands) {
            const r = cmd.reactsTo;
            if (!r || r.context || c.aggregates.some(a => a.name === r.aggregate)) continue;
            const other = contexts.find(x => x.name === r.aggregate && x !== c);
            if (!other) continue;
            r.context = other.name;
            r.contract = r.event;
        }
    }
}

/**
 * D-46: each context is one project that references only the Contracts project, so what another context names of it lives
 * there: a value, an enum, a record with no checks, derived members or id of its own context's aggregates, never an extern
 * type (a list copies only from its own context's lists: its reference names no other). Anything else would be a reference
 * between context projects, both ways once two contexts react to each other: a project cycle.
 */
function checkProjects(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    if (contexts.length < 2) return;
    const decl = (context: string, name: string) => files.filter(f => f.context === context).flatMap(f => f.declarations)
        .find(x => (x as { name?: string }).name === name) ?? files[0]!;
    for (const t of sharedTypes({ contexts }).values()) {
        const c = contexts.find(x => x.name === t.context);
        if (!c) continue;
        const why = `${t.context}.${t.name} is named by another context or a contract, so it lives in the Contracts project (D-46)`;
        if (t.kind === 'marker') {
            if (c.aggregates.find(a => a.name === t.name)?.extern) d.error(decl(t.context, t.name), `${why}, but it is extern: the Contracts project can't name a hand-written aggregate; give the other context a Guid`);
            continue;
        }
        const x = t.kind === 'value' ? c.values.find(v => v.name === t.name) : t.kind === 'enum' ? c.enums.find(v => v.name === t.name) : c.records.find(v => v.name === t.name);
        if (!x) continue;
        const at = decl(t.context, t.name);
        if (x.extern) { d.error(at, `${why}, but it is extern: its C# is in ${t.context}'s project, which Contracts can't reference (a project cycle)`); continue; }
        if (t.kind !== 'record') continue;
        const r = x as ir.RecordIR;
        if (r.checks.length > 0) d.error(at, `${why}, but its checks raise ${t.context}'s errors, which Contracts can't reference (a project cycle); check the fields where ${t.context} takes them`);
        if (r.derived.length > 0) d.error(at, `${why}, but it has derived members, which Contracts can't compute (a project cycle); derive them where they are read`);
        const element = (y: ir.TypeIR): ir.TypeIR => y.kind === 'list' ? element(y.element) : y;
        for (const f of r.fields) {
            const e = element(f.type);
            if (e.kind === 'id' && e.context === t.context) d.error(at, `${why}, but its field ${f.name} names ${t.context}'s aggregate ${e.aggregate}, which Contracts can't reference (a project cycle); carry the id in a contract field instead`);
        }
    }

}

// ---- checks ----

/** D-46: a reaction to another context reads one of its contract events, never its domain events. */
function checkAcross(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const c of contexts) for (const cmd of c.commands) {
        const r = cmd.reactsTo;
        if (!r?.context) continue;
        const at = files.flatMap(f => f.declarations).find(x => ast.isCommandDecl(x) && x.name === cmd.name && contextOf(x) === c.name) ?? files[0]!;
        const other = contexts.find(x => x.name === r.context);
        if (!other) { d.error(at, `${cmd.name} reacts to ${r.context}.${r.aggregate}.${r.event}, but there is no context ${r.context}`); continue; }
        if (!r.contract) {
            const offered = other.contracts.filter(k => k.aggregate === r.aggregate && k.event === r.event).map(k => `${other.name}.${k.name}`);
            d.error(at, `${cmd.name} reacts to ${r.context}.${r.aggregate}.${r.event}, a domain event of another context; react to a contract event of ${r.context} (D-46): ${offered.length > 0 ? `reactsTo ${[...new Set(offered)].join(' or ')}` : `declare \`contract event ${r.aggregate}${r.event} v1 from ${r.aggregate}.${r.event} { … }\` in ${r.context}`}`);
            continue;
        }
        const k = contractOf(other, r.contract);
        if (!k) { d.error(at, `${cmd.name} reacts to ${r.context}.${r.contract}, but ${r.context} has no contract event ${r.contract}`); continue; }
        if (r.due) d.error(at, `${cmd.name}: a reaction to a contract event can't wait (after ${r.due}); react at once and time the change in ${c.name}`);
        const target = cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1);
        const a = c.aggregates.find(x => x.name === cmd.aggregate);
        if (cmd.kind !== 'create' && !cmd.key && !a?.perTenant && !r.mappings.some(m => m.field === target))
            d.error(at, `${cmd.name}: map the ${cmd.aggregate} to change (${target} <- event.x); a contract event comes from another context's stream`);
        for (const i of cmd.inputs) {
            if (!r.mappings.some(m => m.field === i.name) && !i.type.optional) d.error(at, `${cmd.name}: the reaction gives ${i.name} no value`);
        }
        for (const m of r.mappings) if (!cmd.inputs.some(i => i.name === m.field) && !(cmd.kind !== 'create' && m.field === cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1))) d.error(at, `${cmd.name} has no input ${m.field} (map the aggregate to change by its name, e.g. ${cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1)} <- event.x)`);
    }
}

/** The event a reaction reads: an own aggregate's, or another context's contract event as an event. */
export function reactionEvent(contexts: ir.ContextIR[], c: ir.ContextIR, r: NonNullable<ir.CommandIR['reactsTo']>): ir.EventIR | undefined {
    if (r.contract) {
        const k = contractOf(contexts.find(x => x.name === r.context), r.contract);
        return k ? contractEvent(k) : undefined;
    }
    return contexts.find(x => x.name === (r.context ?? c.name))?.aggregates.find(a => a.name === r.aggregate)?.events.find(e => e.name === r.event);
}

/** N-8: a fan-out's list, condition and count, and each mapping read with its element. */
/**
 * A screen's tabs (D-44): a list the screen shows, a key, fields the list filters with a value of their type. A view's related
 * lists (D-45): a list in any context, by a reference column to the view's aggregate that the list filters.
 */
function checkTabsAndRelated(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const decl = (is: (n: unknown) => boolean, name: string) => files.flatMap(f => f.declarations).find(x => is(x) && (x as { name?: string }).name === name) ?? files[0]!;
    const listOf = (name: string) => contexts.flatMap(c => c.lists.map(l => ({ c, l }))).find(x => x.l.name === name);
    const element = (t: ir.TypeIR) => t.kind === 'list' ? t.element : t;
    for (const c of contexts) {
        for (const s of c.screens) {
            const at = decl(ast.isScreenDecl, s.name);
            const keys = new Set<string>();
            for (const tab of s.tabs) {
                const where = `${s.name}: tab "${tab.key}"`;
                if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(tab.key)) d.error(at, `${where}: a tab's key is kebab-case (it names the tab's message, tab.${s.name}.<key>)`);
                if (keys.has(`${tab.list}.${tab.key}`)) d.error(at, `${where}: ${tab.list} has another tab "${tab.key}"`);
                keys.add(`${tab.list}.${tab.key}`);
                if (!s.shows.some(x => x.kind === 'list' && x.name === tab.list)) { d.error(at, `${where}: the screen doesn't show ${tab.list} (shows ${tab.list})`); continue; }
                const found = listOf(tab.list);
                if (!found) continue;
                const fields = new Set<string>();
                for (const w of tab.where) {
                    if (fields.has(w.field)) d.error(at, `${where}: ${w.field} is fixed twice`);
                    fields.add(w.field);
                    if (!found.l.filters.includes(w.field)) { d.error(at, `${where}: ${tab.list} doesn't filter ${w.field} (filter ${w.field})`); continue; }
                    const t = columnType(found.c, found.l, w.field)?.type;
                    if (t && !tabValueFits(contexts, found.c, found.l, element(t), w)) d.error(at, `${where}: ${w.field} = ${w.literal ? ('value' in w.literal ? String(w.literal.value) : 'null') : w.name} is not a value of ${typeText(element(t))}`);
                }
            }
        }
        for (const v of c.views) {
            const at = decl(ast.isViewDecl, v.name);
            for (const r of v.related) {
                const where = `${v.name}: related ${r.list} by ${r.column}`;
                const found = listOf(r.list);
                if (!found) continue;
                if (!found.l.filters.includes(r.column)) { d.error(at, `${where}: ${r.list} doesn't filter ${r.column} (filter ${r.column})`); continue; }
                const t = columnType(found.c, found.l, r.column)?.type;
                const e = t && element(t);
                if (e && !(e.kind === 'id' && e.aggregate === v.aggregate && (e.context ?? c.name) === c.name))
                    d.error(at, `${where}: ${r.column} doesn't refer to a ${v.aggregate} (it is ${typeText(e)})`);
            }
        }
    }
}

function tabValueFits(contexts: ir.ContextIR[], c: ir.ContextIR, l: ir.ListIR, t: ir.TypeIR, w: { literal?: ir.LiteralIR, name?: string }): boolean {
    if (w.name !== undefined) {
        if (t.kind !== 'enum') return false;
        if (t.name === `${l.aggregate}State`) return c.aggregates.find(a => a.name === l.aggregate)?.states.some(x => x.name === w.name) ?? false;
        return contexts.flatMap(x => x.enums).filter(e => e.name === t.name).some(e => e.members.some(m => m.name === w.name));
    }
    const lit = w.literal!;
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' ? t.base : undefined;
    switch (lit.kind) {
        case 'bool': return base === 'Bool';
        case 'int': return base === 'Int' || base === 'Long' || base === 'Decimal';
        case 'decimal': return base === 'Decimal';
        case 'string': return base === 'String' || base === 'Text';
        case 'date': return base === 'Date';
        case 'datetime': return base === 'DateTime';
        default: return false;
    }
}


/** A navigation group's heading (`nav.<group>`) has one text per language, wherever its screens give it. */
function checkNavigationGroups(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const seen = new Map<string, { screen: string, labels: ir.Labels }>();
    for (const c of contexts) for (const s of c.screens) {
        const { group, labels } = s.navigation;
        if (!group || !labels) continue;
        const first = seen.get(group);
        if (!first) { seen.set(group, { screen: s.name, labels }); continue; }
        for (const [lang, text] of Object.entries(labels)) {
            const other = first.labels[lang];
            if (other !== undefined && other !== text) {
                const at = files.flatMap(f => f.declarations).find(x => ast.isScreenDecl(x) && x.name === s.name) ?? files[0]!;
                d.error(at, `${s.name}: the navigation group "${group}" is "${other}" in ${lang} on ${first.screen}, not "${text}"`);
            }
        }
    }
}

function checkReactionMappings(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const c of contexts) for (const cmd of c.commands) {
        const r = cmd.reactsTo;
        if (!r) continue;
        const at = files.flatMap(f => f.declarations).find(x => ast.isCommandDecl(x) && x.name === cmd.name && contextOf(x) === c.name) ?? files[0]!;
        const ev = reactionEvent(contexts, c, r);
        if (!ev) continue;
        // a contract event comes from another context's stream: its ids are fields of the contract
        if (r.contract && JSON.stringify([r.mappings, r.forEach ?? null]).includes('"head":"event","segments":["stream"]'))
            d.error(at, `${cmd.name}: event.stream is the sender's stream, which a contract event doesn't name; carry the id in a field of ${r.context}.${r.contract}`);
        const base = { context: c, inputs: cmd.inputs, creating: true, event: ev, others: contexts };
        if (r.forEach && r.due) d.error(at, `${cmd.name}: a fan-out (for each) can't be timed with after; time the change each element starts`);
        const fan = r.forEach ? fanOutScope(base, r.forEach) : { scope: base };
        if ('error' in fan) { d.error(at, `${cmd.name}: ${fan.error}`); continue; }
        for (const m of r.mappings) {
            const t = typeOf(m.value, fan.scope);
            if ('error' in t) { d.error(at, `${cmd.name}: ${m.field}: ${t.error}`); continue; }
            const target = cmd.inputs.find(i => i.name === m.field)?.type
                ?? (m.field === cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1) ? { kind: 'id' as const, aggregate: cmd.aggregate, context: c.name, optional: false } : undefined);
            if (target && !assignable(t.type, target) && !(target.kind === 'id' && t.type.kind === 'builtin' && t.type.name === 'Guid' && !t.type.optional))
                d.error(at, `${cmd.name}: ${m.field} is ${typeText(target)}, the value is ${typeText(t.type)}`);
        }
    }
}

/**
 * In an `update … where x => …` mapping a bare name of the element's field reads the element (`minutes <- minutes + 1` is
 * `x.minutes + 1`); it wins over a state field of the same name, as the element is what the mapping changes.
 */
function elementNames(c: ir.ContextIR) {
    const qualify = (e: ir.ExprIR, fields: string[], param: string, bound: string[]): ir.ExprIR => {
        switch (e.kind) {
            case 'path': return !bound.includes(e.head) && fields.includes(e.head) ? { ...e, head: param, segments: [e.head, ...e.segments] } : e;
            case 'lambda': return { ...e, body: qualify(e.body, fields, param, [...bound, e.param]) };
            case 'binary': return { ...e, left: qualify(e.left, fields, param, bound), right: qualify(e.right, fields, param, bound) };
            case 'not': return { ...e, operand: qualify(e.operand, fields, param, bound) };
            case 'call': return { ...e, args: e.args.map(x => qualify(x, fields, param, bound)) };
            case 'if': return { ...e, condition: qualify(e.condition, fields, param, bound), then: qualify(e.then, fields, param, bound), else: qualify(e.else, fields, param, bound) };
            default: return e;
        }
    };
    for (const a of c.aggregates) for (const ev of [...a.events, ...a.entities.flatMap(x => x.events)]) {
        const owner = ev.entity ? a.entities.find(x => x.name === ev.entity)?.fields : a.fields;
        for (const st of ev.statements) {
            if (st.kind !== 'update') continue;
            const list = owner?.find(f => f.name === st.collection)?.type;
            const record = list?.kind === 'list' && list.element.kind === 'record' ? c.records.find(r => r.name === (list.element as { name: string }).name) : undefined;
            if (!record) continue;
            const fields = record.fields.map(f => f.name);
            const bound = [st.param, 'event'];
            st.mappings = st.mappings.map(m => ({ ...m, value: qualify(m.value, fields, st.param, bound) }));
            st.adds = st.adds.map(x => ({ ...x, mappings: x.mappings.map(m => ({ ...m, value: qualify(m.value, fields, st.param, bound) })) }));
        }
    }
}

function check(c: ir.ContextIR, files: ast.File[], d: Diagnostics) {
    const node = <T extends AstNode>(is: (n: unknown) => n is T, name: string): AstNode =>
        files.flatMap(f => AstUtils.streamAllContents(f).filter(is).toArray()).find(n => (n as { name?: string }).name === name) ?? files[0]!;
    // the generated C# names the event e in a reaction's factory and in an On handler: a lambda or element named e there hides it
    const eventVariable = (where: string, at: AstNode, names: string[]) => {
        if (names.includes('e')) d.error(at, `${where}: e names the event in the generated code; call the parameter something else (x)`);
    };
    for (const cmd of c.commands) {
        const r = cmd.reactsTo;
        if (!r) continue;
        const exprs = [...r.mappings.map(m => m.value), ...(r.forEach ? [r.forEach.list, ...(r.forEach.where ? [r.forEach.where] : []), ...(r.forEach.times ? [r.forEach.times] : [])] : [])];
        eventVariable(`${cmd.name} reacts to ${r.aggregate}.${r.event}`, node(ast.isCommandDecl, cmd.name),
            [...exprs.flatMap(lambdaParams), ...(r.forEach ? [r.forEach.item, ...(r.forEach.number ? [r.forEach.number] : [])] : [])]);
    }
    for (const a of c.aggregates) for (const ev of [...a.events, ...a.entities.flatMap(x => x.events)]) {
        const params = ev.statements.flatMap(st => st.kind === 'apply' ? lambdaParams(st.value)
            : [...(st.kind === 'add' ? (st.forEach ? [st.forEach.item, ...lambdaParams(st.forEach.list)] : []) : [st.param, ...lambdaParams(st.where)]), ...(st.kind === 'remove' ? [] : st.mappings.flatMap(m => lambdaParams(m.value))),
                ...(st.kind === 'update' ? st.adds.flatMap(x => x.mappings.flatMap(m => lambdaParams(m.value))) : [])]);
        eventVariable(`${a.name}.${ev.name}`, node(ast.isAggregateDecl, a.name), params);
    }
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
                let inner: Scope = st.kind === 'add' ? evScope : { ...evScope, params: [{ name: st.param, type: element }] };
                if (st.kind === 'add' && st.forEach) {
                    const l = typeOf(st.forEach.list, evScope);
                    if ('error' in l) { d.error(at, `${a.name}.${e.name}: add ${st.collection} for each: ${l.error}`); continue; }
                    if (l.type.kind !== 'list' || l.type.optional) { d.error(at, `${a.name}.${e.name}: add ${st.collection} for each ${st.forEach.item} in …: ${typeText(l.type)} is no list`); continue; }
                    inner = { ...evScope, params: [{ name: st.forEach.item, type: l.type.element }] };
                }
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
                    const name = st.kind === 'rename' ? st.to : st.field;
                    const f = e.fields.find(x => x.name === name);
                    if (!f) d.error(at, `${a.name}.${e.name}: upcast ${name}: no field of the event`);
                    else if (st.kind === 'empty' && f.type.kind !== 'list') d.error(at, `${a.name}.${e.name}: upcast ${name} <- []: ${name} is no list`);
                }
            }
            if (e.version > 1 && !e.upcasts.some(u => u.from === e.version - 1)) d.error(at, `${a.name}.${e.name} is version ${e.version}: say how version ${e.version - 1} reads (upcast from ${e.version - 1} { … })`);
            if (e.to && !a.states.some(s => s.name === e.to)) d.error(at, `${a.name}.${e.name} moves to ${e.to}, which is no state of ${a.name}`);
            if (e.to && e.entity) d.error(at, `${a.name}.${e.entity}.${e.name}: only the aggregate's own events move its state`);
        }
        for (const ent of a.entities) {
            if (!ent.events.some(e => e.role === 'creates')) d.error(at, `entity ${ent.name} needs an event that creates it (event Added creates { … })`);
        }
        for (const k of a.key) {
            const f = a.fields.find(x => x.name === k);
            if (!f) { d.error(at, `key ${k} is no field of ${a.name}`); continue; }
            // a stream id is derived from Guid, string, int, long and DateOnly parts (Tarol-Net's IdPart); an id, a value
            // object of those and an enum (its name) become one
            const base = f.type.kind === 'builtin' ? f.type.name : f.type.kind === 'value' ? f.type.base : undefined;
            if (base !== undefined && !['Guid', 'String', 'Text', 'Int', 'Long', 'Date'].includes(base))
                d.error(at, `key ${k} of ${a.name} is ${base}; a key is made of Guid, String, Int, Long, Date, ids and enums (a time as its Date and an Int hour)`);
        }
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
        // Tarol-Net stores a root's state as one object whose "id", "version" and "schema" are its own (TPRM025)
        if (!a.extern) for (const f of a.fields.filter(f => ['id', 'version', 'schema'].includes(f.name)))
            d.error(at, `${a.name}.${f.name}: the state reserves the name ${f.name}; name the field after what it holds (e.g. profileVersion)`);
        // a field and an event are both members of the C# aggregate (a property and a nested record): one name, CS0102
        for (const f of [...a.fields, ...a.derived])
            if (a.events.some(e => e.name === f.name.charAt(0).toUpperCase() + f.name.slice(1)))
                d.error(at, `${a.name}.${f.name} has the name of its event ${f.name.charAt(0).toUpperCase() + f.name.slice(1)}; name the field after the state it holds (e.g. fromDetection)`);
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
            const started = a.events.find(e => e.name === 'Started' && params.every(p => e.fields.some(f => f.name === p.name)));
            if (cmd.kind === 'orStart' && !a.extern && !a.partial && !started)
                d.error(at, `${cmd.name}: starting ${a.name} by its key needs an event Started with the key fields (${params.map(p => p.name).join(', ')})`);
            // Started's other fields come from the command's inputs of the same name; an optional one without an input is empty
            if (cmd.kind === 'orStart' && started && !a.extern && !a.partial)
                for (const f of started.fields.filter(f => !params.some(p => p.name === f.name) && !f.type.optional)) {
                    const input = cmd.inputs.find(i => i.name === f.name);
                    if (!input) d.error(at, `${cmd.name}: starting ${a.name} raises Started, whose ${f.name} is no key field: give ${cmd.name} an input ${f.name}: ${typeText(f.type)}`);
                    else if (typeText(input.type) !== typeText(f.type)) d.error(at, `${cmd.name}: Started.${f.name} is ${typeText(f.type)}, the input ${f.name} is ${typeText(input.type)}`);
                }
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
            const to = first && !first.entity ? a.events.find(x => x.name === first.event)?.to : undefined;
            const start = to ? a.states.find(s => s.name === to) : undefined;
            if (start && !start.initial && !start.entry) d.error(at, `${cmd.name} creates ${a.name} in ${to}, which is no entry state: mark it (states …, ${to} entry) or start in ${a.states.find(s => s.initial)?.name}`);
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
            if (e.when) {
                const w = typeOf(e.when, guardScope);
                if ('error' in w) d.error(at, `${cmd.name}: emits ${ev.name} when: ${w.error}`);
                else if (w.type.kind !== 'builtin' || w.type.name !== 'Bool' || w.type.optional) d.error(at, `${cmd.name}: emits ${ev.name} when needs a condition, not ${typeText(w.type)}`);
                if (cmd.kind === 'create' && e === cmd.emits[0] && !e.entity) d.error(at, `${cmd.name}: a creating command always emits its first event; move the condition to a guard or skip when`);
                if (cmd.emits.every(x => x.when)) d.error(at, `${cmd.name}: every emits has a condition; say when nothing happens with skip when, and emit one event without when`);
            }
            if (entity && ev.role !== 'creates' && !e.at) d.error(at, `${cmd.name} emits ${entity.name}.${ev.name} on an existing ${entity.name}: say which one (at input.${lowerFirst(entity.name)})`);
            if (e.fromInput) {
                // the copies are written into the IR as mappings, so the checks below and the generators see plain `f <- input.f`
                const copies = ev.fields.filter(f => !e.mappings.some(m => m.field === f.name) && cmd.inputs.some(i => i.name === f.name));
                if (copies.length === 0) d.error(at, `${cmd.name}: emits ${ev.name} from input copies nothing (no field of ${ev.name} without a mapping has an input of its name); remove from input`);
                e.mappings.push(...copies.map(f => ({ field: f.name, value: { kind: 'path' as const, head: 'input', segments: [f.name] } })));
            }
            // emits E when x != null: the mappings read x as present
            const emitScope: Scope = e.when ? { ...guardScope, narrowed: [...(guardScope.narrowed ?? []), ...presentAfter(e.when)] } : guardScope;
            for (const f of ev.fields) {
                const m = e.mappings.find(x => x.field === f.name);
                if (!m) { if (!f.type.optional) d.error(at, `${cmd.name}: ${ev.name}.${f.name} has no value (${f.name} <- …)`); continue; }
                // a mapping may read the fields of an aggregate the command reads, as a guard may (copied into the event)
                const t = typeOf(m.value, emitScope);
                if ('error' in t) { d.error(at, `${cmd.name}: ${ev.name}.${f.name}: ${t.error}`); continue; }
                if (!assignable(t.type, f.type)) d.error(at, `${cmd.name}: ${ev.name}.${f.name} is ${typeText(f.type)}, the value is ${typeText(t.type)}`);
            }
            for (const m of e.mappings) if (!ev.fields.some(f => f.name === m.field)) d.error(at, `${cmd.name}: ${ev.name} has no field ${m.field}`);
        }
        if (cmd.reactsTo && !cmd.reactsTo.context) {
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
    for (const v of c.views) {
        const a = agg(v.aggregate);
        if (a) checkRowActions(c, v, a, node(ast.isViewDecl, v.name), s => node(ast.isScreenDecl, s), d);
    }
    // a copied column's list (D-34): the one list of the referenced aggregate with that column, unless `from` names it
    for (const l of c.lists) resolveCopies(c, l);
    for (const l of c.lists) {
        const a = agg(l.aggregate);
        if (a) checkList(c, l, a, node(ast.isListDecl, l.name), d);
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
            if (s.kind === 'given' || s.kind === 'when') {
                const cmd = c.commands.find(x => x.name === s.command);
                current = cmd?.aggregate;
                // -> x names the stream a step creates, or the one a keyed command found or started
                if (cmd && s.bind && cmd.kind !== 'create' && !cmd.key)
                    d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.command} -> ${s.bind}: ${s.command} acts on a ${cmd.aggregate} it is given (on <binding>); only a creating or keyed command names a new one`);
                continue;
            }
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
    for (const t of c.tests) for (const s of t.steps) {
        if (s.kind === 'finding' && !c.findings.some(f => f.code === s.code)) d.error(node(ast.isTestDecl, t.name), `${t.name}: then finding ${s.code}: ${c.name} declares no finding ${s.code}`);
        if (s.kind === 'finding' && c.findings.some(f => f.code === s.code && f.inCode)) d.error(node(ast.isTestDecl, t.name), `${t.name}: then finding ${s.code}: ${s.code} is implemented in code; test it where its rule is written`);
    }
    for (const f of c.findings) checkFinding(c, f, findingNode(files, f.code, c.name), d);
}

/** The declaration of a finding (the last of a code, which the duplicate check reports). */
function findingNode(files: ast.File[], code: string, context: string): AstNode {
    const found = files.filter(f => f.context === context).flatMap(f => f.declarations.filter(ast.isFindingDecl)).filter(x => x.name === code);
    return found.at(-1) ?? files[0]!;
}

const isClock = (n: string) => n === 'today' || n === 'now';
const readsClock = (e: ir.ExprIR) => freeNames(e).some(isClock);
const conjuncts = (e: ir.ExprIR): ir.ExprIR[] => e.kind === 'binary' && e.op === 'and' ? [...conjuncts(e.left), ...conjuncts(e.right)] : [e];
const flip: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
const bounds = { '<': 'Below', '<=': 'AtMost', '>': 'Above', '>=': 'AtLeast' } as const;
const printable = new Set(['String', 'Text', 'Int', 'Long', 'Decimal', 'Bool', 'Date', 'DateTime', 'Time', 'Duration']);

/** Every path in an expression (lambdas' bodies included). */
function paths(e: ir.ExprIR): Extract<ir.ExprIR, { kind: 'path' }>[] {
    switch (e.kind) {
        case 'path': return [e];
        case 'lambda': return paths(e.body);
        case 'binary': return [...paths(e.left), ...paths(e.right)];
        case 'not': return paths(e.operand);
        case 'call': return e.args.flatMap(paths);
        case 'if': return [...paths(e.condition), ...paths(e.then), ...paths(e.else)];
        case 'across': return paths(e.where);
        default: return [];
    }
}

/**
 * A finding (D-39): its code, severity, condition and message values, and how the server reads it (FD-1): the condition's
 * comparisons with today become range filters on the finding's row, the rest a condition the row computes; the row holds the
 * item's fields the finding reads and copies of the referenced items' (the lists' copied columns, D-34).
 */
function checkFinding(c: ir.ContextIR, f: ir.FindingIR, at: AstNode, d: Diagnostics) {
    const what = `finding ${f.code}`;
    const before = d.errors.length;
    const decl = at as ast.FindingDecl;
    const written = decl.$cstNode ? GrammarUtils.findNodeForProperty(decl.$cstNode, 'name')?.text : f.code;
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(f.code) || (written !== undefined && written !== f.code))
        d.error(at, `${what}: a code is kebab-case without spaces (rental-overdue): clients key its message by it`);
    const a = c.aggregates.find(x => x.name === f.aggregate);
    if (!a) { d.error(at, `${what}: unknown aggregate ${f.aggregate}`); return; }
    const scope: Scope = { context: c, inputs: [], creating: false, about: { item: f.item, aggregate: a } };
    const noClock = (where: string, e: ir.ExprIR) => {
        if (readsClock(e)) d.error(at, `${what}: ${where} reads ${freeNames(e).filter(isClock).join(', ')}; a finding's severity and values are the item's (today stands in its when)`);
    };
    const condition = (where: string, e: ir.ExprIR, s: Scope) => {
        const t = typeOf(e, s);
        if ('error' in t) { d.error(at, `${what}: ${where}: ${t.error}`); return; }
        if (t.type.kind !== 'builtin' || t.type.name !== 'Bool' || t.type.optional) d.error(at, `${what}: ${where} is ${typeText(t.type)}, not a condition`);
    };
    // c.system.state == Retired: a state name stands for a state of the type it is compared with
    for (const e of [...(f.condition ? [f.condition] : []), ...severityConditions(f.severity)]) qualifyStates(e, scope);
    if (f.condition) condition('when', f.condition, scope);
    const severities = (sv: ir.SeverityIR): void => {
        if (sv.kind === 'fixed') return;
        condition('severity if', sv.condition, scope);
        noClock('severity', sv.condition);
        severities(sv.then);
        severities(sv.else);
    };
    severities(f.severity);
    const seen = new Set<string>();
    // a value is read where the finding holds: what its when compares with null is present (names c.host.name after c.host != null)
    const holding: Scope = { ...scope, narrowed: f.condition ? presentAfter(f.condition) : [] };
    for (const n of f.names) {
        const t = typeOf(n.value, holding);
        const text = exprText(n.value);
        if ('error' in t) { d.error(at, `${what}: names ${text}: ${t.error}`); continue; }
        noClock(`names ${text}`, n.value);
        const base = t.type.kind === 'value' ? t.type.base : t.type.kind === 'builtin' ? t.type.name : undefined;
        if (t.type.kind !== 'enum' && !(base && printable.has(base)))
            d.error(at, `${what}: names ${text} is ${typeText(t.type)}, which a message can't print (a text, number, date, time, duration, yes/no or enum is; name what a reader knows it by, ${text}.name)`);
        const pii = n.value.kind === 'path' ? resolvePath(n.value, scope) : undefined;
        if (pii && !('error' in pii) && (pii.last?.pii || (pii.target.kind === 'field' && pii.target.field.pii))) d.error(at, `${what}: names ${text} is personal data; a finding's values are plain text for every reader`);
        if (!/^[A-Za-z][A-Za-z0-9]*$/.test(n.name)) d.error(at, `${what}: names ${text}: name it (${text} as <name>)`);
        else if (seen.has(n.name)) d.error(at, `${what}: two values named ${n.name}; name one (… as <name>)`);
        seen.add(n.name);
    }
    for (const [lang, text] of Object.entries(f.labels)) {
        for (const m of text.matchAll(/\{([^}]*)\}/g)) {
            if (!seen.has(m[1]!)) d.error(at, `${what}: the ${lang} message's {${m[1]}} has no value (names …${seen.size > 0 ? `; it has ${[...seen].map(x => `{${x}}`).join(', ')}` : ''})`);
        }
    }
    if (f.inCode || !f.condition || d.errors.length > before) return;
    f.plan = planFinding(c, f, a, scope, at, d);
}

function planFinding(c: ir.ContextIR, f: ir.FindingIR, a: ir.AggregateIR, scope: Scope, at: AstNode, d: Diagnostics): ir.FindingPlan | undefined {
    const what = `finding ${f.code}`;
    const before = d.errors.length;
    const plan: ir.FindingPlan = { columns: [], holds: [], ranges: [], extremes: [], computed: [] };
    const own = (name: string) => { if (!plan.columns.some(x => x.name === name && !x.copy)) plan.columns.push({ name, sort: false, descending: false, defaultSort: false }); };
    /** The row's column of an item path (r.dueOn, r.station.name): an own column, or a copy through a reference. */
    const column = (p: Extract<ir.ExprIR, { kind: 'path' }>): string | undefined => {
        if (p.head !== f.item) return undefined;
        const [first, second, ...rest] = p.segments;
        if (!first) return undefined;                                     // the item itself: its id
        own(first);
        if (!second) return first;
        const ref = a.fields.find(x => x.name === first);
        if (ref?.type.kind !== 'id') return first;                       // a member of a value or record (typing checked it)
        // two references (l.target.system.state): the copy a list of the first one's aggregate holds (columns system.state there)
        const via = rest.length === 1 ? copyColumn(c, ref.type.aggregate, second, rest[0]!) : undefined;
        if (rest.length > 0 && !via) { d.error(at, `${what}: ${[p.head, ...p.segments].join('.')} follows ${rest.length + 1} references; a finding reads two through a copy: add the column ${second}.${rest.join('.')} to a list of ${ref.type.aggregate}`); return undefined; }
        const member = via ? via.column : second;
        const name = first + member[0]!.toUpperCase() + member.slice(1);
        if (!plan.columns.some(x => x.name === name)) plan.columns.push({ name, sort: false, descending: false, defaultSort: false, copy: { reference: first, member, ...(via ? { list: via.list } : {}) } });
        return name;
    };
    const read = (e: ir.ExprIR) => { for (const p of paths(e)) column(p); };
    const clockSide = (e: ir.ExprIR): { clock: 'today' | 'now', offsetMs: number } | undefined => {
        if (e.kind === 'path' && e.segments.length === 0 && isClock(e.head)) return { clock: e.head as 'today', offsetMs: 0 };
        if (e.kind === 'binary' && (e.op === '+' || e.op === '-') && e.left.kind === 'path' && e.left.segments.length === 0 && isClock(e.left.head)
            && e.right.kind === 'literal' && e.right.literal.kind === 'duration') {
            return { clock: e.left.head as 'today', offsetMs: (e.op === '-' ? -1 : 1) * e.right.literal.ms };
        }
        return undefined;
    };
    const compare = (e: ir.ExprIR) => {
        if (e.kind !== 'binary' || !(e.op in flip)) return undefined;
        const right = clockSide(e.right), left = clockSide(e.left);
        if (right && !readsClock(e.left)) return { other: e.left, op: e.op as keyof typeof bounds, ...right };
        if (left && !readsClock(e.right)) return { other: e.right, op: flip[e.op] as keyof typeof bounds, ...left };
        return undefined;
    };
    const refuse = (e: ir.ExprIR, why: string) => d.error(at, `${what}: ${exprText(e)}: ${why}`);
    let narrowed: string[] = [];
    for (const atom of conjuncts(f.condition!)) {
        const s: Scope = { ...scope, narrowed };
        narrowed = [...narrowed, ...presentAfter(atom)];
        if (!readsClock(atom)) { plan.holds.push(atom); read(atom); continue; }
        const days = (x: { clock: string, offsetMs: number }) => x.clock !== 'today' || x.offsetMs % 86_400_000 === 0;
        const cmp = compare(atom);
        if (cmp) {
            if (!days(cmp)) { refuse(atom, 'today moves by whole days (today - 7 d)'); continue; }
            const t = typeOf(cmp.other, s);
            const want = cmp.clock === 'today' ? 'Date' : 'DateTime';
            if ('error' in t) continue;                                   // reported by the condition's check
            if (t.type.kind !== 'builtin' || t.type.name !== want) { refuse(atom, `${cmp.clock} is compared with a ${want}, not ${typeText(t.type)}`); continue; }
            let name = cmp.other.kind === 'path' ? column(cmp.other) : undefined;
            // a date the item's fields give (a.rotatedOn + days(a.rotationDays)): a computed column of the row
            if (!name && cmp.other.kind !== 'path' && freeNames(cmp.other).every(n => n === f.item)) {
                name = `${f.code.replace(/-([a-z0-9])/g, (_, x: string) => x.toUpperCase())}${want === 'Date' ? 'Date' : 'Time'}${plan.computed.length > 0 ? plan.computed.length + 1 : ''}`;
                plan.computed.push({ name, value: cmp.other, type: want, present: s.narrowed ?? [] });
                read(cmp.other);
            }
            if (!name) { refuse(atom, `compare a field of ${f.item} with ${cmp.clock} (${f.item}.<field> ${cmp.op} ${cmp.clock} ± n d): the server reads it as a range of the field's column`); continue; }
            plan.ranges.push({ column: name, bound: bounds[cmp.op], clock: cmp.clock, offsetMs: cmp.offsetMs });
            continue;
        }
        // any(r.blocks, b => b.until < today): the list's earliest or latest date, as a column of the row
        if (atom.kind === 'call' && (atom.fn === 'any' || atom.fn === 'all') && atom.args.length === 2 && atom.args[1]!.kind === 'lambda') {
            const [list, fn] = atom.args as [ir.ExprIR, Extract<ir.ExprIR, { kind: 'lambda' }>];
            const inner = compare(fn.body);
            const listColumnName = list.kind === 'path' && list.head === f.item && list.segments.length === 1 ? list.segments[0]! : undefined;
            const field = a.fields.find(x => x.name === listColumnName);
            const element = field?.type.kind === 'list' ? field.type.element : undefined;
            const record = element?.kind === 'record' ? c.records.find(r => r.name === element.name) : undefined;
            const member = inner?.other.kind === 'path' && inner.other.head === fn.param && inner.other.segments.length === 1 ? record?.fields.find(x => x.name === (inner.other as { segments: string[] }).segments[0]) : undefined;
            const want = inner?.clock === 'today' ? 'Date' : 'DateTime';
            if (inner && listColumnName && record && member && !member.type.optional && member.type.kind === 'builtin' && member.type.name === want && days(inner)) {
                const earliest = (atom.fn === 'any') === (inner.op === '<' || inner.op === '<=');
                const fnName = earliest ? 'min' : 'max';
                const name = `${listColumnName}${fnName === 'min' ? 'Earliest' : 'Latest'}${member.name[0]!.toUpperCase()}${member.name.slice(1)}`;
                own(listColumnName);
                plan.extremes.push({ name, list: listColumnName, param: fn.param, member: member.name, fn: fnName, type: want, empty: fnName === 'min' ? 'MaxValue' : 'MinValue' });
                plan.ranges.push({ column: name, bound: bounds[inner.op], clock: inner.clock, offsetMs: inner.offsetMs });
                continue;
            }
            refuse(atom, `${atom.fn} reads ${inner?.clock ?? 'the clock'} where the server can't: inside ${atom.fn}(…) compare one required date of a list of records with it (${atom.fn}(${f.item}.<list>, x => x.<date> < today))`);
            continue;
        }
        refuse(atom, 'today (or now) stands only in a comparison of a date with it (r.due < today - 7 d), joined to the rest by and: not inside or, not, if or a calculation, so that the server reads it as a range');
    }
    for (const sv of severityConditions(f.severity)) read(sv);
    for (const n of f.names) read(n.value);
    // a finding about X is listed to whoever may read X; a role that may read X only where it owns the item reads the findings
    // of its own (an IFindingScope over the owner column)
    const owners = new Set<string>();
    for (const r of c.roles) for (const g of r.grants) {
        if (g.action !== 'read' || !g.condition || !g.targets.some(t => t.kind === 'aggregate' && t.name === a.name)) continue;
        const cond = g.condition;
        const sides = cond.kind === 'binary' && cond.op === '==' ? [cond.left, cond.right] : [];
        const fieldSide = sides.find(x => x.kind === 'path' && x.segments.length === 0 && a.fields.some(y => y.name === x.head && y.type.kind === 'builtin' && y.type.name === 'User' && !y.type.optional));
        const userSide = sides.find(x => x.kind === 'path' && x.head === 'currentUser' && x.segments.length === 0);
        if (fieldSide && userSide) owners.add((fieldSide as { head: string }).head);
        else d.error(at, `${what}: ${r.name} may read ${a.name} only where ${exprText(cond)}; findings are restricted by an owner column (where <field> == currentUser), so say it that way or keep the finding off ${a.name}`);
    }
    if (owners.size > 1) d.error(at, `${what}: roles read ${a.name} by ${[...owners].join(' and ')}; findings are restricted by one owner column`);
    if (owners.size === 1) { plan.owner = [...owners][0]!; own(plan.owner); }
    if (plan.holds.length === 0 && plan.ranges.length === 0 && d.errors.length === before) refuse(f.condition!, 'reads nothing of the item');
    // the row is a list's row: the same checks of its columns, copies and events
    const row: ir.ListIR = { name: what, aggregate: a.name, version: f.version, columns: plan.columns, filters: [], labels: {}, docs: [], picker: false };
    resolveCopies(c, row);
    checkList(c, row, a, at, d);
    for (const col of plan.columns.filter(x => !x.copy)) {
        const field = a.fields.find(x => x.name === col.name);
        if (field?.type.kind === 'list' && listColumn(field.type) !== 'json' && plan.extremes.some(x => x.list === col.name)) refuse({ kind: 'path', head: f.item, segments: [col.name] }, 'a list of values has no dates to compare');
    }
    return d.errors.length > before ? undefined : plan;
}

/** Qualifies a bare state or enum member compared with another aggregate's state or an enum (x.system.state == Retired → SoftwareSystem.Retired). */
function qualifyStates(e: ir.ExprIR, s: Scope) {
    if (e.kind === 'binary' && (e.op === '==' || e.op === '!=')) {
        for (const [bare, other] of [[e.left, e.right], [e.right, e.left]] as const) {
            if (bare.kind !== 'path' || bare.segments.length > 0) continue;
            const t = typeOf(other, s);
            const owner = 'error' in t || t.type.kind !== 'enum' ? undefined : s.context.aggregates.find(a => `${a.name}State` === (t.type as { name: string }).name);
            if (owner?.states.some(x => x.name === bare.head)) Object.assign(bare, { head: owner.name, segments: [bare.head] });
            // l.account.kind == Service: the member of the other side's enum, though another enum has a Service too
            const en = !owner && !('error' in t) && t.type.kind === 'enum' ? s.context.enums.find(x => x.name === (t.type as { name: string }).name) : undefined;
            if (en?.members.some(m => m.name === bare.head)) Object.assign(bare, { head: en.name, segments: [bare.head] });
        }
    }
    if (e.kind === 'binary') { qualifyStates(e.left, s); qualifyStates(e.right, { ...s, narrowed: [...(s.narrowed ?? []), ...presentRight(e.op, e.left)] }); }
    else if (e.kind === 'not') qualifyStates(e.operand, s);
    else if (e.kind === 'if') { qualifyStates(e.condition, s); qualifyStates(e.then, s); qualifyStates(e.else, s); }
}

/** The conditions of a severity's if … then … else. */
export function severityConditions(s: ir.SeverityIR): ir.ExprIR[] {
    return s.kind === 'fixed' ? [] : [s.condition, ...severityConditions(s.then), ...severityConditions(s.else)];
}

/** A copied column's list (D-34): the one list of the referenced aggregate with that column, unless `from` names it. */
function resolveCopies(c: ir.ContextIR, l: ir.ListIR) {
    const a = c.aggregates.find(x => x.name === l.aggregate);
    for (const col of l.columns) {
        if (!col.copy || col.copy.list) continue;
        const r = a?.fields.find(x => x.name === col.copy!.reference);
        const found = r?.type.kind === 'id' ? c.lists.filter(x => x.aggregate === (r.type as { aggregate: string }).aggregate && x.columns.some(y => y.name === col.copy!.member)) : [];
        if (found.length === 1) col.copy.list = found[0]!.name;
    }
}

/** A list's row: its copies, columns, filters, sorts and caller column (a finding's row too, FD-1). */
function checkList(c: ir.ContextIR, l: ir.ListIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics) {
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

/** A command on a view's rows (D-43): records the view shows, a Bool `when`, a command on the aggregate, inputs that fit. */
function checkRowActions(c: ir.ContextIR, v: ir.ViewIR, a: ir.AggregateIR, at: AstNode, screen: (name: string) => AstNode, d: Diagnostics) {
    for (const r of v.rowActions) {
        const where = `${v.name}: on ${r.field}`;
        const field = a.fields.find(f => f.name === r.field);
        const element = field && (field.type.kind === 'list' ? field.type.element : field.type);
        const record = element?.kind === 'record' ? c.records.find(x => x.name === element.name) : undefined;
        if (!field || !v.fields.includes(r.field)) { d.error(at, `${where}: the view shows no field ${r.field}`); continue; }
        if (!record) { d.error(at, `${where}: ${r.field} holds no records (a record, or a list of them)`); continue; }
        const member = (m: string) => record.fields.find(f => f.name === m);
        if (r.when) {
            const w = member(r.when);
            if (!w) d.error(at, `${where}: ${record.name} has no member ${r.when}`);
            else if (!(w.type.kind === 'builtin' && w.type.name === 'Bool' && !w.type.optional)) d.error(at, `${where}: when ${r.when} is not a Bool`);
        }
        const cmd = c.commands.find(x => x.name === r.command);
        if (!cmd) continue;
        if (cmd.aggregate !== a.name || cmd.kind === 'create' || cmd.internal) {
            d.error(at, `${where}: ${r.command} doesn't change a ${a.name} from outside (a command on ${a.name}, not creating, not internal)`);
            continue;
        }
        for (const [input, members] of [...Object.entries(r.fill).map(([i, m]) => [i, [m]] as const), ...Object.entries(r.choose)]) {
            const target = cmd.inputs.find(f => f.name === input);
            if (!target) { d.error(at, `${where}: ${r.command} has no input ${input}`); continue; }
            for (const m of members) {
                const t = member(m)?.type;
                if (!t) d.error(at, `${where}: ${record.name} has no member ${m}`);
                // a chosen value may be empty on a row: the form leaves it out
                else if (!assignable(r.choose[input] ? { ...t, optional: target.type.optional } : t, target.type))
                    d.error(at, `${where}: ${record.name}.${m} doesn't fit ${r.command}.${input}`);
            }
        }
        const screens = c.screens.filter(s => s.shows.some(x => x.kind === 'view' && x.name === v.name));
        for (const s of screens.filter(s => !s.actions.includes(r.command)))
            d.error(screen(s.name), `${s.name} shows ${v.name}, whose ${r.field} offers ${r.command}: add it to the screen's actions`);
    }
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
