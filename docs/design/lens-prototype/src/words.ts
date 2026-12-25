// A declaration in plain sentences, written from the model: no text of its own, nothing guessed. [[id|text]] is a link.
import { Graph, exprText, spaced, typeText } from './model.js';
import type { ExprIR } from '../../../../packages/language/src/ir.js';
const and = (l: string[], w = 'and') => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} ${w} ${l.at(-1)}`;
export function say(e: ExprIR): string {
    switch (e.kind) {
        case 'binary': { const w: Record<string, string> = { '==': 'is', '!=': 'is not', '<': 'is below', '<=': 'is at most', '>': 'is more than', '>=': 'is at least', '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by', and: 'and', or: 'or' };
            if (e.right.kind === 'literal' && e.right.literal.kind === 'null') return `${say(e.left)} is ${e.op === '==' ? 'empty' : 'known'}`;
            return `${say(e.left)} ${w[e.op]} ${say(e.right)}`; }
        case 'not': return e.operand.kind === 'across' ? `no ${say(e.operand).replace(/^any /, '')}` : `not ${say(e.operand)}`;
        case 'path': return e.head === 'currentUser' ? 'the person doing it' : e.head === 'this' ? 'this one' : e.head === 'now' ? 'now' : spaced([...(e.head === 'input' || e.head === 'event' ? [] : [e.head]), ...e.segments].join('’s '));
        case 'stateIn': return `it is ${and(e.states, 'or')}`;
        case 'across': return `any of ${e.list} where ${say(e.where)}`;
        case 'call': return e.args[1]?.kind === 'lambda' ? `${e.fn} of ${say(e.args[0]!)} where ${say(e.args[1].body)}` : `${spaced(e.fn)}(${e.args.map(say).join(', ')})`;
        case 'if': return `${say(e.then)} if ${say(e.condition)}, else ${say(e.else)}`;
        default: return exprText(e);
    }
}
export function words(g: Graph, id: string, lang: string): string[] {
    const L = (i: string, t?: string) => { const x = g.items.get(i); return x ? `[[${i}|${t ?? x.labels[lang] ?? x.name}]]` : t ?? i; };
    const N = (i: string) => { const x = g.items.get(i); return x ? `[[${i}|${x.name}]]` : i; };
    const out: string[] = [];
    const cmd = g.commands.get(id), ev = g.events.get(id), ag = g.aggregates.get(id), li = g.lists.get(id), vi = g.views.get(id);
    if (cmd) {
        const { c, x, a } = cmd, agg = `agg:${c.name}.${a.name}`, who = g.runners(id);
        if (x.reactsTo) { const e = `evt:${x.reactsTo.context ?? c.name}.${x.reactsTo.aggregate}.${x.reactsTo.event}`; out.push(`Runs by itself ${x.reactsTo.due ? `at the time ${N(e)} names (${x.reactsTo.due})` : `right after ${N(e)}`}${x.reactsTo.forEach ? ', once for each entry' : ''}.`); }
        if (x.schedule) out.push(`Runs on a schedule (${x.schedule.cron}${x.schedule.zone ? ', ' + x.schedule.zone : ''}).`);
        if (who.length) out.push(`${and(who.map(w => N(w.role) + (w.when ? ' (own only)' : '')), 'or')} may ${x.kind === 'create' ? 'use it to create a new' : x.kind === 'orStart' ? 'use it on the' : 'use it on a'} ${L(agg)}.`);
        else if (!x.internal && !x.reactsTo && !x.schedule) out.push('No role may use it.');
        if (x.transitions) out.push(`Only while it is ${and(x.transitions.from, 'or')}.`);
        for (const s of x.skips) out.push(`Does nothing if ${say(s)}.`);
        for (const q of x.guards) { const err = c.errors.find(e => e.name === q.error.name && e.aggregate === q.error.aggregate); out.push(`${q.condition ? `Refused unless ${say(q.condition)}` : 'Checked by C# code'}: “${err?.labels[lang] ?? err?.labels['en'] ?? q.error.name}”`); }
        x.emits.forEach(e => { const i = g.eventOf(c, x, e), to = g.events.get(i)?.e.to; out.push(`${e.when ? `If ${say(e.when)}, r` : e.otherwise ? 'Otherwise r' : 'R'}ecords ${L(i)}${to ? `; the ${a.name} becomes ${to}` : ''}.`); });
        if (x.inCode || x.does || x.loads) out.push('Part of it is written by hand in C#.');
    } else if (ev) {
        const by = g.raisedBy(id), then = g.reactions.get(id) ?? [];
        out.push(`Something that happened to a ${N(g.items.get(id)!.of!)}, recorded by ${and(by.map(N), 'or') || 'nothing in the model'}.`);
        if (ev.e.to) out.push(`Moves it to ${ev.e.to}.`);
        if (then.length) out.push(`Then ${and(then.map(N))} run${then.length === 1 ? 's' : ''} by itself.`);
        if (ev.e.version > 1) out.push(`Its shape changed: this is version ${ev.e.version}, and older ones are read as this one.`);
    } else if (ag) {
        const { c, a } = ag;
        out.push(`Has ${a.fields.length} fields${a.states.length ? `, and is always one of: ${and(a.states.map(s => s.labels[lang] ?? s.name), 'or')}` : ''}.`);
        if (a.perTenant) out.push('There is one per tenant.');
        for (const u of a.unique) out.push(`No two share the same ${and(u.fields.map(spaced))}${u.released.length ? `, until ${and(u.released, 'or')}` : ''}.`);
        if (a.frozen) out.push(`Once ${and(a.frozen.states, 'or')}, nothing changes it any more.`);
        const refs = a.fields.filter(f => f.type.kind === 'id'); if (refs.length) out.push(`Points to ${and([...new Set(refs.map(f => f.type.kind === 'id' ? N(`agg:${f.type.context}.${f.type.aggregate}`) : ''))])}.`);
        void c;
    } else if (li || vi) {
        const c = (li?.c ?? vi!.c).name, name = li?.l.name ?? vi!.v.name, of = `agg:${c}.${li?.l.aggregate ?? vi!.v.aggregate}`, s = g.screensOf(name, c), r = g.readers(id);
        out.push(`${li ? 'Shows many' : 'Shows one'} ${L(of)}${li?.l.forCaller ? ', only the caller’s own' : ''}.`);
        out.push(r.length ? `${and(r.map(w => N(w.role) + (w.when ? ' (own only)' : '')))} can read it.` : 'No role reads it.');
        if (s.length) out.push(`On the screen${s.length > 1 ? 's' : ''} ${and(s.map(x => L(x)))}.`);
        for (const k of li?.l.columns ?? []) if (k.rollup) out.push(`${spaced(k.name).replace(/^./, y => y.toUpperCase())}: ${k.rollup.kind === 'collect' ? 'gathers' : k.rollup.kind + ' over'} ${N(g.listId(k.rollup.list, c))}${k.rollup.where ? ` where ${say(k.rollup.where)}` : ''}.`);
    } else if (id.startsWith('role:')) {
        const run = [...g.commands.keys()].filter(k => g.runners(k).some(r => r.role === id));
        out.push(`May do ${run.length} things: ${and(run.slice(0, 8).map(N))}${run.length > 8 ? ' …' : ''}.`);
    } else if (id.startsWith('screen:')) {
        const [c, n] = id.slice(7).split('.') as [string, string], s = g.p.model.contexts.find(x => x.name === c)!.screens.find(x => x.name === n)!;
        out.push(`At ${s.route}. Shows ${and(s.shows.map(x => N(`${x.kind}:${c}.${x.name}`)))}.`); if (s.actions.length) out.push(`Offers ${and(s.actions.map(x => N(`cmd:${c}.${x}`)))}.`);
    } else if (id.startsWith('find:')) {
        const [c, n] = [id.slice(5, id.indexOf('.')), id.slice(id.indexOf('.') + 1)], f = g.p.model.contexts.find(x => x.name === c)!.findings.find(x => x.code === n)!;
        out.push(`Something allowed that shouldn’t stay so: a ${N(`agg:${c}.${f.aggregate}`)} where ${f.condition ? say(f.condition).replaceAll(`${f.item}’s `, '') : 'C# code says so'}.`); if (f.labels[lang] ?? f.labels['en']) out.push(`It reads: “${f.labels[lang] ?? f.labels['en']}”`);
    } else if (id.startsWith('rule:')) {
        const [c, n] = id.slice(5).split('.') as [string, string], r = g.p.model.contexts.find(x => x.name === c)!.rules.find(x => x.name === n)!;
        out.push(`Takes ${and(r.params.map(q => `${spaced(q.name)} (${typeText(q.type)})`))} and gives ${typeText(r.returns)}${r.formula ? `: ${say(r.formula)}` : ', worked out in C#'}.`);
    }
    return out;
}
export interface Smell { id: string; text: string; group: string }
/** What stands out: things the model allows but that lead nowhere. */
export function smells(g: Graph): Smell[] {
    const s: Smell[] = [], hits = g.p.coverage.hits, tests = g.p.coverage.total > 0;
    for (const [id, { c, x }] of g.commands) {
        if (!g.runners(id).length && !x.internal && !x.reactsTo && !x.schedule) s.push({ id, text: 'No role may run it', group: 'Leads nowhere' });
        else if (!x.internal && !x.schedule && !x.reactsTo && !g.screensOf(x.name, c.name).length) s.push({ id, text: 'Only through the API', group: 'On no screen' });
        if (tests) for (const q of x.guards) if (!hits[`guard:${id.slice(4)}.${q.name}:refused`]) s.push({ id, text: `No test is refused by “${spaced(q.name)}”`, group: 'Not tested' });
        if (x.inCode || x.does || x.loads || x.guards.some(q => q.inCode)) s.push({ id, text: 'Partly written in C#', group: 'Written in C#' });
    }
    for (const c of g.p.model.contexts) for (const r of c.rules) if (r.inCode) s.push({ id: `rule:${c.name}.${r.name}`, text: `Rule in C#, ${r.examples.length} examples`, group: 'Written in C#' });
    for (const [id, { a, e }] of g.events) { if (!g.raisedBy(id).length && e.name !== 'Started') s.push({ id, text: 'Nothing raises it', group: 'Leads nowhere' }); void a; }
    for (const [id, { c, l }] of g.lists) if (!g.screensOf(l.name, c.name).length && !g.readers(id).length) s.push({ id, text: 'No role reads it and no screen shows it', group: 'Leads nowhere' });
    if (tests) for (const [id, { c, a }] of g.aggregates) for (const m of g.moves(id)) for (const f of m.from.length ? m.from : ['']) if (!hits[`move:${c.name}.${a.name}.${f}>${m.to}:${g.items.get(m.command)!.name}`]) s.push({ id: m.command, text: f ? `No test goes from ${f} to ${m.to} with it` : `No test creates ${a.name} with it`, group: 'Not tested' });
    return s.filter((x, i) => s.findIndex(y => y.id === x.id && y.text === x.text) === i);
}
