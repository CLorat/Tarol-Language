<!-- A .tarol file or a part of it, read only: coloured, with every name a link and, beside each declaration, what it does in the picture. -->
<script lang="ts">
    import { tick } from 'svelte';
    import { kindName, type Graph } from './model';
    let { g, file, from = 1, to = Infinity, sel = null, go, lens = false }: { g: Graph; file: number; from?: number; to?: number; sel?: string | null; go: (id: string) => void; lens?: boolean } = $props();
    let el: HTMLElement | undefined = $state();
    const KW = /^(context|aggregate|event|command|list|view|role|screen|rule|finding|task|operation|test|record|value|enum|error|derived|unique|invariant|frozen|states|initial|entity|creates|on|in|of|orStart|key|internal|unfreezes|transitions|guard|raises|emits|when|else|if|then|let|skip|from|reactsTo|after|for|each|where|schedule|zone|reads|at|optional|columns|filter|sort|descending|default|shows|title|actions|navigation|route|related|by|can|execute|read|work|claim|given|later|and|or|not|state|apply|add|update|remove|upcast|version|published|implemented|code|retention|searchable|about|names|count|collect|max|min|within|as|picker|forCaller|outcome|joins|assignee|deputy|candidates|label|tenancy|perTenant|seed|term|icon|group|tab|figures|restricted|implements|loads|does|extern|partial|example|numbered|released|ignoring|case|true|false|null)$/;
    const uses = $derived.by(() => { const m = new Map<number, [number, number, string][]>(); for (const [f, l, a, b, id] of g.p.uses) if (f === file) m.set(l, [...(m.get(l) ?? []), [a, b, id]]); return m; });
    const decl = $derived.by(() => { const m = new Map<number, string>(); for (const [id, [f, l]] of Object.entries(g.p.at)) if (f === file && !m.has(l) && g.items.has(id)) m.set(l, id); return m; });
    const count = $derived.by(() => { const m = new Map<string, number>(); for (const u of g.p.uses) m.set(u[4], (m.get(u[4]) ?? 0) + 1); return m; });
    const mark = $derived(sel ? g.p.at[sel] : undefined);
    type Tok = { t: string; c: string; id?: string };
    function tokens(line: string, n: number): Tok[] {
        const out: Tok[] = [], links = uses.get(n) ?? [], re = /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(\d{4}-\d\d-\d\d(?:T[\d:]+)?|\d+(?:\.\d+)?(?: (?:ms|s|min|h|d)\b)?)|([A-Za-z_][\w]*)|(<-|->|=>|[<>=!]=|\S)|(\s+)/g;
        for (let m = re.exec(line); m; m = re.exec(line)) {
            const link = m[4] ? links.find(([a, b]) => m!.index >= a && m!.index < b) : undefined;
            out.push({ t: m[0], c: m[1] ? (m[1].startsWith('///') ? 'doc' : 'com') : m[2] ? 'str' : m[3] ? 'num' : m[4] ? (link ? 'ref ' + link[2].split(':')[0] : KW.test(m[4]) ? 'kw' : /^[A-Z]/.test(m[4]) ? 'ty' : '') : m[5] ? 'op' : '', ...(link && g.items.has(link[2]) ? { id: link[2] } : {}) });
        }
        return out;
    }
    const lines = $derived(g.p.files[file]!.text.split('\n').map((t, i) => ({ n: i + 1, t })).filter(l => l.n >= from && l.n <= to));
    const hint = (id: string): string => {
        const i = g.items.get(id)!, u = count.get(id) ?? 0, bits: string[] = [];
        if (i.kind === 'cmd') { const r = g.runners(id); bits.push(r.length ? r.map(x => g.items.get(x.role)!.name).join(', ') : 'no role', `→ ${g.emits(id).map(e => g.items.get(e)!.name).join(', ')}`); }
        else if (i.kind === 'react') bits.push('runs by itself', `→ ${g.emits(id).map(e => g.items.get(e)!.name).join(', ')}`);
        else if (i.kind === 'evt') { const r = g.reactions.get(id) ?? []; bits.push(`raised by ${g.raisedBy(id).map(e => g.items.get(e)!.name).join(', ') || 'nothing'}`); if (r.length) bits.push(`then ${r.map(e => g.items.get(e)!.name).join(', ')}`); }
        else if (i.kind === 'list' || i.kind === 'view') bits.push(`read by ${g.readers(id).map(x => g.items.get(x.role)!.name).join(', ') || 'no role'}`);
        else if (i.kind === 'agg') bits.push(`${[...g.commands.values()].filter(x => `agg:${x.c.name}.${x.a.name}` === id).length} commands`);
        if (u) bits.push(`${u} use${u > 1 ? 's' : ''}`); return bits.join('  ·  ');
    };
    $effect(() => { void file; const l = mark?.[0] === file ? mark[1] : undefined; if (lens) void tick().then(() => { const e = l ? el?.querySelector(`[data-l="${l}"]`) : null; if (e) (e as HTMLElement).scrollIntoView({ block: 'center' }); else el?.scrollTo(0, 0); }); });
</script>
<pre class="code" class:lens bind:this={el}>{#each lines as l (l.n)}{@const id = decl.get(l.n)}{#if lens && id && g.items.has(id)}<button class="hint" onclick={() => { go(id); }} style="padding-left:{(/^\s*/.exec(l.t)?.[0].length ?? 0) + 7.2}ch"><i class="dot {g.items.get(id)!.kind}"></i>{[kindName[g.items.get(id)!.kind], hint(id)].filter(Boolean).join('  ·  ')}</button>{/if}<span class="ln" data-l={l.n} class:mark={lens && mark && mark[0] === file && l.n >= mark[1] && l.n <= mark[2]}><i>{l.n}</i><span>{#each tokens(l.t, l.n) as t, i (i)}{#if t.id}<button class={t.c} onclick={() => { go(t.id!); }}>{t.t}</button>{:else}<span class={t.c}>{t.t}</span>{/if}{/each}
</span></span>{/each}</pre>
