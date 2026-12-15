// The seed loader (D-62): `seed` in a context's block generates `<Context>Seed`, which runs a JSON file of command steps
// through the change pipeline as `Actor.System("Seed")`, and `<Context>.seed.schema.json`, the JSON schema of that file.
// A step is `{ "<Command>": { <input as the API takes it> }, "as": "<name>" }`; a reference to an aggregate of the context is
// written by the name of an item an earlier step created: its title (the input its creation sets the title from) or its `as`.
import type { AggregateIR, CommandIR, ConstraintIR, ContextIR, FieldIR, TypeIR } from '@tarol/language';
import { isText } from '@tarol/language';
import { pascal } from './csharp.js';

/** A member name as System.Text.Json's camel-case policy writes it (the generated JSON context's naming). */
export function jsonName(name: string): string {
    const chars = [...name];
    for (let i = 0; i < chars.length; i++) {
        if (i === 1 && !isUpper(chars[i]!)) break;
        const next = chars[i + 1];
        if (i > 0 && next !== undefined && !isUpper(next)) break;
        chars[i] = chars[i]!.toLowerCase();
    }
    return chars.join('');
}
const isUpper = (ch: string) => ch !== ch.toLowerCase() && ch === ch.toUpperCase();

/** A member of a command's JSON body: the target, a read input or an input. */
interface Member { json: string, type: TypeIR, field?: FieldIR, docs: string[] }

/** What a seed step of a command needs: its body's members, which of them are references, where the created item's name is. */
export interface SeedCommand {
    command: CommandIR;
    aggregate: AggregateIR;
    members: Member[];
    /** Members that name an aggregate of the context (by name in the seed): member → aggregate. */
    references: { json: string, aggregate: string }[];
    /** Members the step must give: neither optional nor a list (an absent list is empty). */
    required: string[];
    lists: string[];
    /** The input whose text the creation sets the aggregate's title from: the created item's name. */
    title?: string;
}

/**
 * The member an aggregate's items are named by: its search title, else the title of its first titled view, else its one-column
 * unique key; a text field of the aggregate (not derived, not a reference).
 */
export function seedTitle(c: ContextIR, a: AggregateIR): string | undefined {
    const candidates = [
        a.search?.find(m => m.title)?.name,
        c.views.find(v => v.aggregate === a.name && v.title !== undefined)?.title,
        a.unique.find(u => u.fields.length === 1)?.fields[0]
    ];
    return candidates.find(n => { const f = n === undefined ? undefined : a.fields.find(x => x.name === n); return !!f && isText(f.type); });
}

export function seedCommands(c: ContextIR): SeedCommand[] {
    return c.commands.map(cmd => {
        const a = c.aggregates.find(x => x.name === cmd.aggregate)!;
        const members: Member[] = [];
        if (cmd.kind !== 'create' && !a.perTenant && !cmd.key)
            members.push({ json: jsonName(a.name), type: { kind: 'id', aggregate: a.name, context: c.name, optional: false }, docs: [`The ${a.name} the command changes.`] });
        // the record lists the read inputs first (emit.ts); a body is read by name, so the members keep the model's order
        for (const f of cmd.inputs) members.push({ json: jsonName(pascal(f.name)), type: f.type, field: f, docs: f.docs });
        const own = (t: TypeIR) => (t.kind === 'id' ? t : t.kind === 'list' && t.element.kind === 'id' ? t.element : undefined);
        const references = members.flatMap(m => {
            const id = own(m.type);
            return id && id.kind === 'id' && id.context === c.name ? [{ json: m.json, aggregate: id.aggregate }] : [];
        });
        const title = cmd.kind === 'create' ? titleInput(c, a, cmd) : undefined;
        return {
            command: cmd, aggregate: a, members, references,
            required: members.filter(m => !m.type.optional && m.type.kind !== 'list').map(m => m.json),
            lists: members.filter(m => m.type.kind === 'list').map(m => m.json),
            title: title === undefined ? undefined : jsonName(pascal(title))
        };
    });
}

/** The input a creation sets the aggregate's title from (`name <- input.name`, or `from input`), when it is a text. */
function titleInput(c: ContextIR, a: AggregateIR, cmd: CommandIR): string | undefined {
    const title = seedTitle(c, a);
    if (title === undefined) return undefined;
    for (const e of cmd.emits.filter(x => !x.entity)) {
        const m = e.mappings.find(x => x.field === title);
        if (!m) continue;
        if (m.value.kind !== 'path' || m.value.head !== 'input' || m.value.segments.length !== 1) return undefined;
        const name = m.value.segments[0]!;
        const f = cmd.inputs.find(x => x.name === name);
        return f && isText(f.type) ? name : undefined;
    }
    return undefined;
}

/** The body of `<Context>.Seed.cs`, the loader: the caller writes the file around it (header, usings, namespace). */
export function seedLoader(c: ContextIR): string[] {
    const out: string[] = [];
    let depth = 0;
    const line = (t = '') => out.push(t === '' ? '' : '    '.repeat(depth) + t);
    const open = (t: string) => { line(t); line('{'); depth++; };
    const close = (suffix = '') => { depth--; line('}' + suffix); };
    const q = (s: string) => JSON.stringify(s);
    const list = (xs: string[]) => `[${xs.map(q).join(', ')}]`;
    const commands = seedCommands(c);

    line('/// <summary>');
    for (const d of c.seed?.docs ?? []) line(`/// ${xmlText(d)}`);
    if ((c.seed?.docs ?? []).length > 0) line('/// <para>');
    line(`/// Runs a seed file (<c>${c.name}.seed.schema.json</c>) through ${c.name}'s commands, as the actor <c>System("Seed")</c>. A step names`);
    line('/// one command with its input as the API takes it; a reference to an item is the name of one an earlier step created: its');
    line('/// title, or the name its step gives it with <c>as</c>. An absent list is empty, an absent optional input none. The first step');
    line('/// that fails stops the seed, naming the step and the refusal.');
    if ((c.seed?.docs ?? []).length > 0) line('/// </para>');
    line('/// </summary>');
    open(`public static class ${c.name}Seed`);
    line(`private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(${c.name}Json.Default);`);
    line();
    line('/// <summary>');
    line('/// Runs the file if the store holds no event yet, never into data in use; also before the host starts, on a new database');
    line('/// whose schema the store creates first (<see cref="TarolStore.IsEmpty"/>).');
    line('/// </summary>');
    line('/// <param name="services">The host\'s services.</param>');
    line('/// <param name="path">The seed file.</param>');
    line('/// <param name="tenant">The tenant to fill, or none.</param>');
    line('/// <param name="cancellationToken">Cancels the run.</param>');
    line('/// <returns><see langword="true"/> when the seed ran, <see langword="false"/> when the store held data.</returns>');
    open('public static async Task<bool> RunIfEmpty(IServiceProvider services, string path, Option<Id<Tarol.Kernel.ITenant>> tenant, CancellationToken cancellationToken)');
    line('if (!await TarolStore.IsEmpty(services, cancellationToken))');
    line('    return false;');
    line('await Run(services, path, tenant, cancellationToken);');
    line('return true;');
    close();
    line();
    line('/// <summary>Runs the file in a scope of the host\'s services, at the host\'s time.</summary>');
    line('/// <param name="services">The host\'s services.</param>');
    line('/// <param name="path">The seed file.</param>');
    line('/// <param name="tenant">The tenant to fill, or none.</param>');
    line('/// <param name="cancellationToken">Cancels the run.</param>');
    line('/// <returns>The number of steps run.</returns>');
    open('public static async Task<int> Run(IServiceProvider services, string path, Option<Id<Tarol.Kernel.ITenant>> tenant, CancellationToken cancellationToken)');
    line('using var scope = services.CreateScope();');
    line('var clock = scope.ServiceProvider.GetService<TimeProvider>() ?? TimeProvider.System;');
    line('await using var file = File.OpenRead(path);');
    line('var context = Tarol.Kernel.OperationContext.Start(Tarol.Kernel.Actor.System("Seed"), tenant, clock);');
    line('return await Run(scope.ServiceProvider.GetRequiredService<ChangePipeline>(), context, file, cancellationToken);');
    close();
    line();
    line('/// <summary>Runs the file\'s steps in order, each through the pipeline in <paramref name="context"/>.</summary>');
    line('/// <param name="pipeline">The change pipeline.</param>');
    line('/// <param name="context">Who runs the steps, in which tenant.</param>');
    line('/// <param name="file">The seed file.</param>');
    line('/// <param name="cancellationToken">Cancels the run.</param>');
    line('/// <returns>The number of steps run.</returns>');
    line('/// <exception cref="InvalidOperationException">A step is malformed, names an unknown item or is refused.</exception>');
    open('public static async Task<int> Run(ChangePipeline pipeline, Tarol.Kernel.OperationContext context, Stream file, CancellationToken cancellationToken)');
    line('var root = await System.Text.Json.Nodes.JsonNode.ParseAsync(file, cancellationToken: cancellationToken);');
    line('var steps = root?["steps"] as System.Text.Json.Nodes.JsonArray ?? throw new InvalidOperationException("seed: the file has no steps");');
    line('var names = new Names();');
    open('for (var number = 1; number <= steps.Count; number++)');
    line('var (command, input, name) = Step(steps[number - 1], number);');
    line('string at;');
    line('Guid id;');
    open('switch (command)');
    for (const s of commands) {
        const cmd = s.command;
        open(`case ${q(cmd.name)}:`);
        line(`at = At(number, command, name${s.title ? ` ?? Text(input, ${q(s.title)})` : ''});`);
        line(`Inputs(input, at, ${list(s.members.map(m => m.json))}, ${list(s.required)}, ${list(s.lists)});`);
        for (const r of s.references) line(`names.Refer(input, ${q(r.json)}, ${q(r.aggregate)}, at);`);
        line(`id = Done(await pipeline.Run(Read<${cmd.name}>(input, at), context, cancellationToken: cancellationToken), at);`);
        line(`names.Add(${q(s.aggregate.name)}, id, ${s.title ? `Text(input, ${q(s.title)})` : 'null'}, name, at);`);
        line('break;');
        close();
    }
    line('default:');
    line(`    throw new InvalidOperationException($"{At(number, command, name)}: {command} is no command of ${c.name}");`);
    close();
    close();
    line('return steps.Count;');
    close();
    line();
    line('// a step: { "<Command>": { …input… }, "as": "<name>" }, with an optional "$comment"');
    open('private static (string Command, System.Text.Json.Nodes.JsonObject Input, string? Name) Step(System.Text.Json.Nodes.JsonNode? node, int number)');
    line('if (node is not System.Text.Json.Nodes.JsonObject step)');
    line('    throw new InvalidOperationException($"seed step {number}: a step is an object");');
    line('var name = step["as"] is { } named ? Text(named) ?? throw new InvalidOperationException($"seed step {number}: \\"as\\" is a name") : null;');
    line('var commands = step.Where(p => p.Key is not ("as" or "$comment")).ToList();');
    line('if (commands is not [var (command, value)])');
    line('    throw new InvalidOperationException($"seed step {number}: a step names one command, not {commands.Count}");');
    line('return value is System.Text.Json.Nodes.JsonObject input ? (command, input, name)');
    line('    : throw new InvalidOperationException($"{At(number, command, name)}: the command\'s input is an object");');
    close();
    line();
    line('private static string At(int number, string command, string? name) => name is null ? $"seed step {number} ({command})" : $"seed step {number} ({command} {name})";');
    line();
    line('// the input\'s members: none unknown, the required ones given, an absent list empty');
    open('private static void Inputs(System.Text.Json.Nodes.JsonObject input, string at, string[] members, string[] required, string[] lists)');
    line('foreach (var (key, _) in input)');
    line('    if (!members.Contains(key))');
    line('        throw new InvalidOperationException($"{at}: no input {key}");');
    line('foreach (var key in required)');
    line('    if (input[key] is null)');
    line('        throw new InvalidOperationException($"{at}: {key} is missing");');
    line('foreach (var key in lists)');
    line('    input[key] ??= new System.Text.Json.Nodes.JsonArray();');
    close();
    line();
    line('// the command from its input, as the API reads it; its values\' rules are checked by the pipeline');
    open('private static T Read<T>(System.Text.Json.Nodes.JsonObject input, string at)');
    open('try');
    line('return System.Text.Json.JsonSerializer.Deserialize(input, (System.Text.Json.Serialization.Metadata.JsonTypeInfo<T>)Json.GetTypeInfo(typeof(T)))');
    line('    ?? throw new InvalidOperationException($"{at}: no input");');
    close();
    open('catch (System.Text.Json.JsonException e)');
    line('throw new InvalidOperationException($"{at}: {e.Message}", e);');
    close();
    close();
    line();
    line('private static Guid Done(Result<ChangeOutcome> result, string at)');
    line('    => result.TryGetValue(out ChangeOutcome outcome) ? outcome.StreamId : throw new InvalidOperationException($"{at}: {result}");');
    line();
    line('private static string? Text(System.Text.Json.Nodes.JsonObject input, string key) => input[key] is { } value ? Text(value) : null;');
    line();
    line('private static string? Text(System.Text.Json.Nodes.JsonNode value)');
    line('    => value is System.Text.Json.Nodes.JsonValue v && v.TryGetValue(out string? text) && text.Length > 0 ? text : null;');
    line();
    line('// the items the steps created, by aggregate and name (a title, or a step\'s "as"); a name two items share names neither');
    open('private sealed class Names');
    line('private readonly Dictionary<(string Aggregate, string Name), Guid?> _ids = [];');
    line('private readonly HashSet<(string Aggregate, string Name)> _given = [];');
    line();
    open('public void Add(string aggregate, Guid id, string? title, string? name, string at)');
    open('if (name is not null)');
    line('if (!_given.Add((aggregate, name)))');
    line('    throw new InvalidOperationException($"{at}: an earlier step named a {aggregate} {name}");');
    line('_ids[(aggregate, name)] = id;');
    close();
    line('// a name given with "as" wins over another item\'s title');
    line('if (title is null || title == name || _given.Contains((aggregate, title)))');
    line('    return;');
    line('_ids[(aggregate, title)] = _ids.TryGetValue((aggregate, title), out var other) && other != id ? null : id;');
    close();
    line();
    line('// a reference by name, as the id the API takes; a list of them; none (absent or null)');
    open('public void Refer(System.Text.Json.Nodes.JsonObject input, string key, string aggregate, string at)');
    open('switch (input[key])');
    line('case null:');
    line('    return;');
    line('case System.Text.Json.Nodes.JsonArray items:');
    line('    for (var i = 0; i < items.Count; i++)');
    line('        items[i] = Id(items[i], aggregate, at);');
    line('    return;');
    line('default:');
    line('    input[key] = Id(input[key], aggregate, at);');
    line('    return;');
    close();
    close();
    line();
    open('private System.Text.Json.Nodes.JsonNode Id(System.Text.Json.Nodes.JsonNode? node, string aggregate, string at)');
    line('var name = node is null ? null : Text(node);');
    line('if (name is null)');
    line('    throw new InvalidOperationException($"{at}: a {aggregate} is named by a text");');
    line('if (!_ids.TryGetValue((aggregate, name), out var id))');
    line('    throw new InvalidOperationException($"{at}: unknown {aggregate} {name}");');
    line('return id is { } found ? System.Text.Json.Nodes.JsonValue.Create(found.ToString())');
    line('    : throw new InvalidOperationException($"{at}: two items are named {aggregate} {name}; name one with \\"as\\"");');
    close();
    close();
    close();
    return out;
}

const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---- the schema ----

type Schema = Record<string, unknown>;

/** `<Context>.seed.schema.json`: the seed file's JSON schema (draft 2020-12). */
export function seedSchema(c: ContextIR): string {
    const steps = seedCommands(c).map(s => {
        const properties: Record<string, Schema> = {};
        for (const m of s.members) {
            const ref = s.references.find(r => r.json === m.json);
            const schema = typeSchema(c, m.type, m.field?.constraints ?? [], ref?.aggregate);
            const docs = m.docs.join(' ');
            properties[m.json] = docs ? { description: docs, ...schema } : schema;
        }
        const input: Schema = { type: 'object', properties, additionalProperties: false };
        if (s.required.length > 0) input.required = s.required;
        const step: Schema = {
            type: 'object',
            properties: {
                [s.command.name]: input,
                as: { type: 'string', minLength: 1, description: `A name for the ${s.aggregate.name}, for later steps to refer to it by.` },
                $comment: { type: 'string' }
            },
            required: [s.command.name],
            additionalProperties: false
        };
        const docs = s.command.docs.join(' ');
        return docs ? { description: docs, ...step } : step;
    });
    const schema: Schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: `${c.name}.seed.schema.json`,
        title: `The seed of ${c.name}`,
        description: `Steps run in order through ${c.name}'s commands (${c.name}Seed): { "<Command>": { …input… }, "as": "<name>" }. `
            + 'A reference to an item is the name of one an earlier step created: its title, or its step\'s "as".',
        type: 'object',
        properties: { $schema: { type: 'string' }, $comment: { type: 'string' }, steps: { type: 'array', items: { oneOf: steps } } },
        required: ['steps'],
        additionalProperties: false
    };
    return JSON.stringify(schema, null, 2) + '\n';
}

function typeSchema(c: ContextIR, t: TypeIR, own: ConstraintIR[], reference?: string): Schema {
    let s: Schema;
    switch (t.kind) {
        case 'builtin': s = builtinSchema(t.name, own); break;
        case 'value': {
            const v = c.values.find(x => x.name === t.name);
            s = builtinSchema(t.base, [...(v?.constraints ?? []), ...own]);
            break;
        }
        case 'enum': s = { enum: c.enums.find(e => e.name === t.name)?.members.map(m => m.name) ?? [] }; break;
        case 'id': s = t.context === c.name
            ? { type: 'string', minLength: 1, description: `The name of a ${t.aggregate} an earlier step created.` }
            : { type: 'string', format: 'uuid', description: `The id of a ${t.aggregate} of ${t.context}.` };
            break;
        case 'list': {
            s = { type: 'array', items: typeSchema(c, t.element, [], reference) };
            for (const k of own) {
                if (k.kind === 'count') { s.minItems = k.min; s.maxItems = k.max; }
                if (k.kind === 'notEmpty') s.minItems = 1;
            }
            break;
        }
        case 'record': {
            const r = c.records.find(x => x.name === t.name);
            const properties: Record<string, Schema> = {};
            for (const f of r?.fields ?? []) properties[jsonName(pascal(f.name))] = typeSchema(c, f.type, f.constraints);
            const required = (r?.fields ?? []).filter(f => !f.type.optional).map(f => jsonName(pascal(f.name)));
            s = { type: 'object', properties, additionalProperties: false, ...(required.length > 0 ? { required } : {}) };
            break;
        }
    }
    if (!t.optional) return s;
    if (typeof s.type === 'string') return { ...s, type: [s.type, 'null'] };
    if (Array.isArray(s.enum)) return { ...s, enum: [...s.enum, null] };
    return { anyOf: [s, { type: 'null' }] };
}

function builtinSchema(name: string, constraints: ConstraintIR[]): Schema {
    const s: Schema = (() => {
        switch (name) {
            case 'Int': case 'Long': return { type: 'integer' };
            case 'Decimal': return { type: 'number' };
            case 'Bool': return { type: 'boolean' };
            case 'Date': return { type: 'string', format: 'date' };
            case 'DateTime': return { type: 'string', format: 'date-time' };
            case 'Time': return { type: 'string', pattern: '^\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?$' };
            case 'Duration': return { type: 'string', pattern: '^-?(\\d+\\.)?\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?$' };
            case 'Guid': return { type: 'string', format: 'uuid' };
            default: return { type: 'string' };
        }
    })();
    const text = s.type === 'string' && (name === 'String' || name === 'Text' || name === 'User');
    for (const k of constraints) {
        if (k.kind === 'length' && text) { if (k.min !== undefined) s.minLength = k.min; s.maxLength = k.max; }
        else if (k.kind === 'notEmpty' && text) s.minLength = 1;
        else if (k.kind === 'pattern' && text) s.pattern = k.pattern;
        else if (k.kind === 'email' && text) s.format = 'email';
        else if (k.kind === 'range' && !text) { s.minimum = Number(k.min); s.maximum = Number(k.max); }
        else if (k.kind === 'min' && !text) s.minimum = Number(k.value);
        else if (k.kind === 'max' && !text) s.maximum = Number(k.value);
    }
    return s;
}
