// Copied columns (D-34, Tarol-Atlas request Net 03): a list's column copied from the row of the referenced aggregate's list,
// kept in step by Tarol-Net ([From<TRow>]), so a list of components shows and sorts by its system's name.
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (components: string, more = '') => `context Map
value SystemName: String (length 1..80)
aggregate System2 {
  name: SystemName
  lead: Component?
  note: String?
  secret: String? pii
  tags: List<String>
  flag: Bool
  derived short: Bool = flag == true
  event Planned { name: SystemName }
}
aggregate Component {
  system: System2
  other: System2?
  name: String
  count: Int
  event Added { system: System2  name: String }
}
aggregate Link {
  source: Component
  event Linked { source: Component }
}
command PlanSystem creates System2 { name: SystemName  emits Planned { name <- input.name } }
command AddComponent creates Component { system: System2  name: String  emits Added { system <- input.system  name <- input.name } }
command LinkIt creates Link { source: Component  emits Linked { source <- input.source } }
role Editor claim "editor" { can execute PlanSystem, AddComponent, LinkIt  can read System2, Component, Link }
list Systems of System2 { columns name sort default, note, secret, tags, flag, short, lead }
list Components of Component {
  ${components}
}
${more}`;

async function load(components: string, more = '') {
    const r = await loadTexts([{ path: 'map.tarol', text: model(components, more) }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, model: r.model, out: errors.length ? undefined : generateNet(r.model).get('Map') };
}

describe('copied columns', () => {
    it('writes a [From] member, a sort and a filter over it', async () => {
        const { errors, out } = await load('columns system, name, system.name sort default\n  filter systemName');
        expect(errors).toEqual([]);
        const row = out!.files.get('Components/ComponentsRow.Projection.cs')!;
        expect(row).toContain('public sealed partial record ComponentsRow(Guid Id, Guid System, string Name)');
        expect(row).toContain('    [From<SystemsRow>(nameof(System), nameof(SystemsRow.Name))]\n    [Sort] public string SystemName { get; init; } = "";');
        expect(row).toContain('public enum ComponentsSort { SystemName }');
        expect(row).toContain('public sealed record Components(string? SystemName, ComponentsSort Sort = ComponentsSort.SystemName) : IQuery<ComponentsRow>;');
    });

    it('names a copy with as, takes an optional reference and value, and copies a copy (a chain)', async () => {
        const { errors, out } = await load('columns system, other, name sort default, system.name, other.note as otherNote',
            'list Links of Link { columns source, source.systemName as sourceSystem }');
        expect(errors).toEqual([]);
        const row = out!.files.get('Components/ComponentsRow.Projection.cs')!;
        expect(row).toContain('[From<SystemsRow>(nameof(Other), nameof(SystemsRow.Note))]\n    public string? OtherNote { get; init; }\n');
        expect(out!.files.get('Links/LinksRow.Projection.cs')).toContain('[From<ComponentsRow>(nameof(Source), nameof(ComponentsRow.SystemName))]\n    public string SourceSystem { get; init; } = "";');
    });

    it('takes the list from `from` where two lists of the aggregate have the column', async () => {
        const more = 'list SystemNames of System2 { columns name }';
        expect((await load('columns system, system.name', more)).errors)
            .toEqual(['Components: system.name: Systems and SystemNames of System2 have a column name; name one (system.name from Systems), or mark one picker']);
        const { errors, out } = await load('columns system, system.name from SystemNames', more);
        expect(errors).toEqual([]);
        expect(out!.files.get('Components/ComponentsRow.Projection.cs')).toContain('[From<SystemNamesRow>(nameof(System), nameof(SystemNamesRow.Name))]');
    });

    it('takes the picker\'s list where two lists of the aggregate have the column and one is the picker (D-64)', async () => {
        const { errors, out } = await load('columns system, system.name', 'list SystemNames of System2 { columns name  picker }');
        expect(errors).toEqual([]);
        expect(out!.files.get('Components/ComponentsRow.Projection.cs')).toContain('[From<SystemNamesRow>(nameof(System), nameof(SystemNamesRow.Name))]');
    });

    it.each([
        ['columns system, missing.name', 'Components: missing.name: Component has no field missing'],
        ['columns system, name, name.length', 'Components: name.length: name is no reference to an aggregate; a column is copied through one'],
        ['columns system.name', 'Components: system.name: the copy follows system; add system to the columns'],
        ['columns system, system.count', 'Components: system.count: no list of System2 has a column count; add it to one, the copy reads that list\'s row'],
        ['columns system, system.name from Components', 'Components: system.name from Components: Components is no list of System2'],
        ['columns system, system.short', 'Components: system.short: Systems.short is derived (computed in the row); copy a stored column'],
        ['columns system, system.tags', 'Components: system.tags: Systems.tags is a list; a copy is one value'],
        ['columns system, system.secret', 'Components: system.secret: Systems.secret is personal data; a copy holds none'],
        ['columns system, system.note sort', 'Components: sort column systemNote must be required and not personal data'],
        ['columns system, name, system.name as name', 'Components: system.name: Components has a column name already; name the copy (system.name as …)'],
    ])('refuses %s', async (columns, message) => {
        expect((await load(columns)).errors).toEqual([message]);
    });

    it('refuses copies that lead in a circle', async () => {
        const text = model('columns system, system.leadName as systemLead').replace(
            'list Systems of System2 { columns name sort default, note, secret, tags, flag, short, lead }',
            'list Systems of System2 { columns name sort default, lead, lead.systemLead as leadName }');
        const r = await loadTexts([{ path: 'map.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([
            'Systems: lead.systemLead: the copies lead in a circle',
            'Components: system.leadName: the copies lead in a circle',
        ]);
    });

    it('needs the next version of the list for a new copy (the projection rebuilds)', async () => {
        const before = (await load('columns system, name')).model;
        const after = (await load('columns system, name, system.name')).model;
        expect(compareLock(lockOf(before), lockOf(after))).toEqual(["Map/Components's columns changed at version 1: make it version 2 (the projection rebuilds)"]);
        expect(lockOf(after).lists['Map/Components']!.columns.at(-1)).toEqual({ name: 'systemName', type: 'SystemName', pii: false, copied: 'system.name from Systems' });
    });
});
