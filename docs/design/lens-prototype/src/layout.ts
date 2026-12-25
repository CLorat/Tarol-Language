// A layered layout, left to right: cycles broken, longest path from the sources, crossings reduced by barycentres, then
// each node pulled level with what it connects to. Small and deterministic; the wires are routed by Atlas's router.
export interface Box { id: string; w: number; h: number; layer?: number }
export interface Link { a: string; b: string; ay?: number; by?: number }
export function layered(boxes: Box[], links: Link[], gapX = 90, gapY = 26): Map<string, { x: number; y: number }> {
    const ids = new Map(boxes.map((b, i) => [b.id, i]));
    const E = links.filter(l => l.a !== l.b && ids.has(l.a) && ids.has(l.b));
    const next = new Map<string, Link[]>(boxes.map(b => [b.id, []]));
    E.forEach(l => next.get(l.a)!.push(l));
    // break cycles: a link back to a node on the current path doesn't count
    const state = new Map<string, 1 | 2>(), back = new Set<Link>();
    const visit = (id: string) => { state.set(id, 1); for (const l of next.get(id)!) { const s = state.get(l.b); if (s === 1) back.add(l); else if (!s) visit(l.b); } state.set(id, 2); };
    const indeg = new Map(boxes.map(b => [b.id, 0])); E.forEach(l => indeg.set(l.b, indeg.get(l.b)! + 1));
    [...boxes].sort((p, q) => indeg.get(p.id)! - indeg.get(q.id)! || ids.get(p.id)! - ids.get(q.id)!).forEach(b => { if (!state.has(b.id)) visit(b.id); });
    const D = E.filter(l => !back.has(l));
    const layer = new Map(boxes.map(b => [b.id, b.layer ?? 0]));
    for (let i = 0, moved = true; moved && i < boxes.length + 2; i++) { moved = false; for (const l of D) if (layer.get(l.b)! < layer.get(l.a)! + 1) { layer.set(l.b, layer.get(l.a)! + 1); moved = true; } }
    // a source sits right before what it leads to
    const inD = new Set(D.map(l => l.b));
    for (const b of boxes) if (!inD.has(b.id) && b.layer === undefined) { const to = D.filter(l => l.a === b.id).map(l => layer.get(l.b)!); if (to.length) layer.set(b.id, Math.min(...to) - 1); }
    const cols: Box[][] = []; for (const b of boxes) (cols[layer.get(b.id)!] ??= []).push(b);
    const L = cols.filter(Boolean), box = new Map(boxes.map(b => [b.id, b])), y = new Map<string, number>();
    L.forEach(c => { let at = 0; for (const b of c) { y.set(b.id, at); at += b.h + gapY; } });
    const near = new Map<string, { o: string; mine: number; its: number }[]>(boxes.map(b => [b.id, []]));
    for (const l of E) { const a = box.get(l.a)!, b = box.get(l.b)!; near.get(l.a)!.push({ o: l.b, mine: l.ay ?? a.h / 2, its: l.by ?? b.h / 2 }); near.get(l.b)!.push({ o: l.a, mine: l.by ?? b.h / 2, its: l.ay ?? a.h / 2 }); }
    for (let pass = 0; pass < 24; pass++) for (const c of pass % 2 ? [...L].reverse() : L) {
        const want = new Map(c.map(b => { const n = near.get(b.id)!; return [b.id, n.length ? n.reduce((s, e) => s + y.get(e.o)! + e.its - e.mine, 0) / n.length : y.get(b.id)!]; }));
        if (pass < 18) c.sort((p, q) => want.get(p.id)! + p.h / 2 - want.get(q.id)! - q.h / 2 || ids.get(p.id)! - ids.get(q.id)!);
        // as near to what is wanted as the order and the gaps allow: blocks that push each other share their offset
        const blocks: { from: number; to: number; sum: number; n: number; h: number }[] = [];
        c.forEach((b, i) => {
            blocks.push({ from: i, to: i, sum: want.get(b.id)!, n: 1, h: b.h + gapY });
            while (blocks.length > 1) {
                const q = blocks.at(-1)!, p = blocks.at(-2)!;
                if (p.sum / p.n + p.h <= q.sum / q.n) break;
                p.sum += q.sum - q.n * p.h; p.n += q.n; p.h += q.h; p.to = q.to; blocks.pop();
            }
        });
        for (const k of blocks) { let at = k.sum / k.n; for (let i = k.from; i <= k.to; i++) { y.set(c[i]!.id, at); at += c[i]!.h + gapY; } }
    }
    const pos = new Map<string, { x: number; y: number }>(); let x = 0;
    for (const c of L) { const w = Math.max(...c.map(b => b.w)); for (const b of c) pos.set(b.id, { x, y: Math.round(y.get(b.id)!) }); x += w + gapX; }
    const top = Math.min(...[...pos.values()].map(p => p.y)); for (const p of pos.values()) p.y -= top;
    return pos;
}
