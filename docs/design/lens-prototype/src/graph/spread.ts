// Room for the bundles (D-114): a view lays its nodes out without knowing how many edges will share each gap; here the
// edges are routed once, every gap whose tracks lack room is widened by what it lacks, and everything beyond it moves
// along, frames growing where they span it. Like the space a motorway takes: the more lanes, the wider the gap. Pure.
import { pinPoint, type Rect, type Scene } from './scene';
import { METRO, routeAll, type Room, type Style, type Wire } from './route';

/** The scene's edges as wires from pin to pin. */
export function wiresOf(scene: Scene): { wires: Wire[]; edges: Scene['edges'][number][] } {
    const byId = new Map(scene.nodes.map((n) => [n.id, n]));
    const wires: Wire[] = [];
    const edges: Scene['edges'][number][] = [];
    for (const e of scene.edges) {
        const a = byId.get(e.from[0]),
            b = byId.get(e.to[0]);
        const pa = a?.pins.find((p) => p.id === e.from[1]),
            pb = b?.pins.find((p) => p.id === e.to[1]);
        if (!a || !b || !pa || !pb) continue;
        wires.push({
            id: e.id,
            a: pinPoint(a, pa),
            sa: pa.side,
            b: pinPoint(b, pb),
            sb: pb.side,
            ...(e.route ? { route: e.route } : {}),
            below: Math.max(a.y + a.h, b.y + b.h) + 14,
            ...(e.labelAt === undefined ? {} : { at: e.labelAt }),
        });
        edges.push(e);
    }
    return { wires, edges };
}

/** What edges route around: the nodes and the frames that aren't bands across the whole width. */
export function obstaclesOf(scene: Scene): Rect[] {
    return [
        ...scene.nodes.map((n): Rect => [n.x, n.y, n.x + n.w, n.y + n.h]),
        ...scene.groups.filter((g) => g.band !== true).map((g): Rect => [g.x, g.y, g.x + g.w, g.y + g.h]),
    ];
}

/**
 * Pins that may change places (`freePins`, D-116) take the places along their side in the order of where their edges go:
 * the mean of the other ends, across the side. Lines leaving a card then fan out the way they go instead of crossing each
 * other just below it. Only pins with edges change places, among the places they had; one without keeps its own.
 */
export function orderPins(scene: Scene): Scene {
    const centre = new Map(scene.nodes.map((n) => [n.id, [n.x + n.w / 2, n.y + n.h / 2] as const]));
    const ends = new Map<string, (readonly [number, number])[]>(); // `${node}|${pin}` → the other ends
    for (const e of scene.edges) {
        const a = centre.get(e.from[0]),
            b = centre.get(e.to[0]);
        if (!a || !b) continue;
        const ka = `${e.from[0]}|${e.from[1]}`,
            kb = `${e.to[0]}|${e.to[1]}`;
        ends.set(ka, [...(ends.get(ka) ?? []), b]);
        ends.set(kb, [...(ends.get(kb) ?? []), a]);
    }
    return {
        ...scene,
        nodes: scene.nodes.map((n) => {
            if (n.freePins !== true) return n;
            const pins = [...n.pins];
            for (const side of ['top', 'bottom', 'left', 'right'] as const) {
                // only pins with edges change places, among the places they had
                const here = pins.filter((p) => p.side === side && ends.has(`${n.id}|${p.id}`));
                if (here.length < 2) continue;
                const across = side === 'top' || side === 'bottom' ? 0 : 1;
                const towards = (p: (typeof here)[number]): number => {
                    const list = ends.get(`${n.id}|${p.id}`) ?? [];
                    return list.reduce((s, q) => s + q[across], 0) / Math.max(1, list.length);
                };
                const places = here.map((p) => p.at).sort((p, q) => p - q);
                const sorted = [...here].sort((p, q) => towards(p) - towards(q) || p.at - q.at);
                sorted.forEach((p, i) => {
                    pins[pins.indexOf(p)] = { ...p, at: places[i] ?? p.at };
                });
            }
            return { ...n, pins };
        }),
    };
}

/** Gaps close to each other are one gap: the most any of them lacks. */
function merge(room: readonly Room[], axis: Room['axis']): Room[] {
    const sorted = room.filter((r) => r.axis === axis).sort((p, q) => p.at - q.at);
    const out: Room[] = [];
    for (const r of sorted) {
        const last = out.at(-1);
        if (last && r.at - last.at < 24) out[out.length - 1] = { ...last, extra: Math.max(last.extra, r.extra) };
        else out.push(r);
    }
    return out;
}

/** A coordinate after the gaps before it were widened. */
const stretch =
    (cuts: readonly Room[]) =>
    (v: number): number =>
        v + cuts.reduce((s, c) => s + (c.at < v ? c.extra : 0), 0);

/**
 * The scene with every gap widened by the room its tracks lack, routed again until nothing lacks room (at most `passes`
 * times: a wider gap can let a corridor open elsewhere). Positions only grow apart, so nothing comes to overlap.
 */
export function spread(scene: Scene, style: Style = METRO, passes = 3): Scene {
    let current = orderPins(scene);
    for (let i = 0; i < passes; i++) {
        const room: Room[] = [];
        routeAll(wiresOf(current).wires, obstaclesOf(current), style, room);
        const ys = merge(room, 'y'),
            xs = merge(room, 'x');
        if (ys.length === 0 && xs.length === 0) break;
        const fy = stretch(ys),
            fx = stretch(xs);
        current = {
            ...current,
            nodes: current.nodes.map((n) => ({ ...n, x: fx(n.x), y: fy(n.y) })),
            groups: current.groups.map((g) => {
                const x = fx(g.x),
                    y = fy(g.y);
                return { ...g, x, y, w: fx(g.x + g.w) - x, h: fy(g.y + g.h) - y };
            }),
        };
    }
    return current;
}
