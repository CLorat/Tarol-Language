// What the views ask of a model: how its declarations hang together. Derived once per project from the IR.
import { exprText, typeText, routeOf, type AggregateIR, type CommandIR, type ContextIR, type EventIR, type ExprIR, type Labels, type ListIR, type ModelIR, type RoleIR, type TypeIR, type ViewIR } from '../../../../packages/language/src/ir.js';
export { exprText, typeText, routeOf };
export interface Change { of: string; kind: '+' | '-' | '~'; what: string; from?: string; to?: string }
export interface Project { key: string; title: string; model: ModelIR; files: { path: string; text: string }[]; at: Record<string, [number, number, number]>; uses: [number, number, number, number, string][]; history: { rev: string; date: string; subject: string; changes: Change[] }[]; coverage: { total: number; pass: number; code: number; hits: Record<string, number>; results: Record<string, string> }; csharp: Record<string, string>; start?: { flow: string; life: string; trace: string } }
export type Kind = 'agg' | 'cmd' | 'react' | 'evt' | 'list' | 'view' | 'role' | 'screen' | 'find' | 'rule' | 'state' | 'op' | 'type' | 'err' | 'test' | 'in' | 'ef' | 'field' | 'col';
export const kindName: Record<string, string> = { agg: 'Aggregate', cmd: 'Command', react: 'Reaction', evt: 'Event', list: 'List', view: 'View', role: 'Role', screen: 'Screen', find: 'Finding', rule: 'Rule', state: 'State', op: 'Operation', type: 'Type', err: 'Error', test: 'Test', in: 'Input', ef: 'Event field', field: 'Field', col: 'Column' };

export interface Item { id: string; kind: Kind; name: string; ctx: string; docs: string[]; labels: Labels; of?: string }
export interface Reader { role: string; when?: string }
export const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);
/** ReturnBike → return bike */
export const spaced = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();

/** The paths an expression reads. */
export function paths(e: ExprIR, bound: string[] = []): { head: string; segments: string[] }[] {
    switch (e.kind) {
        case 'path': return bound.includes(e.head) ? [] : [e];
        case 'lambda': return paths(e.body, [...bound, e.param]);
        case 'binary': return [...paths(e.left, bound), ...paths(e.right, bound)];
        case 'not': return paths(e.operand, bound);
        case 'call': return e.args.flatMap(a => paths(a, bound));
        case 'if': return [e.condition, e.then, e.else].flatMap(a => paths(a, bound));
        case 'across': return paths(e.where, bound);
        default: return [];
    }
}

export class Graph {
    items = new Map<string, Item>();
    commands = new Map<string, { c: ContextIR; x: CommandIR; a: AggregateIR }>();
    events = new Map<string, { c: ContextIR; a: AggregateIR; e: EventIR; entity?: string }>();
    aggregates = new Map<string, { c: ContextIR; a: AggregateIR }>();
    lists = new Map<string, { c: ContextIR; l: ListIR }>();
    views = new Map<string, { c: ContextIR; v: ViewIR }>();
    /** event id → the commands that react to it */
    reactions = new Map<string, string[]>();
    /** field-level flow: from → to, with what is computed on the way */
    flows: { from: string; to: string; via?: string }[] = [];
    constructor(readonly p: Project) {
        for (const c of p.model.contexts) {
            const put = (kind: Kind, name: string, docs: string[] = [], labels: Labels = {}, of?: string) => { const id = `${kind === 'react' ? 'cmd' : kind}:${c.name}.${name}`; this.items.set(id, { id, kind, name: name.split('.').at(-1)!, ctx: c.name, docs, labels, ...(of ? { of } : {}) }); return id; };
            for (const a of c.aggregates) {
                const id = put('agg', a.name, a.docs);
                this.aggregates.set(id, { c, a });
                for (const e of a.events) this.events.set(put('evt', `${a.name}.${e.name}`, e.docs, e.labels, id), { c, a, e });
                for (const n of a.entities) for (const e of n.events) this.events.set(put('evt', `${a.name}.${n.name}.${e.name}`, e.docs, e.labels, id), { c, a, e, entity: n.name });
            }
            for (const x of c.commands) { const a = c.aggregates.find(y => y.name === x.aggregate)!; this.commands.set(put(x.reactsTo && x.internal ? 'react' : 'cmd', x.name, x.docs, x.labels, `agg:${c.name}.${a.name}`), { c, x, a }); }
            for (const l of c.lists) this.lists.set(put('list', l.name, l.docs, l.labels, `agg:${c.name}.${l.aggregate}`), { c, l });
            for (const v of c.views) this.views.set(put('view', v.name, v.docs, v.labels, `agg:${c.name}.${v.aggregate}`), { c, v });
            for (const r of c.roles) put('role', r.name, r.docs, r.labels);
            for (const s of c.screens) put('screen', s.name, s.docs, s.title);
            for (const f of c.findings) put('find', f.code, f.docs, f.labels, `agg:${c.name}.${f.aggregate}`);
            for (const r of c.rules) put('rule', r.name, r.docs);
            for (const o of c.operations) put('op', o.name, o.docs);
        }
        for (const [id, { c, x }] of this.commands) if (x.reactsTo) { const e = `evt:${x.reactsTo.context ?? c.name}.${x.reactsTo.aggregate}.${x.reactsTo.event}`; this.reactions.set(e, [...(this.reactions.get(e) ?? []), id]); }
        this.wire();
    }
    eventOf(c: ContextIR, x: CommandIR, e: { event: string; entity?: string }) { return `evt:${c.name}.${x.aggregate}.${e.entity ? e.entity + '.' : ''}${e.event}`; }
    emits(id: string): string[] { const m = this.commands.get(id); return m ? [...new Set(m.x.emits.map(e => this.eventOf(m.c, m.x, e)))] : []; }
    raisedBy(evt: string): string[] { return [...this.commands.keys()].filter(k => this.emits(k).includes(evt)); }

    /** The roles that may run a command, each with its condition. */
    runners(id: string): Reader[] {
        const m = this.commands.get(id); if (!m) return [];
        return m.c.roles.flatMap(r => r.grants.filter(g => g.action === 'execute' && g.targets.some(t => t.kind === 'command' && t.name === m.x.name)).map(g => ({ role: `role:${m.c.name}.${r.name}`, ...(g.condition ? { when: exprText(g.condition) } : {}) })));
    }
    /** The roles that read a list or view. */
    readers(id: string): Reader[] {
        const l = this.lists.get(id), v = this.views.get(id), c = l?.c ?? v?.c; if (!c) return [];
        const name = l?.l.name ?? v!.v.name, of = l?.l.aggregate ?? v!.v.aggregate;
        return c.roles.flatMap(r => r.grants.filter(g => g.action === 'read' && g.targets.some(t => t.name === name && (t.kind === 'list' || t.kind === 'view') || t.kind === 'aggregate' && t.name === of && !v?.v.restricted)).slice(0, 1).map(g => ({ role: `role:${c.name}.${r.name}`, ...(g.condition ? { when: exprText(g.condition) } : {}) })));
    }
    screensOf(name: string, c: string): string[] { return this.p.model.contexts.find(x => x.name === c)!.screens.filter(s => s.shows.some(x => x.name === name) || s.actions.includes(name)).map(s => `screen:${c}.${s.name}`); }

    /** The list a name means, from a context. */
    listId(name: string, c: string) { if (name.includes('.')) return `list:${name}`; return this.lists.has(`list:${c}.${name}`) ? `list:${c}.${name}` : [...this.lists.keys()].find(k => k.endsWith('.' + name)) ?? `list:${c}.${name}`; }

    /** Every value's way through the model: input → event → state → column, on into reactions and other lists. */
    private wire() {
        const seen = new Set<string>();
        const flow = (from: string, to: string, via?: string) => { const k = from + '>' + to; if (from !== to && !seen.has(k)) { seen.add(k); this.flows.push({ from, to, ...(via ? { via } : {}) }); } };
        for (const { c, x, a } of this.commands.values()) {
            const isField = (n: string) => a.fields.some(f => f.name === n) || a.derived.some(f => f.name === n);
            const sources = (e: ExprIR, depth = 0): string[] => paths(e).flatMap(p => {
                if (p.head === 'input' && p.segments[0]) return [`in:${c.name}.${x.name}.${p.segments[0]}`];
                const l = x.lets.find(y => y.name === p.head); if (l && depth < 5) return sources(l.value, depth + 1);
                const r = x.reads.find(y => y.aggregate === p.head); if (r && p.segments[0]) { const o = this.aggregates.get(`agg:${r.context}.${r.aggregate}`); return o?.a.fields.some(f => f.name === p.segments[0]) ? [`field:${r.context}.${r.aggregate}.${p.segments[0]}`] : []; }
                return x.kind !== 'create' && isField(p.head) ? [`field:${c.name}.${a.name}.${p.head}`] : [];
            });
            for (const e of x.emits) for (const m of e.mappings) for (const s of sources(m.value)) flow(s, `ef:${this.eventOf(c, x, e).slice(4)}.${m.field}`, m.value.kind === 'path' ? undefined : exprText(m.value));
            if (x.reactsTo) { const ev = `${x.reactsTo.context ?? c.name}.${x.reactsTo.aggregate}.${x.reactsTo.event}`, fe = x.reactsTo.forEach;
                for (const m of x.reactsTo.mappings) for (const p of paths(m.value)) { const f = p.head === 'event' ? p.segments[0] : fe && p.head === fe.item ? paths(fe.list).find(q => q.head === 'event')?.segments[0] : undefined; if (f && f !== 'stream') flow(`ef:${ev}.${f}`, `in:${c.name}.${x.name}.${m.field}`, m.value.kind === 'path' ? undefined : exprText(m.value)); } }
        }
        for (const { c, a, e, entity } of this.events.values()) {
            const id = `${c.name}.${a.name}.${entity ? entity + '.' : ''}${e.name}`, own = entity ? a.entities.find(n => n.name === entity)! : undefined;
            for (const f of e.fields) if (own) flow(`ef:${id}.${f.name}`, `field:${c.name}.${a.name}.${own.collection}`); else if (a.fields.some(x => x.name === f.name)) flow(`ef:${id}.${f.name}`, `field:${c.name}.${a.name}.${f.name}`);
            const from = (v: ExprIR, to: string) => { for (const p of paths(v)) if (p.head === 'event' && e.fields.some(f => f.name === p.segments[0])) flow(`ef:${id}.${p.segments[0]}`, `field:${c.name}.${a.name}.${to}`); };
            for (const m of e.applies) from(m.value, m.field);
            for (const s of e.statements) if (s.kind === 'apply') from(s.value, s.field); else if (s.kind !== 'remove') s.mappings.forEach(m => from(m.value, s.collection));
        }
        for (const { c, a } of this.aggregates.values()) for (const d of a.derived) for (const p of paths(d.value)) if (a.fields.some(f => f.name === p.head) || a.entities.some(n => n.collection === p.head)) flow(`field:${c.name}.${a.name}.${p.head}`, `field:${c.name}.${a.name}.${d.name}`, exprText(d.value));
        for (const [id, { c, l }] of this.lists) for (const k of l.columns) {
            const to = `col:${id.slice(5)}.${k.name}`;
            if (k.copy) { if (k.copy.list) flow(`col:${this.listId(k.copy.list, c.name).slice(5)}.${k.copy.member}`, to, `copied through ${k.copy.reference}`); }
            else if (k.rollup) { const o = this.listId(k.rollup.list, c.name).slice(5); if (k.rollup.member && k.rollup.member !== 'id') flow(`col:${o}.${k.rollup.member}`, to, `${k.rollup.kind} of ${k.rollup.list}`); }
            else if (k.name !== 'state') flow(`field:${c.name}.${l.aggregate}.${k.name}`, to);
        }
        for (const [id, { c, v }] of this.views) for (const f of v.fields) if (f !== 'state') flow(`field:${c.name}.${v.aggregate}.${f}`, `col:${id.slice(5)}.${f}`);
    }
    /** The type of a value on its way. */
    typeAt(id: string): { type?: TypeIR; pii?: boolean } {
        const [k, rest] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)], p = rest.split('.'), f = p.pop()!;
        const field = k === 'in' ? this.commands.get('cmd:' + p.join('.'))?.x.inputs.find(x => x.name === f) : k === 'ef' ? this.events.get('evt:' + p.join('.'))?.e.fields.find(x => x.name === f)
            : k === 'field' ? this.aggregates.get('agg:' + p.join('.'))?.a.fields.find(x => x.name === f) ?? this.aggregates.get('agg:' + p.join('.'))?.a.derived.find(x => x.name === f)
            : (() => { const l = this.lists.get('list:' + p.join('.')) ?? undefined, v = this.views.get('view:' + p.join('.')); const a = l ? this.aggregates.get(`agg:${l.c.name}.${l.l.aggregate}`) : v ? this.aggregates.get(`agg:${v.c.name}.${v.v.aggregate}`) : undefined; return a?.a.fields.find(x => x.name === f); })();
        return field ? { type: field.type, pii: 'pii' in field && field.pii } : {};
    }
    /** A state move: which command takes the aggregate from where to where. */
    moves(id: string): { command: string; from: string[]; to: string; event: string; any?: boolean }[] {
        const { c, a } = this.aggregates.get(id)!;
        return c.commands.filter(x => x.aggregate === a.name).flatMap(x => x.emits.flatMap(e => {
            if (e.entity) return [];
            const ev = a.events.find(y => y.name === e.event)!; if (!ev.to) return [];
            if (x.kind === 'create') return [{ command: `cmd:${c.name}.${x.name}`, from: [], to: ev.to, event: ev.name }];
            let from = x.transitions?.from;
            for (const g of x.guards) if (!from && g.condition?.kind === 'stateIn') from = g.condition.states;
            const only = (e2: ExprIR | undefined, op: string): string | undefined => e2?.kind === 'binary' && e2.op === op && e2.left.kind === 'path' && e2.left.head === 'state' && e2.right.kind === 'path' ? e2.right.segments.at(-1) ?? e2.right.head : undefined;
            for (const s of x.skips) if (!from && only(s, '!=')) from = [only(s, '!=')!];
            for (const g of x.guards) if (!from && only(g.condition, '==')) from = [only(g.condition, '==')!];
            const open = a.states.map(s => s.name).filter(s => s !== ev.to && !(a.frozen?.states.includes(s) && !x.unfreezes));
            return [{ command: `cmd:${c.name}.${x.name}`, from: from ?? open, to: ev.to, event: ev.name, ...(from ? {} : { any: true }) }];
        }));
    }
}
/** What "as this role" can reach. */
export function reachOf(g: Graph, role: string): Set<string> {
    const s = new Set([role]);
    for (const id of g.commands.keys()) if (g.runners(id).some(r => r.role === role)) { s.add(id); g.emits(id).forEach(e => s.add(e)); s.add(g.items.get(id)!.of!); }
    // and what follows by itself from what it does (a set takes additions while it is walked)
    const does = new Set([...s].filter(i => g.events.has(i)));
    for (const e of does) for (const id of g.reactions.get(e) ?? []) { s.add(id); for (const n of g.emits(id)) { s.add(n); does.add(n); } }
    for (const id of [...g.lists.keys(), ...g.views.keys()]) if (g.readers(id).some(r => r.role === role)) { s.add(id); s.add(g.items.get(id)!.of!); const i = g.items.get(id)!; g.screensOf(i.name, i.ctx).forEach(x => s.add(x)); }
    return s;
}
export type { RoleIR, ContextIR, AggregateIR, CommandIR };
