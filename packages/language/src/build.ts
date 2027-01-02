// From parsed files to the IR (ir.ts), with the checks a generator relies on. A diagnostic names its file and line.
import { AstUtils, GrammarUtils, type AstNode, type LangiumDocument } from 'langium';
import * as ast from './language/generated/ast.js';
import * as ir from './ir.js';
import { barcodeFormats, callsIn, columnType, copiedStateOwners, copyColumn, exprText, freeNames, hasEndpoint, lambdaParams, listColumn, orderable, pickerLabel, pickerOf, referenceOf, required, rowAggregate, sameType, testEvent, drainedEvent, kebab, typeText } from './ir.js';
import { snake, unsealed } from './lock.js';
import { takeName } from './tasks.js';
import { calendarAggregate, weekOf } from './calendars.js';
import { checkPlans, onPlans, resolvePlans } from './plans.js';
import { checkFormattedTexts, textRules } from './texts.js';
import { asksRole, existingEntity, fanOutScope, letField, presentAfter, presentLets, presentRight, contextsWith, registerContexts, resolvePath, reverseQuestion, rowsSource, typeOf, valueScopeOf, type Scope } from './typing.js';

export interface Diagnostic { severity: 'error' | 'warning', message: string, file: string, line: number }

export class Diagnostics {
    readonly items: Diagnostic[] = [];
    constructor(private readonly fileOf: (node: AstNode) => string) {}
    error(node: AstNode, message: string) { this.add('error', node, message); }
    warning(node: AstNode, message: string) { this.add('warning', node, message); }
    private add(severity: Diagnostic['severity'], node: AstNode, message: string) {
        this.items.push({ severity, message, ...this.source(node) });
    }
    /** Where the model declares `node`: what a generator's refusal names. */
    source(node: AstNode): ir.SourceIR { return { file: this.fileOf(node), line: (node.$cstNode?.range.start.line ?? 0) + 1 }; }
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

const constraint = (c: Exclude<ast.Constraint, ast.TextRule>): ir.ConstraintIR => {
    if (ast.isLengthConstraint(c)) return { kind: 'length', min: c.min === undefined ? undefined : Number(c.min), max: Number(c.max) };
    if (ast.isRangeConstraint(c)) return { kind: 'range', min: c.min, max: c.max };
    if (ast.isMinConstraint(c)) return { kind: 'min', value: c.value };
    if (ast.isMaxConstraint(c)) return { kind: 'max', value: c.value };
    if (ast.isScaleConstraint(c)) return { kind: 'scale', digits: Number(c.digits) };
    if (ast.isCountConstraint(c)) return { kind: 'count', min: Number(c.min), max: Number(c.max) };
    if (ast.isPatternConstraint(c)) return { kind: 'pattern', pattern: unquote(c.pattern) };
    return { kind: (c as ast.KeywordConstraint).keyword } as ir.ConstraintIR;
};

/** The constraints of a value; a formatted text's rules are read elsewhere (texts.ts), which also refuses them on anything else. */
const constraints = (list: ast.Constraint[]) => list.flatMap(c => ast.isTextRule(c) ? [] : [constraint(c)]);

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
    const foreign = contextOf(target) === contextOf(t) ? {} : { context: contextOf(target) };
    if (ast.isValueDecl(target)) return { kind: 'value', name: target.name, base: target.base as ir.Builtin, optional, ...foreign };
    if (ast.isRecordDecl(target)) return { kind: 'record', name: target.name, optional, ...foreign };
    if (ast.isEnumDecl(target)) return { kind: 'enum', name: target.name, optional, ...foreign };
    if (ast.isAggregateDecl(target)) return { kind: 'id', aggregate: target.name, context: contextOf(target), optional };
    d.error(t, `${target.name} is an entity: refer to it through its aggregate`);
    return { kind: 'builtin', name: 'Guid', optional };
}

function field(f: ast.Field, d: Diagnostics): ir.FieldIR {
    // a formatted text's rules, and a plan's, are read by texts.ts and plans.ts
    const t = type(f.type, d), formatted = f.type.builtin === 'FormattedText', ruled = formatted || onPlans(t);
    // a command's place is refused as pii by plans.ts: it is required, and personal data couldn't be
    if (f.pii && !t.optional && !(ir.isPlace(t) && ast.isCommandDecl(f.$container))) d.error(f, `personal data must be optional (${f.name}: ${typeText(t)}?): an erased subject reads as null`);
    return {
        name: f.name, type: t, pii: f.pii, piiSubject: f.subject, extern: f.extern || undefined, constraints: ruled ? [] : constraints(f.constraints), labels: labels(f.labels), docs: docs(f.docs),
        initial: f.initial ? literal(f.initial) : f.initialName ? { kind: 'name', name: f.initialName } : undefined,
        scan: f.scan ? f.scan.formats.map(unquote) : undefined, text: formatted ? textRules(f, d) : undefined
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
            ...(u.event ? { event: u.event } : {}), from: Number(u.version), code: u.code,
            steps: u.steps.map(st => ast.isUpcastSet(st) ? { kind: 'set' as const, field: st.field, value: literal(st.value) }
                : ast.isUpcastEmpty(st) ? { kind: 'empty' as const, field: st.field }
                : ast.isUpcastCopy(st) ? { kind: 'copy' as const, field: st.field, from: st.from }
                : ast.isUpcastMember(st) ? { kind: 'member' as const, field: st.field, member: st.member }
                : { kind: 'rename' as const, from: (st as ast.UpcastRename).from, to: (st as ast.UpcastRename).to })
        })).sort((x, y) => (x.event ?? '').localeCompare(y.event ?? '') || x.from - y.from)
    };
}

function derived(x: ast.DerivedDecl, d: Diagnostics): ir.DerivedIR {
    return { name: x.name, type: type(x.type, d), value: expression(x.value), hidden: x.hidden, docs: docs(x.docs) };
}

function invariant(i: ast.InvariantDecl, d: Diagnostics): ir.InvariantIR {
    return { name: i.name, condition: expression(i.condition), error: errorRef(i.error, i, d), docs: docs(i.docs) };
}

/** `searchable title name, notes weight C, owner exact`: one line per aggregate or entity, weights A to D. */
function search(owner: string, members: (ast.AggregateMember | ast.EntityMember)[], d: Diagnostics): ir.SearchMemberIR[] | undefined {
    const decls = members.filter(ast.isSearchableDecl);
    if (decls.length > 1) d.error(decls[1]!, `${owner}: one searchable line (searchable title name, notes weight C)`);
    if (decls.length === 0) return undefined;
    return decls.flatMap(x => x.members).map(m => {
        if (m.weight !== undefined && !['A', 'B', 'C', 'D'].includes(m.weight)) d.error(m, `${owner}: searchable ${m.field} weight ${m.weight}: a weight is A, B, C or D`);
        const weight = (['A', 'B', 'C', 'D'].includes(m.weight ?? '') ? m.weight : m.title ? 'A' : 'B') as ir.SearchMemberIR['weight'];
        if (m.exact && m.weight !== undefined) d.error(m, `${owner}: searchable ${m.field} exact: an exact value has no weight; drop weight ${m.weight}`);
        return { name: m.field, title: m.title, weight, exact: m.exact };
    });
}

function aggregate(a: ast.AggregateDecl, d: Diagnostics): ir.AggregateIR {
    const states = a.members.filter(ast.isStatesDecl).flatMap(s => s.states)
        .map(s => ({ name: s.name, initial: s.initial, entry: s.entry, labels: labels(s.labels) }));
    if (states.length > 0 && !states.some(s => s.initial)) states[0]!.initial = true;
    const labelled = a.members.filter(ast.isStatesDecl).filter(s => s.labels);
    if (labelled.length > 1) d.error(labelled[1]!, `${a.name}: the state field is labelled twice; label it on one states line`);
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
        stateLabels: labels(labelled[0]?.labels),
        entities: a.members.filter(ast.isEntityDecl).map(e => ({
            name: e.name, collection: e.collection,
            fields: e.members.filter(ast.isField).map(f => field(f, d)),
            events: e.members.filter(ast.isEventDecl).map(x => event(x, e.name, d)),
            invariants: e.members.filter(ast.isInvariantDecl).map(i => invariant(i, d)),
            derived: e.members.filter(ast.isDerivedDecl).map(x => derived(x, d)),
            search: search(`${a.name}.${e.name}`, e.members, d),
            docs: docs(e.docs)
        })),
        events: a.members.filter(ast.isEventDecl).map(x => event(x, undefined, d)),
        invariants: a.members.filter(ast.isInvariantDecl).map(i => invariant(i, d)),
        derived: a.members.filter(ast.isDerivedDecl).map(x => derived(x, d)),
        search: search(a.name, a.members, d),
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
        if (Object.keys(first.stateLabels).length === 0) first.stateLabels = a.stateLabels;
        first.entities.push(...a.entities);
        first.events.push(...a.events);
        first.invariants.push(...a.invariants);
        first.derived.push(...a.derived);
        if (a.search) first.search = [...(first.search ?? []), ...a.search];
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

function read(r: ast.ReadDecl): ir.ReadIR {
    return {
        aggregate: r.aggregate.ref?.name ?? r.aggregate.$refText,
        context: r.aggregate.ref ? contextOf(r.aggregate.ref) : contextOf(r),
        at: r.path ? expression({ $type: 'PathExpression', path: r.path } as ast.PathExpression) : undefined, optional: r.optional
    };
}

// the values of `amr` (RFC 8176) that say more than a password: a hardware or software key, several factors, a one-time password,
// a code by text message, a smart card, a fingerprint, a face; and Tarol-Net's own: a code by e-mail
const SIGN_IN_FACTORS = ['hwk', 'swk', 'mfa', 'otp', 'sms', 'sc', 'fpt', 'face', 'email'];

function signIn(c: ast.CommandDecl, d: Diagnostics): Pick<ir.CommandIR, 'signIn'> {
    const [first, second] = c.members.filter(ast.isSignInDecl);
    if (!first) return {};
    if (second) d.error(second, `${c.name} says signIn twice`);
    const maxAgeMs = durationMs(first.maxAge);
    // what Tarol-Net's ChangeRoles.FreshSignIn takes; auth_time is in whole seconds
    if (maxAgeMs < 1000 || maxAgeMs > 86_400_000 || maxAgeMs % 1000 !== 0) d.error(first, `${c.name}: signIn within takes whole seconds from 1 s to 1 d`);
    if (c.internal) d.error(first, `${c.name} is internal: nobody signs in for it; put signIn on the command a person runs`);
    for (const f of first.factors.filter(x => !SIGN_IN_FACTORS.includes(x)))
        d.error(first, `${c.name}: ${f} is no factor of a sign-in; write some of ${SIGN_IN_FACTORS.join(', ')}, or secondFactor for the application's own choice`);
    return { signIn: { maxAgeMs, secondFactor: first.secondFactor, factors: [...new Set(first.factors)] } };
}

function command(c: ast.CommandDecl, d: Diagnostics): ir.CommandIR {
    const transitions = c.members.find(ast.isTransitionsDecl);
    const reacts = c.members.find(ast.isReactsToDecl);
    const schedule = c.members.find(ast.isScheduleDecl);
    return {
        name: c.name, source: d.source(c), aggregate: c.aggregate.ref?.name ?? c.aggregate.$refText,
        kind: c.creates ? 'create' : c.orStart ? 'orStart' : 'change', inCode: c.code, internal: c.internal, unfreezes: c.unfreezes,
        ...signIn(c, d),
        inputs: c.members.filter(ast.isField).map(f => field(f, d)),
        route: route(c.members.find(ast.isRouteDecl)),
        reads: c.members.filter(ast.isReadDecl).map(r => read(r)),
        key: c.key.length > 0 ? c.key.map(expression) : undefined,
        implements: c.members.filter(ast.isImplementsDecl).flatMap(x => x.names),
        loads: (() => { const l = c.members.find(ast.isLoadsDecl); return l ? { name: l.name, type: type(l.type, d), function: unquote(l.function) } : undefined; })(),
        does: (() => { const x = c.members.find(ast.isDoesDecl); return x ? { behaviour: x.behaviour, args: x.args.map(expression) } : undefined; })(),
        transitions: transitions ? { from: transitions.from, to: transitions.to } : undefined,
        skips: c.members.filter(ast.isSkipDecl).map(x => expression(x.condition)),
        lets: c.members.filter(ast.isLetDecl).map(l => ({ name: l.name, value: expression(l.value), pii: false, docs: docs(l.docs) })),
        guards: c.members.filter(ast.isGuardDecl).map(g => ({
            name: g.name, condition: g.condition ? expression(g.condition) : undefined, inCode: g.code,
            error: errorRef(g.error, g, d), docs: docs(g.docs), field: g.field
        })),
        emits: c.members.filter(ast.isEmitDecl).map(e => {
            const [first, second] = e.event.split('.');
            return {
                event: second ?? first!, entity: second ? first : undefined,
                at: e.at ? expression({ $type: 'PathExpression', path: e.at } as ast.PathExpression) : undefined,
                fromInput: e.fromInput, when: e.when ? expression(e.when) : undefined, ...(e.otherwise ? { otherwise: true as const } : {}),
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
        help: labels(c.members.find(ast.isHelpDecl)?.labels),
        docs: docs(c.docs)
    };
}

function operation(o: ast.OperationDecl, d: Diagnostics): ir.OperationIR {
    const refuse = (is: (m: unknown) => boolean, what: string) => {
        const m = o.members.find(is);
        if (m) d.error(m, `${o.name}: ${what} belongs to a command; an operation changes nothing (run a command from its code to change an aggregate)`);
    };
    refuse(ast.isEmitDecl, 'emits');
    refuse(ast.isTransitionsDecl, 'transitions');
    refuse(ast.isGuardDecl, 'guard');
    if (!o.code) d.error(o, `${o.name}: an operation's behaviour is hand-written: say operation ${o.name} implemented in code`);
    for (const [is, what] of [[ast.isRouteDecl, 'route'], [ast.isReturnsDecl, 'returns']] as const) {
        const twice = o.members.filter(is as (m: unknown) => m is ast.OperationMember)[1];
        if (twice) d.error(twice, `${o.name} says ${what} twice; keep one`);
    }
    const r = o.members.find(ast.isReturnsDecl);
    if (r?.file && r.file !== 'File') d.error(r, `${o.name}: returns ${r.file} ${r.contentType}: only File has a content type (returns File "application/pdf")`);
    if (r?.contentType && !/^[\w.+-]+\/[\w.+-]+$/.test(unquote(r.contentType))) d.error(r, `${o.name}: returns File ${r.contentType}: a content type is type/subtype ("application/pdf", "text/csv")`);
    return {
        name: o.name, inputs: o.members.filter(ast.isField).map(f => field(f, d)), route: route(o.members.find(ast.isRouteDecl)),
        reads: o.members.filter(ast.isReadDecl).map(x => read(x)),
        ...(r ? { returns: r.type ? { kind: 'value' as const, type: type(r.type, d) } : { kind: 'file' as const, contentType: unquote(r.contentType!) } } : {}),
        raises: o.members.filter(ast.isRaisesDecl).flatMap(x => x.errors.map(e => errorRef(e, x, d))),
        docs: docs(o.docs)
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

/**
 * A grant's targets that its own context declares. Another context's is refused, and no grant: the generated role map names the
 * context's own types, so `can read Beta.Summary` would grant this context's Summary, or nothing that exists.
 */
function ownTargets(r: ast.RoleDecl, g: ast.Grant, d: Diagnostics) {
    const own = contextOf(r);
    return g.targets.filter(t => {
        const context = t.ref ? contextOf(t.ref) : own;
        if (context === own) return true;
        const claim = r.claim ? unquote(r.claim) : kebab(r.name);
        d.error(g, `${r.name}: can ${g.action} ${t.$refText}: a role grants what its own context declares; grant it in a role of ${context} with the same claim (role ${r.name} claim "${claim}")`);
        return false;
    });
}

/**
 * `can work ManagerReview` (D-65): the task's outcome commands and the task itself, where the caller is its assignee:
 * `can execute <outcomes> where assignee != null and assignee == currentUser raises NotYour<Task>` and `can read <Task>`
 * on the same condition.
 */
function workGrants(r: ast.RoleDecl, g: ast.Grant, d: Diagnostics): ir.GrantIR[] {
    if (g.condition) d.error(g, 'can work takes no where: the task\'s assignee is the condition');
    return ownTargets(r, g, d).flatMap((t): ir.GrantIR[] => {
        const task = t.ref;
        if (!ast.isTaskDecl(task)) { d.error(g, `can work ${t.$refText}: ${t.$refText} is no task (can work names a task, can execute its commands)`); return []; }
        const context = AstUtils.getContainerOfType(task, ast.isFile)!.context;
        const assignee: ir.ExprIR = { kind: 'path', head: 'assignee', segments: [] };
        const condition: ir.ExprIR = { kind: 'binary', op: 'and',
            left: { kind: 'binary', op: '!=', left: assignee, right: { kind: 'literal', literal: { kind: 'null' } } },
            right: { kind: 'binary', op: '==', left: assignee, right: { kind: 'path', head: 'currentUser', segments: [] } } };
        const error: ir.ErrorRef = { context, aggregate: task.name, name: `NotYour${task.name}` };
        if (!task.candidates) return [
            { action: 'execute' as const, targets: task.outcomes.map(o => ({ kind: 'command' as const, name: o.command })), condition, error },
            { action: 'read' as const, targets: [{ kind: 'aggregate' as const, name: task.name }], condition }
        ];
        // a group inbox: the candidates take it and read it; the one who took it runs the outcomes
        const offered: ir.ExprIR = { kind: 'call', fn: 'any', args: [{ kind: 'path', head: 'candidates', segments: [] },
            { kind: 'lambda', param: 'c', body: { kind: 'binary', op: '==', left: { kind: 'path', head: 'c', segments: [] }, right: { kind: 'path', head: 'currentUser', segments: [] } } }] };
        return [
            { action: 'execute' as const, targets: task.outcomes.map(o => ({ kind: 'command' as const, name: o.command })), condition, error },
            { action: 'execute' as const, targets: [{ kind: 'command' as const, name: takeName(task) }], condition: offered, error },
            { action: 'read' as const, targets: [{ kind: 'aggregate' as const, name: task.name }], condition: { kind: 'binary', op: 'or', left: condition, right: offered } }
        ];
    });
}

/** A step that needs the reactions of the test's store: it runs them, or looks at the ones that wait. */
export const runsReactions = (s: ir.TestStepIR) => s.kind === 'reactions' || s.kind === 'later' || s.kind === 'waits' || s.kind === 'runs';

/** The tests of a context; one that starts from another (D-87) begins with all its steps, so nobody who reads the model has to follow it. */
function tests(context: string, declared: ast.TestDecl[], d: Diagnostics): ir.TestIR[] {
    const named = new Map<string, ast.TestDecl>();
    for (const t of declared) {
        if (named.has(t.name)) d.error(t, `test ${t.name} is declared twice in ${context}; the generated test needs a name of its own`);
        else named.set(t.name, t);
    }
    const own = new Map([...named.values()].map(t => [t.name, t.steps.map(s => testStep(s, d))]));
    /** Every step of a test, the ones it starts from first; undefined when it can't start there, said once at the test that is wrong. */
    const all = (t: ast.TestDecl, path: string[]): ir.TestStepIR[] | undefined => {
        if (t.from === undefined) return own.get(t.name)!;
        const at = (why: string, said = path.length === 1) => { if (said) d.error(named.get(path[0]!)!, `${path[0]}: from ${named.get(path[0]!)!.from}: ${why}`); return undefined; };
        const before = named.get(t.from);
        if (!before) return at(`${context} has no test ${t.from}`);
        if (path.includes(before.name)) return at(before === t ? 'a test can\'t start from itself' : `${[...path, before.name].join(' starts from ')}; one of them has to start from nothing`, path[0] === before.name);
        if (before.steps.some(ast.isWhenUpcast)) return at(`${t.from} reads stored payloads and leaves no state to start from`);
        const steps = all(before, [...path, before.name]);
        return steps && [...steps, ...own.get(t.name)!];
    };
    return [...named.values()].flatMap(t => {
        const steps = all(t, [t.name]);
        return steps ? [{ name: t.name, ...(t.from === undefined ? {} : { from: { test: t.from, steps: steps.length - t.steps.length } }), source: d.source(t), docs: docs(t.docs), steps }] : [];
    });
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
        return { kind: 'emits', event: second ?? first!, entity: second ? first : undefined, values: testValues(s.input), ...(s.bind === undefined ? {} : { bind: s.bind }) };
    }
    if (ast.isThenError(s)) return { kind: 'error', error: s.error ? errorRef(s.error, s, d) : undefined, code: s.code ? unquote(s.code) : undefined };
    if (ast.isThenNothing(s)) return { kind: 'nothing' };
    if (ast.isThenReactions(s)) return { kind: 'reactions' };
    if (ast.isThenWaits(s)) return { kind: 'waits', command: s.command.ref?.name ?? s.command.$refText };
    if (ast.isThenRuns(s)) return { kind: 'runs', command: s.command.ref?.name ?? s.command.$refText };
    if (ast.isLaterStep(s)) return { kind: 'later', ms: durationMs(s.duration), text: s.duration };
    if (ast.isThenState(s)) return { kind: 'state', state: s.state, target: s.target };
    if (ast.isThenFinding(s)) return { kind: 'finding', code: s.code, no: s.no, target: s.target, time: s.time };
    if (ast.isWhenUpcast(s)) {
        const parts = s.event.split('.');
        return { kind: 'upcast', aggregate: parts[0]!, entity: parts.length === 3 ? parts[1] : undefined, event: parts[parts.length - 1]!, from: Number(s.version), values: testValues(s.input) };
    }
    if (ast.isThenReads(s)) return { kind: 'reads', values: testValues(s.input) };
    if (ast.isThenList(s)) {
        return {
            kind: 'list', list: s.list, row: s.row, target: s.target, values: testValues(s.input), count: s.count === undefined ? undefined : Number(s.count),
            conditions: s.conditions.map(x => ({ column: x.column, op: x.op as ir.ListConditionIR['op'], literal: x.literal ? literal(x.literal) : undefined, binding: x.binding }))
        };
    }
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


/** Builds the IR of every context in the files and checks what the generators rely on. */
export function buildModel(documents: LangiumDocument[], d: Diagnostics): ir.ModelIR {
    const files = documents.map(doc => doc.parseResult.value).filter(ast.isFile);
    const byContext = new Map<string, ast.File[]>();
    for (const f of files) byContext.set(f.context, [...(byContext.get(f.context) ?? []), f]);
    const contexts: ir.ContextIR[] = [];
    const built: [ir.ContextIR, Parameters<typeof check>[1]][] = [];
    for (const [name, group] of [...byContext].sort(([a], [b]) => a.localeCompare(b))) {
        const bodies = group.filter(f => f.body);
        if (bodies.length > 1) d.error(bodies[1]!, `context ${name} has a second context block; keep one`);
        const body = bodies[0]?.body?.statements ?? [];
        for (const extra of body.filter(ast.isSeedStmt).slice(1)) d.error(extra, `context ${name} says seed twice; keep one`);
        const decls = group.flatMap(f => f.declarations);
        const of = <T extends ast.Declaration>(is: (n: unknown) => n is T) => decls.filter(is);
        const aggregates = of(ast.isAggregateDecl);
        const context: ir.ContextIR = {
            name,
            namespace: body.filter(ast.isNamespaceStmt).map(n => unquote(n.value))[0] ?? name,
            tenancy: (body.find(ast.isTenancyStmt)?.mode as ir.ContextIR['tenancy']) ?? 'perTenant',
            partial: body.some(ast.isPartialStmt),
            routePrefix: body.filter(ast.isRoutePrefixStmt).map(n => unquote(n.value))[0],
            seed: body.filter(ast.isSeedStmt).map(n => ({ docs: docs(n.docs) }))[0],
            docs: docs(bodies[0]?.docs),
            terms: body.filter(ast.isTermDecl).map(t => ({ name: t.name, text: unquote(t.text) })),
            calendars: of(ast.isCalendarDecl).map(c => ({ name: c.name, aggregate: calendarAggregate(c.name), week: weekOf(c) ?? [], zone: unquote(c.zone), region: unquote(c.region), docs: docs(c.docs) })),
            settings: body.filter(ast.isSettingDecl).map(s => ({ name: s.name, type: type(s.type, d), default: s.default ? literal(s.default) : undefined, docs: docs(s.docs) })),
            values: of(ast.isValueDecl).map(v => ({ name: v.name, base: v.base as ir.Builtin, constraints: constraints(v.constraints), labels: labels(v.labels), docs: docs(v.docs), extern: v.extern, scan: v.scan ? v.scan.formats.map(unquote) : undefined })),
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
            operations: of(ast.isOperationDecl).map(o => operation(o, d)),
            views: of(ast.isViewDecl).map(v => {
                const shows = v.members.find(ast.isShowsDecl);
                const agg = v.aggregate.ref;
                const all = agg ? [...agg.members.filter(ast.isField).map(f => f.name),
                    ...(agg.members.some(ast.isStatesDecl) ? ['state'] : []),
                    ...agg.members.filter(ast.isEntityDecl).map(e => e.collection)] : [];
                // a title that is a derived member (L6) is shown by `shows all` too, after the stored members
                const title = v.members.find(ast.isViewTitleDecl)?.field;
                const derivedTitle = title !== undefined && !all.includes(title) && agg?.members.some(m => ast.isDerivedDecl(m) && m.name === title);
                return {
                    name: v.name, aggregate: agg?.name ?? v.aggregate.$refText, restricted: v.restricted,
                    route: route(v.members.find(ast.isRouteDecl)),
                    fields: !shows || shows.all ? (derivedTitle ? [...all, title!] : all) : shows.fields,
                    rowActions: v.members.filter(ast.isRowActionDecl).map(r => ({
                        field: r.field, ...(r.condition ? { when: r.condition } : {}),
                        command: r.command.ref?.name ?? r.command.$refText,
                        fill: Object.fromEntries(r.inputs.filter(i => !i.choose).map(i => [i.field, i.value!])),
                        choose: Object.fromEntries(r.inputs.filter(i => i.choose).map(i => [i.field, i.choices]))
                    })),
                    related: v.members.filter(ast.isRelatedDecl).map(r => ({
                        list: r.list.ref?.name ?? r.list.$refText, column: r.column, labels: labels(r.labels),
                        ...(r.plan ? { plan: { place: '', on: -1, things: [] } } : {})
                    })),
                    entries: v.members.filter(ast.isEntriesOnPlanDecl).map(e => ({ field: e.entries, labels: labels(e.labels), plan: { place: '', on: -1, things: [] } })),
                    ...(v.members.some(ast.isViewTitleDecl) ? { title: v.members.find(ast.isViewTitleDecl)!.field } : {}),
                    labels: labels(v.members.find(ast.isLabelDecl)?.labels), docs: docs(v.docs)
                };
            }),
            lists: of(ast.isListDecl).map(l => ({
                name: l.name, aggregate: l.aggregate.ref?.name ?? l.aggregate.$refText,
                version: l.version === undefined ? 1 : Number(l.version),
                route: route(l.members.find(ast.isRouteDecl)),
                columns: l.members.filter(ast.isColumnsDecl).flatMap(c => c.columns)
                    .map((c): ir.ColumnIR => c.rollup ? {
                        name: c.alias!, sort: c.sort, descending: c.descending, defaultSort: c.default, ...(c.hidden ? { hidden: true as const } : {}),
                        rollup: {
                            kind: c.rollup as ir.RollupIR['kind'], list: c.list!.$refText, by: c.by!,
                            ...(c.member ? { member: c.member } : {}), ...(c.where ? { where: expression(c.where) } : {}),
                            ...(c.within ? { within: c.within } : {}), ...(c.withinWhere ? { withinWhere: expression(c.withinWhere) } : {}),
                            ...(c.on ? { on: c.on } : {}), ...(c.andBy ? { andBy: c.andBy, andOn: c.andOn! } : {}), labels: labels(c.labels)
                        }
                    } : {
                        name: c.member ? c.alias ?? c.name! + c.member[0]!.toUpperCase() + c.member.slice(1) : c.name!,
                        sort: c.sort, descending: c.descending, defaultSort: c.default, ...(c.hidden ? { hidden: true as const } : {}),
                        ...(c.member ? { copy: { reference: c.name!, member: c.member, ...(c.list ? { list: c.list.$refText } : {}) } } : {})
                    }),
                filters: l.members.filter(ast.isFilterDecl).flatMap(f => f.fields),
                search: l.members.filter(ast.isListSearchDecl).flatMap(s => s.fields),
                forCaller: l.members.find(ast.isForCallerDecl)?.field,
                picker: l.members.some(ast.isPickerDecl),
                labels: labels(l.members.find(ast.isLabelDecl)?.labels), docs: docs(l.docs)
            })),
            roles: of(ast.isRoleDecl).map(r => ({
                name: r.name, claim: r.claim ? unquote(r.claim) : kebab(r.name), labels: labels(r.labels), docs: docs(r.docs),
                grants: r.grants.flatMap(g => g.action === 'work' ? workGrants(r, g, d) : [{
                    action: g.action as 'execute' | 'read',
                    targets: ownTargets(r, g, d).map(t => {
                        const n = t.ref;
                        const kind = ast.isCommandDecl(n) ? 'command' : ast.isAggregateDecl(n) ? 'aggregate'
                            : ast.isViewDecl(n) ? 'view' : ast.isListDecl(n) ? 'list' : ast.isOperationDecl(n) ? 'operation' : undefined;
                        if (!kind) d.error(g, `unknown grant target ${t.$refText}`);
                        if (kind === 'operation' && g.action === 'read') d.error(g, `can read ${n!.name}: ${n!.name} is an operation: a role executes it (can execute ${n!.name})`);
                        return { kind: kind ?? 'command', name: n?.name ?? t.$refText };
                    }),
                    condition: g.condition ? expression(g.condition) : undefined,
                    error: g.error ? errorRef(g.error, g, d) : undefined
                }])
            })),
            people: of(ast.isPersonDecl).map(p => ({
                name: p.name, docs: docs(p.docs),
                roles: p.roles.map(r => r.ref && contextOf(r.ref) !== contextOf(p) ? `${contextOf(r.ref)}.${r.ref.name}` : r.ref?.name ?? r.$refText),
                claims: [...new Set(p.roles.flatMap(r => r.ref ? [r.ref.claim ? unquote(r.ref.claim) : kebab(r.ref.name)] : []))]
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
                figures: s.members.filter(ast.isScreenFigures).flatMap(x => x.figures).map(f => ({
                    key: kebab(f.name), name: f.name, list: f.list.ref?.name ?? f.list.$refText, labels: labels(f.labels),
                    where: f.conditions.map(w => ({ field: w.field, ...(w.literal ? { literal: literal(w.literal) } : { name: w.name! }) })),
                    ...(f.by ? { by: f.by } : {})
                })),
                navigation: {
                    hidden: s.members.filter(ast.isScreenNavigation).some(n => n.hidden),
                    group: s.members.filter(ast.isScreenNavigation).map(n => n.group).filter(g => g).map(g => unquote(g!))[0],
                    ...(s.members.some(n => ast.isScreenNavigation(n) && n.under)
                        ? { under: s.members.filter(ast.isScreenNavigation).map(n => n.under).filter(u => u).map(u => u!.ref?.name ?? u!.$refText)[0]! } : {}),
                    ...(s.members.some(n => ast.isScreenNavigation(n) && n.labels)
                        ? { labels: labels(s.members.filter(ast.isScreenNavigation).find(n => n.labels)?.labels) } : {})
                },
                ...(s.code ? { code: true as const } : {}),
                ...(s.members.some(ast.isScreenIcon) ? { icon: unquote(s.members.find(ast.isScreenIcon)!.icon) } : {}),
                docs: docs(s.docs)
            })),
            ...(of(ast.isNavigationOrderDecl).length ? { navigationOrder: of(ast.isNavigationOrderDecl)[0]!.groups.map(unquote) } : {}),
            tests: tests(name, of(ast.isTestDecl), d),
            findings: of(ast.isFindingDecl).map(f => finding(f, d))
        };
        contexts.push(context);
        registerContexts(context, contexts);
        built.push([context, group]);
    }
    // checked once every context is built: an expression may name another context's enum member (Fleet.Kind.Reefer)
    resolvePlans(contexts, files, d);
    for (const [context, group] of built) { elementNames(context); check(context, group, d); }
    castTests(contexts, files, d);
    checkAcross(contexts, files, d);
    checkReactionMappings(contexts, files, d);
    checkScreensUnder(contexts, files, d);
    checkNavigationGroups(contexts, files, d);
    checkScreensInCode(contexts, files, d);
    checkScreenIcons(files, d);
    checkScans(files, d);
    checkConstraints(files, d);
    checkPhotos(contexts, files, d);
    checkFormattedTexts(contexts, files, d);
    checkPlans(contexts, files, d);
    checkStarts(contexts, files, d);
    checkOperations(contexts, files, d);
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

// ---- checks ----

/** L-7: a reaction to another context's event names a published event of a declared context. */
/**
 * People (D-83): a name is one person across the model, whatever context declares it. A test's step by a declared person gets the
 * claims of their roles; once a model declares people, `by` names one of them or the system, so a misspelt name isn't a step
 * whose access nobody checks.
 */
function castTests(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const people = new Map<string, ir.PersonIR>();
    for (const p of files.flatMap(f => f.declarations).filter(ast.isPersonDecl)) {
        const person = contexts.find(c => c.name === contextOf(p))!.people.find(x => x.name === p.name)!;
        if (p.name === 'system') d.error(p, 'person system: the system is nobody\'s name; `by system` runs unchecked, as reactions do');
        if (people.has(p.name)) d.error(p, `person ${p.name} is declared twice; a name is one person in the whole model`);
        for (const r of new Set(person.roles.filter((x, i) => person.roles.indexOf(x) !== i))) d.error(p, `person ${p.name} has the role ${r} twice`);
        people.set(p.name, person);
    }
    if (people.size === 0) return;
    for (const c of contexts) for (const t of c.tests) for (const s of t.steps) {
        if ((s.kind !== 'given' && s.kind !== 'when') || !s.user || s.user === 'system') continue;
        const person = people.get(s.user);
        const at = files.flatMap(f => f.declarations).find(x => ast.isTestDecl(x) && x.name === t.name && contextOf(x) === c.name)!;
        if (!person) { d.error(at, `${t.name}: ${s.command} by ${s.user}: the model declares people, and ${s.user} is none of them (person ${s.user}: <Role>, or by system for a step nobody's access decides)`); continue; }
        if (c.partial) d.error(at, `${t.name}: ${s.command} by ${s.user}: ${c.name} is partial, its access is written by hand, and a generated test can't decide it (by system runs the step unchecked)`);
        else if (c.roles.length === 0) d.error(at, `${t.name}: ${s.command} by ${s.user}: ${c.name} declares no role, so nobody may run its commands (role … { can execute ${s.command} }, or by system)`);
        s.claims = person.claims;
    }
}

function checkAcross(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const c of contexts) for (const cmd of c.commands) {
        const r = cmd.reactsTo;
        if (!r?.context) continue;
        const at = files.flatMap(f => f.declarations).find(x => ast.isCommandDecl(x) && x.name === cmd.name && contextOf(x) === c.name) ?? files[0]!;
        const other = contexts.find(x => x.name === r.context);
        const ev = other?.aggregates.find(a => a.name === r.aggregate)?.events.find(e => e.name === r.event);
        if (!other) { d.error(at, `${cmd.name} reacts to ${r.context}.${r.aggregate}.${r.event}, but there is no context ${r.context}`); continue; }
        if (!ev) { d.error(at, `${cmd.name} reacts to ${r.context}.${r.aggregate}.${r.event}, which isn't declared`); continue; }
        if (!ev.published) d.error(at, `${cmd.name} reacts to ${r.context}.${r.aggregate}.${r.event}: another context reacts only to a published event (write \`event ${r.event} published { … }\` in ${r.context})`);
        for (const i of cmd.inputs) {
            if (!r.mappings.some(m => m.field === i.name) && !i.type.optional) d.error(at, `${cmd.name}: the reaction gives ${i.name} no value`);
        }
        for (const m of r.mappings) if (!cmd.inputs.some(i => i.name === m.field) && !(cmd.kind !== 'create' && m.field === cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1))) d.error(at, `${cmd.name} has no input ${m.field} (map the aggregate to change by its name, e.g. ${cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1)} <- event.x)`);
    }
}

/** N-8: a fan-out's list, condition and count, and each mapping read with its element. */
/**
 * A screen's tabs (D-44): a list the screen shows, a key, fields the list filters with a value of their type. Its figures: a
 * unique name, a list with fixed values as a tab's, and a `by` filter of an enum, Bool or reference. A view's related
 * lists (D-45): a list in any context, by a reference column to the view's aggregate that the list filters.
 */
function checkTabsAndRelated(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const decl = (is: (n: unknown) => boolean, name: string) => files.flatMap(f => f.declarations).find(x => is(x) && (x as { name?: string }).name === name) ?? files[0]!;
    const listOf = (name: string) => contexts.flatMap(c => c.lists.map(l => ({ c, l }))).find(x => x.l.name === name);
    const element = (t: ir.TypeIR) => t.kind === 'list' ? t.element : t;
    for (const c of contexts) {
        for (const s of c.screens) {
            const at = decl(ast.isScreenDecl, s.name);
            // a tab's or a figure's fixed values: fields the list filters, each once, with a value of its type
            const checkFixed = (where: string, found: { c: ir.ContextIR, l: ir.ListIR }, fixed: ir.ScreenIR['tabs'][number]['where']) => {
                const fields = new Set<string>();
                for (const w of fixed) {
                    if (fields.has(w.field)) d.error(at, `${where}: ${w.field} is fixed twice`);
                    fields.add(w.field);
                    if (!found.l.filters.includes(w.field)) { d.error(at, `${where}: ${found.l.name} doesn't filter ${w.field} (filter ${w.field})`); continue; }
                    const t = columnType(found.c, found.l, w.field)?.type;
                    if (t && !tabValueFits(contexts, found.c, found.l, element(t), w)) d.error(at, `${where}: ${w.field} = ${w.literal ? ('value' in w.literal ? String(w.literal.value) : 'null') : w.name} is not a value of ${typeText(element(t))}`);
                }
            };
            const keys = new Set<string>();
            for (const tab of s.tabs) {
                const where = `${s.name}: tab "${tab.key}"`;
                if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(tab.key)) d.error(at, `${where}: a tab's key is kebab-case (it names the tab's message, tab.${s.name}.<key>)`);
                if (keys.has(`${tab.list}.${tab.key}`)) d.error(at, `${where}: ${tab.list} has another tab "${tab.key}"`);
                keys.add(`${tab.list}.${tab.key}`);
                if (!s.shows.some(x => x.kind === 'list' && x.name === tab.list)) { d.error(at, `${where}: the screen doesn't show ${tab.list} (shows ${tab.list})`); continue; }
                const found = listOf(tab.list);
                if (!found) continue;
                checkFixed(where, found, tab.where);
            }
            // a figure (Tarol Atlas 47): the list's count with fixed values, per value of an enum, Bool or reference filter
            const names = new Set<string>();
            for (const f of s.figures) {
                const where = `${s.name}: figure ${f.name}`;
                if (names.has(f.key)) d.error(at, `${where}: the screen has another figure ${f.name}`);
                names.add(f.key);
                const found = listOf(f.list);
                if (!found) continue;
                checkFixed(where, found, f.where);
                if (f.by === undefined) continue;
                if (!found.l.filters.includes(f.by)) { d.error(at, `${where}: ${f.list} doesn't filter ${f.by} (filter ${f.by}); a figure counts by a filter`); continue; }
                if (f.where.some(w => w.field === f.by)) d.error(at, `${where}: ${f.by} is fixed by where; count by another filter`);
                const t = columnType(found.c, found.l, f.by)?.type;
                const e = t && element(t);
                const countable = e && (e.kind === 'enum' || e.kind === 'id' || (e.kind === 'builtin' && e.name === 'Bool'));
                if (e && !countable) d.error(at, `${where}: ${f.by} is ${typeText(e)}; a figure counts by an enum, Bool or reference filter`);
            }
        }
        for (const v of c.views) {
            const at = decl(ast.isViewDecl, v.name);
            const seen = new Set<string>();
            for (const r of v.related) {
                const where = `${v.name}: related ${r.list} by ${r.column}`;
                if (seen.has(`${r.list}.${r.column}`)) d.error(at, `${where}: the view lists ${r.list} by ${r.column} twice`);
                seen.add(`${r.list}.${r.column}`);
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


/**
 * A screen under another one (`navigation under FleetScreen`, D-81) is a tab of that screen's page: one level, below a screen
 * that is in the menu, and in that screen's group, which the screens under it take here.
 */
function checkScreensUnder(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const all = contexts.flatMap(c => c.screens.map(s => ({ context: c.name, s })));
    for (const node of files.flatMap(f => f.declarations).filter(ast.isScreenDecl)) {
        const lines = node.members.filter(ast.isScreenNavigation);
        const line = lines.find(n => n.under);
        if (!line) continue;
        if (lines.length > 1) d.error(line, `${node.name}: a screen under another one takes its group and is a tab, not an entry; keep one navigation line`);
        const target = line.under!.ref;
        if (!target) continue;
        const screen = all.find(x => x.s.name === node.name && x.context === contextOf(node))?.s;
        const parent = all.find(x => x.s.name === target.name && x.context === contextOf(target))?.s;
        if (!screen || !parent) continue;
        if (parent === screen) d.error(line, `${node.name}: a screen isn't under itself`);
        else if (parent.navigation.under) d.error(line, `${node.name}: ${parent.name} is itself under ${parent.navigation.under}; name ${parent.navigation.under}, tabs have one level`);
        else if (parent.navigation.hidden) d.error(line, `${node.name}: ${parent.name} is hidden from the navigation, so its tabs would be too`);
        else if (parent.navigation.group) screen.navigation.group = parent.navigation.group;
    }
}

/**
 * A screen `implemented in code` (D-82) is a page the app writes: the generator makes no list or detail of what it `shows`,
 * which only says who may open it, so tabs, figures and actions have no page to stand on.
 */
function checkScreensInCode(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const c of contexts) for (const s of c.screens.filter(x => x.code)) {
        const at = files.flatMap(f => f.declarations).find(x => ast.isScreenDecl(x) && x.name === s.name && contextOf(x) === c.name) ?? files[0]!;
        if (!s.shows.length) d.error(at, `${s.name} is implemented in code: say with \`shows\` what its page reads; who may read one of them may open it`);
        for (const [what, has] of [['actions', s.actions.length], ['tab', s.tabs.length], ['figures', s.figures.length]] as const)
            if (has) d.error(at, `${s.name} is implemented in code: its page offers its own ${what === 'tab' ? 'tabs' : what}; remove \`${what}\``);
    }
}

/**
 * A navigation group's heading (`nav.<group>`) has one text per language, wherever its screens give it. The groups' order
 * (`navigation order …`) is said once in the model and names each group once.
 */
function checkNavigationGroups(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const orders = files.flatMap(f => f.declarations).filter(ast.isNavigationOrderDecl);
    for (const extra of orders.slice(1)) d.error(extra, 'the navigation order is said once in the model; keep one navigation order');
    const order = orders[0];
    if (order) {
        const groups = [...new Set(contexts.flatMap(c => c.screens).map(s => s.navigation.group).filter((g): g is string => g !== undefined))];
        const named = order.groups.map(unquote);
        named.forEach((g, i) => {
            if (named.indexOf(g) !== i) d.error(order, `navigation order: "${g}" is named twice`);
            else if (!groups.includes(g)) d.error(order, `navigation order: no screen is in the group "${g}"${groups.length ? ` (the groups: ${groups.map(x => `"${x}"`).join(', ')})` : ''}`);
        });
        for (const g of groups) if (!named.includes(g)) d.error(order, `navigation order: the group "${g}" is missing; name every group once`);
    }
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

/**
 * A screen's icon (`icon "server"`) is said once, as a kebab-case name: the app maps the name to a picture, so it is a key, not
 * a path or markup.
 */
function checkScreenIcons(files: ast.File[], d: Diagnostics) {
    for (const s of files.flatMap(f => f.declarations).filter(ast.isScreenDecl)) {
        const icons = s.members.filter(ast.isScreenIcon);
        for (const extra of icons.slice(1)) d.error(extra, `${s.name}: the icon is said once; keep one icon line`);
        const icon = icons[0];
        if (icon && !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(unquote(icon.icon)))
            d.error(icon, `${s.name}: the icon "${unquote(icon.icon)}" is a kebab-case name the app maps to a picture (\`server\`, \`data-store\`)`);
    }
}

/**
 * `scan` (D-68) says how an input is typed, so it belongs to a command's input, or to a value every such input of it takes. A
 * barcode is text (an `Int` would drop an EAN's leading zeros), read one at a time (no list), in a format the camera knows.
 */
function checkScans(files: ast.File[], d: Diagnostics) {
    const formats = (owner: string, s: ast.Scan) => {
        const seen = new Set<string>();
        for (const f of s.formats.map(unquote)) {
            if (!(barcodeFormats as readonly string[]).includes(f))
                d.error(s, `${owner}: scan "${f}" is no barcode format; one of ${barcodeFormats.join(', ')}, or none for every format`);
            else if (seen.has(f)) d.error(s, `${owner}: scan "${f}" is named twice`);
            seen.add(f);
        }
    };
    for (const v of files.flatMap(f => f.declarations).filter(ast.isValueDecl)) {
        if (!v.scan) continue;
        if (v.base !== 'String') d.error(v.scan, `${v.name}: scan reads a barcode as text; the value's type is String, not ${v.base}`);
        formats(v.name, v.scan);
    }
    for (const f of files.flatMap(x => AstUtils.streamAllContents(x).filter(ast.isField).toArray())) {
        if (!f.scan) continue;
        const cmd = f.$container;
        if (!ast.isCommandDecl(cmd)) {
            d.error(f.scan, `${f.name}: scan belongs to a command's input (or to its value: value Code: String scan); a form never asks for this field`);
            continue;
        }
        const owner = `${cmd.name}.${f.name}`;
        const t = f.type;
        const target = t.ref?.ref;
        const text = t.builtin === 'String' || (ast.isValueDecl(target) && target.base === 'String');
        if (t.list || !text) d.error(f.scan, `${owner}: scan reads one barcode as text; the input is a String or a value of String, not ${t.$cstNode?.text ?? '?'}`);
        else if (ast.isValueDecl(target) && target.scan) d.error(f.scan, `${owner}: ${target.name} says scan already; drop scan here, or move it to the inputs that need it`);
        formats(owner, f.scan);
    }
}

/**
 * A field's constraints are checked where a value comes in: a command's or operation's input (a task outcome's field is one),
 * and a record's field, with the input that holds the record. State and events are written from those, so a limit there would
 * be stated and checked by nobody. A hand-written (`extern`) field or aggregate describes what the C# has.
 */
function checkConstraints(files: ast.File[], d: Diagnostics) {
    for (const f of files.flatMap(x => AstUtils.streamAllContents(x).filter(ast.isField).toArray())) {
        const owner = f.$container;
        if (f.constraints.length === 0 || ['FormattedText', 'PlanSheets', 'PlaceOnPlan'].includes(f.type.builtin ?? '') || f.extern || ast.isCommandDecl(owner) || ast.isOperationDecl(owner) || ast.isRecordDecl(owner) || ast.isTaskOutcome(owner)
            || AstUtils.getContainerOfType(owner, ast.isAggregateDecl)?.extern) continue;
        const names = [ast.isEventDecl(owner) ? (owner.$container as { name?: string }).name : undefined, (owner as { name?: string }).name, f.name].filter(x => x);
        d.error(f, `${names.join('.')}: nothing checks a constraint of ${ast.isEventDecl(owner) ? 'an event' : 'a state'} field; constrain the input it comes from, its value type or its record`);
    }
}

/**
 * Operations (D-75): what Tarol-Net's operation entry can bind and answer. An input comes from the route, the JSON body, or on
 * GET the query string (single values only); a default is a constant; `reads` names an input; the answer holds no personal data
 * the operation didn't read. And over every entry of a context: no two on one route.
 */
function checkOperations(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const decl = (c: ir.ContextIR, is: (n: unknown) => boolean, name: string): AstNode =>
        files.filter(f => f.context === c.name).flatMap(f => f.declarations).find(x => is(x) && (x as { name?: string }).name === name) ?? files[0]!;
    for (const c of contexts) for (const o of c.operations) {
        const at = decl(c, ast.isOperationDecl, o.name);
        const [verb, path] = ir.routeOf.operation(c, o).split(' ') as [string, string];
        const inPath = [...path.matchAll(/\{([^}:?]+)[^}]*\}/g)].map(m => m[1]!.toLowerCase());
        for (const p of inPath) if (!o.inputs.some(f => f.name.toLowerCase() === p)) d.error(at, `${o.name}: the route's {${p}} is no input; write ${p}: <type>`);
        const names = new Set<string>();
        for (const f of o.inputs) {
            const where = `${o.name}.${f.name}`;
            if (names.has(f.name)) d.error(at, `${o.name} has the input ${f.name} twice`);
            names.add(f.name);
            if (verb === 'GET' && !inPath.includes(f.name.toLowerCase()) && (f.type.kind === 'list' || f.type.kind === 'record'))
                d.error(at, `${where} is ${typeText(f.type)}, which a GET's query string can't hold (single values only); use route POST`);
            if (!f.initial) continue;
            const t = f.type;
            const members = t.kind === 'enum' ? c.enums.find(e => e.name === t.name)?.members.map(m => m.name) ?? [] : [];
            const kinds: Partial<Record<ir.Builtin, ir.LiteralIR['kind'][]>> = { Bool: ['bool'], Int: ['int'], Long: ['int'], Decimal: ['int', 'decimal'], String: ['string'], Text: ['string'] };
            const fits = f.initial.kind === 'name' ? members.includes(f.initial.name) : t.kind === 'builtin' && (kinds[t.name] ?? []).includes(f.initial.kind);
            if (t.optional) d.error(at, `${where}: an optional input needs no default; drop the ? or the default`);
            else if (!fits) d.error(at, `${where}: ${typeText(t)} can't have this default; a default is a constant of a Bool, a number, a text or an enum of ${c.name}`);
            if (inPath.includes(f.name.toLowerCase())) d.error(at, `${where} is in the route, so it is always given; drop the default`);
        }
        for (const r of o.reads) {
            const segments = r.at?.kind === 'path' && r.at.head === 'input' ? r.at.segments : [];
            const f = segments.length === 1 ? o.inputs.find(x => x.name === segments[0]) : undefined;
            if (!f) d.error(at, `${o.name} reads ${r.aggregate}: say at which input (reads ${r.aggregate} at input.${lowerFirst(r.aggregate)}); read anything else in its code`);
            else if (f.type.kind !== 'id' || f.type.aggregate !== r.aggregate) d.error(at, `${o.name} reads ${r.aggregate} at input.${f.name}, which is ${typeText(f.type)}`);
        }
        for (const e of o.raises) if (e.context !== c.name) d.error(at, `${o.name} raises ${e.name} of ${e.context}; declare the error in ${c.name}`);
        if (new Set(o.raises.map(e => `${e.aggregate}.${e.name}`)).size < o.raises.length) d.error(at, `${o.name} raises an error twice`);
        if (o.returns?.kind !== 'value') continue;
        if (o.returns.type.optional) d.error(at, `${o.name} returns ${typeText(o.returns.type)}: an answer is there or refused; raise a notFound error for none`);
        const personal = o.reads.length === 0 ? personalMember(c, o.returns.type) : undefined;
        if (personal) d.error(at, `${o.name} returns ${personal}, which is personal data, but reads no aggregate it comes from: nothing would check who may see it (reads X at input.x, or leave it out)`);
    }
    const seen = new Map<string, { name: string, context: string }>();
    for (const c of contexts) {
        const entries: [string, string, AstNode][] = [
            ...c.commands.filter(hasEndpoint).map(x => [x.name, ir.routeOf.command(c, x), decl(c, ast.isCommandDecl, x.name)] as [string, string, AstNode]),
            ...c.operations.map(x => [x.name, ir.routeOf.operation(c, x), decl(c, ast.isOperationDecl, x.name)] as [string, string, AstNode]),
            ...c.views.map(x => [x.name, ir.routeOf.view(c, x), decl(c, ast.isViewDecl, x.name)] as [string, string, AstNode]),
            ...c.lists.map(x => [x.name, ir.routeOf.list(c, x), decl(c, ast.isListDecl, x.name)] as [string, string, AstNode])
        ];
        for (const [name, route, at] of entries) {
            // a route value's name doesn't tell two routes apart
            const key = route.replace(/\{[^}:]+(:[^}]*)?\}/g, '{$1}').toLowerCase();
            const other = seen.get(key);
            if (!other) seen.set(key, { name, context: c.name });
            else if (other.context === c.name) d.error(at, `${name} and ${other.name} have one route (${route}): the server couldn't tell them apart; give one a route of its own`);
            // two contexts may run in hosts of their own
            else d.warning(at, `${c.name}.${name} and ${other.context}.${other.name} have one route (${route}): a host of both couldn't tell them apart; give a context a routePrefix`);
        }
    }
}

/** The members of a C# class with the class's own name, which it can't have (CS0542): `aggregate Plan { plan: … }`, and a record as well. */
function ownNamed(x: { name: string; fields: ir.FieldIR[] } & object): { name: string }[] {
    return [...x.fields, ...'derived' in x ? x.derived as ir.DerivedIR[] : []].filter(f => f.name.charAt(0).toUpperCase() + f.name.slice(1) === x.name);
}
const ownNameError = (x: { name: string }, f: { name: string }) =>
    `${x.name}.${f.name}: C# takes no member with the name of its own type; rename one of them (${f.name === 'plan' ? 'sheets, for a plan' : `${f.name}Name or ${f.name}Text, for example`})`;

/** The first personal data a type holds (`Contact.phone`), through records and lists; an extern record's members aren't known. */
function personalMember(c: ir.ContextIR, t: ir.TypeIR, seen = new Set<string>()): string | undefined {
    if (t.kind === 'list') return personalMember(c, t.element, seen);
    if (t.kind !== 'record' || seen.has(t.name)) return undefined;
    seen.add(t.name);
    for (const f of c.records.find(r => r.name === t.name)?.fields ?? []) {
        const found = f.pii ? `${t.name}.${f.name}` : personalMember(c, f.type, seen);
        if (found) return found;
    }
    return undefined;
}

/**
 * What a state, a record in it and a list's row hold before any event sets it. The generator makes a record that is always
 * there from its members' starting values, so it must know them and come to an end. A value object is made by its rules, so its
 * `= value` keeps them: C# would throw each time the aggregate is made.
 */
function checkStarts(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const nodes = new Map(files.flatMap(x => AstUtils.streamAllContents(x).filter(ast.isField).toArray())
        .map((f): [string, AstNode] => [`${contextOf(f)}/${(f.$container as { name?: string }).name}.${f.name}`, f]));
    const report = (c: ir.ContextIR, field: string, why: string) => d.error(nodes.get(`${c.name}/${field}`) ?? files[0]!, `${field} ${why}`);

    /** Why the record at `path` can't be made, or undefined. */
    const unmade = (f: ir.FieldIR, c: ir.ContextIR, path: string, within: ir.RecordIR[]): string | undefined => {
        if (within.length > 0 && onPlans(f.type) && !f.type.optional) return `${path} is ${ir.isPlan(f.type) ? 'a plan' : 'a place'}, which starts absent; make it optional (${typeText(f.type)}?)`;
        if (f.type.kind !== 'record' || f.type.optional || f.initial) return undefined;
        const name = f.type.name, owner = ir.declaredIn(f.type, c, contexts);
        const r = owner.records.find(x => x.name === name);
        if (r && within.includes(r)) return `${path} is another ${name}, which never ends; make it optional (${name}?) or a list`;
        if (r?.extern) return `${path} is ${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}, an extern record: the model doesn't know what one starts with; make it optional (${name}?)`;
        return r?.fields.map(m => unmade(m, owner, `${path}.${m.name}`, [...within, r])).find(x => x);
    };
    /** The rule a value object's starting value breaks (`length 2..5`), or undefined; a pattern and an email are for C# to read. */
    const broken = (f: ir.FieldIR, c: ir.ContextIR): string | undefined => {
        const t = f.type, start = f.initial;
        if (t.kind !== 'value' || !start || start.kind === 'name' || start.kind === 'null') return undefined;
        const text = String(start.value), n = Number(start.value);
        for (const k of ir.declaredIn(t, c, contexts).values.find(v => v.name === t.name)?.constraints ?? []) {
            if (k.kind === 'length' && (text.length < (k.min ?? 0) || text.length > k.max)) return `length ${k.min ?? 0}..${k.max}`;
            if (k.kind === 'notEmpty' && text.trim() === '') return 'notEmpty';
            if (k.kind === 'min' && n < Number(k.value)) return `min ${k.value}`;
            if (k.kind === 'max' && n > Number(k.value)) return `max ${k.value}`;
            if (k.kind === 'range' && (n < Number(k.min) || n > Number(k.max))) return `range ${k.min}..${k.max}`;
            // C# rounds and compares: 1.500 has one decimal
            if (k.kind === 'scale' && (text.split('.')[1] ?? '').replace(/0+$/, '').length > k.digits) return `scale ${k.digits}`;
        }
        return undefined;
    };
    for (const c of contexts) {
        const keep = (owner: string, fields: ir.FieldIR[]) => {
            for (const f of fields) {
                const rule = broken(f, c);
                if (rule) report(c, `${owner}.${f.name}`, `starts with ${exprText({ kind: 'literal', literal: f.initial as ir.LiteralIR })}, which ${(f.type as { name: string }).name} refuses (${rule})`);
            }
        };
        for (const r of c.records.filter(x => !x.extern)) keep(r.name, r.fields);
        for (const a of c.aggregates) {
            // a hand-written state makes its own; a list's row of it is generated
            const rows = [...c.lists.filter(l => l.aggregate === a.name).map(l => l.columns), ...c.findings.filter(x => x.aggregate === a.name).map(x => x.plan?.columns ?? [])];
            const inRow = (f: ir.FieldIR) => rows.some(r => r.some(x => x.name === f.name && !x.copy && !x.rollup));
            const own = a.fields.filter(f => !a.extern && !f.extern);
            for (const [owner, fields] of [[a.name, a.fields.filter(f => own.includes(f) || inRow(f))], ...a.extern ? [] : a.entities.map(e => [e.name, e.fields])] as [string, ir.FieldIR[]][]) {
                for (const f of fields) {
                    const why = unmade(f, c, f.name, []);
                    if (why) report(c, `${owner}.${f.name}`, `holds a value before any event sets it, and ${why}`);
                }
            }
            keep(a.name, own);
            for (const e of a.extern ? [] : a.entities) keep(e.name, e.fields);
        }
    }
}

/**
 * A photo (D-69): a file the server stores, encrypted, and the state keeps a reference to (Tarol.Files' `FileRef`). It is a
 * field of an aggregate or a member of one of its events, optional there (the file can be gone: an erased tenant), or a
 * command's input that a client uploads: one file each, never in a list, a record, an entity or anything the server reads
 * from JSON (a list's row, a key, search, a seed's required input), nor in a test step, which can't give a file yet.
 */
function checkPhotos(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const isPhoto = (t: ir.TypeIR) => t.kind === 'builtin' && t.name === 'Photo';
    for (const t of files.flatMap(x => AstUtils.streamAllContents(x).filter(ast.isTypeRef).toArray())) {
        if (t.builtin !== 'Photo') continue;
        if (ast.isTypeRef(t.$container)) { d.error(t, 'a photo is one file: List<Photo> is not stored yet (one Photo? field per photo)'); continue; }
        const f = t.$container;
        const owner = f.$container;
        if (!ast.isField(f) || !owner) { d.error(t, 'a photo is a field of an aggregate, a member of its event or a command\'s input'); continue; }
        if (f.pii) d.error(f, `${f.name}: a photo is encrypted with its tenant's key already; drop pii`);
        if (f.initial !== undefined || f.initialName !== undefined) d.error(f, `${f.name}: a photo has no initial value`);
        if (ast.isCommandDecl(owner)) {
            if (owner.members.some(m => ast.isReactsToDecl(m) || ast.isScheduleDecl(m)) || owner.internal)
                d.error(f, `${owner.name}.${f.name}: a photo is uploaded by a client; ${owner.name} has no HTTP entry (a reaction, a schedule or internal)`);
            continue;
        }
        const aggregate = ast.isAggregateDecl(owner) ? owner : ast.isEventDecl(owner) && ast.isAggregateDecl(owner.$container) ? owner.$container : undefined;
        if (!aggregate) {
            const where = ast.isRecordDecl(owner) ? `record ${owner.name}` : ast.isOperationDecl(owner) ? `the operation ${owner.name}` : ast.isEntityDecl(owner) || ast.isEntityDecl(owner.$container) ? 'an entity' : 'a task\'s outcome';
            d.error(f, `${f.name}: a photo is a field of an aggregate, a member of its event or a command's input, not of ${where}`);
            continue;
        }
        if (aggregate.extern || aggregate.partial) { d.error(f, `${f.name}: a photo is a field of an aggregate the model writes, not of ${aggregate.extern ? 'an extern' : 'a partial'} aggregate`); continue; }
        if (!t.optional) d.error(f, `${f.name}: a stored photo is optional (${f.name}: Photo?): its file can be gone (an erased tenant)`);
    }
    const node = (is: (n: unknown) => boolean, name: string) => files.flatMap(x => x.declarations).find(x => is(x) && (x as { name?: string }).name === name) ?? files[0]!;
    for (const c of contexts) {
        for (const a of c.aggregates) {
            const photo = (n: string) => a.fields.some(f => f.name === n && isPhoto(f.type));
            const at = node(ast.isAggregateDecl, a.name);
            // a key and unique refuse it already: a key is no Photo, a unique field is required and a stored photo optional
            for (const m of (a.search ?? []).filter(x => photo(x.name))) d.error(at, `${a.name}: searchable ${m.name} is a photo; search reads text`);
        }
        for (const l of c.lists) for (const col of l.columns) {
            const t = columnType(c, l, col.name)?.type;
            if (t && isPhoto(t)) d.error(node(ast.isListDecl, l.name), `${l.name}: column ${col.name} is a photo; a list's row holds no file (its view shows it)`);
        }
        for (const v of c.views) if (v.title && c.aggregates.find(a => a.name === v.aggregate)?.fields.some(f => f.name === v.title && isPhoto(f.type)))
            d.error(node(ast.isViewDecl, v.name), `${v.name}: title ${v.title} is a photo; a title is text`);
        for (const t of c.tests) for (const s of t.steps) {
            const step = s.kind === 'given' || s.kind === 'when' ? { name: s.command, fields: c.commands.find(x => x.name === s.command)?.inputs, values: s.values }
                : s.kind === 'emits' ? { name: s.event, fields: c.aggregates.flatMap(a => a.events).find(e => e.name === s.event)?.fields, values: s.values } : undefined;
            for (const v of step?.values ?? []) if (step?.fields?.some(i => i.name === v.field && isPhoto(i.type)))
                d.error(node(ast.isTestDecl, t.name), `${t.name}: ${step.name}.${v.field} is a photo; a test can't give a file yet (leave the optional photo out)`);
        }
    }
}

/**
 * Every state is reached from an initial or entry state through the commands' transitions, which are the lifecycle's edges
 * (Tarol-Net's TPRM017 refuses the build otherwise): an event that moves to a state no command's transitions name leaves it
 * unreachable.
 */
function checkLifecycles(c: ir.ContextIR, at: (aggregate: string) => AstNode, d: Diagnostics) {
    for (const a of c.aggregates.filter(x => !x.extern && !x.partial && x.states.length > 0)) {
        const next = new Map<string, string[]>(a.states.map(s => [s.name, []]));
        for (const cmd of c.commands.filter(x => x.aggregate === a.name && x.transitions))
            for (const from of cmd.transitions!.from) next.get(from)?.push(...cmd.transitions!.to);
        const reached = new Set(a.states.filter(s => s.initial || s.entry).map(s => s.name));
        const todo = [...reached];
        while (todo.length > 0) for (const to of next.get(todo.pop()!) ?? []) if (!reached.has(to)) { reached.add(to); todo.push(to); }
        for (const s of a.states.filter(x => !reached.has(x.name))) {
            const movers = a.events.filter(e => e.to === s.name).map(e => e.name);
            d.error(at(a.name), `${a.name}: no command's transitions lead to ${s.name}${movers.length > 0 ? ` (${movers.join(', ')} ${movers.length > 1 ? 'move' : 'moves'} there)` : ''}; the lifecycle can't reach it: name it in the transitions of the command that emits ${movers.length > 0 ? movers.join(' or ') : 'its event'}`);
        }
    }
}

function checkReactionMappings(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const c of contexts) for (const cmd of c.commands) {
        const r = cmd.reactsTo;
        if (!r) continue;
        const at = files.flatMap(f => f.declarations).find(x => ast.isCommandDecl(x) && x.name === cmd.name && contextOf(x) === c.name) ?? files[0]!;
        const source = contexts.find(x => x.name === (r.context ?? c.name));
        const ev = source?.aggregates.find(a => a.name === r.aggregate)?.events.find(e => e.name === r.event);
        if (!ev) continue;
        const base: Scope = { context: c, inputs: cmd.inputs, creating: true, event: ev, others: contexts };
        if (r.forEach && r.due) d.error(at, `${cmd.name}: a fan-out (for each) can't be timed with after; time the change each element starts`);
        if (r.due) {
            // Tarol-Net's [OnEvent(DueAt = …)] reads a DateTimeOffset of the event (TCHG008 otherwise)
            const due = ev.fields.find(f => f.name === r.due);
            if (!due) d.error(at, `${cmd.name}: after ${r.due}: ${r.aggregate}.${r.event} has no field ${r.due}; a timed reaction waits for a date-time the event carries`);
            else if (!(due.type.kind === 'builtin' && due.type.name === 'DateTime' && !due.type.optional))
                d.error(at, `${cmd.name}: after ${r.due}: ${r.aggregate}.${r.event}.${r.due} is ${typeText(due.type)}; a timed reaction waits for a required DateTime (give the event one, e.g. escalateAt: DateTime, and apply it to an optional state field)`);
        }
        const fan = r.forEach ? fanOutScope(base, r.forEach) : { scope: base };
        if ('error' in fan) { d.error(at, `${cmd.name}: ${fan.error}`); continue; }
        if (r.forEach && fan.scope.rowItem) checkRowsFanOut(c, cmd, base, r.forEach, at, d);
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
 * A fan-out over a list's rows (N-8): Tarol-Net's reading reaction keys each change by its target, so a creation can't read
 * (TCHG006) and a change names the aggregate each row changes; each compared value fits its column.
 */
function checkRowsFanOut(c: ir.ContextIR, cmd: ir.CommandIR, base: Scope, f: ir.ForEachIR, at: AstNode, d: Diagnostics) {
    const rows = rowsSource(base, f);
    if (!rows || 'error' in rows) return;
    const where = `${cmd.name}: for each ${f.item} in ${rows.list.name}`;
    if (cmd.kind === 'create') d.error(at, `${where}: a creation can't fan out over a list's rows (Tarol-Net keys each change by the aggregate it changes, TCHG006); react with a change of an existing aggregate, or fan out over a list the event carries`);
    const target = cmd.aggregate.charAt(0).toLowerCase() + cmd.aggregate.slice(1);
    const a = c.aggregates.find(x => x.name === cmd.aggregate);
    if (cmd.kind === 'change' && !cmd.key && !a?.perTenant && !cmd.reactsTo!.mappings.some(m => m.field === target))
        d.error(at, `${where}: say which ${cmd.aggregate} each row changes (${target} <- ${f.item}.id, or a column that refers to one)`);
    const aggregate = rows.context === c ? c.aggregates.find(x => x.name === rows.list.aggregate) : undefined;
    const scope = valueScopeOf(base, aggregate);
    for (const x of rows.filters) {
        const t = typeOf(x.value, scope);
        if ('error' in t) { d.error(at, `${where} where ${x.column}: ${t.error}`); continue; }
        if (piiOfValue(x.value, scope)) { d.error(at, `${where} where ${x.column}: ${exprText(x.value)} is personal data, which is no filter value`); continue; }
        const column = { ...x.type, optional: true };
        const fits = assignable(t.type, column) || (x.type.kind === 'id' && t.type.kind === 'builtin' && t.type.name === 'Guid')
            || (x.type.kind === 'builtin' && x.type.name === 'Guid' && t.type.kind === 'id');
        if (!fits) d.error(at, `${where} where ${x.column}: ${x.column} is ${typeText(x.type)}, the value is ${typeText(t.type)}`);
    }
}

function piiOfValue(e: ir.ExprIR, s: Scope): boolean {
    if (e.kind !== 'path') return false;
    const r = resolvePath(e, s);
    return !('error' in r) && (r.last ? r.last.pii : (r.target.kind === 'event' || r.target.kind === 'input') && r.target.field.pii);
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
    // the first declaration of a kind with that name, for a diagnostic's place: the files are walked once, not per lookup
    let all: AstNode[] | undefined;
    const byKind = new Map<(n: unknown) => boolean, Map<string, AstNode>>();
    const node = <T extends AstNode>(is: (n: unknown) => n is T, name: string): AstNode => {
        let named = byKind.get(is);
        if (!named) {
            all ??= files.flatMap(f => AstUtils.streamAllContents(f).toArray());
            named = new Map();
            for (const n of all) {
                const key = (n as { name?: unknown }).name;
                if (is(n) && typeof key === 'string' && !named.has(key)) named.set(key, n);
            }
            byKind.set(is, named);
        }
        return named.get(name) ?? files[0]!;
    };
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
        ['operation', c.operations], ['view', c.views], ['list', c.lists], ['role', c.roles], ['screen', c.screens]] as const) {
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
        ...c.operations.map(x => ['operation', x.name, node(ast.isOperationDecl, x.name)] as [string, string, AstNode]),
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
            // every version before this one was stored and is forever: each reads as the next through its own block, so a
            // version 1 payload of a version 3 event goes through `upcast from 1`, then `upcast from 2` (Tarol-Net's codec chains)
            checkOldNames(c, a, e, at, d);
            for (const u of e.upcasts) {
                const block = `${a.name}.${e.name}: upcast from ${u.event ? u.event + ' ' : ''}${u.from}`;
                for (const st of u.steps) {
                    const target = ir.upcastTarget(st), ends = ir.upcastFields(e, u, target), f = ends[0], open = ends.find(x => !x.pii);
                    if (st.kind === 'copy' && open && e.fields.some(x => x.name === st.from && x.pii)) d.error(at, unsealed(block, st.from, open.name));
                    if (st.kind !== 'member' || !f) continue;
                    const owner = f.type.kind === 'enum' && f.type.context ? contextsWith(c).find(x => x.name === (f.type as { context?: string }).context) ?? c : c;
                    const members = f.type.kind === 'enum' ? enumMembers(owner, f.type.name) : undefined;
                    if (!members) d.error(at, `${block}: ${target} <- ${st.member}: ${target} is ${typeText(f.type)}, no enum; write a text in quotes`);
                    else if (!members.includes(st.member)) d.error(at, `${block}: ${target} <- ${st.member}: ${typeText({ ...f.type, optional: false })} has no member ${st.member} (${members.join(', ')})`);
                }
                // an older name's newest block reads as version 1: it is the event's newest one while the event has no version 2
                if (u.event !== undefined && ir.nextUpcast(e, u)) continue;
                if (u.event === undefined && (u.from < 1 || u.from >= e.version)) { d.error(at, `${a.name}.${e.name}: upcast from ${u.from}: version ${e.version} reads ${e.version === 1 ? 'no older version' : e.version === 2 ? 'version 1' : `versions 1 to ${e.version - 1}`}`); continue; }
                if (e.upcasts.find(x => x.event === u.event && x.from === u.from) !== u) { d.error(at, `${a.name}.${e.name}: two upcasts from ${u.event ? u.event + ' ' : ''}${u.from}`); continue; }
                // the newest block writes this version's fields. An older one writes the version after its own, whose fields a
                // later version may have renamed or dropped: it stays as it was written, and a model test reads it (when upcast)
                if (u.event === undefined && u.from !== e.version - 1) continue;
                for (const st of u.steps) {
                    const name = ir.upcastTarget(st);
                    const f = e.fields.find(x => x.name === name);
                    if (!f) d.error(at, `${a.name}.${e.name}: upcast ${name}: no field of the event`);
                    else if (st.kind === 'empty' && f.type.kind !== 'list') d.error(at, `${a.name}.${e.name}: upcast ${name} <- []: ${name} is no list`);
                }
            }
            for (let n = 1; n < e.version; n++) {
                if (e.upcasts.some(u => u.event === undefined && u.from === n)) continue;
                d.error(at, n === e.version - 1 ? `${a.name}.${e.name} is version ${e.version}: say how version ${n} reads (upcast from ${n} { … })`
                    : `${a.name}.${e.name} is version ${e.version}: version ${n} is stored too; keep how it reads as version ${n + 1} (upcast from ${n} { … })`);
            }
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
        if (!a.extern) for (const x of [a, ...a.entities, ...a.events, ...a.entities.flatMap(y => y.events)])
            for (const f of ownNamed(x)) d.error(at, `${x === a ? '' : `${a.name}.`}${ownNameError(x, f)}`);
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
    checkLifecycles(c, name => node(ast.isAggregateDecl, name), d);
    for (const cmd of c.commands) {
        const at = node(ast.isCommandDecl, cmd.name);
        const a = agg(cmd.aggregate);
        if (!a) { d.error(at, `${cmd.name}: unknown aggregate ${cmd.aggregate}`); continue; }
        // a reaction that finds its target frozen answers a conflict, which the reaction worker retries and then buries
        // (Tarol-Net sagas.md S-7, S-13); a stale message should succeed without an event instead (S-4)
        if (cmd.reactsTo && a.frozen && !cmd.unfreezes && cmd.kind !== 'create')
            d.warning(at, `${cmd.name} reacts to ${cmd.reactsTo.aggregate}.${cmd.reactsTo.event}, but ${a.name} may be frozen (${a.frozen.states.join(', ')}) by then: the reaction would answer ${a.frozen.error.name}, be retried and end as a dead letter; write unfreezes and skip when state in (${a.frozen.states.join(', ')})`);
        if (cmd.kind === 'orStart' && !a.perTenant && !cmd.key) d.error(at, `${cmd.name}: orStart needs a perTenant aggregate or a key (on ${a.name} key (…) orStart)`);
        // the change loads its data with the aggregate it changes (Tarol-Net's ILoads<T, TData>), by the id or the key it is given
        if (cmd.loads && (cmd.kind === 'create' || (a.perTenant && !cmd.key)))
            d.error(at, `${cmd.name} loads ${cmd.loads.name}, but ${cmd.kind === 'create' ? `it creates ${a.name}` : `${a.name} is perTenant`}: data is loaded with an aggregate found by its id or key; read an aggregate instead (reads X at input.x), or write what needs it as an operation`);
        if (cmd.unfreezes && !a.frozen) d.error(at, `${cmd.name} unfreezes, but ${a.name} is frozen in no state (frozen in S raises E)`);
        else if (cmd.unfreezes && cmd.kind === 'create') d.error(at, `${cmd.name} creates ${a.name}; a new stream is in no frozen state, drop unfreezes`);
        if (a.frozen && !cmd.unfreezes && cmd.kind !== 'create') {
            const from = cmd.transitions?.from.filter(st => a.frozen!.states.includes(st)) ?? [];
            if (from.length > 0) d.error(at, `${cmd.name} transitions from ${from.join(', ')}, where ${a.name} is frozen; say that it may: command ${cmd.name} on ${a.name} unfreezes`);
            if (cmd.inCode) d.error(at, `${cmd.name} is implemented in code on ${a.name}, which is frozen in ${a.frozen.states.join(', ')}; write unfreezes and check the state in your code`);
        }
        const scope0: Scope = { context: c, aggregate: a, inputs: cmd.inputs, creating: true, reads: cmd.reads, loads: cmd.loads };
        checkReads(c, cmd, a, at, d);
        if (cmd.key) {
            const params = a.extern || a.partial ? a.keyParams : a.key.map(k => ({ name: k, type: a.fields.find(f => f.name === k)?.type ?? { kind: 'builtin', name: 'Guid', optional: false } as ir.TypeIR }));
            if (params.length === 0) d.error(at, `${cmd.name}: ${a.name} has no key (key child, day)`);
            else if (params.length !== cmd.key.length) d.error(at, `${cmd.name}: ${a.name}'s key takes ${params.length} values`);
            else cmd.key.forEach((k, i) => {
                // what the aggregate stores is read after the key has found it
                const t = typeOf(k, { ...scope0, reads: cmd.reads.filter(r => !ir.readField(r)) });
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
        if (cmd.lets.length > 0 && (cmd.does || cmd.inCode)) d.error(at, `${cmd.name}: let ${cmd.lets[0]!.name} computes a value for the guards and emits the model writes; ${cmd.does ? 'does calls a behaviour written by hand' : 'the command is implemented in code'}, compute it there`);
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
            const targets = cmd.transitions.to;
            for (const s of [...cmd.transitions.from, ...targets]) {
                if (!a.states.some(x => x.name === s)) d.error(at, `${cmd.name}: ${s} is no state of ${a.name}`);
            }
            const moves = cmd.emits.filter(e => !e.entity).map(e => ({ emit: e, to: a.events.find(x => x.name === e.event)?.to })).filter(x => x.to);
            for (const t of targets) if (!moves.some(m => m.to === t)) d.error(at, `${cmd.name} transitions to ${t}, but none of its events moves there`);
            if (new Set(targets).size !== targets.length) d.error(at, `${cmd.name}: transitions names a target twice`);
            // an event that moves elsewhere would leave the lifecycle's edges (the commands' transitions) behind
            for (const m of moves) if (!targets.includes(m.to!)) d.error(at, `${cmd.name}: ${m.emit.event} moves to ${m.to}, which isn't a target of its transitions (-> ${targets.join(', ')}); add it: transitions … -> ${[...targets, m.to].join(', ')}`);
        }
        if (cmd.kind === 'create') {
            const first = cmd.emits[0];
            if (!first || first.entity) d.error(at, `${cmd.name} creates ${a.name}: its first event must be one of ${a.name}'s own events`);
            const to = first && !first.entity ? a.events.find(x => x.name === first.event)?.to : undefined;
            const start = to ? a.states.find(s => s.name === to) : undefined;
            if (start && !start.initial && !start.entry) d.error(at, `${cmd.name} creates ${a.name} in ${to}, which is no entry state: mark it (states …, ${to} entry) or start in ${a.states.find(s => s.initial)?.name}`);
        }
        const existing = existingEntity(a, cmd);
        const scope: Scope = { context: c, aggregate: a, inputs: cmd.inputs, creating: cmd.kind === 'create', existing };
        if (existing) {
            const { name } = existing;
            const other = [...a.fields, ...a.derived].some(f => f.name === name) || a.entities.some(e => e.collection === name) ? `a field of ${a.name}`
                : cmd.lets.some(l => l.name === name) ? 'a let' : cmd.loads?.name === name ? 'what it loads' : undefined;
            if (other) d.error(at, `${cmd.name}: ${name} is the ${existing.entity.name} its event is on, and ${other} too; rename that one`);
        }
        const lets = checkLets(c, cmd, a, { ...scope, reads: cmd.reads, loads: cmd.loads }, at, d);
        // a guard may read the fields of an aggregate the command reads: the behaviour then receives it (D-25, D-28)
        // a guard may also ask a list about the command's aggregate (D-58): any(Components where system == this …)
        const guardScope: Scope = { ...scope, reads: cmd.reads, loads: cmd.loads, self: a, lets };
        for (const [i, g] of cmd.guards.entries()) {
            if (g.condition) {
                const t = typeOf(g.condition, { ...guardScope, narrowed: presentLets(c, cmd, i) });
                if ('error' in t) d.error(at, `${cmd.name}.${g.name}: ${t.error}`);
                else if (t.type.kind !== 'builtin' || t.type.name !== 'Bool') d.error(at, `${cmd.name}.${g.name} is ${typeText(t.type)}, not a condition`);
            }
            if (!c.errors.some(e => e.name === g.error.name && e.aggregate === g.error.aggregate) && g.error.context === c.name) d.error(at, `${cmd.name}.${g.name}: unknown error ${g.error.name}`);
        }
        checkCount(c, cmd, a, at, d);
        for (const sk of cmd.skips) {
            const early = lets.find(l => JSON.stringify(sk).includes(`"head":"${l.name}"`));
            if (early) { d.error(at, `${cmd.name}: skip when reads ${early.name}, which let computes after it; write its value there`); continue; }
            const t = typeOf(sk, scope);
            if ('error' in t) d.error(at, `${cmd.name}: skip when: ${t.error}`);
            else if (t.type.kind !== 'builtin' || t.type.name !== 'Bool') d.error(at, `${cmd.name}: skip when needs a condition`);
        }
        const emitsScope: Scope = { ...guardScope, narrowed: presentLets(c, cmd) };
        for (const [i, e] of cmd.emits.entries()) {
            // else emits E: the other branch of the condition right before it (D-71)
            if (e.otherwise && e.when) d.error(at, `${cmd.name}: else emits ${e.event} has a condition; else happens when the one before didn't hold, drop when`);
            if (e.otherwise && !cmd.emits[i - 1]?.when) d.error(at, `${cmd.name}: else emits ${e.event} needs an emits … when right before it`);
            const entity = e.entity ? a.entities.find(x => x.name === e.entity) : undefined;
            if (e.entity && !entity) { d.error(at, `${cmd.name}: ${a.name} has no entity ${e.entity}`); continue; }
            const ev = (entity?.events ?? a.events).find(x => x.name === e.event);
            if (!ev) { d.error(at, `${cmd.name} emits ${e.entity ? e.entity + '.' : ''}${e.event}, which ${entity?.name ?? a.name} doesn't declare`); continue; }
            if (e.when) {
                const w = typeOf(e.when, emitsScope);
                if ('error' in w) d.error(at, `${cmd.name}: emits ${ev.name} when: ${w.error}`);
                else if (w.type.kind !== 'builtin' || w.type.name !== 'Bool' || w.type.optional) d.error(at, `${cmd.name}: emits ${ev.name} when needs a condition, not ${typeText(w.type)}`);
                if (cmd.kind === 'create' && e === cmd.emits[0] && !e.entity) d.error(at, `${cmd.name}: a creating command always emits its first event; move the condition to a guard or skip when`);
                if (cmd.emits.every(x => x.when)) d.error(at, `${cmd.name}: every emits has a condition; say when nothing happens with skip when, and emit one event without when, or write else emits … after a condition`);
            }
            if (entity && ev.role !== 'creates' && !e.at) d.error(at, `${cmd.name} emits ${entity.name}.${ev.name} on an existing ${entity.name}: say which one (at input.${lowerFirst(entity.name)})`);
            if (entity && ev.role !== 'creates' && e.at) {
                const t = typeOf(e.at, { ...scope, existing: undefined });
                const input = e.at.kind === 'path' && e.at.head === 'input' ? e.at.segments[0]! : lowerFirst(entity.name);
                if (cmd.kind === 'create') d.error(at, `${cmd.name} creates ${a.name}, which has no ${entity.name} yet: emit an event that creates one`);
                else if ('error' in t) d.error(at, `${cmd.name}: at ${exprText(e.at)}: ${t.error}`);
                // any other type passed here once and failed in the generated C#
                else if (t.type.kind !== 'builtin' || t.type.name !== 'Guid' || t.type.optional) d.error(at, `${cmd.name}: at ${exprText(e.at)} names ${/^[AEIOU]/.test(entity.name) ? 'an' : 'a'} ${entity.name} by its id: ${input}: Guid`);
            }
            if (e.fromInput) {
                // the copies are written into the IR as mappings, so the checks below and the generators see plain `f <- input.f`
                const copies = ev.fields.filter(f => !e.mappings.some(m => m.field === f.name) && cmd.inputs.some(i => i.name === f.name));
                if (copies.length === 0) d.error(at, `${cmd.name}: emits ${ev.name} from input copies nothing (no field of ${ev.name} without a mapping has an input of its name); remove from input`);
                e.mappings.push(...copies.map(f => ({ field: f.name, value: { kind: 'path' as const, head: 'input', segments: [f.name] } })));
            }
            // emits E when x != null: the mappings read x as present
            const emitScope: Scope = e.when ? { ...emitsScope, narrowed: [...emitsScope.narrowed!, ...presentAfter(e.when)] } : emitsScope;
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
        // a job's factory makes the change from the occurrence alone (`From(JobOccurrence) => new()`): nothing gives an input a value
        if (cmd.schedule && cmd.inputs.length > 0)
            d.error(at, `${cmd.name} is scheduled, so nothing gives its inputs a value (${cmd.inputs.map(i => i.name).join(', ')}): a job's change takes no inputs; read what it needs in its behaviour, or run an IJob in code`);
    }
    // Tarol-Net refuses to start a host with an entry no role grants (VA-3): say it here, with the model's words.
    const granted = (name: string, aggregate?: string) => c.roles.some(r => r.grants.some(g => g.targets.some(t =>
        t.name === name || (aggregate !== undefined && t.kind === 'aggregate' && t.name === aggregate && g.action === 'read'))));
    for (const cmd of c.partial ? [] : c.commands) {
        const entry = !cmd.internal && !cmd.reactsTo && !cmd.schedule;
        if (entry && !granted(cmd.name)) d.error(node(ast.isCommandDecl, cmd.name), `${cmd.name} has an HTTP entry but no role may run it: grant it (can execute ${cmd.name}) or make it internal (run by jobs, reactions, sagas)`);
    }
    for (const o of c.partial ? [] : c.operations) {
        if (!granted(o.name)) d.error(node(ast.isOperationDecl, o.name), `${o.name}: no role may run it: grant it (can execute ${o.name})`);
    }
    // a route is written in full: one outside the context's routePrefix is a prefix forgotten more often than meant (D-72)
    if (c.routePrefix) {
        const inside = (path: string) => path === c.routePrefix || path.startsWith(c.routePrefix!.replace(/\/$/, '') + '/');
        const routed: [string, { verb: string, path: string } | undefined, AstNode][] = [
            ...c.commands.map(x => [x.name, x.route, node(ast.isCommandDecl, x.name)] as [string, typeof x.route, AstNode]),
            ...c.operations.map(x => [x.name, x.route, node(ast.isOperationDecl, x.name)] as [string, typeof x.route, AstNode]),
            ...c.views.map(x => [x.name, x.route, node(ast.isViewDecl, x.name)] as [string, typeof x.route, AstNode]),
            ...c.lists.map(x => [x.name, x.route, node(ast.isListDecl, x.name)] as [string, typeof x.route, AstNode])
        ];
        for (const [name, route, where] of routed) if (route && !inside(route.path))
            d.warning(where, `${name}: route ${route.verb} "${route.path}" is outside the context's routePrefix "${c.routePrefix}", which a written route doesn't get; write "${c.routePrefix.replace(/\/$/, '')}${route.path}"`);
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
        if (!r.extern) for (const f of ownNamed(r)) d.error(node(ast.isRecordDecl, r.name), ownNameError(r, f));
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
        checkSearch(c, a, node(ast.isAggregateDecl, a.name), d);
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
            const x = a.derived.find(y => y.name === f);
            if (x?.hidden) d.error(node(ast.isViewDecl, v.name), `${v.name}: ${f} is a hidden derived member; a view shows what it writes to JSON`);
            else if (f !== 'state' && !x && !a.fields.some(y => y.name === f) && !a.entities.some(y => y.collection === f)) d.error(node(ast.isViewDecl, v.name), `${v.name}: ${a.name} has no field or derived member ${f}`);
        }
        // title <member> (S-16): one member the view shows, one value (not a list, a record or an entity's set)
        const titles = files.flatMap(f => f.declarations).filter(ast.isViewDecl).find(x => x.name === v.name)?.members.filter(ast.isViewTitleDecl) ?? [];
        if (titles.length > 1) d.error(titles[1]!, `${v.name}: one title per view`);
        if (v.title !== undefined) {
            const at = titles[0] ?? node(ast.isViewDecl, v.name);
            const t = v.title === 'state' ? undefined : (a.fields.find(x => x.name === v.title) ?? a.derived.find(x => x.name === v.title))?.type;
            if (!v.fields.includes(v.title)) d.error(at, `${v.name}: title ${v.title}: the view doesn't show ${v.title}`);
            else if (a.entities.some(x => x.collection === v.title) || t?.kind === 'list' || t?.kind === 'record')
                d.error(at, `${v.name}: title ${v.title}: a title is one value, and ${v.title} holds ${t?.kind === 'record' ? 'a record' : 'several'}`);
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
    checkRollupChains(c, l => node(ast.isListDecl, l.name), d);
    // picker: the list a form searches for a reference; one per aggregate, and one wherever a command takes a reference
    checkIsRole(c, node, files, d);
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
                if (t.kind === 'operation') { d.error(node(ast.isRoleDecl, r.name), `${r.name}: ${t.name} is an operation, which acts on no aggregate; a where has nothing to read (its reads are checked by the role's can read)`); continue; }
                const a = t.kind === 'aggregate' ? agg(t.name) : t.kind === 'command' ? agg(c.commands.find(x => x.name === t.name)?.aggregate ?? '') : undefined;
                if (t.kind === 'view' || t.kind === 'list') d.error(node(ast.isRoleDecl, r.name), `${r.name}: a where on a ${t.kind} isn't supported; grant its aggregate with where`);
                if (t.kind === 'command' && c.commands.find(x => x.name === t.name)?.kind === 'create') d.error(node(ast.isRoleDecl, r.name), `${r.name}: ${t.name} creates its aggregate; a where has nothing to read`);
                if (!a) continue;
                const res = typeOf(g.condition, { context: c, aggregate: a, inputs: [], creating: false, rowRule: true });
                if ('error' in res) d.error(node(ast.isRoleDecl, r.name), `${r.name}: ${res.error}`);
            }
        }
    }
    // reactions in a test (D-66): ReactionTest's pipeline has no services to read a list with yet (N-46)
    const readingReaction = c.commands.find(x => {
        const r = x.reactsTo;
        const ev = r?.forEach && !r.context ? c.aggregates.find(y => y.name === r.aggregate)?.events.find(e => e.name === r.event) : undefined;
        const rows = ev ? rowsSource({ context: c, inputs: x.inputs, creating: true, event: ev }, r!.forEach!) : undefined;
        return !!rows && !('error' in rows);
    });
    for (const t of c.tests) {
        const at = node(ast.isTestDecl, t.name);
        let started = false;
        let drained = false;
        for (const s of t.steps) {
            if (s.kind === 'given' || s.kind === 'when') { started = true; drained = false; continue; }
            if (s.kind === 'waits' || s.kind === 'runs') {
                const reaction = c.commands.find(x => x.name === s.command);
                if (!reaction) d.error(at, `${t.name}: then ${s.kind} ${s.command}: a test runs the reactions of ${c.name}, and ${s.command} is another context's`);
                else if (!reaction.reactsTo) d.error(at, `${t.name}: then ${s.kind} ${s.command}: ${s.command} reacts to no event (reactsTo …); run it with when ${s.command}`);
                if (s.kind === 'runs') drained = true;
                continue;
            }
            if (s.kind !== 'reactions' && s.kind !== 'later') {
                if (drained && s.kind === 'error') d.error(at, `${t.name}: then error after the reactions ran: a reaction that fails fails the test already; test the refusal with its command (when …)`);
                continue;
            }
            if (!started) d.error(at, `${t.name}: ${s.kind === 'later' ? 'later' : 'then reactions'} before any given or when: there is nothing to react to`);
            if (s.kind === 'later' && s.ms <= 0) d.error(at, `${t.name}: later ${s.text}: the clock moves forward only`);
            drained = true;
        }
        if (t.steps.some(runsReactions)) {
            const asks = t.steps.find(s => (s.kind === 'given' || s.kind === 'when') && c.commands.find(x => x.name === s.command)?.count);
            if (asks && (asks.kind === 'given' || asks.kind === 'when')) d.error(at, `${t.name}: ${asks.command} asks a list, and a test that runs reactions has no services to read one with yet (Tarol-Net N-46); test it without its reactions`);
            if (readingReaction) d.error(at, `${t.name}: ${readingReaction.name} fans out over a list's rows, and a test that runs reactions has no services to read one with yet (Tarol-Net N-46); run its steps with given and when`);
        }
    }
    // then emits names an event of the aggregate the command before it acts on (two aggregates may share an event's name);
    // after the reactions ran, an event of any aggregate (Aggregate.Event where two have it)
    for (const t of c.tests) {
        let current: string | undefined;
        let drained = false;
        for (const s of t.steps) {
            if (s.kind === 'reactions' || s.kind === 'later' || s.kind === 'runs') { drained = true; continue; }
            if (s.kind === 'emits' && drained) {
                const found = drainedEvent(c, s.event, s.entity);
                if ('error' in found) { d.error(node(ast.isTestDecl, t.name), `${t.name}: then emits ${found.error}`); continue; }
                for (const v of s.values) {
                    const f = found.event.fields.find(x => x.name === v.field);
                    if (!f) d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.event} has no field ${v.field}`);
                    else { const bad = testValueFits(c, v, f.type); if (bad) d.error(node(ast.isTestDecl, t.name), `${t.name}: then emits ${s.event} { ${v.field} … }: ${bad}`); }
                }
                continue;
            }
            if (s.kind === 'given' || s.kind === 'when') {
                drained = false;
                const cmd = c.commands.find(x => x.name === s.command);
                current = cmd?.aggregate;
                // the generated test passes the step's values as the change's inputs: each must be one, and each required one given
                if (cmd) {
                    const on = cmd.kind !== 'create' && !cmd.key && !c.aggregates.find(x => x.name === cmd.aggregate)?.perTenant;
                    for (const v of s.values) if (!cmd.inputs.some(f => f.name === v.field))
                        d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.command} has no input ${v.field}${on ? ` (name the ${cmd.aggregate} it changes with on <binding>: given ${s.command} on ${v.binding ?? v.field})` : ''}`);
                    for (const v of s.values) if (v.literal?.kind === 'null' && cmd.inputs.some(f => f.name === v.field && !f.type.optional))
                        d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.command}.${v.field} is required, so null is no value of it: the request is refused before the command runs`);
                    for (const f of cmd.inputs) if (!f.type.optional && !s.values.some(v => v.field === f.name))
                        d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.command} needs ${f.name}`);
                }
                // -> x names the stream a step creates, or the one a keyed command found or started
                if (cmd && s.bind && cmd.kind !== 'create' && !cmd.key)
                    d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.command} -> ${s.bind}: ${s.command} acts on a ${cmd.aggregate} it is given (on <binding>); only a creating or keyed command names a new one`);
                continue;
            }
            if (s.kind !== 'emits' || !current) continue;
            const found = testEvent(c, current, s.event, s.entity);
            if ('error' in found) { d.error(node(ast.isTestDecl, t.name), `${t.name}: then emits ${found.error}`); continue; }
            for (const v of s.values) {
                const f = found.event.fields.find(x => x.name === v.field);
                if (!f) d.error(node(ast.isTestDecl, t.name), `${t.name}: ${s.entity ? s.entity + '.' : ''}${s.event} has no field ${v.field}`);
                else { const bad = testValueFits(c, v, f.type); if (bad) d.error(node(ast.isTestDecl, t.name), `${t.name}: then emits ${s.event} { ${v.field} … }: ${bad}`); }
            }
        }
    }
    for (const t of c.tests) checkTestReads(c, t, node(ast.isTestDecl, t.name), d);
    for (const t of c.tests) checkTestTargets(c, t, node(ast.isTestDecl, t.name), d);
    for (const rl of c.rules) {
        if (rl.formula) {
            const res = typeOf(rl.formula, { context: c, inputs: [], creating: false, params: rl.params });
            if ('error' in res) d.error(node(ast.isRuleDecl, rl.name), `${rl.name}: ${res.error}`);
        }
    }
    // a test runs its counting commands (D-58) over one list it projects from the test's store
    for (const t of c.tests) {
        const lists = [...new Set(t.steps.flatMap(s => s.kind === 'given' || s.kind === 'when' ? [c.commands.find(x => x.name === s.command)?.count?.rollup.list] : []).filter(x => x !== undefined))];
        if (lists.length > 1) d.error(node(ast.isTestDecl, t.name), `${t.name}: its commands ask ${lists.join(' and ')}; a test projects one list for the guards that ask one (split the test)`);
    }
    for (const t of c.tests) for (const s of t.steps) {
        if (s.kind === 'finding' && !c.findings.some(f => f.code === s.code)) d.error(node(ast.isTestDecl, t.name), `${t.name}: then finding ${s.code}: ${c.name} declares no finding ${s.code}`);
        if (s.kind === 'finding' && c.findings.some(f => f.code === s.code && f.inCode)) d.error(node(ast.isTestDecl, t.name), `${t.name}: then finding ${s.code}: ${s.code} is implemented in code; test it where its rule is written`);
    }
    for (const f of c.findings) checkFinding(c, f, findingNode(files, f.code, c.name), d);
}

/**
 * The older names an event reads (D-92): gone from the owner's events, read by one of them, every version from 1. The store knows an
 * event by its name in snake case, so a name that only looks different needs no block.
 */
function checkOldNames(c: ir.ContextIR, a: ir.AggregateIR, e: ir.EventIR, at: AstNode, d: Diagnostics) {
    const events = e.entity ? a.entities.find(x => x.name === e.entity)!.events : a.events;
    const started = !e.entity && c.commands.some(x => x.aggregate === a.name && x.kind === 'orStart' && !x.key) ? ['Started'] : [];
    const names = [...new Set(e.upcasts.flatMap(u => u.event === undefined ? [] : [u.event]))];
    for (const name of names) {
        const versions = e.upcasts.filter(u => u.event === name).map(u => u.from);
        const what = `${a.name}.${e.name}: upcast from ${name} ${versions[0]}`;
        const holder = [...events.map(x => x.name), ...started].find(x => snake(x) === snake(name));
        if (name === e.name) { d.error(at, `${what}: an event reads its own older versions without its name (upcast from ${versions[0]})`); continue; }
        if (holder === e.name) { d.error(at, `${what}: it is stored as ${snake(a.name)}.${e.entity ? snake(e.entity) + '.' : ''}${snake(name)}, as ${e.name} is; the new name needs no upcast`); continue; }
        if (holder) { d.error(at, `${what}: ${holder} is still an event of ${a.name}, and stored as itself; remove it, or this block`); continue; }
        const first = events.find(x => x.upcasts.some(u => u.event !== undefined && snake(u.event) === snake(name)))!;
        if (first !== e) { d.error(at, `${what}: ${a.name}.${first.name} reads it already; what is stored reads as one event`); continue; }
        if (versions.includes(0)) d.error(at, `${what}: versions start at 1`);
        for (let n = 1; n < Math.max(...versions); n++)
            if (!versions.includes(n)) d.error(at, `${a.name}.${e.name}: ${name} ${n} is stored too; keep how it reads as version ${n + 1} (upcast from ${name} ${n} { … })`);
    }
}

/**
 * isRole (D-90) asks for the roles of the model as it is generated. An answer that is stored (a row's column, a finding's) or worked
 * out again while events are replayed would keep the roles of its day, and no version says so; a rule may be called from either.
 */
function checkIsRole(c: ir.ContextIR, node: (is: (n: unknown) => n is AstNode, name: string) => AstNode, files: ast.File[], d: Diagnostics) {
    const refuse = (at: AstNode, where: string, ...expressions: (ir.ExprIR | undefined)[]) => {
        if (expressions.some(e => e && callsIn(e).some(x => asksRole(x, c))))
            d.error(at, `${where}: isRole stands where something is decided (a guard, skip when, let, emits, a role's where); its answer changes with the model's roles, and this one would be kept or replayed`);
    };
    for (const r of c.records) for (const x of r.derived) refuse(node(ast.isRecordDecl, r.name), `${r.name}.${x.name}`, x.value);
    for (const a of c.aggregates) {
        const at = node(ast.isAggregateDecl, a.name);
        for (const x of a.derived) refuse(at, `${a.name}.${x.name}`, x.value);
        for (const e of a.entities) for (const x of e.derived) refuse(at, `${a.name}.${e.name}.${x.name}`, x.value);
        for (const e of [...a.events, ...a.entities.flatMap(x => x.events)]) refuse(at, `${a.name}.${e.name}`, ...e.statements.flatMap(s => s.kind === 'apply' ? [s.value]
            : s.kind === 'add' ? [s.forEach?.list, ...s.mappings.map(m => m.value)]
            : s.kind === 'remove' ? [s.where] : [s.where, ...s.mappings.map(m => m.value), ...s.adds.flatMap(x => x.mappings.map(m => m.value))]));
    }
    // a guard's question filters another list's rows by a column of theirs (D-58)
    for (const x of c.commands) refuse(node(ast.isCommandDecl, x.name), x.name, x.count?.rollup.where);
    for (const l of c.lists) for (const x of l.columns) refuse(node(ast.isListDecl, l.name), `${l.name}.${x.name}`, x.rollup?.where, x.rollup?.withinWhere);
    for (const r of c.rules) refuse(node(ast.isRuleDecl, r.name), `rule ${r.name}`, r.formula);
    const severities = (s: ir.SeverityIR): ir.ExprIR[] => s.kind === 'fixed' ? [] : [s.condition, ...severities(s.then), ...severities(s.else)];
    for (const f of c.findings) refuse(findingNode(files, f.code, c.name), `finding ${f.code}`, f.condition, ...severities(f.severity), ...f.names.map(n => n.value));
}

/** The members of an enum of the context, or the states of an aggregate (<Aggregate>State); undefined for one it doesn't know. */
function enumMembers(c: ir.ContextIR, name: string): string[] | undefined {
    const e = c.enums.find(x => x.name === name);
    if (e) return e.members.map(m => m.name);
    const a = c.aggregates.find(x => `${x.name}State` === name && x.states.length > 0);
    return a?.states.map(x => x.name);
}

/** Why a literal can't stand for a value of `t` (the base type of a value object counts), or undefined when it can. */
function literalFits(c: ir.ContextIR, l: ir.LiteralIR, t: ir.TypeIR): string | undefined {
    const text = typeText(t);
    if (l.kind === 'null') return t.optional ? undefined : `${text} is required: null is no value of it`;
    if (t.kind === 'enum') {
        const members = enumMembers(c, t.name);
        return `${text} is an enum: name its member${members ? ` (${members.join(', ')})` : ''}, not a literal`;
    }
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' ? t.base : t.kind === 'id' ? 'Guid' : undefined;
    const fits: Record<string, string[]> = {
        int: ['Int', 'Long', 'Decimal'], decimal: ['Decimal'], string: ['String', 'Text', 'User', 'Guid'], bool: ['Bool'],
        date: ['Date'], datetime: ['DateTime'], duration: ['Duration']
    };
    if (base && fits[l.kind]!.includes(base)) return undefined;
    return `a ${l.kind} is no value of ${text}`;
}

/**
 * Why a test's value can't stand for a value of `t`, or undefined when it can: a literal of its type, a member of its enum
 * (a misspelt member fails here, not only when the C# builds), a binding for an aggregate's id, or a list of them.
 */
function testValueFits(c: ir.ContextIR, v: { literal?: ir.LiteralIR, binding?: string, items?: { literal?: ir.LiteralIR, binding?: string }[] }, t: ir.TypeIR): string | undefined {
    if (v.items) {
        if (t.kind !== 'list') return `a list is no value of ${typeText(t)}`;
        for (const i of v.items) { const bad = testValueFits(c, i, t.element); if (bad) return bad; }
        return undefined;
    }
    if (v.binding) {
        if (t.kind === 'enum') {
            const members = enumMembers(c, t.name);
            return !members || members.includes(v.binding) ? undefined : `${v.binding} is no member of ${t.name} (${members.join(', ')})`;
        }
        return t.kind === 'id' ? undefined : `${v.binding} is no value of ${typeText(t)}: a name stands for a member of an enum or an aggregate the test bound`;
    }
    return literalFits(c, v.literal!, t);
}

/**
 * The steps that read: `when upcast` and `then reads` (a stored payload read through the upcasters, in a test of its own), and
 * `then list` (a list projected from the test's store: one row's columns, or the number of rows its filters find).
 */
/**
 * `then state` loads an aggregate and `then finding` reads one's row: the test must have bound it. The generated test names the
 * streams as this does: a creating step binds its aggregate (`-> name`, or the aggregate's name), a keyed one only with `-> name`.
 */
function checkTestTargets(c: ir.ContextIR, t: ir.TestIR, at: AstNode, d: Diagnostics) {
    if (t.steps.some(s => s.kind === 'upcast')) return;
    const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
    const bound = new Map<string, string>(), latest = new Map<string, string>();
    let target: string | undefined, acted: ir.CommandIR | undefined, drained = false;
    const bind = (name: string, aggregate: string) => {
        if (bound.has(name)) d.error(at, `${t.name}: -> ${name} names two things; give the second a name of its own`);
        bound.set(name, aggregate);
        latest.set(aggregate, name);
    };
    for (const [i, s] of t.steps.entries()) {
        if (s.kind === 'reactions' || s.kind === 'later' || s.kind === 'runs') drained = true;
        if (s.kind === 'given' || s.kind === 'when') {
            drained = false;
            const cmd = c.commands.find(x => x.name === s.command), a = c.aggregates.find(x => x.name === cmd?.aggregate);
            if (!cmd || !a) return;
            acted = cmd;
            const names = cmd.kind === 'create' || a.perTenant || cmd.key !== undefined;
            target = names ? undefined : s.target ?? latest.get(a.name);
            if (!names && !target) { d.error(at, `${t.name}: ${s.command} needs a ${a.name} (on <binding>)`); return; }
            if ((cmd.kind === 'create' || (cmd.key && s.bind)) && !(s.kind === 'when' && ir.refusedStep(t.steps, i))) {
                let name = s.bind ?? lower(a.name);
                for (let n = 2; !s.bind && bound.has(name); n++) name = `${lower(a.name)}${n}`;
                bind(name, a.name);
                target = name;
            }
        } else if (!acted) {
            // every other step asks what a step before it did
            d.error(at, `${t.name}: a then before any given or when`);
            return;
        } else if (s.kind === 'emits' && s.bind) {
            const found = drainedEvent(c, s.event, s.entity);
            if (!drained) d.error(at, `${t.name}: then emits ${s.event} -> ${s.bind}: this names what a reaction created (after then reactions, then runs or later); what a command creates is named on its step (given … -> ${s.bind})`);
            else if ('error' in found) continue;                    // said with the step's event
            else if (found.aggregate.perTenant) d.error(at, `${t.name}: then emits ${s.event} -> ${s.bind}: ${found.aggregate.name} is per tenant; its commands need no name`);
            else bind(s.bind, found.aggregate.name);
        } else if (s.kind === 'state') {
            const of = s.target ?? target;
            if (of && bound.has(of)) continue;
            const a = c.aggregates.find(x => x.name === acted!.aggregate);
            d.error(at, s.target ? `${t.name}: then state ${s.state} of ${s.target}: the test binds no ${s.target} (-> ${s.target} on the step that creates it)`
                : a?.perTenant ? `${t.name}: then state ${s.state}: ${a.name} is per tenant, which a test can't load; say what ${acted.name} emits (then emits)`
                : `${t.name}: then state ${s.state} needs an aggregate (of <binding>): ${acted.name} names no ${acted.aggregate} here; bind one (-> name on the step that creates, finds or starts it) and say then state ${s.state} of name`);
        } else if (s.kind === 'finding') {
            const f = c.findings.find(x => x.code === s.code);
            if (!f || f.inCode) continue;
            if (s.target && bound.get(s.target) !== f.aggregate) d.error(at, `${t.name}: then finding ${s.code} on ${s.target}: ${s.target} is no ${f.aggregate} the test bound`);
            else if (!s.no && !s.target && !latest.has(f.aggregate)) d.error(at, `${t.name}: then finding ${s.code} needs a ${f.aggregate} (on <binding>): name the one a step creates, finds or starts (-> name), then say then finding ${s.code} on name`);
        }
    }
}

function checkTestReads(c: ir.ContextIR, t: ir.TestIR, at: AstNode, d: Diagnostics) {
    const upcasts = t.steps.some(s => s.kind === 'upcast');
    let read: ir.EventIR | undefined;
    let ran = false;
    for (const s of t.steps) {
        if (upcasts && s.kind !== 'upcast' && s.kind !== 'reads') {
            d.error(at, `${t.name}: a test that reads stored payloads (when upcast) holds only when upcast and then reads; run the commands in a test of their own`);
            return;
        }
        if (s.kind === 'given' || s.kind === 'when') ran = true;
        if (s.kind === 'upcast') {
            read = undefined;
            const name = `${s.aggregate}.${s.entity ? s.entity + '.' : ''}${s.event}`;
            if (!c.aggregates.some(a => a.name === s.aggregate)) { d.error(at, `${t.name}: when upcast ${name}: ${c.name} has no aggregate ${s.aggregate}`); continue; }
            const found = ir.storedEvent(c, s.aggregate, s.event, s.entity);
            if ('error' in found) { d.error(at, `${t.name}: when upcast ${name}: ${found.error.replace(/ \(the command before.*\)$/, '')}`); continue; }
            const ev = found.event;
            if (found.old) {
                const newest = Math.max(...ev.upcasts.filter(u => u.event === found.old).map(u => u.from));
                if (s.from < 1 || s.from > newest) { d.error(at, `${t.name}: when upcast ${name} from ${s.from}: ${ev.name} reads ${found.old} of version ${newest === 1 ? '1' : `1 to ${newest}`}`); continue; }
            } else if (s.from < 1 || s.from >= ev.version) { d.error(at, `${t.name}: when upcast ${name} from ${s.from}: ${name} is version ${ev.version}; a stored payload is of version 1 to ${ev.version - 1}`); continue; }
            const first = found.old ? 1 : s.from;
            const missing = Array.from({ length: ev.version - first }, (_, i) => first + i).find(n => !ev.upcasts.some(u => u.event === undefined && u.from === n));
            if (missing !== undefined) { d.error(at, `${t.name}: when upcast ${name} from ${s.from}: no upcast from ${missing} reads version ${missing} as ${missing + 1}`); continue; }
            for (const v of s.values) {
                const bound = v.binding ?? v.items?.find(i => i.binding)?.binding;
                if (bound) d.error(at, `${t.name}: when upcast ${name} { ${v.field} <- ${bound} }: a stored payload holds what was stored, literals: an enum member as its name in a string ("${bound}")`);
            }
            read = ev;
            continue;
        }
        if (s.kind === 'reads') {
            if (!read) { d.error(at, `${t.name}: then reads follows a when upcast`); continue; }
            for (const v of s.values) {
                const f = read.fields.find(x => x.name === v.field);
                if (!f) { d.error(at, `${t.name}: then reads { ${v.field} … }: ${read.name} has no field ${v.field}`); continue; }
                const bad = testValueFits(c, v, f.type);
                if (bad) d.error(at, `${t.name}: then reads { ${v.field} … }: ${bad}`);
            }
            continue;
        }
        if (s.kind !== 'list') continue;
        const where = `${t.name}: then list ${s.list}`;
        const l = c.lists.find(x => x.name === s.list);
        if (!l) { d.error(at, `${where}: ${c.name} has no list ${s.list}`); continue; }
        if (!ran) d.error(at, `${where}: the list projects what the commands before it stored; give a command first`);
        if (s.row) {
            if (s.count !== undefined) d.error(at, `${where} row … count: a row has columns ({ … }), a list a count`);
            if (s.values.length === 0) d.error(at, `${where} row: say the columns the row holds ({ column <- value })`);
            if (!s.target && s.conditions.length === 0) d.error(at, `${where} row: name the row, by a binding (row ride) or by a where`);
            if (s.target && s.conditions.length > 0) d.error(at, `${where} row ${s.target} where …: name the row by its binding or by a where, not both`);
        } else {
            if (s.values.length > 0) d.error(at, `${where} { … }: the columns are a row's: then list ${s.list} row … { … }`);
            if (s.count === undefined) d.error(at, `${where}: say what it holds: a row (row … { … }) or a count (count <n>)`);
        }
        const column = (name: string) => name === 'id' ? undefined : columnType(c, l, name);
        for (const x of s.conditions) {
            if (!l.columns.some(y => y.name === x.column)) { d.error(at, `${where} where ${x.column}: ${s.list} has no column ${x.column}`); continue; }
            const ct = column(x.column);
            if (!ct) continue;
            if (ct.type.kind === 'list') { d.error(at, `${where} where ${x.column}: ${x.column} is a list; a where compares a column with one value`); continue; }
            if (x.op !== '==' && !orderable(ct.type)) d.error(at, `${where} where ${x.column} ${x.op}: ${x.column} (${typeText(ct.type)}) has no order; compare it with ==`);
            if (x.op !== '==' && x.literal?.kind === 'null') d.error(at, `${where} where ${x.column} ${x.op} null: a range needs a value`);
            const bad = testValueFits(c, x, ct.type);
            if (bad) d.error(at, `${where} where ${x.column}: ${bad}`);
        }
        for (const v of s.values) {
            if (!l.columns.some(y => y.name === v.field)) { d.error(at, `${where} row { ${v.field} … }: ${s.list} has no column ${v.field}`); continue; }
            const ct = column(v.field);
            if (!ct) continue;
            const bad = testValueFits(c, v, ct.type);
            if (bad) { d.error(at, `${where} row { ${v.field} … }: ${bad}`); continue; }
            if (v.items && v.items.length > 0 && listColumn(ct.type) === 'json')
                d.error(at, `${where} row { ${v.field} … }: ${v.field} is kept in the row's JSON; a test compares it empty ([]), its items in a hand-written test`);
        }
    }
}

/** The declaration of a finding (the last of a code, which the duplicate check reports). */
/** What Tarol.Search indexes of a type: a text, an enum's member name, or several texts; anything else has no text to find. */
function searchText(t: ir.TypeIR): 'text' | 'enum' | 'texts' | undefined {
    const text = (x: ir.TypeIR) => (x.kind === 'builtin' && (x.name === 'String' || x.name === 'Text')) || (x.kind === 'value' && (x.base === 'String' || x.base === 'Text'));
    if (text(t)) return 'text';
    if (t.kind === 'enum') return 'enum';
    // a list of texts, of a text value (List<PlacementReference>) or of an enum: Tarol.Search indexes each value's text (N-35, L5)
    if (t.kind === 'list' && !t.element.optional && (text(t.element) || t.element.kind === 'enum')) return 'texts';
    return undefined;
}

/**
 * `searchable …` of an aggregate and its entities: members of a type with text, one title, personal data only exact, and an
 * aggregate every reader reads whole (search runs no row rules, so a read `where` would show every hit to every reader).
 */
function checkSearch(c: ir.ContextIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics) {
    const owners = [
        ...(a.search ? [{ owner: a.name, search: a.search, fields: a.fields, derived: a.derived }] : []),
        ...a.entities.filter(e => e.search).map(e => ({ owner: `${a.name}.${e.name}`, search: e.search!, fields: e.fields, derived: e.derived }))
    ];
    if (owners.length === 0) return;
    if (a.extern) { d.error(at, `${a.name}: searchable: ${a.name} is extern; mark the hand-written class [Searchable]`); return; }
    // search runs no row rules: a role that reads only its own items (where <User field> == currentUser) finds them through the
    // documents' audience, the owner field plus the roles that read every item ([SearchAudience]); another condition is refused
    const ownerFields: string[] = [];
    const reads = (g: ir.RoleIR['grants'][number]) => g.action === 'read' && g.targets.some(t => t.kind === 'aggregate' && t.name === a.name);
    for (const r of c.roles) for (const g of r.grants) {
        if (!reads(g) || !g.condition) continue;
        const cond = g.condition;
        const sides = cond.kind === 'binary' && cond.op === '==' ? [cond.left, cond.right] : [];
        const fieldSide = sides.find(x => x.kind === 'path' && x.segments.length === 0 && a.fields.some(y => y.name === x.head && y.type.kind === 'builtin' && y.type.name === 'User' && !y.type.optional && !y.pii));
        const userSide = sides.find(x => x.kind === 'path' && x.head === 'currentUser' && x.segments.length === 0);
        if (fieldSide && userSide) { const o = (fieldSide as { head: string }).head; if (!ownerFields.includes(o)) ownerFields.push(o); }
        else d.error(at, `${a.name}: searchable, but ${r.name} reads it only where ${exprText(cond)}: search runs no row rules, it restricts hits by an owner field (where <field> == currentUser); say it that way or leave ${a.name} unsearchable`);
    }
    if (ownerFields.length > 0) a.searchAudience = {
        owners: ownerFields,
        roles: [...new Set(c.roles.filter(r => r.grants.some(g => reads(g) && !g.condition)).map(r => r.claim))].sort()
    };
    for (const { owner, search, fields, derived } of owners) {
        const seen = new Set<string>();
        for (const m of search) {
            const where = `${owner}: searchable ${m.name}`;
            if (seen.has(m.name)) d.error(at, `${where}: named twice`);
            seen.add(m.name);
            const f = fields.find(x => x.name === m.name);
            const x = derived.find(y => y.name === m.name);
            if (!f && !x) { d.error(at, `${where}: ${owner} has no field or derived member ${m.name}`); continue; }
            const t = f ? f.type : x!.type;
            const pii = f?.pii ?? false;
            const kind = searchText(t);
            if (f?.extern) d.error(at, `${where}: the field is hand-written (extern); mark it on the hand-written class`);
            if (!kind) d.error(at, `${where}: ${typeText(t)} has no text to find (String, Text, a value of them, an enum, a list of these)`);
            else if (t.optional && !pii) d.error(at, `${where}: an optional field is an Option, which Tarol.Search indexes as "Some(…)" (N-34); make it required, or derive a required text from it`);
            if (pii && !m.exact) d.error(at, `${where}: personal data is searchable only as an exact value (${m.name} exact), never as text`);
            if (m.exact && kind === 'texts') d.error(at, `${where} exact: a list has no single value to match`);
            if (m.title) {
                if (pii) d.error(at, `${where}: personal data can't title a hit (the title is shown and indexed in clear)`);
                else if (m.exact) d.error(at, `${where}: a title is found as text; drop exact`);
                else if (kind && kind !== 'text') d.error(at, `${where}: a title is one text (String, Text or a value of them), not ${typeText(t)}`);
            }
        }
        const titles = search.filter(m => m.title);
        if (titles.length > 1) d.error(at, `${owner}: searchable: one title (${titles.map(m => m.name).join(', ')})`);
    }
}

function findingNode(files: ast.File[], code: string, context: string): AstNode {
    const found = files.filter(f => f.context === context).flatMap(f => f.declarations.filter(ast.isFindingDecl)).filter(x => x.name === code);
    return found.at(-1) ?? files[0]!;
}

const isClock = (n: string) => n === 'today' || n === 'now';
/** Whether an expression asks a reverse question (any(<List> where …)) anywhere in it. */
const asks = (e: ir.ExprIR): boolean => {
    switch (e.kind) {
        case 'across': return true;
        case 'binary': return asks(e.left) || asks(e.right);
        case 'not': return asks(e.operand);
        case 'call': return e.args.some(asks);
        case 'lambda': return asks(e.body);
        case 'if': return asks(e.condition) || asks(e.then) || asks(e.else);
        default: return false;
    }
};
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
    // listed to the same callers as one with a when: its hand-written row has the owner column
    if (f.inCode) f.owner = ownerOf(c, f, a, at, d);
    if (f.inCode || !f.condition || d.errors.length > before) return;
    f.plan = planFinding(c, f, a, scope, at, d);
}

/**
 * The column that restricts a finding's rows. A finding about X is listed to whoever may read X; a role that may read X only
 * where it owns the item reads the findings of its own (an IFindingScope over the owner column).
 */
function ownerOf(c: ir.ContextIR, f: ir.FindingIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics): string | undefined {
    const what = `finding ${f.code}`;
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
    return owners.size === 1 ? [...owners][0] : undefined;
}

function planFinding(c: ir.ContextIR, f: ir.FindingIR, a: ir.AggregateIR, scope: Scope, at: AstNode, d: Diagnostics): ir.FindingPlan | undefined {
    const what = `finding ${f.code}`;
    const before = d.errors.length;
    const plan: ir.FindingPlan = { columns: [], holds: [], ranges: [], counts: [], extremes: [], computed: [] };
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
    const row = `${upperFirst(f.code.replace(/-([a-z0-9])/g, (_, x: string) => x.toUpperCase()))}Finding`;
    /** A reverse question: a rollup column of the row (one per list, column and condition), compared as a range. */
    const reverse = (e: Extract<ir.ExprIR, { kind: 'across' }>, ranges: { bound: ir.FindingPlan['counts'][number]['bound'], value: number }[]) => {
        const q = reverseQuestion(e, c, f.item, a);
        if ('error' in q) { refuse(e, q.error); return; }
        const where = q.where ? exprText(q.where) : undefined;
        let col = plan.columns.find(x => x.rollup && x.rollup.list === q.list.name && x.rollup.by === q.by && !x.rollup.on && !x.rollup.andBy && !x.rollup.within
            && (x.rollup.where ? exprText(x.rollup.where) : undefined) === where);
        if (!col) {
            const base = `${lowerFirst(q.list.name)}Count`;
            const taken = plan.columns.filter(x => x.name === base || x.name.startsWith(base) && /^\d+$/.test(x.name.slice(base.length))).length;
            col = { name: taken === 0 ? base : `${base}${taken + 1}`, sort: false, descending: false, defaultSort: false, rollup: { kind: 'count', list: q.list.name, by: q.by, ...(q.where ? { where: q.where } : {}), labels: {} } };
            plan.columns.push(col);
        }
        for (const r of ranges) plan.counts.push({ column: col.name, ...r });
    };
    const reverseAtom = (atom: ir.ExprIR): boolean => {
        if (atom.kind === 'across' && atom.fn === 'any') { reverse(atom, [{ bound: 'AtLeast', value: 1 }]); return true; }
        if (atom.kind === 'not' && atom.operand.kind === 'across' && atom.operand.fn === 'any') { reverse(atom.operand, [{ bound: 'AtMost', value: 0 }]); return true; }
        if (atom.kind !== 'binary' || !['<', '<=', '>', '>=', '=='].includes(atom.op)) return false;
        const [q, n, op] = atom.left.kind === 'across' ? [atom.left, atom.right, atom.op] : [atom.right, atom.left, flip[atom.op] ?? atom.op];
        if (q.kind !== 'across' || q.fn !== 'count') return false;
        if (n.kind !== 'literal' || n.literal.kind !== 'int') { refuse(atom, `compare ${exprText(q)} with a whole number (count(…) > 1): the server reads it as a range of a rollup column`); return true; }
        const value = Number(n.literal.value);
        reverse(q, op === '==' ? [{ bound: 'AtLeast', value }, { bound: 'AtMost', value }] : [{ bound: bounds[op as keyof typeof bounds], value }]);
        return true;
    };
    let narrowed: string[] = [];
    for (const atom of conjuncts(f.condition!)) {
        const s: Scope = { ...scope, narrowed };
        narrowed = [...narrowed, ...presentAfter(atom)];
        if (reverseAtom(atom)) continue;
        if (asks(atom)) { refuse(atom, 'a reverse question stands in when on its own, joined to the rest by and (any(<List> where …), not any(…), count(…) > n): the server reads it as a range of a rollup column, not inside or, if or a calculation'); continue; }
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
    for (const sv of severityConditions(f.severity)) { if (asks(sv)) refuse(sv, 'a reverse question stands only in when'); read(sv); }
    for (const n of f.names) { if (asks(n.value)) refuse(n.value, 'a reverse question stands only in when'); read(n.value); }
    const owner = ownerOf(c, f, a, at, d);
    if (owner) { plan.owner = owner; own(owner); }
    if (plan.holds.length === 0 && plan.ranges.length === 0 && plan.counts.length === 0 && d.errors.length === before) refuse(f.condition!, 'reads nothing of the item');
    // the row is a list's row: the same checks of its columns, copies and events
    const rowList: ir.ListIR = { name: what, aggregate: a.name, version: f.version, columns: plan.columns, filters: [], search: [], labels: {}, docs: [], picker: false };
    resolveCopies(c, rowList);
    checkList(c, rowList, a, at, d, row);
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
        // D-64: of several lists with the column, the one a form's picker searches (the aggregate's main list)
        const chosen = found.length === 1 ? found[0] : found.filter(x => x.picker).length === 1 ? found.find(x => x.picker) : undefined;
        if (chosen) col.copy.list = chosen.name;
    }
}

/** What every list endpoint reads from the query beside its filters (Tarol-Net's QueryEndpoints.Paging and ListFacets.FacetsKey). */
const LIST_QUERY = new Map([['sort', 'order'], ['limit', 'page size'], ['after', 'next page'], ['offset', 'rows to skip'], ['count', 'total'], ['facets', 'counts per value']]);

/** A list's row: its copies, columns, filters, sorts and caller column (a finding's row too, FD-1). */
function checkList(c: ir.ContextIR, l: ir.ListIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics, row = l.name) {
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
            else if (having.length > 1) d.error(at, `${what}: ${having.map(x => x.name).join(' and ')} of ${target} have a column ${member}; name one (${reference}.${member} from ${having[0]!.name}), or mark one picker`);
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
    checkRollups(c, l, a, row, at, d);
    const columns = [...l.columns.filter(x => !x.copy && !x.rollup && !x.spot).map(x => x.name), ...(l.forCaller ? [l.forCaller] : [])];
    for (const col of columns) {
        const derivedColumn = col !== l.forCaller && a.derived.some(x => x.name === col);
        if (col !== 'state' && !a.fields.some(x => x.name === col) && !derivedColumn) d.error(at, `${l.name}: ${a.name} has no field ${col}`);
    }
    rowColumnChecks(d, at, a, l.name, columns);
    for (const f of l.filters) {
        // ASP.NET compares the names of a query without their case
        const parameter = f.toLowerCase(), reads = LIST_QUERY.get(parameter);
        if (reads) d.error(at, `${l.name}: filter ${f}: every list reads ?${parameter}= for its ${reads}; name it differently (e.g. ${lowerFirst(a.name)}${upperFirst(f)}), or don't filter by it`);
        const type = columnType(c, l, f)?.type;
        const kind = type && listColumn(type);
        if (!columns.includes(f) && !l.columns.some(x => (x.copy || x.rollup || x.spot) && x.name === f)) d.error(at, `${l.name}: filter ${f} is no column`);
        else if (kind === 'json') d.error(at, `${l.name}: filter ${f}: ${f} is a ${typeText(type!)}, kept in the row's JSON only; it can't be filtered`);
    }
    if (l.search.length > 0) {
        const q = (n: string) => n.toLowerCase() === 'q';
        for (const f of l.filters.filter(q)) d.error(at, `${l.name}: filter ${f}: a list with search reads ?q= for the text; name it differently (e.g. ${lowerFirst(a.name)}${upperFirst(f)}), or don't filter by it`);
        if (l.forCaller && q(l.forCaller)) d.error(at, `${l.name}: forCaller ${l.forCaller}: the list's query calls the text it searches Q; name the field differently (e.g. ${lowerFirst(a.name)}${upperFirst(l.forCaller)})`);
    }
    for (const [i, f] of l.search.entries()) {
        const what = `${l.name}: search ${f}`;
        const column = columnType(c, l, f);
        if (l.search.indexOf(f) < i) d.error(at, `${what}: named twice`);
        else if (!column || !l.columns.some(x => x.name === f)) d.error(at, `${what}: ${f} is no column; add it (\`${f} hidden\`, if the default list shouldn't show it)`);
        else if (column.pii) d.error(at, `${what}: ${f} is personal data, which the row keeps sealed: no part of it can be found`);
        else if (column.type.kind === 'builtin' && column.type.name === 'User') d.error(at, `${what}: ${f} holds a person's id, not the name`);
        else if (!ir.isText(column.type) && !onPlans(column.type)) d.error(at, `${what}: ${f} is ${typeText(column.type)}; a search reads texts (String, Text or a value of them)`
            + (column.type.kind === 'id' ? `. Copy a text of the ${column.type.aggregate} into the list (e.g. ${f}.name) and search that` : listColumn(column.type) === 'json' ? '' : '. Filter it instead'));
    }
    for (const s of l.columns.filter(x => x.sort)) {
        if (s.rollup?.kind === 'collect') { d.error(at, `${l.name}: ${s.name} collects a list; a list column is never a sort`); continue; }
        if (s.rollup?.kind === 'max' || s.rollup?.kind === 'min') {
            d.error(at, `${l.name}: ${s.name} is a ${s.rollup.kind}, absent when no row has a value; Tarol-Net sorts no column that may be absent yet (filter it instead)`);
            continue;
        }
        const f = a.fields.find(x => x.name === s.name);
        if (f && onPlans(f.type)) continue;      // said by checkPlans
        if (a.derived.some(x => x.name === s.name)) d.error(at, `${l.name}: ${s.name} is derived; a derived column is computed, never a sort`);
        else if (f?.type.kind === 'list') d.error(at, `${l.name}: ${s.name} is a list; a list column is never a sort`);
        else if (f?.type.optional || f?.pii) d.error(at, `${l.name}: sort column ${s.name} must be required and not personal data`);
    }
    if (l.columns.filter(x => x.defaultSort).length > 1) d.error(at, `${l.name}: one default sort`);
    // hidden (D-91): what a person needs to see can't be left out
    const label = pickerOf(c, a.name) === l ? pickerLabel(c, l) : undefined;
    for (const x of l.columns.filter(y => y.hidden)) {
        if (x.sort) d.error(at, `${l.name}: ${x.name} is a sort, and nobody can sort by a column that isn't shown; drop hidden or sort`);
        else if (x.copy) d.error(at, `${l.name}: ${x.name} is copied to be shown with its reference; leave the copy out instead of hiding it`);
        else if (x.name === label) d.error(at, `${l.name}: ${x.name} names the rows in a form's picker; it can't be hidden`);
    }
    if (l.columns.length > 0 && l.columns.every(x => x.hidden)) d.error(at, `${l.name}: every column is hidden; show one`);
    if (l.forCaller) {
        const f = a.fields.find(x => x.name === l.forCaller);
        // a list of users (D-65's group inbox): the rows whose column holds the caller, as an IListScope over the array column
        const isUser = (t: ir.TypeIR) => t.kind === 'builtin' && t.name === 'User';
        if (f && !isUser(f.type) && !(f.type.kind === 'list' && isUser(f.type.element) && !f.type.element.optional && !f.type.optional))
            d.error(at, `${l.name}: forCaller ${l.forCaller} must be a User field, or a List<User> of whom each sees the row`);
        else if (f?.pii) d.error(at, `${l.name}: forCaller ${l.forCaller} is personal data; a list compares the caller with a stored column`);
    }
}

const lowerFirst = (s: string) => s[0]!.toLowerCase() + s.slice(1);
const upperFirst = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/**
 * A list's rollups (N-23, D-50): the rows of another list of the context whose reference column holds this row's id, counted or
 * collected where a condition over that list's columns holds; what Tarol-Net's [Count] and [Collect] take (TQRY008). Sets each
 * rollup's `whereColumn`: the Bool column of the other list's row Tarol-Net filters by, named `<row><Column>Where` when the
 * generator computes it there.
 */
function checkRollups(c: ir.ContextIR, l: ir.ListIR, a: ir.AggregateIR, row: string, at: AstNode, d: Diagnostics) {
    for (const col of l.columns.filter(x => x.rollup)) {
        const r = col.rollup!;
        const what = `${l.name}: ${r.kind} ${r.list}${r.member ? '.' + r.member : ''} by ${r.by}`;
        if (a.fields.some(x => x.name === col.name) || a.derived.some(x => x.name === col.name) || col.name === 'state' || l.columns.filter(x => x.name === col.name).length > 1)
            d.error(at, `${what}: ${l.name} has a column ${col.name} already; name the rollup another way (as …)`);
        const from = c.lists.find(x => x.name === r.list);
        if (!from) { d.error(at, `${what}: ${r.list} is no list of ${c.name}; a rollup reads a list of its own context`); continue; }
        if (from === l) { d.error(at, `${what}: a list rolls up the rows of another list, not its own`); continue; }
        const own = (name: string) => from.columns.find(x => x.name === name) ?? (name === from.forCaller ? { name } as ir.ColumnIR : undefined);
        // D-64: by id on <column>: the other list's row whose id this row's column holds (Tarol-Net's Reference "Id" with On)
        const byKey = r.by === 'id' && !own('id');
        if (byKey && !r.on) { d.error(at, `${what}: by id matches the other list's own id; name the column of this row that holds it (by id on <column>)`); continue; }
        const by = byKey ? { name: 'id' } as ir.ColumnIR : own(r.by);
        const byType: ir.TypeIR | undefined = byKey ? { kind: 'id', aggregate: from.aggregate, optional: false } as ir.TypeIR : by && columnType(c, from, r.by)?.type;
        if (!by || !byType) { d.error(at, `${what}: ${from.name} has no column ${r.by}`); continue; }
        // D-64: a rollup over a rollup reads a collect of references of the other list as its reference
        if (by.rollup && by.rollup.kind !== 'collect') { d.error(at, `${what}: ${r.by} is a ${by.rollup.kind} of ${from.name}; a rollup reads a reference, or the references another rollup collects`); continue; }
        // D-64: by … on <column>: the other list's column holds this row's column, not its id
        const matched = r.on ? ownReference(c, l, r.on, `${what} on ${r.on}`, at, d) : a.name;
        if (!matched) continue;
        if (!refersTo(byType, matched))
            d.error(at, `${what}: ${r.by} doesn't refer to a ${matched} (it is ${typeText(byType)}); a rollup counts the rows whose column holds ${r.on ? `this row's ${r.on}` : "this row's id"}`);
        if (r.andBy) {
            const second = `${what} and ${r.andBy} on ${r.andOn}`;
            const and = own(r.andBy);
            const andType = and && columnType(c, from, r.andBy)?.type;
            const andMatched = ownReference(c, l, r.andOn!, second, at, d);
            if (!and || !andType) d.error(at, `${second}: ${from.name} has no column ${r.andBy}`);
            else if (and.rollup && and.rollup.kind !== 'collect') d.error(at, `${second}: ${r.andBy} is a ${and.rollup.kind} of ${from.name}; the second pair reads a reference of that list, a copied one or the references a rollup collects`);
            else if (andMatched && !refersTo(andType, andMatched))
                d.error(at, `${second}: ${r.andBy} doesn't refer to a ${andMatched} (it is ${typeText(andType)}); it must hold this row's ${r.andOn}`);
        }
        if (r.kind === 'count' && r.member) d.error(at, `${what}: count takes no column (count ${r.list} by ${r.by} as …; collect ${r.list}.${r.member} gathers its values)`);
        if (r.kind === 'max' || r.kind === 'min') {
            // Tarol-Net's [Max] / [Min] (D-59): a scalar column of the other list with an order; an enum keeps its declaration order
            if (!r.member) d.error(at, `${what}: ${r.kind} names the column it compares (${r.kind} ${r.list}.<column> by ${r.by})`);
            else if (r.member === 'id') d.error(at, `${what}: id is a reference; a ${r.kind} compares an enum, a number, a date, a point in time or a text`);
            else {
                const m = own(r.member);
                const t = m && columnType(c, from, r.member);
                if (!m || !t) d.error(at, `${what}: ${from.name} has no column ${r.member}`);
                else if (m.rollup && m.rollup.kind === 'collect') d.error(at, `${what}: ${r.member} collects a list of ${from.name}; a ${r.kind} compares one value per row`);
                else if (t.pii) d.error(at, `${what}: ${r.member} is personal data; a rollup holds none`);
                else if (!orderable(t.type)) d.error(at, `${what}: ${r.member} is ${typeText(t.type)}; a ${r.kind} compares an enum, a number (Int, Long, Decimal), a Date, a DateTime or a text, not ${typeText(t.type)}`);
            }
        }
        if (r.kind === 'collect') {
            if (!r.member) d.error(at, `${what}: collect names the column it gathers (collect ${r.list}.id by ${r.by}: the rows' ids)`);
            else if (r.member !== 'id') {
                const m = own(r.member);
                const t = m && columnType(c, from, r.member);
                if (!m || !t) d.error(at, `${what}: ${from.name} has no column ${r.member}`);
                else if (m.rollup) d.error(at, `${what}: ${r.member} is a rollup of ${from.name}; a rollup reads that list's own columns`);
                else if (t.pii) d.error(at, `${what}: ${r.member} is personal data; a rollup holds none`);
                else {
                    const element = { ...(t.type.kind === 'list' ? t.type.element : t.type), optional: false };
                    const stored = listColumn({ kind: 'list', element, optional: false });
                    if (element.kind === 'enum' || stored === 'int[]' && element.kind !== 'builtin' && element.kind !== 'value' || stored === 'json' || stored === undefined)
                        d.error(at, `${what}: ${r.member} is ${typeText(t.type)}; a collect gathers texts, whole numbers or references (Tarol-Net's array columns), not ${typeText(element)}`);
                }
            }
        }
        if (r.within) checkWithin(c, l, a, row, col.name, r, what, at, d);
        if (!r.where) continue;
        const column = whereColumnOf(c, from, r.where, `${lowerFirst(row)}${upperFirst(col.name)}Where`, what, at, d);
        if (column) r.whereColumn = column;
    }
}

/** Whether a column's type refers to `aggregate`: a reference, or a list of references Tarol-Net keeps as an array. */
function refersTo(t: ir.TypeIR, aggregate: string): boolean {
    const target = t.kind === 'list' ? t.element : t;
    return target.kind === 'id' && target.aggregate === aggregate && (t.kind !== 'list' || listColumn(t) === 'uuid[]');
}

/**
 * The aggregate a column of this list's own row refers to, for `on` (D-64, Tarol-Net's `On` and `AndOn`, TQRY008): a reference
 * the row holds itself, not copied and not a rollup.
 */
function ownReference(c: ir.ContextIR, l: ir.ListIR, name: string, what: string, at: AstNode, d: Diagnostics): string | undefined {
    const column = l.columns.find(x => x.name === name);
    if (!column) { d.error(at, `${what}: ${l.name} has no column ${name}; add the reference to its columns`); return undefined; }
    if (column.copy || column.rollup) { d.error(at, `${what}: ${name} is a ${column.copy ? 'copied column' : 'rollup'}; on names a reference the row holds itself`); return undefined; }
    const t = columnType(c, l, name)?.type;
    if (!t || t.kind !== 'id') { d.error(at, `${what}: ${name} is no reference${t ? ` (it is ${typeText(t)})` : ''}; on names a reference of this row`); return undefined; }
    return t.aggregate;
}

/**
 * Rollups over rollups (D-64) must not go round: a list whose rollup reads a rollup column of another list depends on that list's
 * rollups, and Tarol-Net refuses a chain that comes back (A over B over A) when it registers them.
 */
function checkRollupChains(c: ir.ContextIR, at: (l: ir.ListIR) => AstNode, d: Diagnostics) {
    const over = (l: ir.ListIR): ir.ListIR[] => l.columns.flatMap(x => {
        const r = x.rollup;
        const from = r && c.lists.find(y => y.name === r.list);
        if (!r || !from) return [];
        const read = [r.by, r.member, r.andBy].some(n => n && from.columns.some(y => y.name === n && y.rollup));
        return read ? [from] : [];
    });
    for (const l of c.lists) {
        const seen = new Set<ir.ListIR>();
        const walk = (x: ir.ListIR, path: string[]): string[] | undefined => {
            for (const next of over(x)) {
                if (next === l) return [...path, next.name];
                if (seen.has(next)) continue;
                seen.add(next);
                const found = walk(next, [...path, next.name]);
                if (found) return found;
            }
            return undefined;
        };
        const loop = walk(l, [l.name]);
        if (loop) d.error(at(l), `${l.name}: its rollups read rollups that read its own (${loop.join(' → ')}); a rollup over a rollup must not come back to its list`);
    }
}

/**
 * A rollup within a hierarchy (D-63, Tarol-Net's `Within` and `WithinWhere`, TQRY008): a max or min; `within` is a column of
 * this list that refers to its own aggregate (the row it lies inside), not copied, not a rollup; its condition reads this list's
 * columns. Sets `withinWhereColumn`.
 */
function checkWithin(c: ir.ContextIR, l: ir.ListIR, a: ir.AggregateIR, row: string, name: string, r: ir.RollupIR, what: string, at: AstNode, d: Diagnostics) {
    const within = `${what} within ${r.within}`;
    if (r.kind !== 'max' && r.kind !== 'min') { d.error(at, `${within}: within is offered for a max or min (the highest or lowest value of a tree), not a ${r.kind}`); return; }
    const column = l.columns.find(x => x.name === r.within);
    const t = column && !column.copy && !column.rollup ? columnType(c, l, r.within!)?.type : undefined;
    if (!column) { d.error(at, `${within}: ${l.name} has no column ${r.within}; add the reference to the row it lies inside to its columns`); return; }
    if (column.copy || column.rollup) { d.error(at, `${within}: ${r.within} is a ${column.copy ? 'copied column' : 'rollup'}; within names a reference ${a.name} holds itself`); return; }
    if (!t || t.kind !== 'id' || t.aggregate !== a.name) { d.error(at, `${within}: ${r.within} doesn't refer to a ${a.name}${t ? ` (it is ${typeText(t)})` : ''}; within names the ${a.name} this one lies inside`); return; }
    if (!r.withinWhere) return;
    const entered = whereColumnOf(c, l, r.withinWhere, `${lowerFirst(row)}${upperFirst(name)}Within`, within, at, d);
    if (entered) r.withinWhereColumn = entered;
}

/**
 * A command's lets (D-76), typed in their order, each reading the ones before it: a name of its own, a value the events leave as
 * it is, read by something. Returns them as the guards and emits read them.
 */
function checkLets(c: ir.ContextIR, cmd: ir.CommandIR, a: ir.AggregateIR, scope: Scope, at: AstNode, d: Diagnostics): ir.FieldIR[] {
    const known: ir.FieldIR[] = [];
    const names = new Map<string, string>([
        ...a.fields.map(f => [f.name, `a field of ${a.name}`]), ...a.derived.map(x => [x.name, `a field of ${a.name}`]),
        ...a.entities.map(e => [e.collection, `a field of ${a.name}`]), ...a.states.map(s => [s.name, `a state of ${a.name}`]),
        ...c.enums.flatMap(e => [[e.name, 'an enum'], ...e.members.map(m => [m.name, `a member of ${e.name}`])]),
        ...c.aggregates.map(x => [x.name, 'an aggregate']), ...c.constants.map(x => [x.name, 'a constant']),
        ...cmd.inputs.map(f => [f.name, 'an input']), ...(cmd.loads ? [[cmd.loads.name, 'loaded']] : []),
        ['state', `${a.name}'s state`], ['id', `${a.name}'s id`]
    ] as [string, string][]);
    for (const [i, l] of cmd.lets.entries()) {
        const what = `${cmd.name}: let ${l.name}`;
        if (names.has(l.name)) d.error(at, `${what}: ${l.name} is ${names.get(l.name)} already; name the value otherwise`);
        names.set(l.name, 'a let');
        const s: Scope = { ...scope, lets: known };
        const t = typeOf(l.value, s);
        // the reader of an unknown value would only repeat the message
        l.type = { kind: 'builtin', name: 'String', optional: false };
        if ('error' in t) d.error(at, `${what}: ${t.error}`);
        else if (t.type.kind === 'builtin' && (t.type.name as string) === 'Null') d.error(at, `${what}: null has no type; write null where it is mapped`);
        else {
            l.type = t.type;
            const inner = t.type.kind === 'list' ? t.type.element : t.type;
            const entity = inner.kind === 'record' ? a.entities.find(e => e.name === inner.name) : undefined;
            if (entity) d.error(at, `${what} holds ${a.name}'s ${entity.collection}, which the command's events change; compute a value from them (count, any, sum, map)`);
            const r = l.value.kind === 'path' ? resolvePath(l.value, s) : undefined;
            const source = r && !('error' in r) ? r.last ?? ('field' in r.target ? r.target.field : undefined) : undefined;
            l.pii = source?.pii ?? false;
        }
        const readers = JSON.stringify([cmd.guards, cmd.emits, cmd.skips, cmd.lets.slice(i + 1)]);
        if (!readers.includes(`"head":"${l.name}"`)) d.error(at, `${what}: nothing reads it (a guard, emits or a later let); remove it`);
        known.push(letField(l));
    }
    return known;
}

/** The reverse questions in an expression (any(<List> where …)). */
const questions = (e: ir.ExprIR): Extract<ir.ExprIR, { kind: 'across' }>[] => {
    switch (e.kind) {
        case 'across': return [e];
        case 'binary': return [...questions(e.left), ...questions(e.right)];
        case 'not': return questions(e.operand);
        case 'call': return e.args.flatMap(questions);
        case 'lambda': return questions(e.body);
        case 'if': return [...questions(e.condition), ...questions(e.then), ...questions(e.else)];
        default: return [];
    }
};

/** What a command writes when its change can't read by a stored id: the caller names it and a guard compares, or an event carries it. */
function insteadOfStored(cmd: ir.CommandIR, r: ir.ReadIR): string {
    const field = ir.readField(r)!;
    // a field that may be empty has nothing to compare with until it is there
    const compared = `${r.maybe ? `${field} != null and ` : ''}input.${field} == ${field}`;
    return cmd.schedule
        ? `emit an event that carries it (${field} <- ${field}) and read it in a command that reactsTo that event`
        : `take it as an input and compare it (reads ${r.aggregate} at input.${field}, guard same: ${compared} raises …)`;
}

/** Why a read can't take a part of an input (`at input.room.teacher`), and what to write; undefined: the path itself is wrong. */
function partOfInput(c: ir.ContextIR, cmd: ir.CommandIR, r: ir.ReadIR, path: Extract<ir.ExprIR, { kind: 'path' }>, resolves: boolean): string | undefined {
    const [name, member, ...more] = path.segments as [string, string];
    const own = `(${lowerFirst(r.aggregate)}: ${r.aggregate}, reads ${r.aggregate} at input.${lowerFirst(r.aggregate)})`;
    const reference = cmd.inputs.find(f => f.name === name)?.type;
    if (reference?.kind !== 'id') return resolves ? `a read takes its id from an input of its own ${own}` : undefined;
    const a = reference.context === c.name ? c.aggregates.find(x => x.name === reference.aggregate) : undefined;
    const field = a && [...a.fields, ...a.derived].find(f => f.name === member);
    if (a && !field) return undefined;
    if (!field || more.length > 0) return `a read follows no reference; take the id as an input of its own ${own}`;
    const there = `${reference.aggregate}.${member}`;
    return `a read follows no reference; take the id as an input too and compare it (reads ${reference.aggregate} at input.${name}, `
        + `reads ${r.aggregate} at input.${member}, guard same: ${field.type.optional ? `${there} != null and ` : ''}input.${member} == ${there} raises …)`;
}

/**
 * Where a command finds what it reads: the tenant's one (no `at`), an input (`at input.room`), or a field of the aggregate it
 * changes (`at room`, D-96). The last is loaded after the aggregate, by the change itself (Tarol-Net's ILoads<T, TData>), so it
 * goes only where the change can load both: an existing aggregate found by its id or key, one such read, nothing else loaded.
 */
function checkReads(c: ir.ContextIR, cmd: ir.CommandIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics) {
    for (const r of cmd.reads) {
        const what = `${cmd.name} reads ${r.aggregate}`;
        const input = `reads ${r.aggregate} at input.${lowerFirst(r.aggregate)}`;
        const read = c.aggregates.find(x => x.name === r.aggregate);
        if (!r.at) {
            if (read && !read.perTenant) d.error(at, `${what} without at; only a perTenant aggregate is the tenant's one (${input})`);
            continue;
        }
        const same = cmd.reads.filter(x => x.aggregate === r.aggregate);
        if (same.length > 1 && same[0] === r && new RegExp(`"head":"${r.aggregate}"`).test(JSON.stringify([cmd.guards, cmd.emits, cmd.does, cmd.lets])))
            d.error(at, `${cmd.name} reads ${same.length} ${r.aggregate}s; ${r.aggregate}.<field> can't say which (read them only to check they exist)`);
        const place = exprText(r.at);
        // Tarol-Net hands over one of several by its member, and that one has to be there
        if ((cmd.inCode || cmd.guards.some(g => g.inCode)) && ir.readInput(r) && same.filter(x => !ir.readField(x)).length > 1
            && (r.optional || cmd.inputs.some(f => f.name === ir.readInput(r) && f.type.optional)))
            d.error(at, `${what} at ${place}, which may be absent, beside another ${r.aggregate}: the code receives each of them, so each must be there; make it required`);
        const path = r.at as Extract<ir.ExprIR, { kind: 'path' }>;
        if (path.head === 'event') {
            d.error(at, `${what} at ${place}: a read takes its id from an input; map the event's value to one (reactsTo … { ${path.segments[0]} <- ${place} }, reads ${r.aggregate} at input.${path.segments[0]})`);
            continue;
        }
        if (path.head !== 'input' && path.segments.length > 0) {
            d.error(at, `${what} at ${place}: a read follows no reference; keep the id in ${a.name} (a field ${path.segments.at(-1)}, from an event that carries it) and read at ${path.segments.at(-1)}`);
            continue;
        }
        const found = resolvePath(path, { context: c, aggregate: a, inputs: cmd.inputs, creating: cmd.kind === 'create' });
        if (path.head === 'input' && path.segments.length > 1) {
            const why = partOfInput(c, cmd, r, path, !('error' in found));
            if (why) { d.error(at, `${what} at ${place}: ${why}`); continue; }
        }
        if ('error' in found) { d.error(at, `${what} at ${place}: ${found.error}`); continue; }
        if (found.target.kind !== 'input' && found.target.kind !== 'field') {
            d.error(at, `${what} at ${place}: a read takes its id from an input (${input}) or from a field of ${a.name}`);
            continue;
        }
        const t = found.type;
        if (t.kind !== 'id' || t.aggregate !== r.aggregate || t.context !== r.context) {
            d.error(at, `${what} at ${place}, which is ${t.kind === 'id' && t.aggregate === r.aggregate ? `${t.context}.` : ''}${typeText(t)}`);
            continue;
        }
        // an optional id is read when it is there: none reads nothing, an id must exist (Tarol-Net N-21 for an input)
        if (t.optional) r.maybe = true;
        if (found.target.kind === 'input') continue;
        const stored = ir.storedRead(cmd)!;
        const why = cmd.kind === 'orStart' ? `${cmd.name} may start its ${a.name} (orStart), which then has no ${place} yet`
            : a.perTenant && !cmd.key ? `${a.name} is perTenant, and a change loads more only with an aggregate found by its id or key`
            : cmd.loads ? `${cmd.name} loads ${cmd.loads.name} already, and a change loads one thing beside its ${a.name}`
            : stored !== r ? `${cmd.name} reads the ${stored.aggregate} at ${ir.readField(stored)} already, and a change loads one thing beside its ${a.name}`
            : undefined;
        if (why) d.error(at, `${what} at ${place}, a field of ${a.name}: ${why}; ${insteadOfStored(cmd, r)}`);
    }
}

/**
 * A guard's reverse question (D-58): `not any(Components where system == this and state == Active)`. The change counts the rows of
 * the list whose column refers to the command's aggregate before it decides (Tarol-Net N-37), so the command has a stream to ask
 * about (no creation, no load or start), loads nothing else, and asks one list.
 */
function checkCount(c: ir.ContextIR, cmd: ir.CommandIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics) {
    const asked = cmd.guards.flatMap(g => g.condition ? questions(g.condition).map(q => ({ g, q })) : []);
    if (asked.length === 0) return;
    const { g, q } = asked[0]!;
    const what = `${cmd.name}.${g.name}: ${exprText(q)}`;
    if (asked.length > 1) { d.error(at, `${cmd.name}: its guards ask ${asked.length} reverse questions (${asked.map(x => exprText(x.q)).join(', ')}); a command asks one before it decides (one count of one list)`); return; }
    if (cmd.kind === 'create') { d.error(at, `${what}: a creating command has no ${a.name} yet to ask about; a list refers to existing streams`); return; }
    if (cmd.kind === 'orStart') { d.error(at, `${what}: a command that may start its ${a.name} (orStart) can't ask a list; ask in a command on an existing one`); return; }
    if (cmd.loads) { d.error(at, `${what}: the command loads ${cmd.loads.name} already; a command loads data or asks a list, not both`); return; }
    const stored = ir.storedRead(cmd);
    if (stored) { d.error(at, `${what}: the command reads the ${stored.aggregate} that ${a.name}.${ir.readField(stored)} names; a command reads that or asks a list, not both: ${insteadOfStored(cmd, stored)}`); return; }
    const r = reverseQuestion(q, c, 'this', a);
    if ('error' in r) return;                                                                   // reported by the typing
    const name = `${lowerFirst(r.list.name)}Count`;
    if (cmd.inputs.some(f => f.name === name)) { d.error(at, `${what}: the behaviour receives the count as ${name}, which is an input's name; rename the input`); return; }
    const rollup: ir.RollupIR = { kind: 'count', list: r.list.name, by: r.by, ...(r.where ? { where: r.where } : {}), labels: {} };
    if (r.where) {
        const column = whereColumnOf(c, r.list, r.where, `${lowerFirst(cmd.name)}${upperFirst(g.name)}Where`, what, at, d);
        if (!column) return;
        rollup.whereColumn = column;
    }
    cmd.count = { name, guard: g.name, rollup };
}

/**
 * The Bool column of `from`'s row that a rollup's condition, or a guard's count's (D-58), filters by: the condition's own column
 * when it names one, else `computed`, a column the generator adds to that row. Undefined after an error, which it reports: the
 * condition reads only that list's columns, as the aggregate holds them.
 */
function whereColumnOf(c: ir.ContextIR, from: ir.ListIR, where: ir.ExprIR, computed: string, what: string, at: AstNode, d: Diagnostics): string | undefined {
    const own = (name: string) => from.columns.find(x => x.name === name) ?? (name === from.forCaller ? { name } as ir.ColumnIR : undefined);
    // the list's copied columns read as fields: the row holds them, and Tarol-Net recomputes a rollup when a copy changes (D-59)
    const fa = rowAggregate(c, from);
    if (!fa) return undefined;
    // a copied state (rental.state as rentalState) compares with that aggregate's states: Returned, or Rental.Returned
    const scope: Scope = { context: c, aggregate: fa, inputs: [], creating: false, stateOwners: copiedStateOwners(c, fa) };
    const t = typeOf(where, scope);
    if ('error' in t) { d.error(at, `${what}: where: ${t.error}`); return undefined; }
    if (t.type.kind !== 'builtin' || t.type.name !== 'Bool' || t.type.optional) { d.error(at, `${what}: where ${exprText(where)} is ${typeText(t.type)}, not a condition`); return undefined; }
    // the condition is a column of the other list's row: it reads that row's columns, held as the aggregate holds them
    const stateNames = new Set([...fa.fields.map(f => f.name), ...fa.derived.map(x => x.name), ...fa.entities.map(e => e.collection), 'state', 'id', 'now', 'today', 'currentUser']);
    const rowSafe = (n: string) => {
        if (!own(n) || own(n)!.rollup) return false;
        if (n === 'state') return true;
        if (fa.derived.some(x => x.name === n) && !fa.fields.some(x => x.name === n)) return true;
        const f = fa.fields.find(x => x.name === n);
        if (!f || f.pii) return false;
        return ((f.type.kind === 'builtin' || f.type.kind === 'enum') && !f.type.optional) || listColumn(f.type) === 'json';
    };
    const bad = [...new Set(freeNames(where).filter(n => stateNames.has(n) && !rowSafe(n)))];
    if (bad.length > 0) { d.error(at, `${what}: where reads ${bad.join(', ')}: a rollup's condition reads the columns of ${from.name} (a builtin, an enum, the state, a derived or a copied column; add it to the list's columns)`); return undefined; }
    const plain = where.kind === 'path' && where.segments.length === 0 && rowSafe(where.head) ? where.head : undefined;
    return plain ?? computed;
}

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
        const entity = a.entities.find(x => x.collection === r.field);
        // an entity is a row too, with its id: a command names it by that
        const record = entity ? { name: entity.name, fields: [{ name: 'id', type: { kind: 'builtin', name: 'Guid', optional: false } as ir.TypeIR }, ...entity.fields] }
            : element?.kind === 'record' ? c.records.find(x => x.name === element.name) : undefined;
        if (!(field ?? entity) || !v.fields.includes(r.field)) { d.error(at, `${where}: the view shows no field ${r.field}`); continue; }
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
        const screens = c.screens.filter(s => !s.code && s.shows.some(x => x.kind === 'view' && x.name === v.name));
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
        // a place is there or not: the row holds it as null
        if (ir.isPlace(f.type)) return true;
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
