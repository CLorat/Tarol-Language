<script lang="ts">
    import type { Graph } from '../model';
    import { smells } from '../words';
    let { g, go, open }: { g: Graph; go: (id: string) => void; open: (v: string, id?: string) => void } = $props();
    const s = $derived(smells(g)), groups = $derived([...new Set(s.map(x => x.group))]);
    const n = $derived({ agg: g.aggregates.size, cmd: [...g.items.values()].filter(i => i.kind === 'cmd').length, react: [...g.items.values()].filter(i => i.kind === 'react').length, evt: g.events.size, list: g.lists.size + g.views.size, screen: [...g.items.values()].filter(i => i.kind === 'screen').length });
    const words: [keyof typeof n, string, string][] = [['agg', 'aggregates', 'things with a life of their own'], ['cmd', 'commands', 'what people can do'], ['evt', 'events', 'what is recorded'], ['react', 'reactions', 'what follows by itself'], ['list', 'lists and views', 'what people see'], ['screen', 'screens', 'where they see it']];
    const guards = $derived.by(() => { const all = [...g.commands].flatMap(([k, m]) => m.x.guards.map(q => `guard:${k.slice(4)}.${q.name}`)); return { all: all.length, held: all.filter(k => g.p.coverage.hits[k + ':held']).length, refused: all.filter(k => g.p.coverage.hits[k + ':refused']).length }; });
    const evs = $derived([...g.events.keys()].filter(k => g.p.coverage.hits[k]).length);
    const cov = $derived(g.p.coverage), lines = $derived(g.p.files.reduce((x, f) => x + f.text.split('\n').length, 0)), cs = $derived(Object.values(g.p.csharp).reduce((x, f) => x + f.split('\n').length, 0));
    const doc = $derived(g.p.model.contexts.flatMap(c => c.docs).join(' ')), terms = $derived(g.p.model.contexts.flatMap(c => c.terms));
</script>
<div class="overview">
    <h1>{g.p.title}</h1><p class="lead">{doc || `${g.p.model.contexts.length} contexts: ${g.p.model.contexts.map(c => c.name).join(', ')}.`}</p>
    <p class="size"><b>{lines.toLocaleString('en')}</b> lines of model in {g.p.files.length} files{#if cs}{' '}become <b>{cs.toLocaleString('en')}</b> lines of C#{/if}.</p>
    <div class="kinds">{#each words as [k, l, w] (k)}<button class={k} onclick={() => { open(k === 'evt' || k === 'react' || k === 'cmd' ? 'flow' : k === 'agg' ? 'map' : 'access'); }}><b>{n[k]}</b><span>{l}</span><small>{w}</small></button>{/each}</div>
    <div class="two">
        <section><h2>What its own tests reach</h2>{#if cov.total}
            {#each [['Tests that run here', cov.pass, cov.total], ['Events that happen in a test', evs, g.events.size], ['Guards that let someone through', guards.held, guards.all], ['Guards that refuse someone', guards.refused, guards.all]] as const as [l, a, b] (l)}<div class="bar"><span>{l}</span><b>{a} of {b}</b><i><u style="width:{b ? (a / b) * 100 : 0}%"></u></i></div>{/each}
            {#if cov.code}<p class="note">{cov.code} tests need rules written in C#, which this page can’t run.</p>{/if}<button class="cta" onclick={() => { open('play'); }}>Play the tests</button>{:else}<p>This model has no tests.</p>{/if}
            {#if terms.length}<h2>Its words</h2><dl>{#each terms as t (t.name)}<dt>{t.name}</dt><dd>{t.text}</dd>{/each}</dl>{/if}</section>
        <section><h2>What stands out</h2>{#each groups as x (x)}{@const own = s.filter(y => y.group === x)}<details open={own.length < 12 || x === groups[0]}><summary>{x} <b>{own.length}</b></summary><ul>{#each own.slice(0, 12) as y (y.id + y.text)}<li><button onclick={() => { go(y.id); }}><i class="dot {g.items.get(y.id)?.kind}"></i>{g.items.get(y.id)?.name}</button> <span>{y.text}</span></li>{/each}{#if own.length > 12}<li><span>and {own.length - 12} more</span></li>{/if}</ul></details>{/each}</section>
    </div>
</div>
