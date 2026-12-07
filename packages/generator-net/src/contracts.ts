// The Contracts project (D-46): what the contexts of one application say to each other. Each context's project references
// only it: the contract events' records, the values, enums and records another context names, and a marker class per aggregate
// another context names by id. One folder and one namespace per context: <Root>.Contracts.<Context>.
import type { ContractCommandIR, ContractIR, ContractQueryIR, ContextIR, ModelIR, SharedType, TypeIR } from '@tarol/language';
import { contractsNamespace, sharedTypes } from '@tarol/language';
import { csType, pascal, useContext, xml } from './csharp.js';
import { constraintAttributes, HEADER, Writer, type NetOutput } from './emit.js';

const USINGS = ['System.Text.Json.Serialization', 'Tarol.Options', 'Tarol.Primitives', 'Tarol.StronglyTypedId', 'Tarol.Validations'];

const file = (namespace: string, body: (w: Writer) => void) => {
    const w = new Writer();
    w.line(HEADER);
    w.line(`namespace ${namespace};`).line();
    body(w);
    return w.text();
};

/** The Contracts project's files, or undefined when the contexts share nothing. */
export function generateContracts(model: ModelIR, shared: Map<string, SharedType> = sharedTypes(model)): NetOutput | undefined {
    if (shared.size === 0 && !model.contexts.some(c => c.contracts.length > 0 || c.queries.length > 0 || c.contractCommands.length > 0)) return undefined;
    const ns = contractsNamespace(model);
    const files = new Map<string, string>();
    const namespaces = new Map(model.contexts.map(x => [x.name, x.namespace]));
    const keys = new Set([...shared.values()].filter(t => t.kind !== 'marker').map(t => `${t.context}/${t.name}`));
    const w = new Writer();
    w.line(HEADER);
    for (const u of USINGS) w.line(`global using ${u};`);
    files.set('Contracts.Usings.cs', w.text());
    for (const c of model.contexts) {
        const mine = [...shared.values()].filter(t => t.context === c.name);
        if (mine.length === 0 && c.contracts.length === 0 && c.queries.length === 0 && c.contractCommands.length === 0) continue;
        // written as the context writes them: its own types by name (this namespace), the others' in full
        useContext(c.name, namespaces, ns, keys);
        const here = `${ns}.${c.name}`;
        for (const t of mine.filter(x => x.kind === 'value')) {
            const v = c.values.find(x => x.name === t.name)!;
            const base = csType({ kind: 'builtin', name: v.base, optional: false }, 'state', false);
            const attrs = constraintAttributes(v);
            files.set(`${c.name}/${v.name}.Value.cs`, file(here, x => {
                x.docs(v.docs);
                x.line(`public readonly partial record struct ${v.name}(${attrs.length > 0 ? `[${attrs.join(', ')}] ` : ''}${base} Value);`);
            }));
        }
        const enums = mine.filter(x => x.kind === 'enum').map(t => c.enums.find(x => x.name === t.name)!);
        const records = mine.filter(x => x.kind === 'record').map(t => c.records.find(x => x.name === t.name)!);
        if (enums.length + records.length > 0) files.set(`${c.name}/${c.name}.Values.cs`, file(here, x => {
            enums.forEach((e, i) => {
                if (i > 0) x.line();
                x.docs(e.docs);
                x.line(`[JsonConverter(typeof(JsonStringEnumConverter<${e.name}>))]`);
                x.line(`public enum ${e.name} { ${e.members.map(m => m.name).join(', ')} }`);
            });
            records.forEach((r, i) => {
                if (i > 0 || enums.length > 0) x.line();
                x.docs(r.docs);
                const fields = r.fields.map(f => `${f.pii ? '[property: PersonalData] ' : ''}${csType(f.type, 'event', f.pii)} ${pascal(f.name)}`);
                x.line(`public sealed partial record ${r.name}(${fields.join(', ')}) : IValidatable;`);
            });
        }));
        const markers = mine.filter(x => x.kind === 'marker');
        if (markers.length > 0) files.set(`${c.name}/${c.name}.Markers.cs`, file(here, x => {
            markers.forEach((m, i) => {
                if (i > 0) x.line();
                x.line(`/// <summary>The ${m.name} of ${c.name} as other contexts name it: an Id&lt;${m.name}&gt; holds the Guid of a ${c.namespace}.${m.name}.</summary>`);
                x.line(`public sealed class ${m.name};`);
            });
        }));
        for (const k of c.contracts) files.set(`${c.name}/${k.name}V${k.version}.Contract.cs`, file(here, x => contractRecord(x, c, k)));
        for (const q of c.queries) files.set(`${c.name}/${q.name}V${q.version}.Query.cs`, file(here, x => queryRecords(x, c, q)));
        for (const k of c.contractCommands) files.set(`${c.name}/${k.name}V${k.version}.Command.cs`, file(here, x => commandRecords(x, c, k)));
    }
    return { files, tests: new Map(), holes: [] };
}

function contractRecord(w: Writer, c: ContextIR, k: ContractIR) {
    w.line('/// <summary>');
    for (const d of k.docs.length > 0 ? k.docs : [`${c.name}'s contract event ${k.name}, version ${k.version}: ${k.aggregate}.${k.event}.`]) w.line(`/// ${xml(d)}`);
    w.line(`/// Message type <c>${k.topic}</c>, version ${k.version}; published by ${c.name}, consumed by the contexts that react to it.`);
    w.line('/// </summary>');
    const fields = k.fields.map(f => `${csType(f.field.type, 'event', false)} ${pascal(f.field.name)}`);
    w.line(`public sealed record ${k.name}V${k.version}(${fields.join(', ')});`);
}


/**
 * A contract query's value as it travels (D-47): as the list's row stores it, but an id as an id (Id<T>, the Contracts
 * project's marker) and an absent value as null. Written in the context's names (useContext).
 */
export function travelType(t: TypeIR): string {
    const base = t.kind === 'value' ? csType({ kind: 'builtin', name: t.base, optional: false }, 'row', false)
        : t.kind === 'id' ? csType({ ...t, optional: false }, 'event', false) : csType({ ...t, optional: false }, 'row', false);
    return t.optional ? `${base}?` : base;
}

function queryRecords(w: Writer, c: ContextIR, q: ContractQueryIR) {
    const name = `${q.name}V${q.version}`;
    w.line('/// <summary>');
    for (const d of q.docs.length > 0 ? q.docs : [`${c.name}'s contract query ${q.name}, version ${q.version}.`]) w.line(`/// ${xml(d)}`);
    w.line(`/// Answered by ${c.name} from its list ${q.list}; another context asks it through <see cref="I${name}Port"/>.`);
    w.line('/// </summary>');
    w.line(`public sealed record ${name}(${q.params.map(p => `${travelType(p.type)} ${pascal(p.name)}`).join(', ')});`);
    w.line();
    w.line(`/// <summary>A row of the answer to <see cref="${name}"/>: one row of ${c.name}'s list ${q.list}.</summary>`);
    w.line(`public sealed record ${name}Row(${['Guid Id', ...q.columns.map(x => `${travelType(x.type)} ${pascal(x.name)}`)].join(', ')});`);
    w.line();
    w.line(`/// <summary>Asks ${c.name} <see cref="${name}"/>; ${c.name}'s adapter answers it (Add${c.name}Contracts registers it in the host).</summary>`);
    w.open(`public interface I${name}Port`);
    w.line(`/// <summary>Every row of the tenant's list that matches the query, as it is now.</summary>`);
    w.line(`/// <param name="query">The query.</param>`);
    w.line(`/// <param name="tenant">The tenant (<see cref="Guid.Empty"/> in a single-tenant application).</param>`);
    w.line(`/// <param name="cancellationToken">Cancels the read.</param>`);
    w.line(`/// <returns>The rows.</returns>`);
    w.line(`ValueTask<IReadOnlyList<${name}Row>> Ask(${name} query, Guid tenant, CancellationToken cancellationToken);`);
    w.close();
}

function commandRecords(w: Writer, c: ContextIR, k: ContractCommandIR) {
    const name = `${k.name}V${k.version}`;
    w.line('/// <summary>');
    for (const d of k.docs.length > 0 ? k.docs : [`${c.name}'s contract command ${k.name}, version ${k.version}.`]) w.line(`/// ${xml(d)}`);
    w.line(`/// ${c.name} runs it as its change ${k.change}: sent in process through <see cref="I${name}Port"/>, or as the message`);
    w.line(`/// <c>&lt;sender&gt;.${k.topic}</c>, version ${k.version}, which a sending context publishes under its own prefix and ${c.name} consumes.`);
    w.line('/// </summary>');
    w.line(`public sealed record ${name}(${k.fields.map(f => `${csType(f.type, 'input', false)} ${pascal(f.name)}`).join(', ')});`);
    w.line();
    w.line(`/// <summary>Sends ${c.name} <see cref="${name}"/> in process; ${c.name}'s adapter runs it (Add${c.name}Contracts registers it in the host).</summary>`);
    w.open(`public interface I${name}Port`);
    w.line(`/// <summary>Runs the command in ${c.name} as a system actor: accepted, or refused with the reason.</summary>`);
    w.line(`/// <param name="command">The command.</param>`);
    w.line(`/// <param name="tenant">The tenant (<see cref="Guid.Empty"/> in a single-tenant application).</param>`);
    w.line(`/// <param name="key">The sender's key for this request: the same key runs it once; <see langword="null"/>: no deduplication.</param>`);
    w.line(`/// <param name="cancellationToken">Cancels the call.</param>`);
    w.line(`/// <returns>Success, or the violation that refused it.</returns>`);
    w.line(`ValueTask<global::Tarol.Results.Result> Send(${name} command, Guid tenant, string? key, CancellationToken cancellationToken);`);
    w.close();
}
