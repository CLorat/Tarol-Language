<!-- The model runs: its tests played step by step, or one's own steps. Everything shown is worked out by the interpreter from the model. -->
<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { fly, fade } from 'svelte/transition';
    import { flip } from 'svelte/animate';
    import type { Graph } from '../model';
    import { World, NeedsCode, Time, Day, Span, type Run, type Value } from '../interp';
    import { standIns } from '../standins';
    import { say } from '../words';
    let { g, go, test = $bindable(null) }: { g: Graph; go: (id: string) => void; test: string | null } = $props();
    type Cells = Record<string, string>;
    interface Step { label: string; run: Run | null; now: number; inst: { id: string; type: string; ctx: string; state: string | null }[]; lists: { id: string; cols: string[]; rows: Cells[] }[]; facts: number; snap: ReturnType<World['snapshot']>; waiting: number }
    const model = $derived(g.p.model), tests = $derived(model.contexts.flatMap(c => c.tests.map(t => ({ key: `${c.name}.${t.name}`, c, t, r: g.p.coverage.results[`${c.name}.${t.name}`]! }))));
    let world: World = $state.raw(null!), steps: Step[] = $state.raw([]), at = $state(0), phase = $state(0), playing = $state(false), speed = $state(1), outcome: string | null = $state(null), problem = $state('');
    let mine = $state(false);
    const show = (v: Value): string => v === null || v === undefined ? '–' : v instanceof Time || v instanceof Day || v instanceof Span ? v.toString() : Array.isArray(v) ? (v.length ? v.map(show).join(', ') : '–') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'object' ? Object.entries(v).filter(([k]) => !k.startsWith('$') && k !== 'id').map(([, x]) => show(x)).join(' · ') : String(v);
    const capture = (w: World, label: string, run: Run | null): Step => {
        const inst = [...w.instances.values()].map(i => ({ id: i.id, type: i.type, ctx: i.ctx, state: i.state })), types = new Set(inst.map(i => `agg:${i.ctx}.${i.type}`));
        const lists = [...g.lists].filter(([k]) => types.has(g.items.get(k)!.of!)).map(([id, { c, l }]) => ({ id, l, c })).sort((a, b) => b.l.columns.length - a.l.columns.length).filter((x, i, all) => all.findIndex(y => y.l.aggregate === x.l.aggregate) === i).slice(0, 3)
            .map(({ id, c, l }) => { const cols = l.columns.map(k => k.name).sort((a, b) => (a === 'state' ? -1 : b === 'state' ? 1 : 0)).slice(0, 7); return { id, cols, rows: w.rows(c, l).map(r => { let o: Cells = { id: String(r['id']) }; for (const k of cols) o[k] = show(r[k] ?? null); return o; }) }; });
        return { label, run, now: w.now, inst, lists, facts: w.facts.length, snap: w.snapshot(), waiting: w.pending.filter(p => p.at > w.now).length };
    };
    function load(key: string | null) {
        const w = new World(model, standIns), s: Step[] = []; outcome = null; problem = '';
        const x = tests.find(y => y.key === key);
        if (x) { try { const r = w.test(x.c.name, x.t, (run, label) => { if (run) s.push(capture(w, label, run)); else if (label.startsWith('later')) s.push(capture(w, label, null)); }); outcome = r.ok ? 'pass' : r.why ?? 'failed'; } catch (e) { outcome = (e as Error).message; } }
        world = w; steps = s; at = 0; phase = total(s[0]); mine = !x; playing = false;
    }
    $effect(() => { void g; void test; untrack(() => { load(test); }); });
    const step = $derived(steps[at]), run = $derived(step?.run ?? null);
    const total = (s: Step | undefined) => s?.run ? 2 + s.run.checks.length + s.run.facts.length : 1;
    const end = $derived(total(step));
    const checks = $derived(run?.checks.slice(0, Math.max(0, phase)) ?? []);
    const factsNow = $derived(!step ? 0 : (steps[at - 1]?.facts ?? 0) + (run ? Math.max(0, Math.min(run.facts.length, phase - run.checks.length)) : 0));
    const seen = $derived(!step || phase >= end - 1 ? step : steps[at - 1]);
    const facts = $derived(world ? (steps.at(-1) ? world.facts : []).slice(0, factsNow) : []);
    const prev = $derived(steps[at - 1]);
    const changed = (list: string, row: Cells, col: string) => { if (seen !== step) return false; const o = prev?.lists.find(l => l.id === list)?.rows.find(r => r['id'] === row['id']); return !o || o[col] !== row[col]; };
    const tick = () => { if (phase < end) phase++; else if (at < steps.length - 1) { at++; phase = 0; } else playing = false; };
    let timer: ReturnType<typeof setTimeout>;
    $effect(() => { if (playing) { void at; void phase; const last = phase >= end; timer = setTimeout(tick, (last ? 1250 : 520) / speed); return () => { clearTimeout(timer); }; } return undefined; });
    onDestroy(() => { clearTimeout(timer); });
    const play = () => { if (!playing && phase >= end && (at === steps.length - 1 || at === 0)) { at = 0; phase = 0; } playing = !playing; };
    const jump = (i: number) => { at = i; phase = total(steps[i]); playing = false; };
    export function start(key: string) { test = key; load(key); phase = 0; playing = true; }

    // ---- one's own steps ----
    let role = $state(''), name = $state('rita'), target = $state(''), chosen = $state(''), form: Record<string, string> = $state({});
    const ctx = $derived((tests.find(y => y.key === test)?.c ?? model.contexts.find(c => c.roles.some(r => `${c.name}.${r.name}` === role)) ?? model.contexts[0]!));
    const roles = $derived(ctx.roles.filter(r => r.grants.some(x => x.action === 'execute')));
    $effect(() => { const n = roles[0]?.name; untrack(() => { if (!roles.some(r => `${ctx.name}.${r.name}` === role) && n) role = `${ctx.name}.${n}`; }); });
    const roleName = $derived(role.split('.')[1] ?? '');
    const alive = $derived(steps.at(-1)?.inst.filter(i => i.ctx === ctx.name) ?? []);
    const offers = $derived.by(() => { void steps; if (!world) return []; const w = world, i = target ? w.instances.get(target) : undefined;
        return ctx.commands.filter(x => !x.internal && !x.schedule && (i ? x.kind !== 'create' && x.aggregate === i.type : x.kind !== 'change' || x.key)).map(x => { const a = w.access(ctx.name, roleName, x.name, name, i); const from = x.transitions?.from, bad = i && from && !from.includes(i.state ?? '') ? `only while ${from.join(' or ')}` : ''; return { x, ok: a.ok && !bad, why: !a.ok ? (/no grant/.test(a.why!) ? `not for ${roleName}` : 'not theirs') : bad }; }).filter(o => o.why === '' || !o.why.startsWith('not for') || i).sort((p, q) => Number(q.ok) - Number(p.ok)); });
    const cmd = $derived(ctx.commands.find(x => x.name === chosen));
    const sample = (t: import('../../../../../packages/language/src/ir.js').TypeIR): string => t.kind === 'enum' ? ctx.enums.find(e => e.name === t.name)?.members[0]?.name ?? '' : t.kind === 'id' ? alive.find(i => i.type === t.aggregate)?.id ?? '' : t.optional ? '' : t.kind === 'list' ? '' : t.kind === 'record' ? '' : (b => b === 'User' ? name : b === 'Int' || b === 'Decimal' || b === 'Long' ? '6' : b === 'Bool' ? 'no' : b === 'Date' || b === 'DateTime' ? new Date(world.now).toISOString().slice(0, 10) : b === 'Duration' ? '1' : 'B-12')(t.kind === 'value' ? t.base : t.name);
    const choose = (n: string) => { chosen = n; const x = ctx.commands.find(y => y.name === n)!; form = Object.fromEntries(x.inputs.map(f => [f.name, sample(f.type)])); };
    const parse = (s: string, t: import('../../../../../packages/language/src/ir.js').TypeIR): Value => { if (s === '' && t.kind !== 'list') return null; if (t.kind === 'list') return s ? s.split(',').map(x => parse(x.trim(), t.element)) : []; const b = t.kind === 'value' ? t.base : t.kind === 'builtin' ? t.name : ''; return b === 'Int' || b === 'Decimal' || b === 'Long' ? Number(s) : b === 'Bool' ? s === 'yes' : b === 'Date' ? new Day(Date.parse(s) / 864e5) : b === 'DateTime' ? new Time(Date.parse(s.length === 10 ? s + 'T00:00:00Z' : s + 'Z')) : b === 'Duration' ? new Span(Number(s) * 36e5) : s; };
    function rewind() { if (at < steps.length - 1) { world.restore(steps[at]!.snap); steps = steps.slice(0, at + 1); } }
    function follow(s: Step[]) { for (let r = world.next(), n = 0; r && n < 40; r = world.next(), n++) s.push(capture(world, 'reaction', r)); }
    function append(f: (s: Step[]) => void) { problem = ''; mine = true; outcome = null; rewind(); const s = [...steps], i = s.length; try { f(s); } catch (e) { problem = e instanceof NeedsCode ? e.message : (e as Error).message; } if (s.length > i) { steps = s; at = i; phase = 0; playing = true; } }
    const doIt = () => { append(s => { const x = cmd!; const r = world.exec(ctx.name, x.name, Object.fromEntries(x.inputs.map(f => [f.name, parse(form[f.name] ?? '', f.type)])), { user: name, ...(target ? { target } : {}) }); s.push(capture(world, 'you', r)); if (!r.error && r.target) target = r.target; follow(s); }); chosen = ''; };
    const wait = (ms: number, t: string) => { append(s => { world.now += ms; s.push(capture(world, `later ${t}`, null)); follow(s); }); };
    const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
    const evId = (f: { ctx: string; aggregate: string; entity?: string; event: string }) => `evt:${f.ctx}.${f.aggregate}.${f.entity ? f.entity + '.' : ''}${f.event}`;
    const checkText = (c: Run['checks'][number]) => c.kind === 'frozen' ? c.note! : c.kind === 'transition' ? `it may go ${c.name}` : c.kind === 'unique' ? `no other has this ${c.name}` : c.kind === 'let' ? `${c.name} = ${show(c.value ?? null)}` : c.kind === 'skip' ? `there is something to do (not: ${say(c.expr!)})` : c.expr ? say(c.expr) : c.name;
    const personHue = (s: string) => ([...s].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) >>> 0) % 360;
</script>
<div class="play">
    <div class="bar">
        <button class="go" onclick={play} aria-label={playing ? 'Pause' : 'Play'} disabled={!steps.length}><svg viewBox="0 0 20 20" width="18" height="18">{#if playing}<rect x="4" y="3" width="4" height="14" /><rect x="12" y="3" width="4" height="14" />{:else}<path d="M5 3l12 7-12 7z" />{/if}</svg></button>
        <button onclick={() => { playing = false; tick(); }} disabled={!steps.length}>Step</button>
        <select aria-label="Speed" bind:value={speed}><option value={0.5}>½×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select>
        <select class="tests" aria-label="Test" bind:value={test}><option value={null}>Start from nothing</option>{#each tests as t (t.key)}<option value={t.key} disabled={t.r === 'code'}>{t.t.name.replace(/([a-z])([A-Z])/g, '$1 $2')}{t.r === 'code' ? ' (needs C#)' : ''}</option>{/each}</select>
        <span class="says">{#if mine}Your own steps{:else}{tests.find(t => t.key === test)?.t.docs.join(' ') ?? ''}{/if}</span>
        {#if outcome === 'pass' && at === steps.length - 1 && phase >= end}<span class="pass" in:fade>Test passes</span>{:else if outcome && outcome !== 'pass'}<span class="fails">{outcome}</span>{/if}
    </div>
    <ol class="time">{#each steps as s, i (i)}<li class:past={i < at} class:now={i === at}><button class={s.run ? (s.run.error ? 'no' : s.run.causedBy ? 'react' : 'cmd') : 'gap'} onclick={() => { jump(i); }} title={stamp(s.now)}><i></i><b>{s.run?.command ?? s.label}</b><small>{stamp(s.now).slice(5)}</small></button></li>{/each}</ol>
    <div class="stage">
        <section class="who"><h2>Who does what</h2>
            {#if step}{#key at}<div class="act {run?.causedBy ? 'react' : 'cmd'}" in:fly={{ x: -50, duration: 320 }}>
                {#if run}<p class="person">{#if run.causedBy}<span class="auto">↻</span> By itself, because of <button onclick={() => { go(evId(run.causedBy!)); }}>{run.causedBy.event}</button>{:else}<span class="face" style="--h:{personHue(run.user)}">{run.user[0]!.toUpperCase()}</span> {run.user}{/if}<time>{stamp(run.at)}</time></p>
                    <button class="name" onclick={() => { go(`cmd:${run.ctx}.${run.command}`); }}>{#each run.command.split(/(?<=[a-z])(?=[A-Z])/) as w, i (i)}{w}<wbr />{/each}</button>{#if run.target && !run.created}<p class="on">on {run.target}</p>{/if}
                    <dl>{#each Object.entries(run.input).filter(([, v]) => v !== null) as [k, v] (k)}<dt>{k}</dt><dd>{show(v)}</dd>{/each}</dl>
                {:else}<p class="later">{step.label.replace('later', 'Time passes:')}</p><time>{stamp(step.now)}</time>{/if}</div>{/key}{/if}
            <div class="turn"><h3>Your turn{#if at < steps.length - 1 && steps.length}<small>continues from the step shown</small>{/if}</h3>
                <p class="me"><label>You are <input bind:value={name} size="6" /></label><select aria-label="Role" bind:value={role}>{#each roles as r (r.name)}<option value="{ctx.name}.{r.name}">{r.name}</option>{/each}</select></p>
                <p class="me"><label>with <select bind:value={target} onchange={() => { chosen = ''; }}><option value="">something new</option>{#each alive as i (i.id)}<option value={i.id}>{i.id}{i.state ? ` · ${i.state}` : ''}</option>{/each}</select></label></p>
                {#if cmd}<form onsubmit={e => { e.preventDefault(); doIt(); }}><b>{cmd.name}</b>{#each cmd.inputs as f (f.name)}<label>{f.name}{#if f.type.kind === 'enum'}<select bind:value={form[f.name]}>{#each ctx.enums.find(e => e.name === (f.type.kind === 'enum' ? f.type.name : ''))?.members ?? [] as m (m.name)}<option>{m.name}</option>{/each}</select>{:else}<input bind:value={form[f.name]} />{/if}</label>{/each}<span><button class="cta">Do it</button><button type="button" onclick={() => { chosen = ''; }}>Cancel</button></span></form>
                {:else}<div class="offers">{#each offers.slice(0, 9) as o (o.x.name)}<button disabled={!o.ok} title={o.why} onclick={() => { choose(o.x.name); }}>{o.x.name}{#if o.why}<small>{o.why}</small>{/if}</button>{/each}</div>{/if}
                <p class="wait">Let time pass <button onclick={() => { wait(36e5, '1 h'); }}>1 h</button><button onclick={() => { wait(864e5, '1 d'); }}>1 day</button><button onclick={() => { wait(7 * 864e5, '7 d'); }}>1 week</button></p>{#if problem}<p class="fails">{problem}</p>{/if}</div>
        </section>
        <section class="rules"><h2>What the rules say</h2>
            {#if run}{#key at}<ul>{#each checks as c, i (i)}<li class={c.kind === 'let' ? 'calc' : c.kind === 'when' && !c.ok ? 'skip' : c.ok ? 'yes' : c.kind === 'skip' ? 'skip' : 'no'} in:fly={{ y: 14, duration: 220 }}><i>{c.kind === 'let' ? '=' : c.ok ? '✓' : c.kind === 'when' || c.kind === 'skip' ? '–' : '✕'}</i><span>{checkText(c)}{#if !c.ok && c.error}<b>{c.error}</b>{/if}</span></li>{/each}</ul>
                {#if phase >= run.checks.length}{#if run.error}<p class="verdict no" in:fly={{ y: 14 }}><b>Refused</b>{(() => { const e = model.contexts.find(c => c.name === run.ctx)!.errors.find(x => x.name === run.error!.name); return e?.labels['en'] ?? run.error!.name; })()}</p>{:else if run.skipped}<p class="verdict" in:fly={{ y: 14 }}><b>Nothing to do</b>It succeeds and records nothing.</p>{:else}<p class="verdict yes" in:fly={{ y: 14 }}><b>Allowed</b>{run.facts.length} event{run.facts.length > 1 ? 's' : ''} recorded</p>{/if}{/if}{/key}{/if}
        </section>
        <section class="happened"><h2>What happened <small>{facts.length} events, never changed</small></h2>
            <ol>{#each [...facts].reverse().slice(0, 9) as f (f.seq)}<li class:new={run?.facts.some(x => x.seq === f.seq)} animate:flip={{ duration: 260 }} in:fly={{ x: -140, duration: 420 }}><button onclick={() => { go(evId(f)); }}><b>{f.event}</b><small>{f.stream}</small></button><span class="data">{#each Object.entries(f.data).filter(([, v]) => v !== null) as [k, v] (k)}<span><em>{k}</em> {show(v)}</span>{/each}</span>{#if f.to && f.from !== f.to}<span class="move">{f.from ?? 'new'} → <b>{f.to}</b></span>{/if}</li>{/each}</ol>
        </section>
        <section class="sees"><h2>What it looks like now{#if seen?.waiting}<small>{seen.waiting} timer{seen.waiting > 1 ? 's' : ''} waiting</small>{/if}</h2>
            {#if seen}<div class="lives">{#each seen.inst.filter(i => i.state).slice(-5) as i (i.id)}{@const st = g.aggregates.get(`agg:${i.ctx}.${i.type}`)!.a.states}<div class="life" in:fade><b>{i.id}</b><span>{#each st as s (s.name)}<i class:at={s.name === i.state}>{s.name === i.state ? s.name : ''}</i>{/each}</span></div>{/each}</div>
            {#each seen.lists as l (l.id)}<div class="grid"><h3><button onclick={() => { go(l.id); }}>{g.items.get(l.id)!.name}</button></h3><div class="scroll"><table><thead><tr>{#each l.cols as c (c)}<th>{c}</th>{/each}</tr></thead><tbody>{#each l.rows as r (r['id'])}<tr>{#each l.cols as c (c)}{#key r[c]}<td class:hot={changed(l.id, r, c)}>{r[c]}</td>{/key}{/each}</tr>{/each}</tbody></table></div></div>{/each}{/if}
        </section>
    </div>
</div>
