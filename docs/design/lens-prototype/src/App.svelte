<script lang="ts">
    import { untrack } from 'svelte';
    import Canvas from './Canvas.svelte';
    import NodeCard from './NodeCard.svelte';
    import Inspector from './Inspector.svelte';
    import Code from './Code.svelte';
    import Play from './views/Play.svelte';
    import Access from './views/Access.svelte';
    import Overview from './views/Overview.svelte';
    import { Graph, kindName, reachOf, type Project } from './model';
    import { mapPicture, flowPicture, tracePicture, lifePicture, type Card } from './scenes';
    const projects = [['rentals', 'Rentals'], ['thermosphere', 'ThermoSphere'], ['workbook', 'Workbook'], ['atlas', 'Atlas']] as const;
    const views = [['overview', 'Overview'], ['map', 'Map'], ['flow', 'Flow'], ['life', 'Lifecycle'], ['trace', 'Trace'], ['play', 'Play'], ['access', 'Access'], ['changes', 'Changes'], ['code', 'Code']] as const;
    type View = typeof views[number][0];
    let key: string = $state('rentals'), g: Graph | null = $state.raw(null), view: View = $state('overview'), sel: string | null = $state(null), lang = $state('en'), side = $state(true);
    let flowOf = $state(''), lifeOf = $state(''), traceOf = $state(''), data = $state(true), reads = $state(true), checksOn = $state(true), covered = $state(false), test: string | null = $state(null), as = $state(''), rev = $state(0), file = $state(0), problem = $state('');
    const first: Record<string, Partial<{ flow: string; life: string; trace: string; test: string }>> = {
        rentals: { flow: 'cmd:Rentals.StartRental', life: 'agg:Rentals.Rental', trace: 'field:Rentals.Rental.note', test: 'Rentals.TheWorkshopLeadTakesOverAfterTwoDays' },
        workbook: { flow: 'cmd:Workbook.AnswerItem', life: 'agg:Workbook.Run', trace: 'field:Workbook.Run.performedBy' },
        atlas: { flow: 'cmd:Atlas.RecordRisk', life: 'agg:Atlas.Risk', trace: 'field:Atlas.Team.name' },
    };
    async function open(k: string, v?: View) {
        problem = ''; try { const r = await fetch(`data/${k}.json`); if (!r.ok) throw new Error(`data/${k}.json: ${r.status}`); const x = new Graph(await r.json() as Project), f = first[k] ?? x.p.start ?? {};
            const cmds = [...x.commands.keys()];
            g = null; key = k; sel = null; as = ''; rev = Math.max(0, x.p.history.findIndex(h => h.changes.length > 9)); file = 0; q = '';
            flowOf = f.flow && x.commands.has(f.flow) ? f.flow : cmds[0]!; lifeOf = f.life && x.aggregates.has(f.life) ? f.life : [...x.aggregates].find(([, a]) => a.a.states.length > 1)![0]; traceOf = f.trace ?? x.flows[0]!.to; test = f.test ?? Object.entries(x.p.coverage.results).find(([, r2]) => r2 === 'pass')?.[0] ?? null; g = x; if (v) view = v;
        } catch (e) { problem = (e as Error).message; }
    }
    const hash = () => { const [k, v] = location.hash.slice(1).split('-'); const p = projects.find(x => x[0] === k)?.[0], w = views.find(x => x[0] === v)?.[0]; if (p && p !== key || !g) void open(p ?? 'rentals', w ?? 'overview'); else if (w) view = w; };
    hash();
    $effect(() => { const h = `#${key}-${view}`; if (g && location.hash !== h) history.replaceState(null, '', h); });
    const go = (id: string) => { sel = id; };
    function show(v: string, id?: string) {
        const x = g!; if (id) sel = id; view = v as View;
        if (v === 'flow' && id) flowOf = id;
        if (v === 'life' && id) lifeOf = id;
        if (v === 'code' && id && x.p.at[id]) file = x.p.at[id]![0];
    }
    const reach = $derived(as && g ? reachOf(g, as) : null);
    const dim = (c: Card) => reach !== null && !!c.ref && g!.items.has(c.ref) && !reach.has(c.ref);
    const map = $derived(g ? mapPicture(g) : null);
    const flow = $derived(g && flowOf ? flowPicture(g, flowOf, { data, reads, checks: checksOn }) : null);
    const life = $derived(g && lifeOf ? lifePicture(g, lifeOf, covered) : null);
    const trace = $derived(g && traceOf ? tracePicture(g, traceOf) : null);
    const pick = (c: Card | null) => { sel = c?.ref ?? null; pickedCard = c?.id ?? null; };
    let pickedCard: string | null = $state(null);
    const pickedIn = (p: { cards: Card[] } | null) => p?.cards.some(c => c.id === pickedCard && (c.ref ?? null) === sel) ? pickedCard : p?.cards.find(c => c.ref === sel)?.id ?? null;
    const personal = $derived(g ? [...g.aggregates].flatMap(([k, { a }]) => a.fields.filter(f => f.pii).map(f => ({ id: `field:${k.slice(4)}.${f.name}`, t: `${a.name}.${f.name}` }))) : []);
    const fields = $derived(g ? [...g.aggregates].flatMap(([k, { a }]) => a.fields.map(f => ({ id: `field:${k.slice(4)}.${f.name}`, t: `${a.name}.${f.name}` }))) : []);
    const sinks = $derived(trace?.cards.filter(c => c.kind === 'role').length ?? 0);
    const revision = $derived(g?.p.history[rev]);
    const deltas = $derived.by(() => { const m = new Map<string, { plus: number; minus: number; tilde: number }>(); for (const c of revision?.changes ?? []) { const of = g!.items.get(c.of)?.of ?? c.of, d = m.get(of) ?? { plus: 0, minus: 0, tilde: 0 }; d[c.kind === '+' ? 'plus' : c.kind === '-' ? 'minus' : 'tilde']++; m.set(of, d); } return m; });
    const changesBy = $derived.by(() => { const m = new Map<string, NonNullable<typeof revision>['changes']>(); for (const c of revision?.changes ?? []) m.set(c.of, [...(m.get(c.of) ?? []), c]); return [...m]; });
    // the tree and the search
    let q = $state(''), openAgg: Record<string, boolean> = $state({}), found = $derived.by(() => { const n = q.trim().toLowerCase(); if (!g || n.length < 2) return []; return [...g.items.values()].filter(i => i.name.toLowerCase().includes(n) || Object.values(i.labels).some(l => l.toLowerCase().includes(n))).sort((a, b) => Number(b.name.toLowerCase().startsWith(n)) - Number(a.name.toLowerCase().startsWith(n)) || a.name.length - b.name.length).slice(0, 40); });
    const children = (id: string) => [...g!.items.values()].filter(i => i.of === id);
    const order = ['cmd', 'react', 'evt', 'list', 'view', 'find'];
    let searchBox: HTMLInputElement | undefined = $state(), narrow = $state(false);
    $effect(() => { const m = matchMedia('(max-width: 1000px)'); const f = () => { narrow = m.matches; untrack(() => { side = !m.matches; }); }; f(); m.addEventListener('change', f); return () => { m.removeEventListener('change', f); }; });
    const keys = (e: KeyboardEvent) => { if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !(e.target as Element).closest('input,select'))) { e.preventDefault(); side = true; setTimeout(() => searchBox?.focus()); } };
    let mapC: Canvas | undefined = $state(), flowC: Canvas | undefined = $state();
    $effect(() => { const w = window as unknown as Record<string, unknown>; w['lens'] = { show, go, open, get map() { return mapC; }, get flow() { return flowC; }, set: (o: Record<string, unknown>) => { if ('trace' in o) traceOf = o['trace'] as string; if ('covered' in o) covered = !!o['covered']; if ('rev' in o) rev = o['rev'] as number; if ('as' in o) as = o['as'] as string; if ('data' in o) data = !!o['data']; if ('test' in o) test = o['test'] as string; } }; });
</script>
<svelte:window onkeydown={keys} onhashchange={hash} />
<div class="app" class:side class:insp={sel !== null && view !== 'overview' || sel !== null && view === 'overview'}>
    <header class="top">
        <button class="burger" onclick={() => { side = !side; }} aria-label="Explorer"><svg width="18" height="18" viewBox="0 0 18 18"><path d="M2 4h14M2 9h9M2 14h12" /></svg></button>
        <strong class="brand">Tarol Lens</strong>
        <select aria-label="Project" value={key} onchange={e => void open(e.currentTarget.value, view)}>{#each projects as [k, t] (k)}<option value={k}>{t}</option>{/each}</select>
        <nav>{#each views as [k, t] (k)}<button class:on={view === k} aria-current={view === k ? 'page' : undefined} onclick={() => { view = k; if (k === 'code' && sel && g?.p.at[sel]) file = g.p.at[sel]![0]; }}>{t}</button>{/each}</nav>
        {#if g}<label class="as">See as <select bind:value={as}><option value="">everyone</option>{#each [...g.items.values()].filter(i => i.kind === 'role') as r (r.id)}<option value={r.id}>{r.name}{g.p.model.contexts.length > 1 ? ` (${r.ctx})` : ''}</option>{/each}</select></label>
        <select class="lang" aria-label="Language" bind:value={lang}><option value="en">EN</option><option value="de">DE</option></select>{/if}
    </header>
    {#if g && side}<div class="tree"><input id="find" type="search" placeholder="Find (Ctrl K)" bind:value={q} bind:this={searchBox} />
        {#if q.trim().length > 1}<ul>{#each found as i (i.id)}<li><button class:sel={sel === i.id} class:off={reach && !reach.has(i.id)} onclick={() => { go(i.id); if (narrow) side = false; }}><i class="dot {i.kind}"></i>{i.name}<small>{kindName[i.kind]}</small></button></li>{:else}<li class="none">Nothing with this name.</li>{/each}</ul>
        {:else}{#each g.p.model.contexts as c (c.name)}<h2>{c.name}</h2><ul>{#each c.aggregates as a (a.name)}{@const id = `agg:${c.name}.${a.name}`}<li><button class="fold" aria-label="Show parts of {a.name}" aria-expanded={!!openAgg[id]} onclick={() => { openAgg[id] = !openAgg[id]; }}>{openAgg[id] ? '▾' : '▸'}</button><button class:sel={sel === id} class:off={reach && !reach.has(id)} onclick={() => { go(id); openAgg[id] = true; }}><i class="dot agg"></i>{a.name}</button>
            {#if openAgg[id]}<ul>{#each children(id).sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind)) as i (i.id)}<li><button class:sel={sel === i.id} class:off={reach && !reach.has(i.id)} onclick={() => { go(i.id); }}><i class="dot {i.kind}"></i>{i.name}</button></li>{/each}</ul>{/if}</li>{/each}
            {#each [...g.items.values()].filter(i => i.ctx === c.name && ['role', 'screen', 'rule', 'op'].includes(i.kind)) as i (i.id)}<li><span class="fold"></span><button class:sel={sel === i.id} onclick={() => { go(i.id); }}><i class="dot {i.kind}"></i>{i.kind === 'screen' ? i.labels[lang] ?? i.name : i.name}</button></li>{/each}</ul>{/each}{/if}</div>{/if}
    <main>
        {#if problem}<p class="fails">{problem}</p>{/if}
        {#if g}{#key g}
        {#if view === 'overview'}<Overview {g} {go} open={show} />
        {:else if view === 'map' && map}<Canvas bind:this={mapC} picture={map} picked={pickedIn(map)} onpick={pick} {dim} readable={0.2} chain={false}>{#snippet node(c, far)}<NodeCard {c} {far} />{/snippet}</Canvas>
        {:else if view === 'flow' && flow}<div class="opts"><label>Starts with <select bind:value={flowOf}>{#if !g.commands.has(flowOf)}<option value={flowOf}>{g.items.get(flowOf)?.name}</option>{/if}{#each g.p.model.contexts as c (c.name)}<optgroup label={c.name}>{#each c.commands.filter(x => !x.internal) as x (x.name)}<option value="cmd:{c.name}.{x.name}">{x.name}</option>{/each}</optgroup>{/each}</select></label><label><input type="checkbox" bind:checked={data} />Data</label><label><input type="checkbox" bind:checked={checksOn} />Rules</label><label><input type="checkbox" bind:checked={reads} />What people see</label></div>
            <Canvas bind:this={flowC} picture={flow} picked={pickedIn(flow)} onpick={pick} {dim} readable={0.8} home={flowOf}>{#snippet node(c, far)}<NodeCard {c} {far} />{/snippet}</Canvas>
        {:else if view === 'life' && life}<div class="opts"><label>Life of a <select bind:value={lifeOf}>{#each [...g.aggregates].filter(([, a]) => a.a.states.length > 1) as [k, a] (k)}<option value={k}>{a.a.name}</option>{/each}</select></label><label><input type="checkbox" bind:checked={covered} />What the tests reach</label></div>
            <Canvas picture={life} picked={pickedIn(life)} onpick={pick} {dim} readable={0.6} chain={false}>{#snippet node(c, far)}<NodeCard {c} {far} />{/snippet}</Canvas>
        {:else if view === 'trace' && trace}<div class="opts"><label>Follow <select bind:value={traceOf}>{#each fields as f (f.id)}<option value={f.id}>{f.t}</option>{/each}</select></label>{#if personal.length}<span class="quick">Personal data: {#each personal.slice(0, 5) as f (f.id)}<button class:on={traceOf === f.id} onclick={() => { traceOf = f.id; }}>{f.t}</button>{/each}</span>{/if}<span class="says">{sinks ? `${sinks} role${sinks > 1 ? 's' : ''} can read it in the end` : 'No list or view shows it'}</span></div>
            <Canvas picture={trace} picked={pickedCard && trace.cards.some(c => c.id === pickedCard) ? pickedCard : traceOf} onpick={pick} {dim} readable={0.6}>{#snippet node(c, far)}<NodeCard {c} {far} />{/snippet}</Canvas>
        {:else if view === 'play'}<Play {g} {go} bind:test />
        {:else if view === 'access'}<Access {g} {go} {sel} />
        {:else if view === 'changes'}{#if revision && map}<div class="changes"><ol class="revs">{#each g.p.history as h, i (h.rev)}<li><button class:on={rev === i} onclick={() => { rev = i; }}><b>{h.subject}</b><small>{h.date} · {h.rev}</small><span class="delta">{#each [['+', 'p', '+'], ['~', 't', '~'], ['-', 'm', '−']] as [k, c, t] (k)}{@const n = h.changes.filter(x => x.kind === k).length}{#if n}<i class={c}>{t}{n}</i>{/if}{/each}</span></button></li>{/each}</ol>
                <div class="onmap"><Canvas picture={map} picked={null} onpick={pick} dim={c => !deltas.has(c.id)} readable={0.2}>{#snippet node(c, far)}<NodeCard {c} {far} badge={deltas.get(c.id)} />{/snippet}</Canvas>
                <div class="what">{#each changesBy as [of, l] (of)}<section><h3><button onclick={() => { if (g!.items.has(of)) go(of); }}><i class="dot {g.items.get(of)?.kind ?? of.split(':')[0]}"></i>{of.slice(of.indexOf(':') + 1).split('.').slice(1).join('.')}</button><small>{kindName[of.split(':')[0]!]}</small></h3><ul>{#each l as c (c.what)}<li class={c.kind === '+' ? 'p' : c.kind === '-' ? 'm' : 't'}><i>{c.kind === '-' ? '−' : c.kind}</i><span><b>{c.what}</b>{#if c.from}<s>{c.from}</s>{/if}{#if c.to}<u>{c.to}</u>{/if}</span></li>{/each}</ul></section>{/each}</div></div></div>{:else}<p class="empty">No earlier version of this model can be read by today’s language, so there is nothing to compare.</p>{/if}
        {:else if view === 'code'}<div class="codeview"><nav class="files">{#each g.p.files as f, i (f.path)}<button class:on={file === i} onclick={() => { file = i; sel = null; }}>{f.path}</button>{/each}</nav><Code {g} {file} {sel} lens go={id => { go(id); if (g!.p.at[id]) file = g!.p.at[id]![0]; }} /></div>{/if}
        {/key}{:else if !problem}<p class="empty">Reading the model…</p>{/if}
    </main>
    {#if g && sel && g.items.has(sel)}<div class="right"><button class="x" onclick={() => { sel = null; }} aria-label="Close details">✕</button><Inspector {g} {sel} {go} {lang} open={show} /></div>{/if}
</div>
