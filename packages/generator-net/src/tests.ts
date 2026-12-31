// Tests from the model: a rule's examples, and each `test` run through Tarol-Net's pipeline (ChangeTest, the real
// change pipeline on an in-memory store). They live in the context's test project (<Context>.Tests).
import { columnType, drainedEvent, eventAlias, isFormatted, listColumn, refusedStep, refusingAt, runsReactions, storedEvent, testEvent, type AggregateIR, type CommandIR, type ContextIR, type FieldIR, type LiteralIR, type TestIR, type TestStepIR, type TestValueIR, type TypeIR } from '@tarol/language';
import { baseType, camel, csType, literal, local, pascal } from './csharp.js';
import { HEADER, findingName, isoDuration } from './emit.js';

class Lines {
    readonly out: string[] = [];
    private depth = 0;
    line(t = '') { this.out.push(t === '' ? '' : '    '.repeat(this.depth) + t); }
    open(t: string) { this.line(t); this.line('{'); this.depth++; }
    close() { this.depth--; this.line('}'); }
}

/** A literal in a field's C# type: value objects built without their rules (test data), options implicit. */
function value(l: LiteralIR, t: TypeIR, c: ContextIR): string {
    const text = literal(l.kind === 'int' && (t.kind === 'value' ? t.base : t.kind === 'builtin' ? t.name : '') === 'Decimal' ? { kind: 'decimal', value: l.value + '.0' } : l);
    if (l.kind === 'null') return t.optional && (t.kind === 'value' || t.kind === 'record') ? 'Option.None' : 'null';
    if (t.kind === 'value') return `new ${t.name}(${text})`;
    // a formatted text of one plain paragraph (D-95)
    if (isFormatted(t)) return `FormattedText.Create([new TextPart { Kind = TextPartKinds.Paragraph, Runs = [new TextRun { Text = ${text} }] }])`;
    if (t.kind === 'id') return `(${baseType(t)})Guid.Parse(${text})`;
    void c;
    return text;
}

/** A list value (`[Maker, Support]`, `[web]`) as an array of the list's element type. */
function listValue(items: NonNullable<TestValueIR['items']>, t: TypeIR, bound: Map<string, string>, c: ContextIR, where: string): string {
    if (t.kind !== 'list') throw new Error(`${where}: a list value for a field of type ${csType(t, 'event', false)}`);
    const element = t.element;
    const one = (i: { literal?: LiteralIR, binding?: string }) =>
        i.binding ? (bound.has(i.binding) ? local(i.binding) : enumValue(element, i.binding, c)) : value(i.literal!, element, c);
    return `new ${csType({ ...element, optional: false } as TypeIR, 'event', false)}[] { ${items.map(one).join(', ')} }`.replace('{  }', '{ }');
}

/** What a test compares: the expected literal, and the actual value in the type its member has (personal data is T?, no Option). */
function expected(l: LiteralIR, t: TypeIR, pii = false): { left: string, right: (actual: string) => string } {
    const lit = literal(l.kind === 'int' && ((t.kind === 'value' ? t.base : t.kind === 'builtin' ? t.name : '') === 'Decimal') ? { kind: 'decimal', value: l.value + '.0' } : l);
    if (pii && t.optional) return { left: t.kind === 'id' ? `Guid.Parse(${lit})` : lit, right: a => t.kind === 'id' || t.kind === 'value' ? `${a}?.Value` : a };
    if (t.kind === 'id') return { left: `Guid.Parse(${lit})`, right: a => t.optional ? `${a}.GetValueOrThrow().Value` : `${a}.Value` };
    if (t.kind === 'value') return { left: lit, right: a => t.optional ? `${a}.GetValueOrThrow().Value` : `${a}.Value` };
    if (t.optional) return { left: lit, right: a => `${a}.GetValueOrThrow()` };
    return { left: lit, right: a => a };
}

export function generateTests(c: ContextIR): Map<string, string> {
    const files = new Map<string, string>();
    const ns = `${c.namespace}.Tests`;
    const rules = c.rules.filter(r => r.examples.length > 0);
    if (rules.length > 0) {
        const w = new Lines();
        w.line(HEADER);
        w.line(`namespace ${ns};`);
        w.line();
        w.line(`/// <summary>The examples of ${c.name}'s rules: each one a test of the rule, formula or code.</summary>`);
        w.open(`public sealed class ${c.name}RulesExamples`);
        rules.forEach((r, i) => {
            if (i > 0) w.line();
            r.examples.forEach((ex, j) => {
                if (j > 0) w.line();
                const args = ex.args.map((a, k) => value(a, { ...r.params[k]!.type }, c)).join(', ');
                const e = expected(ex.result, r.returns);
                const call = e.right(`${c.namespace}.${c.name}Rules.${pascal(r.name)}(${args})`);
                w.line('[Fact]');
                if (ex.result.kind === 'bool') w.line(`public void ${pascal(r.name)}_${j + 1}() => Assert.${ex.result.value ? 'True' : 'False'}(${call});`);
                else w.line(`public void ${pascal(r.name)}_${j + 1}() => Assert.Equal(${e.left}, ${call});`);
            });
        });
        w.close();
        files.set(`${c.name}.Rules.Tests.cs`, w.out.join('\n') + '\n');
    }
    if (c.tests.length > 0) files.set(`${c.name}.Model.Tests.cs`, modelTests(c, ns));
    return files;
}

function modelTests(c: ContextIR, ns: string): string {
    const w = new Lines();
    w.line(HEADER);
    w.line('#pragma warning disable TVAL006 // test data: value objects built without their rules');
    w.line('#pragma warning disable IDE0005 // which of these usings the tests need depends on the model');
    if (c.tests.some(cast)) w.line('using Microsoft.Extensions.DependencyInjection;');
    w.line('using Tarol.Changes;');
    w.line('using Tarol.Kernel;');
    w.line('using Tarol.Options;');
    if (c.tests.some(t => t.steps.some(s => s.kind === 'upcast'))) w.line('using Tarol.Persistence;');
    w.line('using Tarol.Primitives;');
    const counts = (t: TestIR) => t.steps.some(s => (s.kind === 'given' || s.kind === 'when') && c.commands.find(x => x.name === s.command)?.count);
    if (c.tests.some(t => t.steps.some(s => s.kind === 'finding' || s.kind === 'list') || counts(t))) w.line('using Tarol.Queries;');
    w.line('using Tarol.Results;');
    const givesText = (s: TestStepIR) => (s.kind === 'given' || s.kind === 'when')
        && c.commands.find(x => x.name === s.command)?.inputs.some(f => isFormatted(f.type) && s.values.some(v => v.field === f.name));
    if (c.tests.some(t => t.steps.some(givesText))) w.line('using Tarol.RichText;');
    if (c.tests.some(reacts)) w.line('using Tarol.Sagas;');
    if (c.tests.some(cast)) w.line('using Tarol.Security;');
    w.line('using Tarol.StronglyTypedId;');
    w.line('using Tarol.Validations;');
    w.line();
    w.line(`namespace ${ns};`);
    w.line();
    w.line(`/// <summary>The tests of ${c.name}'s model, through the change pipeline on an in-memory store.</summary>`);
    w.open(`public sealed class ${c.name}ModelTests`);
    w.line(`private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(${c.name}Json.Default);`);
    if (c.tests.some(cast)) {
        w.line();
        w.line('/// <summary>Who may do what, as the host decides it: the roles\' grants and their row rules.</summary>');
        w.line(`private static readonly IChangeAuthorization Access = new ServiceCollection().AddTarolSecurity(${c.name}Security.Map).Add${c.name}Rules()`);
        w.line('    .BuildServiceProvider().GetRequiredService<IChangeAuthorization>();');
        w.line();
        w.line('/// <summary>A step by a person of the model: the pipeline asks whether their roles allow it.</summary>');
        w.line('private static ChangeOptions As(string name, params string[] roles) => new() { Principal = SystemPrincipal.For(Actor.User(name), roles) };');
    }
    for (const t of c.tests) {
        w.line();
        if (t.docs.length > 0) w.line(`/// <summary>${t.docs.join(' ')}</summary>`);
        w.line('[Fact]');
        if (t.steps.some(s => s.kind === 'upcast')) {
            w.open(`public void ${t.name}()`);
            refusingAt(t.source, () => upcastBody(w, c, t));
        } else {
            w.open(`public async Task ${t.name}()`);
            refusingAt(t.source, () => testBody(w, c, t));
        }
        w.close();
    }
    w.close();
    return w.out.join('\n') + '\n';
}

/** A test that runs reactions (`then reactions`, `later`, D-66) or looks at them (D-84): it runs on Tarol-Net's ReactionTest instead of ChangeTest. */
const reacts = (t: TestIR) => t.steps.some(runsReactions);
/** A test with a step by a declared person (D-83): the change pipeline asks the context's access. */
const cast = (t: TestIR) => t.steps.some(s => (s.kind === 'given' || s.kind === 'when') && !!s.claims);

function testBody(w: Lines, c: ContextIR, t: TestIR) {
    const first = t.steps.find((s): s is Extract<TestStepIR, { kind: 'given' | 'when' }> => (s.kind === 'given' || s.kind === 'when') && !!s.time);
    const start = first?.time ? literal(first.time.includes('T') ? { kind: 'datetime', value: first.time } : { kind: 'date', value: first.time }) : 'new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero)';
    // a step's time; a date alone (then finding … at 2026-02-01) is the start of that day, so today is that date
    const timeOf = (time: string) => literal({ kind: 'datetime', value: time.includes('T') ? time : `${time}T00:00` });
    // a test that runs reactions: the assembly's reactions (GeneratedReactions, written by Tarol-Net in the assembly's namespace)
    const runner = reacts(t) ? `ReactionTest.At(${start}, global::${c.namespace}.GeneratedReactions.Set, ${cast(t) ? 'new ReactionTestOptions { StateOptions = Json, Authorization = Access }' : 'Json'})` : `ChangeTest.At(${start}, Json${cast(t) ? ', Access' : ''})`;
    if (t.steps.some(s => s.kind === 'finding' || s.kind === 'list')) {
        w.line('var tenant = Id<ITenant>.New();');
        w.line(`var test = ${runner}.InTenant(tenant);`);
    } else w.line(`var test = ${runner}.InTenant(Id<ITenant>.New());`);
    // a guard that asks a list (D-58): the change counts the rows of a projection over the test's store, caught up before the step
    const asked = t.steps.flatMap(s => s.kind === 'given' || s.kind === 'when' ? [c.commands.find(x => x.name === s.command)?.count?.rollup.list] : []).find(x => x !== undefined);
    if (asked) {
        w.line(`var asked = ProjectionTest<${asked}Row>.Over(test.Store);`);
        w.line('test.WithServices(asked.Services);');
    }
    let time = start;
    let findings = 0;
    let lists = 0;
    const projected = new Set<string>();   // the lists the test projects from its store, each once
    const bound = new Map<string, string>();   // binding → aggregate
    const latest = new Map<string, string>();  // aggregate → its latest binding
    let outcome = 0;
    let current = '';
    let currentTarget: string | undefined;
    let currentAggregate = '';
    let drained = '';   // the events the last `then reactions` or `later` committed, while no step ran after it
    let drains = 0;
    let waits = 0;
    for (const [i, s] of t.steps.entries()) {
        if (t.from && i === 0) w.line(`// from ${t.from.test}`);
        if (t.from && i === t.from.steps) w.line();
        if (s.kind === 'waits') {
            const n = ++waits;
            w.line(`var waiting${n} = (await test.Waiting()).Select(row => row.Reaction);`);
            w.line(`Assert.Contains("${s.command}", waiting${n});`);
            continue;
        }
        if (s.kind === 'reactions' || s.kind === 'later' || s.kind === 'runs') {
            if (!current) throw new Error(`${t.name}: ${s.kind} before any given or when`);
            const n = ++drains;
            if (s.kind === 'later') {
                w.line(`test.Later(TimeSpan.FromMilliseconds(${s.ms}));`);
                time = `(${time}).AddMilliseconds(${s.ms})`;
            }
            // every due reaction runs, and the ones their changes cause; each must succeed (a retry or a dead letter fails the test)
            w.line(`var recorded${n} = test.Store.Recorded.Count;`);
            w.line(`var attempts${n} = await test.${s.kind === 'runs' ? `Run("${s.command}")` : 'Drain()'};`);
            if (s.kind === 'runs') w.line(`Assert.True(attempts${n}.Count > 0, "${s.command} does not wait: nothing it reacts to is due");`);
            w.line(`Assert.All(attempts${n}, a => Assert.True(a.Verdict == Verdict.Done, $"reaction {a.Row.Reaction}: {a.Verdict} {a.Reason}"));`);
            w.line(`var reacted${n} = test.Store.Recorded.Skip(recorded${n}).Select(r => r.Event.Event).ToArray();`);
            drained = `reacted${n}`;
            continue;
        }
        if (s.kind === 'given' || s.kind === 'when') {
            drained = '';
            const cmd = c.commands.find(x => x.name === s.command);
            if (!cmd) throw new Error(`${t.name}: unknown command ${s.command}`);
            const a = c.aggregates.find(x => x.name === cmd.aggregate)!;
            if (s.time) w.line(`test.At(${timeOf(s.time)});`);
            if (s.time) time = timeOf(s.time);
            if (cmd.count) w.line('await asked.CatchUp();');
            const target = cmd.kind === 'create' || a.perTenant || cmd.key ? undefined : s.target ?? latest.get(a.name);
            if (cmd.kind !== 'create' && !a.perTenant && !cmd.key && !target) throw new Error(`${t.name}: ${s.command} needs a ${a.name} (on <binding>)`);
            const args = changeArgs(cmd, a, target, s.values, bound, c, t.name);
            const actor = `Actor.User("${s.user ?? 'user'}")${s.claims ? `, As(${[s.user!, ...s.claims].map(x => JSON.stringify(x)).join(', ')})` : ''}`;
            const name = `outcome${++outcome}`;
            w.line(`var ${name} = await test.When(new ${cmd.name}(${args.join(', ')}), ${actor});`);
            if (s.kind === 'given') w.line(`Assert.True(${name}.Result.IsSuccess, $"given ${cmd.name}: {${name}.Result}");`);
            current = name;
            currentTarget = target;
            currentAggregate = a.name;
            // a creation the test expects to fail has no id to bind; a keyed command (key (…)) binds the stream it found or started
            if ((cmd.kind === 'create' || (cmd.key && s.bind)) && !(s.kind === 'when' && refusedStep(t.steps, i))) {
                // an unnamed creation is bound by its aggregate's name; a second one of that aggregate gets a number
                let bind = s.bind ?? camel(a.name);
                for (let n = 2; !s.bind && bound.has(bind); n++) bind = `${camel(a.name)}${n}`;
                w.line(`var ${local(bind)} = (Id<${a.name}>)${name}.Result.GetValueOrThrow().StreamId;`);
                bound.set(bind, a.name);
                latest.set(a.name, bind);
                currentTarget = bind;
            }
            continue;
        }
        if (!current) throw new Error(`${t.name}: a then before any given or when`);
        if (s.kind === 'finding') {
            // the finding's row over the test's store, read with the step's today (FD-1)
            const f = c.findings.find(x => x.code === s.code);
            if (!f?.plan) throw new Error(`${t.name}: then finding ${s.code}: no finding the generator writes`);
            const target = s.target ?? latest.get(f.aggregate);
            if (s.target && bound.get(s.target) !== f.aggregate) throw new Error(`${t.name}: then finding ${s.code} on ${s.target}: ${s.target} is no ${f.aggregate}`);
            if (!s.no && !target) throw new Error(`${t.name}: then finding ${s.code} needs a ${f.aggregate} (on <binding>)`);
            const n = ++findings;
            const name = findingName(f);
            w.line(`var rows${n} = ProjectionTest<${name}FindingRow>.Over(test.Store);`);
            w.line(`await rows${n}.CatchUp();`);
            const query = `new FindingsQuery(tenant.Value, FindingClock.At(${s.time ? timeOf(s.time) : time}, TimeZoneInfo.Utc))${target ? ` { Id = ${local(target)}.Value }` : ''}`;
            w.line(`var found${n} = (await rows${n}.Findings(${name}Finding.Rule).List(${query}, FindingAccess.All, CancellationToken.None)).GetValueOrThrow();`);
            w.line(`Assert.${s.no ? 'DoesNotContain' : 'Contains'}(found${n}.Items, f => f.Code == "${f.code}");`);
            continue;
        }
        if (s.kind === 'list') {
            listStep(w, c, t.name, s, bound, ++lists, projected);
            continue;
        }
        if (s.kind === 'ok' && drained) continue;   // the drain asserted every reaction succeeded
        if (s.kind === 'nothing' && drained) { w.line(`Assert.Empty(${drained});`); continue; }
        if (s.kind === 'emits' && drained) {
            const found = drainedEvent(c, s.event, s.entity);
            if ('error' in found) throw new Error(`${t.name}: then emits ${found.error}`);
            const type = found.entity ? `${found.entity.name}.${s.event}` : `${found.aggregate.name}.${s.event}`;
            const v = `${camel(s.event)}${drains}`;
            w.line(`var ${v} = Assert.Single(${drained}.OfType<${type}>());`);
            for (const x of s.values) {
                const f = found.event.fields.find(y => y.name === x.field);
                if (!f) throw new Error(`${t.name}: ${s.event} has no field ${x.field}`);
                assertField(w, `${v}.${pascal(f.name)}`, f, x, bound, c, t.name);
            }
            if (s.bind) {
                // what the reaction created, named for the steps after it: the stream its event is recorded in
                w.line(`var ${local(s.bind)} = (Id<${found.aggregate.name}>)test.Store.Recorded.Skip(recorded${drains}).Single(r => ReferenceEquals(r.Event.Event, ${v})).StreamId;`);
                bound.set(s.bind, found.aggregate.name);
                latest.set(found.aggregate.name, s.bind);
            }
            continue;
        }
        if (s.kind === 'ok') w.line(`Assert.True(${current}.Result.IsSuccess, $"{${current}.Result}");`);
        else if (s.kind === 'nothing') w.line(`Assert.Empty(${current}.Events);`);
        else if (s.kind === 'error') {
            const code = s.error ? `${s.error.aggregate ?? c.name}Errors.${s.error.name}` : JSON.stringify(s.code);
            w.line(`Assert.True(${current}.Result.TryGetValue(out Violation? violation${outcome}), "expected the error ${s.error?.name ?? s.code}");`);
            const invalid = s.error && c.errors.find(x => x.name === s.error!.name && x.aggregate === s.error!.aggregate)?.kind === 'invalid';
            if (invalid) w.line(`Assert.Contains(Assert.IsType<Invalid>(violation${outcome}).Errors, error => error.Code == ${code});`);
            else w.line(`Assert.Equal(${code}, Assert.IsType<Error>(violation${outcome}).Code);`);
        } else if (s.kind === 'emits') {
            const found = testEvent(c, currentAggregate, s.event, s.entity);
            if ('error' in found) throw new Error(`${t.name}: then emits ${found.error}`);
            const ev = found.event;
            const type = found.entity ? `${found.entity.name}.${s.event}` : `${found.aggregate.name}.${s.event}`;
            const v = `${camel(s.event)}${outcome}`;
            w.line(`var ${v} = Assert.Single(${current}.Events.OfType<${type}>());`);
            for (const x of s.values) {
                const f = ev.fields.find(y => y.name === x.field);
                if (!f) throw new Error(`${t.name}: ${s.event} has no field ${x.field}`);
                assertField(w, `${v}.${pascal(f.name)}`, f, x, bound, c, t.name);
            }
        } else if (s.kind === 'state') {
            const target = s.target ?? currentTarget;
            const agg = target ? bound.get(target) : undefined;
            if (!target || !agg) throw new Error(`${t.name}: then state needs an aggregate (of <binding>)`);
            w.line(`Assert.Equal(${agg}State.${s.state}, test.Load(${local(target)}).State);`);
        }
    }
}

/** Asserts an event's field (`actual`, in the event's C# type) holds a test's value. */
function assertField(w: Lines, actual: string, f: FieldIR, x: TestValueIR, bound: Map<string, string>, c: ContextIR, where: string) {
    if (x.items) {
        if (x.items.length === 0) w.line(`Assert.Empty(${actual});`);
        else w.line(`Assert.Equal(${listValue(x.items, f.type, bound, c, where)}, ${actual});`);
        return;
    }
    if (x.binding) {
        if (bound.has(x.binding)) w.line(`Assert.Equal(${local(x.binding)}, ${actual});`);
        else w.line(`Assert.Equal(${enumValue(f.type, x.binding, c)}, ${actual});`);
        return;
    }
    if (x.literal!.kind === 'null') {
        // an absent value: an Option is None, personal data (T?) null
        w.line(f.pii ? `Assert.Null(${actual});` : `Assert.True(${actual}.IsNone);`);
        return;
    }
    const e = expected(x.literal!, f.type, f.pii);
    // Assert.Equal(true, …) is an error of the test projects' analyzer (xUnit2004)
    if (x.literal!.kind === 'bool') w.line(`Assert.${x.literal!.value ? 'True' : 'False'}(${e.right(actual)});`);
    else w.line(`Assert.Equal(${e.left}, ${e.right(actual)});`);
}

/** A test value as a list row holds it (a value object as its base value, an aggregate's id as its Guid): a C# expression. */
function rowValue(x: { literal?: LiteralIR, binding?: string }, t: TypeIR, bound: Map<string, string>, c: ContextIR, where: string): string {
    if (x.binding) {
        if (bound.has(x.binding)) return `${local(x.binding)}.Value`;
        return enumValue(t, x.binding, c);
    }
    const l = x.literal!;
    if (l.kind === 'null') return 'null';
    const base = t.kind === 'builtin' ? t.name : t.kind === 'value' ? t.base : t.kind === 'id' ? 'Guid' : '';
    if (base === 'Guid') return `Guid.Parse(${literal(l)})`;
    if (base === 'Decimal' && l.kind === 'int') return literal({ kind: 'decimal', value: l.value });
    if (base === 'Long' && l.kind === 'int') return `${l.value}L`;
    void where;
    return literal(l);
}

/** A stored payload as JSON: the fields as written (their camelCase names), the values as Tarol-Net stores them. */
function payload(values: TestValueIR[]): string {
    const json = (l: LiteralIR): unknown => {
        switch (l.kind) {
            case 'int': case 'decimal': return { raw: l.value };
            case 'string': return l.value;
            case 'bool': return l.value;
            case 'null': return null;
            case 'date': return l.value;
            case 'datetime': return `${l.value}:00+00:00`;
            case 'duration': return isoDuration(l.ms);
        }
    };
    const text = (v: unknown): string => v !== null && typeof v === 'object' && 'raw' in v ? String((v as { raw: string }).raw)
        : Array.isArray(v) ? `[${v.map(text).join(',')}]` : JSON.stringify(v);
    const fields = values.map(v => `${JSON.stringify(camel(v.field))}:${text(v.items ? v.items.map(i => json(i.literal!)) : json(v.literal!))}`);
    return `{${fields.join(',')}}`;
}

/** A test of stored payloads: each read through the module's codec (its upcasters, then the event's JSON), its fields asserted. */
function upcastBody(w: Lines, c: ContextIR, t: TestIR) {
    w.line('var codec = new EventCodec(Json);');
    w.line(`global::${c.namespace}.GeneratedModule.Module.Aggregates!(codec);`);
    let n = 0;
    let read: { name: string, fields: FieldIR[] } | undefined;
    for (const s of t.steps) {
        if (s.kind === 'upcast') {
            const found = storedEvent(c, s.aggregate, s.event, s.entity);
            if ('error' in found) throw new Error(`${t.name}: when upcast ${found.error}`);
            const type = `${found.entity?.name ?? found.aggregate.name}.${found.event.name}`;
            const json = payload(s.values);
            if (json.includes('"""')) throw new Error(`${t.name}: a stored payload holds three quotes in a row`);
            const v = `${camel(s.event)}${++n}`;
            w.line(`var ${v} = Assert.IsType<${type}>(codec.Decode(${found.aggregate.name}.StreamType, new EventType("${eventAlias(found.aggregate.name, { ...found.event, name: s.event })}", ${s.from}), """${json}"""u8));`);
            read = { name: v, fields: found.event.fields };
            continue;
        }
        if (s.kind !== 'reads' || !read) throw new Error(`${t.name}: a test of stored payloads holds when upcast and then reads`);
        for (const x of s.values) {
            const f = read.fields.find(y => y.name === x.field);
            if (!f) throw new Error(`${t.name}: then reads: no field ${x.field}`);
            assertField(w, `${read.name}.${pascal(f.name)}`, f, x, new Map(), c, t.name);
        }
    }
}

/** then list: the list projected from the test's store, searched by the step's filters; a row's columns, or the number of rows. */
function listStep(w: Lines, c: ContextIR, test: string, s: Extract<TestStepIR, { kind: 'list' }>, bound: Map<string, string>, n: number, projected: Set<string>) {
    const l = c.lists.find(x => x.name === s.list);
    if (!l) throw new Error(`${test}: then list ${s.list}: no such list`);
    const row = `${l.name}Row`;
    const type = (column: string) => {
        const ct = columnType(c, l, column);
        if (!ct) throw new Error(`${test}: then list ${s.list}: no column ${column}`);
        return ct.type;
    };
    // the list's projection over the test's store, declared at its first step and caught up with the commands before each
    const rows = `${camel(l.name)}Rows`;
    if (!projected.has(l.name)) w.line(`var ${rows} = ProjectionTest<${row}>.Over(test.Store);`);
    projected.add(l.name);
    w.line(`await ${rows}.CatchUp();`);
    let rowName: string | undefined;
    if (s.target) {
        if (bound.get(s.target) !== l.aggregate) throw new Error(`${test}: then list ${s.list} row ${s.target}: ${s.target} is no ${l.aggregate} the test bound`);
        rowName = `row${n}`;
        w.line(`var ${rowName} = ${rows}.Row(${local(s.target)}.Value, tenant);`);
        w.line(`Assert.NotNull(${rowName});`);
    } else {
        const bounds = { '>=': 'AtLeast', '<=': 'AtMost', '>': 'Above', '<': 'Below' } as const;
        const member = (column: string) => `nameof(${row}.${pascal(column)})`;
        const filters = s.conditions.filter(x => x.op === '==').map(x => `new ColumnFilter(${member(x.column)}, ${rowValue(x, type(x.column), bound, c, test)})`);
        const ranges = s.conditions.filter(x => x.op !== '==').map(x => `new RangeFilter(${member(x.column)}, RangeBound.${bounds[x.op as keyof typeof bounds]}, ${rowValue(x, type(x.column), bound, c, test)})`);
        const query = [
            ...(filters.length > 0 ? [`Filters = [${filters.join(', ')}]`] : []),
            ...(ranges.length > 0 ? [`Ranges = [${ranges.join(', ')}]`] : []),
            s.row ? 'Limit = ListQuery.MaxLimit' : 'Count = true'
        ];
        w.line(`var page${n} = (await ${rows}.Search(new ListQuery(tenant.Value) { ${query.join(', ')} })).GetValueOrThrow();`);
        if (s.row) {
            rowName = `row${n}`;
            w.line(`var ${rowName} = Assert.Single(page${n}.Items);`);
        } else w.line(`Assert.Equal(${s.count}L, page${n}.Total);`);
    }
    if (!rowName) return;
    for (const x of s.values) {
        const t = type(x.field);
        const actual = `${rowName}.${pascal(x.field)}`;
        if (x.items) {
            if (x.items.length === 0) { w.line(`Assert.Empty(${actual});`); continue; }
            if (t.kind !== 'list' || listColumn(t) === 'json') throw new Error(`${test}: then list ${s.list} row { ${x.field} … }: compare a list in the row's JSON empty`);
            const items = x.items.map(i => rowValue(i, t.element, bound, c, test)).join(', ');
            const element = csType({ ...t.element, optional: false } as TypeIR, 'row', false);
            // a collected rollup holds distinct values in no order; a list field keeps the order of its items
            if (l.columns.find(y => y.name === x.field)?.rollup) w.line(`Assert.Equal(new ${element}[] { ${items} }.Order(), ${actual}.Order());`);
            else w.line(`Assert.Equal(new ${element}[] { ${items} }, ${actual});`);
            continue;
        }
        if (x.literal?.kind === 'null') { w.line(`Assert.Null(${actual});`); continue; }
        if (x.literal?.kind === 'bool') { w.line(`Assert.${x.literal.value ? 'True' : 'False'}(${actual});`); continue; }
        w.line(`Assert.Equal(${rowValue(x, t, bound, c, test)}, ${actual});`);
    }
}

function enumValue(t: TypeIR, name: string, c: ContextIR): string {
    if (t.kind === 'enum') return `${t.name}.${name}`;
    void c;
    throw new Error(`${name} is no value of ${csType(t, 'event', false)}`);
}

/** The change's constructor arguments in the order the generator declares its members. */
function changeArgs(cmd: CommandIR, a: AggregateIR, target: string | undefined, values: TestValueIR[],
    bound: Map<string, string>, c: ContextIR, test: string): string[] {
    const args: string[] = [];
    if (cmd.kind !== 'create' && !a.perTenant && !cmd.key) args.push(local(target!));
    // a read without `at` (a per-tenant aggregate) is no member of the change: it has no input to pass
    const readNames = cmd.reads.flatMap(r => r.at ? [(r.at as { segments: string[] }).segments[0]] : []);
    const arg = (f: FieldIR) => {
        const v = values.find(x => x.field === f.name);
        if (!v) {
            if (f.type.optional) return f.type.kind === 'builtin' || f.type.kind === 'enum' ? 'null' : 'Option.None';
            throw new Error(`${test}: ${cmd.name} needs ${f.name}`);
        }
        if (v.items) return listValue(v.items, f.type, bound, c, test);
        if (v.binding) return bound.has(v.binding) ? local(v.binding) : enumValue(f.type, v.binding, c);
        return value(v.literal!, f.type, c);
    };
    for (const r of readNames) args.push(arg(cmd.inputs.find(f => f.name === r)!));
    for (const f of cmd.inputs) if (!readNames.includes(f.name)) args.push(arg(f));
    for (const v of values) if (!cmd.inputs.some(f => f.name === v.field)) throw new Error(`${test}: ${cmd.name} has no input ${v.field}`);
    return args;
}
