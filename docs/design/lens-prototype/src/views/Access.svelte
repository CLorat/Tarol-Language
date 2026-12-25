<script lang="ts">
    import type { Graph } from '../model';
    let { g, go, sel }: { g: Graph; go: (id: string) => void; sel: string | null } = $props();
    let ctx = $state('');
    const c = $derived(g.p.model.contexts.find(x => x.name === ctx) ?? [...g.p.model.contexts].sort((a, b) => b.roles.length - a.roles.length)[0]!);
    const roles = $derived(c.roles);
    const groups = $derived(c.aggregates.map(a => {
        const id = `agg:${c.name}.${a.name}`;
        const does = [...g.commands].filter(([k, m]) => m.a === a && (g.runners(k).length || !m.x.internal && !m.x.reactsTo && !m.x.schedule)).map(([k]) => ({ id: k, cells: roles.map(r => g.runners(k).find(x => x.role === `role:${c.name}.${r.name}`)) }));
        const sees = [...g.lists.keys(), ...g.views.keys()].filter(k => g.items.get(k)!.of === id).map(k => ({ id: k, cells: roles.map(r => g.readers(k).find(x => x.role === `role:${c.name}.${r.name}`)) }));
        return { id, name: a.name, rows: [...does, ...sees] };
    }).filter(x => x.rows.length));
</script>
<div class="access">
    {#if g.p.model.contexts.length > 1}<p class="pick">{#each g.p.model.contexts as x (x.name)}<button class:on={x === c} onclick={() => { ctx = x.name; }}>{x.name}</button>{/each}</p>{/if}
    <table><thead><tr><th></th>{#each roles as r (r.name)}<th scope="col"><button onclick={() => { go(`role:${c.name}.${r.name}`); }}>{r.name}</button></th>{/each}</tr></thead>
        {#each groups as x (x.id)}<tbody><tr class="g"><th colspan={roles.length + 1}><button onclick={() => { go(x.id); }}>{x.name}</button></th></tr>
            {#each x.rows as r (r.id)}<tr class:sel={sel === r.id}><th scope="row"><button onclick={() => { go(r.id); }}><i class="dot {g.items.get(r.id)!.kind}"></i>{g.items.get(r.id)!.name}</button></th>{#each r.cells as k, n (n)}<td>{#if k}{#if k.when}<span class="part" title="where {k.when}">own only</span>{:else}<span class="full">yes</span>{/if}{/if}</td>{/each}</tr>{/each}</tbody>{/each}
    </table>
    <p class="note">“own only” means a condition decides, row by row: hover to read it. An empty cell is refused by the server.</p>
</div>
