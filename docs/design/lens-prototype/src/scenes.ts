// The pictures: each builds cards with pins and wires from the graph, laid out for its own question.
import { layered, type Box, type Link } from './layout.js';
import { Graph, exprText, typeText, spaced, paths, type Kind } from './model.js';
import type { ExprIR, TypeIR } from '../../../../packages/language/src/ir.js';
export interface Row { id: string; text: string; note?: string; tone?: 'rule' | 'calc' | 'exec' | 'muted'; left?: string; right?: string; ref?: string; pii?: boolean }
export interface Card { id: string; ref?: string; kind: Kind | 'start' | 'more'; title: string; sub?: string; rows: Row[]; x: number; y: number; w: number; h: number; shape?: 'card' | 'chip' | 'state' | 'dot' | 'agg'; head: number; data?: unknown }
export interface Wire { id: string; from: [string, string]; to: [string, string]; type: string; label?: string; dashed?: boolean; exec?: boolean; quiet?: boolean; about?: string }
export interface Frame { id: string; title: string; x: number; y: number; w: number; h: number; sub?: string }
export interface Picture { cards: Card[]; wires: Wire[]; frames: Frame[]; legend: [string, string][] }
const HEAD = 46, ROW = 22, PAD = 8;
/** A value's colour: by what it is, as Blueprint colours its wires. */
export function valueType(t?: TypeIR): string {
    if (!t) return 'v-other';
    if (t.kind === 'id') return 'v-ref'; if (t.kind === 'enum') return 'v-enum'; if (t.kind === 'record' || t.kind === 'list') return 'v-list';
    const b = t.kind === 'value' ? t.base : t.name;
    return b === 'Date' || b === 'DateTime' || b === 'Time' || b === 'Duration' ? 'v-time' : b === 'Int' || b === 'Long' || b === 'Decimal' ? 'v-num' : b === 'Bool' ? 'v-bool' : b === 'User' ? 'v-user' : 'v-text';
}
export const valueLegend: [string, string][] = [['v-text', 'text'], ['v-num', 'number'], ['v-time', 'time'], ['v-user', 'person'], ['v-ref', 'reference'], ['v-enum', 'choice, state'], ['v-list', 'list, record'], ['v-bool', 'yes / no']];
const card = (c: Omit<Card, 'x' | 'y' | 'h' | 'head'> & { h?: number }): Card => ({ x: 0, y: 0, head: HEAD, h: HEAD + (c.rows.length ? c.rows.length * ROW + PAD : 0), ...c });
/** Where a pin is, from the card's top. */
export const pinY = (c: Card, pin: string) => pin === 'in' || pin === 'out' ? (c.shape && c.shape !== 'card' ? c.h / 2 : 23) : HEAD + c.rows.findIndex(r => r.id === pin.slice(2)) * ROW + ROW / 2;
function place(cards: Card[], wires: Wire[], gapX: number, gapY: number, layers?: Map<string, number>) {
    const by = new Map(cards.map(c => [c.id, c]));
    const links: Link[] = wires.filter(w => by.has(w.from[0]) && by.has(w.to[0])).map(w => ({ a: w.from[0], b: w.to[0], ay: pinY(by.get(w.from[0])!, w.from[1]), by: pinY(by.get(w.to[0])!, w.to[1]) }));
    const pos = layered(cards.map((c): Box => ({ id: c.id, w: c.w, h: c.h, ...(layers?.has(c.id) ? { layer: layers.get(c.id)! } : {}) })), links, gapX, gapY);
    for (const c of cards) Object.assign(c, pos.get(c.id));
}

// ---- the map ----
export function mapPicture(g: Graph): Picture {
    const cards = new Map<string, Card>(), wires: Wire[] = [], one = g.p.model.contexts.length === 1;
    const group = new Map<string, string>();
    for (const [id, { c, a }] of g.aggregates) {
        const at = g.p.at[id];
        // what a task writes has no place of its own: it stands with the file that declares the task
        const path = at ? g.p.files[at[0]]!.path : c.commands.find(x => x.aggregate === a.name)?.source?.file.split('~')[0];
        group.set(id, one ? path?.replace(/\.tarol$/, '') ?? 'other' : c.name);
        cards.set(id, card({ id, ref: id, kind: 'agg', title: a.name, rows: [], w: 214, h: 84, shape: 'agg', data: { states: a.states.map(s => s.name), commands: c.commands.filter(x => x.aggregate === a.name).length, events: a.events.length + a.entities.reduce((n, e) => n + e.events.length, 0), lists: c.lists.filter(l => l.aggregate === a.name).length } }));
    }
    const link = (a: string, b: string, type: string, about: string, extra: Partial<Wire> = {}) => {
        if (a === b || !cards.has(a) || !cards.has(b)) return;
        const id = `${type}:${a}>${b}`, w = wires.find(x => x.id === id);
        if (w) w.about += '\n' + about; else wires.push({ id, from: [a, 'out'], to: [b, 'in'], type, about, ...extra });
    };
    const refs = (t: TypeIR): string[] => t.kind === 'id' ? [`agg:${t.context}.${t.aggregate}`] : t.kind === 'list' ? refs(t.element) : [];
    for (const [e, cmds] of g.reactions) for (const x of cmds) link(g.items.get(e)!.of!, g.items.get(x)!.of!, 'react', `${g.items.get(e)!.name} → ${g.items.get(x)!.name}`, { exec: true });
    for (const [id, { a }] of g.aggregates) for (const f of a.fields) for (const r of refs(f.type)) link(id, r, 'ref', `${f.name} refers to ${r.split('.').at(-1)}`, { dashed: true });
    // frames laid out on their own, then among each other; of several arrangements the one that shows largest wins
    const names = [...new Set(group.values())], frames: Frame[] = [], boxes: Box[] = [];
    const size = (c: { x: number; y: number; w: number; h: number }[]) => ({ w: Math.max(...c.map(o => o.x + o.w)), h: Math.max(...c.map(o => o.y + o.h)) });
    for (const n of names) {
        const own = [...cards.values()].filter(c => group.get(c.id) === n), inside = wires.filter(w => group.get(w.from[0]) === n && group.get(w.to[0]) === n);
        place(own, inside, 84, 34);
        const s = size(own), cols = Math.min(3, Math.ceil(Math.sqrt(own.length)));
        if (s.w > 860 || s.h > 520 || !inside.length) [...own].sort((p, q) => p.x - q.x || p.y - q.y).forEach((c, i) => { c.x = (i % cols) * 298; c.y = Math.floor(i / cols) * 122; });
        const e = size(own), w = Math.max(e.w + 56, n.length * 17 + 60), h = e.h + 96;
        frames.push({ id: n, title: n, x: 0, y: 0, w, h }); boxes.push({ id: n, w, h });
    }
    const between = new Map<string, Link>(); for (const w of wires) { const a = group.get(w.from[0])!, b = group.get(w.to[0])!; if (a !== b && w.type === 'react') between.set(a + '>' + b, { a, b }); }
    const flowing = layered(boxes, [...between.values()], 110, 56), order = [...boxes].sort((p, q) => flowing.get(p.id)!.x - flowing.get(q.id)!.x || flowing.get(p.id)!.y - flowing.get(q.id)!.y);
    const zoom = (pos: Map<string, { x: number; y: number }>) => { const s = size(boxes.map(b => ({ ...pos.get(b.id)!, w: b.w, h: b.h }))); return Math.min(1180 / s.w, 800 / s.h); };
    let pos = flowing, best = zoom(flowing) * (between.size ? 1.25 : 0.8);
    for (let n = 1; n <= Math.min(8, boxes.length); n++) for (const o of between.size ? [columns(order, n)] : [shelves(boxes, n)]) { const z = zoom(o); if (z > best * 1.001) { best = z; pos = o; } }
    for (const f of frames) { Object.assign(f, pos.get(f.id)); for (const c of cards.values()) if (group.get(c.id) === f.id) { c.x += f.x + 28; c.y += f.y + 68; } }
    if (cards.size > 25) for (const w of wires) if (w.type === 'ref') w.quiet = true;
    return { cards: [...cards.values()], wires, frames, legend: [['react', 'causes (an event starts a command there)'], ['ref', cards.size > 25 ? 'refers to (shown for what you pick)' : 'refers to']] };
}
/** Frames in their order, down one column and on to the next. */
function columns(boxes: Box[], n: number) {
    const pos = new Map<string, { x: number; y: number }>(), total = boxes.reduce((s, b) => s + b.h + 64, 0) / n; let x = 0, y = 0, w = 0, done = 0, col = 1;
    for (const b of boxes) { if (y > 0 && done + b.h / 2 > total * col) { x += w + 110; y = 0; w = 0; col++; } pos.set(b.id, { x, y }); y += b.h + 64; done += b.h + 64; w = Math.max(w, b.w); }
    return pos;
}
/** Frames that hardly depend on each other: each below the shortest column. */
function shelves(boxes: Box[], n: number) {
    const pos = new Map<string, { x: number; y: number }>(), wide = Array(n).fill(0) as number[], high = Array(n).fill(0) as number[], cols: Box[][] = Array.from({ length: n }, () => []);
    for (const b of [...boxes].sort((p, q) => q.w - p.w || q.h - p.h)) { const i = high.indexOf(Math.min(...high)); cols[i]!.push(b); high[i]! += b.h + 48; wide[i] = Math.max(wide[i]!, b.w); }
    let x = 0; cols.forEach((c, i) => { let y = 0; for (const b of c) { pos.set(b.id, { x, y }); y += b.h + 48; } x += wide[i]! + 60; });
    return pos;
}

// ---- the flow: who starts what, what happens, what follows by itself, what everyone then sees ----
export interface FlowOptions { data: boolean; reads: boolean; checks: boolean; max?: number }
export function flowPicture(g: Graph, start: string, o: FlowOptions): Picture {
    const cards = new Map<string, Card>(), wires: Wire[] = [], queue: string[] = [], max = o.max ?? 26, touched = new Map<string, Set<string>>();
    let left = 0, leftAt = '';
    const wire = (from: [string, string], to: [string, string], type: string, x: Partial<Wire> = {}) => { const id = `${from.join('|')}>${to.join('|')}`; if (!wires.some(w => w.id === id)) wires.push({ id, from, to, type, ...x }); };
    const command = (id: string) => {
        if (cards.has(id)) return true;
        if (cards.size >= max) { left++; return false; }
        const { c, x, a } = g.commands.get(id)!, rows: Row[] = [];
        for (const f of x.inputs) rows.push({ id: `i:${f.name}`, text: f.name, note: typeText(f.type), right: valueType(f.type), ...(x.reactsTo?.mappings.some(m => m.field === f.name) ? { left: valueType(f.type) } : {}), pii: f.pii, ref: `in:${id.slice(4)}.${f.name}` });
        if (o.checks) {
            for (const l of x.lets) rows.push({ id: `l:${l.name}`, text: l.name, note: `= ${exprText(l.value)}`, tone: 'calc', right: valueType(l.type) });
            for (const s of x.skips) rows.push({ id: `s:${rows.length}`, text: 'nothing to do', note: `if ${exprText(s)}`, tone: 'muted' });
            if (x.transitions) rows.push({ id: 't:', text: 'only when', note: x.transitions.from.join(' or '), tone: 'rule' });
            for (const q of x.guards) rows.push({ id: `g:${q.name}`, text: spaced(q.name), note: `else ${q.error.name}`, tone: 'rule', ref: `guard:${id.slice(4)}.${q.name}` });
        }
        x.emits.forEach((e, n) => rows.push({ id: `e:${n}`, text: e.when ? 'if ' + exprText(e.when) : e.otherwise ? 'else' : '', note: e.event, tone: 'exec', right: 'exec' }));
        cards.set(id, card({ id, ref: id, kind: x.reactsTo && x.internal ? 'react' : 'cmd', title: x.name, sub: `${x.kind === 'create' ? 'creates' : 'on'} ${a.name}${x.schedule ? ' · ' + x.schedule.cron : ''}`, rows, w: 286 }));
        for (const r of g.runners(id)) {
            if (!cards.has(r.role)) cards.set(r.role, card({ id: r.role, ref: r.role, kind: 'role', title: g.items.get(r.role)!.name, sub: 'Role', rows: [], w: 168, h: 50, shape: 'chip' }));
            wire([r.role, 'out'], [id, 'in'], 'exec', { exec: true, ...(r.when ? { label: 'own only' } : {}) });
        }
        x.emits.forEach((e, n) => {
            const ev = g.eventOf(c, x, e);
            if (!event(ev, e)) return;
            wire([id, `r:e:${n}`], [ev, 'in'], 'exec', { exec: true });
            if (o.data) for (const m of e.mappings) for (const p of paths(m.value)) {
                const s = p.head === 'input' ? `i:${p.segments[0]}` : x.lets.some(l => l.name === p.head) && o.checks ? `l:${p.head}` : undefined;
                if (s && rows.some(r => r.id === s)) wire([id, `r:${s}`], [ev, `r:${m.field}`], rows.find(r => r.id === s)!.right!);
            }
        });
        return true;
    };
    const event = (id: string, e?: { mappings: { field: string; value: import('../../../../packages/language/src/ir.js').ExprIR }[] }) => {
        const have = cards.get(id);
        if (have) return true;
        if (cards.size >= max) { left++; return false; }
        const m = g.events.get(id)!;
        const rows: Row[] = m.e.fields.map(f => { const v = e?.mappings.find(y => y.field === f.name)?.value; const plain = v?.kind === 'path' && v.head === 'input'; return { id: f.name, text: f.name, note: v && !plain ? exprText(v) : typeText(f.type), ...(v && !plain ? { tone: 'calc' as const } : {}), left: valueType(f.type), right: valueType(f.type), pii: f.pii, ref: `ef:${id.slice(4)}.${f.name}` }; });
        if (m.e.to) rows.push({ id: '@to', text: 'state', note: m.e.to, right: 'v-enum' });
        cards.set(id, card({ id, ref: id, kind: 'evt', title: m.e.name, sub: `${m.a.name}${m.entity ? ' · ' + m.entity : ''}${m.e.published ? ' · published' : ''}`, rows, w: 252 }));
        for (const r of g.reactions.get(id) ?? []) queue.push(r);
        for (const f of m.e.fields) if (m.a.fields.some(x => x.name === f.name)) touch(`${m.c.name}.${m.a.name}`, f.name);
        return true;
    };
    const touch = (a: string, f: string) => touched.set(a, (touched.get(a) ?? new Set()).add(f));
    const first = g.commands.has(start) ? [start] : g.events.has(start) ? g.raisedBy(start).slice(0, 3) : [...g.commands].filter(([, m]) => `agg:${m.c.name}.${m.a.name}` === start && !m.x.internal).map(([k]) => k);
    first.forEach(command);
    for (let id = queue.shift(); id; id = queue.shift()) {
        const x = g.commands.get(id)!.x, ev = `evt:${x.reactsTo!.context ?? g.commands.get(id)!.c.name}.${x.reactsTo!.aggregate}.${x.reactsTo!.event}`;
        if (!command(id)) { leftAt ||= ev; continue; }
        wire([ev, 'out'], [id, 'in'], 'react', { exec: true, ...(x.reactsTo!.due ? { dashed: true, label: 'waits until then' } : x.reactsTo!.forEach ? { label: `for each ${x.reactsTo!.forEach.item}` } : {}) });
        if (o.data) for (const m of x.reactsTo!.mappings) for (const p of paths(m.value)) {
            const f = p.head === 'event' ? p.segments[0] : x.reactsTo!.forEach?.item === p.head ? paths(x.reactsTo!.forEach.list).find(q => q.head === 'event')?.segments[0] : undefined;
            if (f && cards.get(ev)?.rows.some(r => r.id === f) && cards.get(id)!.rows.some(r => r.id === `i:${m.field}`)) wire([ev, `r:${f}`], [id, `r:i:${m.field}`], cards.get(ev)!.rows.find(r => r.id === f)!.right!);
        }
    }
    if (o.reads) for (const [id, { c, l }] of g.lists) {
        const events = [...cards.values()].filter(k => k.kind === 'evt' && g.items.get(k.id)?.of === `agg:${c.name}.${l.aggregate}`); if (!events.length) continue;
        const cols = l.columns.filter(k => !k.copy && !k.rollup && (events.some(e => e.rows.some(r => r.id === k.name || r.id === '@to' && k.name === 'state'))));
        if (!cols.length || cards.size >= max + 8) continue;
        const rows: Row[] = cols.map(k => ({ id: k.name, text: k.name, left: k.name === 'state' ? 'v-enum' : valueType(g.typeAt(`field:${c.name}.${l.aggregate}.${k.name}`).type), ref: `col:${id.slice(5)}.${k.name}` }));
        const more = l.columns.length - cols.length; if (more) rows.push({ id: '@more', text: `${more} more columns`, tone: 'muted' });
        cards.set(id, card({ id, ref: id, kind: 'list', title: l.name, sub: `List of ${l.aggregate}`, rows, w: 196 }));
        if (o.data) for (const e of events) for (const r of e.rows) { const k = r.id === '@to' ? 'state' : r.id; if (cols.some(x => x.name === k)) wire([e.id, `r:${r.id}`], [id, `r:${k}`], r.right!); }
        else for (const e of events) wire([e.id, 'out'], [id, 'in'], 'list');
        for (const s of g.screensOf(l.name, c.name)) { if (!cards.has(s)) cards.set(s, card({ id: s, ref: s, kind: 'screen', title: g.items.get(s)!.labels['en'] ?? g.items.get(s)!.name, sub: 'Screen', rows: [], w: 168, h: 50, shape: 'chip' })); wire([id, 'out'], [s, 'in'], 'list'); }
    }
    if (left) { cards.set('more', card({ id: 'more', kind: 'more', title: `${left} more steps follow`, rows: [], w: 190, h: 50, shape: 'chip' })); if (leftAt) wire([leftAt, 'out'], ['more', 'in'], 'react', { exec: true, dashed: true }); }
    const all = [...cards.values()];
    place(all, wires.filter(w => w.exec || w.type === 'list' || w.to[0].startsWith('list:')), 88, 30);
    return { cards: all, wires, frames: [], legend: [['exec', 'what happens next'], ['react', 'follows by itself'], ...(o.data ? valueLegend.filter(([t]) => wires.some(w => w.type === t)) : [])] };
}

// ---- one value's way ----
export function tracePicture(g: Graph, id: string): Picture {
    const ids = new Set([id]);
    const walk = (dir: 'from' | 'to') => { let front = [id]; for (let n = 0; front.length && n < 12; n++) { const nx: string[] = []; for (const f of g.flows) if (front.includes(f[dir])) { const o = f[dir === 'from' ? 'to' : 'from']; if (!ids.has(o) && ids.size < 60) { ids.add(o); nx.push(o); } } front = nx; } };
    walk('from'); walk('to');
    const cards: Card[] = [], wires: Wire[] = [], roles = new Map<string, Card>();
    for (const i of ids) {
        const k = i.slice(0, i.indexOf(':')) as Kind, p = i.slice(i.indexOf(':') + 1).split('.'), f = p.pop()!, t = g.typeAt(i), owner = p.join('.');
        const ref = k === 'in' ? 'cmd:' + owner : k === 'ef' ? 'evt:' + owner : k === 'field' ? 'agg:' + owner : g.lists.has('list:' + owner) ? 'list:' + owner : 'view:' + owner;
        const kind = k === 'in' ? g.items.get(ref)?.kind ?? 'cmd' : k === 'ef' ? 'evt' : k === 'field' ? 'agg' : ref.startsWith('list') ? 'list' : 'view';
        const say = k === 'in' ? (kind === 'react' ? 'handed to' : 'entered in') : k === 'ef' ? 'recorded in' : k === 'field' ? 'kept in' : 'shown in';
        cards.push(card({ id: i, ref, kind, title: f, sub: `${say} ${p.at(-1)}`, rows: [], w: 212, h: 54, shape: 'chip', data: { pii: t.pii, picked: i === id } }));
        if (kind === 'list' || kind === 'view') for (const r of g.readers(ref)) {
            if (!roles.has(r.role)) roles.set(r.role, card({ id: r.role, ref: r.role, kind: 'role', title: g.items.get(r.role)!.name, sub: 'can read it', rows: [], w: 178, h: 54, shape: 'chip' }));
            wires.push({ id: `${i}>${r.role}`, from: [i, 'out'], to: [r.role, 'in'], type: 'reads', ...(r.when ? { dashed: true, label: 'own only', about: r.when } : {}) });
        }
    }
    for (const f of g.flows) if (ids.has(f.from) && ids.has(f.to)) wires.push({ id: `${f.from}>${f.to}`, from: [f.from, 'out'], to: [f.to, 'in'], type: valueType(g.typeAt(f.from).type), ...(f.via ? { label: f.via.length > 34 ? 'computed' : f.via, about: f.via } : {}) });
    const all = [...cards, ...roles.values()];
    place(all, wires, 118, 20);
    const last = Math.max(...all.map(c => c.x)); for (const r of roles.values()) r.x = last;
    return { cards: all, wires, frames: [], legend: [] };
}

// ---- a lifecycle ----
/** Whether a guard can hold in a state: only what it says of the state itself is judged, the rest may hold. */
function allows(e: ExprIR, state: string): boolean {
    if (e.kind === 'stateIn') return e.states.includes(state);
    if (e.kind !== 'binary') return true;
    if (e.op === 'and') return allows(e.left, state) && allows(e.right, state);
    if (e.op === 'or') return allows(e.left, state) || allows(e.right, state);
    if ((e.op === '==' || e.op === '!=') && e.left.kind === 'path' && e.left.head === 'state' && !e.left.segments.length && e.right.kind === 'path' && !e.right.segments.length) return (e.right.head === state) === (e.op === '==');
    return true;
}
export function lifePicture(g: Graph, id: string, covered: boolean): Picture {
    const { c, a } = g.aggregates.get(id)!, cards: Card[] = [], wires: Wire[] = [], moves = g.moves(id), hits = g.p.coverage.hits;
    cards.push(card({ id: '@start', kind: 'start', title: '', rows: [], w: 22, h: 22, shape: 'dot' }));
    const moving = new Set(moves.map(m => m.command));
    const stay = [...g.commands].filter(([k, m]) => m.a === a && !moving.has(k));
    for (const s of a.states) {
        const frozen = a.frozen?.states.includes(s.name);
        const here = stay.filter(([, m]) => (!frozen || m.x.unfreezes) && m.x.guards.every(q => !q.condition || allows(q.condition, s.name)) && (!m.x.transitions || m.x.transitions.from.includes(s.name)));
        const rows: Row[] = here.slice(0, 7).map(([k, m]) => ({ id: k, text: m.x.name, ref: k, tone: 'muted' }));
        if (here.length > 7) rows.push({ id: '+', text: `and ${here.length - 7} more`, tone: 'muted' });
        cards.push(card({ id: s.name, kind: 'state', title: s.name, sub: frozen ? 'nothing changes it any more' : rows.length ? 'what can happen here' : s.labels['en'] && s.labels['en'] !== s.name ? s.labels['en'] : 'State', rows, w: 186, shape: 'state' }));
    }
    const seen = new Map<string, Card>();
    for (const m of moves) {
        const x = g.commands.get(m.command)!.x, k = `${m.command}>${m.to}`;
        if (!seen.has(k)) {
            const froms = m.from.length ? m.from : [''], took = (f: string) => hits[`move:${c.name}.${a.name}.${f}>${m.to}:${x.name}`] ?? 0;
            const n = froms.reduce((q, f) => q + took(f), 0), never = n ? froms.filter(f => !took(f)) : [];
            const r = g.runners(m.command).map(q => g.items.get(q.role)!.name);
            const by = x.reactsTo ? (x.reactsTo.due ? 'by itself, on a timer' : `by itself, after ${x.reactsTo.event}`) : x.schedule ? `schedule ${x.schedule.cron}` : r.length > 2 ? `${r.length} roles` : r.join(', ') || 'no role may';
            const k2 = card({ id: k, ref: m.command, kind: g.items.get(m.command)!.kind, title: x.name, sub: by, rows: [], w: Math.max(150, Math.min(216, x.name.length * 8.4 + 34)), h: 50, shape: 'chip', data: covered ? { hits: n, never } : {} });
            seen.set(k, k2); cards.push(k2);
            wires.push({ id: k + '>', from: [k, 'out'], to: [m.to, 'in'], type: x.reactsTo ? 'react' : 'cmd', exec: true, dashed: !!x.reactsTo?.due });
        }
        for (const f of m.from.length ? m.from : ['@start']) if (!wires.some(w => w.id === `${f}>${k}`)) wires.push({ id: `${f}>${k}`, from: [f, 'out'], to: [k, 'in'], type: x.reactsTo ? 'react' : 'cmd', exec: true, dashed: !!x.reactsTo?.due });
    }
    if (!moves.some(m => !m.from.length)) { const i = a.states.find(s => s.initial); if (i) wires.push({ id: '@s', from: ['@start', 'out'], to: [i.name, 'in'], type: 'cmd', exec: true }); }
    place(cards, wires, 46, 26);
    return { cards, wires, frames: [], legend: [['cmd', 'someone does it'], ['react', 'happens by itself']] };
}
