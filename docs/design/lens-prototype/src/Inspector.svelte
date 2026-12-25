<script lang="ts">
    import Code from './Code.svelte';
    import { kindName, routeOf, type Graph } from './model';
    import { words } from './words';
    let { g, sel, go, lang, open }: { g: Graph; sel: string; go: (id: string) => void; lang: string; open: (view: string, id: string) => void } = $props();
    let tab = $state<'model' | 'cs'>('model');
    const i = $derived(g.items.get(sel)), at = $derived(g.p.at[sel]);
    const parts = (s: string) => s.split(/(\[\[.+?\]\])/).map(x => { const m = /^\[\[(.+?)\|(.+)\]\]$/.exec(x); return m ? { id: m[1]!, t: m[2]! } : { t: x }; });
    const uses = $derived([...new Map(g.p.uses.filter(u => u[4] === sel).map(u => [`${u[0]}:${u[1]}`, u])).values()].slice(0, 12));
    const ownerAt = (f: number, l: number) => Object.entries(g.p.at).filter(([id, [x, a, b]]) => x === f && a <= l && b >= l && (g.items.has(id) || id.startsWith('test:'))).sort((p, q) => (p[1][2] - p[1][1]) - (q[1][2] - q[1][1]))[0]?.[0];
    const csharp = $derived.by(() => {
        if (!i) return undefined; const cs = g.p.csharp, n = i.name, find = (s: string) => Object.keys(cs).find(k => k.startsWith(i.ctx + '/') && k.endsWith('/' + s));
        const pascal = n.split('-').map(x => x[0]!.toUpperCase() + x.slice(1)).join('');
        const f = i.kind === 'cmd' || i.kind === 'react' ? find(`${n}.Change.cs`) : i.kind === 'list' ? find(`${n}Row.Projection.cs`) : i.kind === 'view' ? find(`${n}.View.cs`) : i.kind === 'agg' ? find(`${n}.Aggregate.cs`) : i.kind === 'find' ? find(`${pascal}.Finding.cs`) : i.kind === 'evt' ? find(`${g.items.get(i.of!)!.name}.Events.cs`) : undefined;
        if (!f) return undefined;
        let text = cs[f]!.replace(/^\/\/ Generated.*\n/, '');
        if (i.kind === 'evt') { const l = text.split('\n'), s = l.findIndex(x => x.includes(`record ${n}(`)); let e = s; while (e < l.length - 1 && l[e + 1] !== '' && l[e + 1] !== '}') e++; if (s >= 0) text = l.slice(s, e + 1).map(x => x.replace(/^ {4}/, '')).join('\n'); }
        return { path: f, text: text.trim() };
    });
    const route = $derived.by(() => { const c = g.commands.get(sel); if (c) return c.x.internal || c.x.reactsTo && !c.x.route ? undefined : routeOf.command(c.c, c.x); const l = g.lists.get(sel); if (l) return routeOf.list(l.c, l.l); const v = g.views.get(sel); return v ? routeOf.view(v.c, v.v) : undefined; });
</script>
{#if i}
<aside class="inspector">
    <header><span class="dot {i.kind}"></span><span>{kindName[i.kind]}</span><h2>{i.name}</h2>{#if i.labels[lang] && i.labels[lang] !== i.name}<p class="lab">{i.labels[lang]}</p>{/if}</header>
    <nav>{#if i.kind === 'cmd' || i.kind === 'react' || i.kind === 'evt' || i.kind === 'agg'}<button onclick={() => { open('flow', sel); }}>Show flow</button>{/if}{#if i.kind === 'agg'}<button onclick={() => { open('life', sel); }}>Lifecycle</button>{/if}<button onclick={() => { open('code', sel); }}>Open code</button></nav>
    {#if i.docs.length}<p class="docs">{i.docs.join(' ')}</p>{/if}
    <section><h3>In plain words</h3><ul class="words">{#each words(g, sel, lang) as s (s)}<li>{#each parts(s) as p, n (n)}{#if p.id}<button onclick={() => { go(p.id!); }}>{p.t}</button>{:else}{p.t}{/if}{/each}</li>{/each}</ul></section>
    {#if route}<p class="route"><b>{route.split(' ')[0]}</b> {route.split(' ')[1]}</p>{/if}
    {#if at}<section class="src"><h3><button class:on={tab === 'model'} onclick={() => { tab = 'model'; }}>Model</button>{#if csharp}<button class:on={tab === 'cs'} onclick={() => { tab = 'cs'; }}>Generated C#</button>{/if}<small>{tab === 'cs' && csharp ? `${csharp.text.split('\n').length} lines` : `${g.p.files[at[0]]!.path}:${at[1]}`}</small></h3>
        {#if tab === 'cs' && csharp}<pre class="code cs">{csharp.text}</pre>{:else}<Code {g} file={at[0]} from={at[1]} to={Math.min(at[2], at[1] + 45)} {go} />{/if}</section>{/if}
    {#if uses.length}<section><h3>Used in</h3><ul class="uses">{#each uses as u (u)}{@const o = ownerAt(u[0], u[1])}<li><button onclick={() => { if (o && g.items.has(o)) go(o); else open('code', sel); }}>{o ? o.slice(o.indexOf(':') + 1).split('.').slice(1).join('.') : 'file'}</button><small>{g.p.files[u[0]]!.path}:{u[1]}</small></li>{/each}</ul></section>{/if}
</aside>
{/if}
