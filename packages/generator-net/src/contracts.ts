// The Contracts project (D-46): what the contexts of one application say to each other. Each context's project references
// only it: the contract events' records, the values, enums and records another context names, and a marker class per aggregate
// another context names by id. One folder and one namespace per context: <Root>.Contracts.<Context>.
import type { ContractIR, ContextIR, ModelIR, SharedType } from '@tarol/language';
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
    if (shared.size === 0 && !model.contexts.some(c => c.contracts.length > 0)) return undefined;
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
        if (mine.length === 0 && c.contracts.length === 0) continue;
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

