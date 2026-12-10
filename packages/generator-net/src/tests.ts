// Tests from the model: a rule's examples, and each `test` run through Tarol-Net's pipeline (ChangeTest, the real
// change pipeline on an in-memory store). They live in the context's test project (<Context>.Tests).
import { testEvent, type AggregateIR, type CommandIR, type ContextIR, type FieldIR, type LiteralIR, type TestIR, type TestStepIR, type TestValueIR, type TypeIR } from '@tarol/language';
import { camel, csType, literal, local, pascal } from './csharp.js';
import { HEADER, findingName } from './emit.js';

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

function expected(l: LiteralIR, t: TypeIR): { left: string, right: (actual: string) => string } {
    const lit = literal(l.kind === 'int' && ((t.kind === 'value' ? t.base : t.kind === 'builtin' ? t.name : '') === 'Decimal') ? { kind: 'decimal', value: l.value + '.0' } : l);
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
    w.line(`using ${c.namespace};`);
    w.line('using Tarol.Changes;');
    w.line('using Tarol.Kernel;');
    w.line('using Tarol.Options;');
    w.line('using Tarol.Primitives;');
    const counts = (t: TestIR) => t.steps.some(s => (s.kind === 'given' || s.kind === 'when') && c.commands.find(x => x.name === s.command)?.count);
    if (c.tests.some(t => t.steps.some(s => s.kind === 'finding') || counts(t))) w.line('using Tarol.Queries;');
    w.line('using Tarol.Results;');
    w.line('using Tarol.StronglyTypedId;');
    w.line('using Tarol.Validations;');
    w.line();
    w.line(`namespace ${ns};`);
    w.line();
    w.line(`/// <summary>The tests of ${c.name}'s model, through the change pipeline on an in-memory store.</summary>`);
    w.open(`public sealed class ${c.name}ModelTests`);
    w.line(`private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(${c.name}Json.Default);`);
    for (const t of c.tests) {
        w.line();
        if (t.docs.length > 0) w.line(`/// <summary>${t.docs.join(' ')}</summary>`);
        w.line('[Fact]');
        w.open(`public async Task ${t.name}()`);
        testBody(w, c, t);
        w.close();
    }
    w.close();
    return w.out.join('\n') + '\n';
}

function testBody(w: Lines, c: ContextIR, t: TestIR) {
    const first = t.steps.find((s): s is Extract<TestStepIR, { kind: 'given' | 'when' }> => (s.kind === 'given' || s.kind === 'when') && !!s.time);
    const start = first?.time ? literal(first.time.includes('T') ? { kind: 'datetime', value: first.time } : { kind: 'date', value: first.time }) : 'new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero)';
    // a step's time; a date alone (then finding … at 2026-02-01) is the start of that day, so today is that date
    const timeOf = (time: string) => literal({ kind: 'datetime', value: time.includes('T') ? time : `${time}T00:00` });
    if (t.steps.some(s => s.kind === 'finding')) {
        w.line('var tenant = Id<ITenant>.New();');
        w.line(`var test = ChangeTest.At(${start}, Json).InTenant(tenant);`);
    } else w.line(`var test = ChangeTest.At(${start}, Json).InTenant(Id<ITenant>.New());`);
    // a guard that asks a list (D-58): the change counts the rows of a projection over the test's store, caught up before the step
    const asked = t.steps.flatMap(s => s.kind === 'given' || s.kind === 'when' ? [c.commands.find(x => x.name === s.command)?.count?.rollup.list] : []).find(x => x !== undefined);
    if (asked) {
        w.line(`var asked = ProjectionTest<${asked}Row>.Over(test.Store);`);
        w.line('test.WithServices(asked.Services);');
    }
    let time = start;
    let findings = 0;
    const bound = new Map<string, string>();   // binding → aggregate
    const latest = new Map<string, string>();  // aggregate → its latest binding
    let outcome = 0;
    let current = '';
    let currentTarget: string | undefined;
    let currentAggregate = '';
    for (const s of t.steps) {
        if (s.kind === 'given' || s.kind === 'when') {
            const cmd = c.commands.find(x => x.name === s.command);
            if (!cmd) throw new Error(`${t.name}: unknown command ${s.command}`);
            const a = c.aggregates.find(x => x.name === cmd.aggregate)!;
            if (s.time) w.line(`test.At(${timeOf(s.time)});`);
            if (s.time) time = timeOf(s.time);
            if (cmd.count) w.line('await asked.CatchUp();');
            const target = cmd.kind === 'create' || a.perTenant || cmd.key ? undefined : s.target ?? latest.get(a.name);
            if (cmd.kind !== 'create' && !a.perTenant && !cmd.key && !target) throw new Error(`${t.name}: ${s.command} needs a ${a.name} (on <binding>)`);
            const args = changeArgs(cmd, a, target, s.values, bound, c, t.name);
            const actor = `Actor.User("${s.user ?? 'user'}")`;
            const name = `outcome${++outcome}`;
            w.line(`var ${name} = await test.When(new ${cmd.name}(${args.join(', ')}), ${actor});`);
            if (s.kind === 'given') w.line(`Assert.True(${name}.Result.IsSuccess, $"given ${cmd.name}: {${name}.Result}");`);
            current = name;
            currentTarget = target;
            currentAggregate = a.name;
            // a creation the test expects to fail has no id to bind; a keyed command (key (…)) binds the stream it found or started
            if ((cmd.kind === 'create' || (cmd.key && s.bind)) && !(s.kind === 'when' && t.steps.some(x => x.kind === 'error'))) {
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
                if (x.items) {
                    w.line(`Assert.Equal(${listValue(x.items, f.type, bound, c, t.name)}, ${v}.${pascal(f.name)});`);
                    continue;
                }
                if (x.binding) {
                    if (bound.has(x.binding)) w.line(`Assert.Equal(${local(x.binding)}, ${v}.${pascal(f.name)});`);
                    else w.line(`Assert.Equal(${enumValue(f.type, x.binding, c)}, ${v}.${pascal(f.name)});`);
                    continue;
                }
                const e = expected(x.literal!, f.type);
                w.line(`Assert.Equal(${e.left}, ${e.right(`${v}.${pascal(f.name)}`)});`);
            }
        } else if (s.kind === 'state') {
            const target = s.target ?? currentTarget;
            const agg = target ? bound.get(target) : undefined;
            if (!target || !agg) throw new Error(`${t.name}: then state needs an aggregate (of <binding>)`);
            w.line(`Assert.Equal(${agg}State.${s.state}, test.Load(${local(target)}).State);`);
        }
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
    const readNames = cmd.reads.map(r => (r.at as { segments: string[] }).segments[0]);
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
