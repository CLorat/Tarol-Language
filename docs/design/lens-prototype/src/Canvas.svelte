<!-- A picture one can move around in: pan, zoom, fit, a minimap; a picked card lights up what it leads to and comes from. Wires run on Atlas's router. -->
<script lang="ts">
    import { untrack, type Snippet } from 'svelte';
    import { routeAll, type Wire as RWire } from './graph/route';
    import { pinY, type Card, type Picture } from './scenes';
    let { picture, picked = null, onpick, node, dim, still = false, readable = 0.62, chain = true, home = null }: { picture: Picture; picked?: string | null; onpick?: (c: Card | null) => void; node: Snippet<[Card, boolean]>; dim?: (c: Card) => boolean; still?: boolean; readable?: number; chain?: boolean; home?: string | null } = $props();
    let el: HTMLDivElement | undefined = $state(), tx = $state(0), ty = $state(0), k = $state(1), vw = $state(900), vh = $state(600), glide = $state(false);
    let hover: string | null = $state(null);
    const by = $derived(new Map(picture.cards.map(c => [c.id, c])));
    const box = $derived.by(() => { const r = [...picture.cards, ...picture.frames]; return r.length ? [Math.min(...r.map(c => c.x)), Math.min(...r.map(c => c.y)), Math.max(...r.map(c => c.x + c.w)), Math.max(...r.map(c => c.y + c.h))] as const : [0, 0, 1, 1] as const; });
    const routed = $derived.by(() => {
        const wires: RWire[] = [];
        for (const w of picture.wires) {
            const a = by.get(w.from[0]), b = by.get(w.to[0]); if (!a || !b) continue;
            wires.push({ id: w.id, a: [a.x + a.w, a.y + pinY(a, w.from[1])], sa: 'right', b: [b.x, b.y + pinY(b, w.to[1])], sb: 'left' });
        }
        const curve = picture.wires.length > 260;
        return routeAll(wires, picture.cards.map(c => [c.x, c.y, c.x + c.w, c.y + c.h] as const), { bends: curve ? 'curve' : 'round', fan: 0 });
    });
    const lit = $derived.by(() => {
        const at = picked && by.has(picked) ? picked : hover; if (!at) return null;
        const cards = new Set([at]), wires = new Set<string>();
        for (const fwd of [true, false]) { let front = [at]; for (let n = 0; front.length && (chain || n < 1); n++) { const nx: string[] = []; for (const w of picture.wires) if (front.includes(w[fwd ? 'from' : 'to'][0])) { wires.add(w.id); const o = w[fwd ? 'to' : 'from'][0]; if (!cards.has(o)) { cards.add(o); nx.push(o); } } front = nx; } }
        return { cards, wires };
    });
    const strong = $derived(picked !== null && by.has(picked));
    export function fit(min = 0) {
        if (!el) return; vw = el.clientWidth; vh = el.clientHeight;
        const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0, pad = 36;
        const whole = Math.min((vw - 2 * pad) / w, (vh - 2 * pad) / h, 1.15); k = Math.max(whole, min);
        tx = w * k + 2 * pad <= vw ? (vw - w * k) / 2 - x0 * k : pad - x0 * k; ty = h * k + 2 * pad <= vh ? (vh - h * k) / 2 - y0 * k : pad - y0 * k;
        // too large to read whole: open where it starts
        const at = home ? by.get(home) : undefined; if (at && k > whole) { if (h * k + 2 * pad > vh) ty = vh * 0.42 - (at.y + at.h / 2) * k; if (w * k + 2 * pad > vw) tx = Math.min(pad - x0 * k, vw * 0.3 - at.x * k); }
    }
    export function centre(id: string, z?: number) { const c = by.get(id); if (!c) return; glide = true; if (z) k = z; tx = vw / 2 - (c.x + c.w / 2) * k; ty = vh / 2 - (c.y + Math.min(c.h, 200) / 2) * k; setTimeout(() => { glide = false; }, 650); }
    export function glideTo(x: number, y: number, z: number) { glide = true; k = z; tx = vw / 2 - x * z; ty = vh / 2 - y * z; setTimeout(() => { glide = false; }, 950); }
    /** The inspector opens over what was picked: bring it back into view. */
    function inView() { const c = picked ? by.get(picked) : undefined; if (!c) return; const l = c.x * k + tx, r = (c.x + c.w) * k + tx; if (l > vw - 60 || r > vw) { glide = true; tx -= Math.min(l - 40, r - vw + 40); setTimeout(() => { glide = false; }, 950); } }
    $effect(() => { void picture; void el; untrack(() => { fit(readable); }); });
    $effect(() => { if (!el) return; const r = new ResizeObserver(() => { vw = el!.clientWidth; vh = el!.clientHeight; inView(); }); r.observe(el); return () => { r.disconnect(); }; });
    const zoom = (f: number, x = vw / 2, y = vh / 2) => { const n = Math.min(3, Math.max(0.08, k * f)); tx = x - (x - tx) * (n / k); ty = y - (y - ty) * (n / k); k = n; };
    let drag: [number, number, boolean] | null = null;
    const down = (e: PointerEvent) => { if ((e.target as Element).closest('.tools, .mini')) return; drag = [e.clientX - tx, e.clientY - ty, false]; };
    const move = (e: PointerEvent) => { if (!drag) return; const x = e.clientX - drag[0], y = e.clientY - drag[1]; if (!drag[2] && Math.hypot(x - tx, y - ty) < 4) return; if (!drag[2]) { drag[2] = true; el!.setPointerCapture(e.pointerId); } tx = x; ty = y; };
    const up = (e: PointerEvent) => { const d = drag; drag = null; if (d && !d[2] && !(e.target as Element).closest('[data-card], .tools, .mini, a, button')) onpick?.(null); };
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el!.getBoundingClientRect(); if (e.ctrlKey || e.metaKey || !e.shiftKey) zoom(Math.exp(-e.deltaY * 0.0014), e.clientX - r.left, e.clientY - r.top); };
    $effect(() => { const x = el; if (!x) return; x.addEventListener('wheel', wheel, { passive: false }); return () => { x.removeEventListener('wheel', wheel); }; });
    const keys = (e: KeyboardEvent) => { if (e.target !== el) return; const a: Record<string, () => void> = { ArrowLeft: () => { tx += 60; }, ArrowRight: () => { tx -= 60; }, ArrowUp: () => { ty += 60; }, ArrowDown: () => { ty -= 60; }, '+': () => { zoom(1.2); }, '-': () => { zoom(1 / 1.2); }, '0': () => { fit(); }, Escape: () => onpick?.(null) }; if (a[e.key]) { e.preventDefault(); a[e.key]!(); } };
    const mm = $derived.by(() => { const w = box[2] - box[0], h = box[3] - box[1], s = Math.min(170 / w, 100 / h); return { s, w: w * s, h: h * s }; });
    const pins = $derived.by(() => { const used = new Set<string>(); for (const w of picture.wires) { used.add(w.from.join('|')); used.add(w.to.join('|')); } return used; });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="canvas" class:far={k < 0.5} class:strong bind:this={el} tabindex="0" role="application" aria-label="Diagram. Drag to pan, scroll to zoom, 0 to fit." onpointerdown={down} onpointermove={move} onpointerup={up} onkeydown={keys} style="--k:{k};background-position:{tx}px {ty}px;background-size:{24 * k}px {24 * k}px">
    <div class="world" class:glide style="transform:translate({tx}px,{ty}px) scale({k})">
        {#each picture.frames as f (f.id)}<div class="frame" style="left:{f.x}px;top:{f.y}px;width:{f.w}px;height:{f.h}px"><b>{f.title}</b></div>{/each}
        <svg class="wires" aria-hidden="true">
            {#each picture.wires as w (w.id)}{@const r = routed.get(w.id)}{@const on = lit?.wires.has(w.id)}
                {#if r && (!w.quiet || on)}
                    <g class="wire {w.type}" class:exec={w.exec} class:on class:off={lit && strong && !on} class:dashed={w.dashed}>
                        <path d={r.d} />{#if on && !still}<path class="run" d={r.d} />{/if}
                    </g>
                {/if}
            {/each}
            {#each picture.wires as w (w.id)}{@const r = routed.get(w.id)}{@const on = lit?.wires.has(w.id)}
                {#if r && w.label && k > 0.4 && (!lit || !strong || on)}<g class="label {w.type}" transform="translate({r.mid[0]},{r.mid[1]})"><text text-anchor="middle" dy="-5">{w.label}</text></g>{/if}
            {/each}
        </svg>
        {#each picture.cards as c (c.id)}{@const off = (lit !== null && strong && !lit.cards.has(c.id)) || (dim?.(c) ?? false)}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="node {c.kind} {c.shape ?? 'card'}" class:off class:picked={picked === c.id} data-card={c.id} style="left:{c.x}px;top:{c.y}px;width:{c.w}px;height:{c.h}px" onclick={() => { if (!drag?.[2]) onpick?.(c); }} onpointerenter={() => { hover = c.id; }} onpointerleave={() => { hover = null; }}>
                {@render node(c, k < 0.5)}
                {#if pins.has(`${c.id}|in`)}<i class="pin exec in" style="top:{pinY(c, 'in')}px"></i>{/if}
                {#if pins.has(`${c.id}|out`)}<i class="pin exec out" style="top:{pinY(c, 'out')}px"></i>{/if}
            </div>
        {/each}
    </div>
    <div class="tools"><button onclick={() => { zoom(1 / 1.25); }} aria-label="Zoom out">−</button><button onclick={() => { zoom(1.25); }} aria-label="Zoom in">+</button><button onclick={() => { fit(); }}>Fit</button></div>
    {#if picture.cards.length > 8}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <svg class="mini" width={mm.w + 12} height={mm.h + 12} onclick={e => { const r = (e.currentTarget as Element).getBoundingClientRect(); tx = vw / 2 - ((e.clientX - r.left - 6) / mm.s + box[0]) * k; ty = vh / 2 - ((e.clientY - r.top - 6) / mm.s + box[1]) * k; }}>
            <g transform="translate(6,6)">{#each picture.cards as c (c.id)}<rect class="m {c.kind}" x={(c.x - box[0]) * mm.s} y={(c.y - box[1]) * mm.s} width={c.w * mm.s} height={Math.max(2, c.h * mm.s)} rx="1" />{/each}
            <rect class="eye" x={(-tx / k - box[0]) * mm.s} y={(-ty / k - box[1]) * mm.s} width={(vw / k) * mm.s} height={(vh / k) * mm.s} rx="2" /></g>
        </svg>
    {/if}
    {#if picture.legend.length}<div class="legend">{#each picture.legend as [t, l] (t)}<span class={t}><i></i>{l}</span>{/each}</div>{/if}
</div>
