<script lang="ts">
    import type { Card } from './scenes';
    import { kindName } from './model';
    let { c, far, badge }: { c: Card; far: boolean; badge?: { plus: number; minus: number; tilde: number } | undefined } = $props();
    const d = $derived((c.data ?? {}) as { states?: string[]; commands?: number; events?: number; lists?: number; pii?: boolean; hits?: number; never?: string[] });
</script>
{#if c.kind !== 'start'}
<div class="face">
    <header><span class="kind">{c.shape === 'state' ? '' : kindName[c.kind] ?? ''}</span><b title={c.title}>{#if far}{#each c.title.split(/(?<=[a-z])(?=[A-Z])/) as t, i (i)}{t}<wbr />{/each}{:else}{c.title}{/if}</b>{#if c.sub && !far}<small>{c.sub}</small>{/if}</header>
    {#if c.shape === 'agg' && !far}<div class="facts"><span class="beads">{#each d.states!.slice(0, 9) as s (s)}<i title={s}></i>{/each}</span><span>{d.commands} <em>commands</em></span><span>{d.events} <em>events</em></span></div>{/if}
    {#if d.pii}<span class="pii">personal</span>{/if}
    {#if d.hits !== undefined}<span class="hits" class:none={!d.hits || d.never?.length}>{d.hits ? `tested ${d.hits}×${d.never?.length ? `, not from ${d.never.join(' or ')}` : ''}` : 'no test'}</span>{/if}
    {#if badge}<span class="delta">{#if badge.plus}<i class="p">+{badge.plus}</i>{/if}{#if badge.tilde}<i class="t">~{badge.tilde}</i>{/if}{#if badge.minus}<i class="m">−{badge.minus}</i>{/if}</span>{/if}
    {#if c.rows.length}<ul>{#each c.rows as r (r.id)}<li class={r.tone ?? ''}>
        {#if r.left}<i class="pin l {r.left}"></i>{/if}<span class="t">{r.text}</span>{#if r.pii}<span class="lock">personal</span>{/if}{#if r.note}<span class="n" title={r.note}>{r.note}</span>{/if}{#if r.right}<i class="pin r {r.right}"></i>{/if}
    </li>{/each}</ul>{/if}
</div>
{/if}
