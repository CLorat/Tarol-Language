// Rollup columns (N-23, D-50): a list counts or collects the rows of another list that refer to its row (Tarol-Net's [Count],
// [Collect]), and a finding asks a reverse question through one. Every check here is triggered by a model that breaks it.
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf, type ContextIR } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = `
context Catalogue
enum Kind: Uses, Feeds
aggregate SoftwareSystem {
  name: String
  supportBy: List<Vendor>
  states Active initial, Retired
  event Added { name: String  supportBy: List<Vendor>  -> Active }
  event Retired { -> Retired }
}
aggregate Vendor { name: String  states Listed initial  event Listed { name: String  -> Listed } }
aggregate Component {
  name: String
  system: SoftwareSystem
  frameworks: List<String>
  kind: Kind
  note: String?
  secret: String? pii
  states Active initial, Retired
  event Added { name: String  system: SoftwareSystem  frameworks: List<String>  kind: Kind  note: String?  secret: String? pii  -> Active }
  event Retired { -> Retired }
}
aggregate Link {
  source: Component
  target: Component
  states Active initial, Removed
  event Linked { source: Component  target: Component  -> Active }
  event Removed { -> Removed }
}
command AddSystem creates SoftwareSystem { name: String  supportBy: List<Vendor>  emits Added from input }
command RetireSystem on SoftwareSystem internal { transitions Active -> Retired  emits Retired { } }
command ListVendor creates Vendor { name: String  emits Listed from input }
command AddComponent creates Component {
  name: String  system: SoftwareSystem  frameworks: List<String>  kind: Kind  note: String?  secret: String? pii
  emits Added from input
}
command RetireComponent on Component { transitions Active -> Retired  emits Retired { } }
command LinkComponents creates Link { source: Component  target: Component  emits Linked from input }
command RemoveLink on Link { transitions Active -> Removed  emits Removed { } }
role Architect {
  can execute AddSystem, ListVendor, AddComponent, RetireComponent, LinkComponents, RemoveLink
  can read SoftwareSystem, Vendor, Component, Link
}
list Systems of SoftwareSystem {
  columns name sort default, supportBy, state,
    count Components by system where state == Active as components sort en "Components" de "Komponenten",
    collect Components.frameworks by system where state == Active as frameworks
  filter components, frameworks
}
list Vendors of Vendor { columns name sort default, count Systems by supportBy as supports, collect Systems.name by supportBy as systems }
list Components of Component { columns name sort default, system, frameworks, kind, state, collect Links.source by target as neededBy }
list Links of Link { columns source, target, state }

/// A component nothing active needs.
finding component-unused warning about Component c
  when c.state == Active and not any(Links where target == c and state == Active)
  names c.name
  en "Nothing needs {name}"
`;

async function load(text = model) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const errorsOf = async (from: string, to: string) => {
    expect(model).toContain(from);
    return (await load(model.replace(from, to))).errors;
};
const list = (c: ContextIR, name: string) => c.lists.find(l => l.name === name)!;

describe('rollup columns', () => {
    it('reads count and collect, with their conditions and the Bool column Tarol-Net filters by', async () => {
        const { errors, model: m } = await load();
        expect(errors).toEqual([]);
        const c = m.contexts[0]!;
        expect(list(c, 'Systems').columns.slice(3).map(x => ({ name: x.name, sort: x.sort, rollup: { ...x.rollup, where: undefined } }))).toEqual([
            { name: 'components', sort: true, rollup: { kind: 'count', list: 'Components', by: 'system', where: undefined, whereColumn: 'systemsComponentsWhere', labels: { en: 'Components', de: 'Komponenten' } } },
            { name: 'frameworks', sort: false, rollup: { kind: 'collect', list: 'Components', by: 'system', member: 'frameworks', where: undefined, whereColumn: 'systemsFrameworksWhere', labels: {} } }
        ]);
        expect(list(c, 'Vendors').columns[1]!.rollup).toEqual({ kind: 'count', list: 'Systems', by: 'supportBy', labels: {} });
    });

    it('writes [Count] and [Collect] in the row, and the conditions in the referencing row', async () => {
        const files = generateNet((await load()).model).get('Catalogue')!.files;
        const systems = files.get('SoftwareSystems/SystemsRow.Projection.cs')!;
        expect(systems).toContain('[Count<ComponentsRow>(nameof(ComponentsRow.System), Where = nameof(ComponentsRow.SystemsComponentsWhere))]\n    [Sort] public int Components { get; init; }');
        expect(systems).toContain('[Collect<ComponentsRow>(nameof(ComponentsRow.System), nameof(ComponentsRow.Frameworks), Where = nameof(ComponentsRow.SystemsFrameworksWhere))]\n    public string[] Frameworks { get; init; } = [];');
        expect(systems).toContain('public enum SystemsSort { Name, Components }');
        expect(systems).toContain('public sealed record Systems(int? Components, string[]? Frameworks, SystemsSort Sort = SystemsSort.Name) : IQuery<SystemsRow>;');
        const components = files.get('Components/ComponentsRow.Projection.cs')!;
        expect(components).toContain('/// <summary>Whether the row counts in Systems.components (a rollup over Components): state == Active.</summary>\n    public bool SystemsComponentsWhere => State == ComponentState.Active;');
        expect(components).toContain('public bool SystemsFrameworksWhere => State == ComponentState.Active;');
        // a list of references counts a row once per id it lists; the ids of the referencing rows' column, collected
        expect(files.get('Vendors/VendorsRow.Projection.cs')).toContain('[Count<SystemsRow>(nameof(SystemsRow.SupportBy))]\n    public int Supports { get; init; }');
        expect(components).toContain('[Collect<LinksRow>(nameof(LinksRow.Target), nameof(LinksRow.Source))]\n    public Guid[] NeededBy { get; init; } = [];');
    });

    it('labels a rollup as a field of the list\'s aggregate, and links collected ids', async () => {
        const files = generateUi((await load()).model);
        expect(files.get('messages.ts')).toContain('"field.SoftwareSystem.components": "Komponenten"');
        const ui = JSON.parse(files.get('tarol-ui.json')!) as { reads: Record<string, { columns: string[], references?: Record<string, string> }> };
        expect(ui.reads['components']!.references).toEqual({ neededBy: 'Component', system: 'SoftwareSystem' });
        expect(ui.reads['systems']!.columns).toEqual(['name', 'supportBy', 'state', 'components', 'frameworks']);
    });

    it('locks what a rollup counts and the condition in the referencing row: a change needs both lists\' next version', async () => {
        const before = lockOf((await load()).model);
        expect(before.lists['Catalogue/Systems']!.columns.find(x => x.name === 'components')).toEqual({ name: 'components', type: 'Int', pii: false, rollup: 'count Components by system where state == Active' });
        expect(before.lists['Catalogue/Systems']!.columns.find(x => x.name === 'frameworks')).toEqual({ name: 'frameworks', type: 'List<String>', pii: false, rollup: 'collect Components.frameworks by system where state == Active' });
        expect(before.lists['Catalogue/Components']!.columns.filter(x => x.name.endsWith('Where'))).toEqual([
            { name: 'systemsComponentsWhere', type: 'Bool', pii: false, derived: 'state == Active' },
            { name: 'systemsFrameworksWhere', type: 'Bool', pii: false, derived: 'state == Active' }
        ]);
        const changed = lockOf((await load(model.replace('count Components by system where state == Active', 'count Components by system where state == Retired'))).model);
        expect(compareLock(before, changed)).toEqual([
            'Catalogue/Components\'s columns changed at version 1: make it version 2 (the projection rebuilds)',
            'Catalogue/Systems\'s columns changed at version 1: make it version 2 (the projection rebuilds)'
        ]);
    });

    it('refuses a rollup Tarol-Net can\'t keep in step', async () => {
        const at = 'count Components by system where state == Active as components sort en "Components" de "Komponenten"';
        expect(await errorsOf(at, 'count Parts by system as components')).toContain('Could not resolve reference to ListDecl named \'Parts\'. If two aggregates declare it, name one: <Aggregate>.Parts.');
        expect(await errorsOf(at, 'count Systems by supportBy as components')).toContain('Systems: count Systems by supportBy: a list rolls up the rows of another list, not its own');
        expect(await errorsOf(at, 'count Components by owner as components')).toContain('Systems: count Components by owner: Components has no column owner');
        expect(await errorsOf(at, 'count Components by name as components')).toContain('Systems: count Components by name: name doesn\'t refer to a SoftwareSystem (it is String); a rollup counts the rows whose column holds this row\'s id');
        expect(await errorsOf(at, 'count Components.name by system as components')).toContain('Systems: count Components.name by system: count takes no column (count Components by system as …; collect Components.name gathers its values)');
        expect(await errorsOf(at, 'collect Components by system as components')).toContain('Systems: collect Components by system: collect names the column it gathers (collect Components.id by system: the rows\' ids)');
        expect(await errorsOf(at, 'collect Components.kind by system as components')).toContain('Systems: collect Components.kind by system: kind is Kind; a collect gathers texts, whole numbers or references (Tarol-Net\'s array columns), not Kind');
        expect((await load(model.replace(at, 'collect Components.secret by system as components').replace('columns name sort default, system,', 'columns name sort default, secret, system,'))).errors)
            .toContain('Systems: collect Components.secret by system: secret is personal data; a rollup holds none');
        expect(await errorsOf(at, 'collect Components.id by system as components sort')).toContain('Systems: components collects a list; a list column is never a sort');
        expect(await errorsOf(at, 'count Components by system as name')).toContain('Systems: count Components by system: Systems has a column name already; name the rollup another way (as …)');
        expect(await errorsOf(at, 'count Components by system where name as components')).toContain('Systems: count Components by system: where name is String, not a condition');
        expect(await errorsOf(at, 'count Components by system where note != null as components')).toContain('Systems: count Components by system: where reads note: a rollup\'s condition reads the columns of Components (a builtin, an enum, the state, a derived or a copied column; add it to the list\'s columns)');
        expect(await errorsOf('collect Links.source by target as neededBy', 'count Systems by name as neededBy')).toContain('Components: count Systems by name: name doesn\'t refer to a Component (it is String); a rollup counts the rows whose column holds this row\'s id');
        // a rollup of a rollup: the stores would not see it change
        expect(await errorsOf('collect Components.frameworks by system where state == Active as frameworks', 'collect Systems.components by supportBy as frameworks'))
            .toContain('Systems: collect Systems.components by supportBy: a list rolls up the rows of another list, not its own');
        expect(await errorsOf('list Vendors of Vendor { columns name sort default, count Systems by supportBy as supports, collect Systems.name by supportBy as systems }',
            'list Vendors of Vendor { columns name sort default, count Systems by supportBy as supports, collect Systems.components by supportBy as systems }'))
            .toContain('Vendors: collect Systems.components by supportBy: components is a rollup of Systems; a rollup reads that list\'s own columns');
    });
});

describe('reverse questions in findings', () => {
    it('answers any(<List> where …) with a count of the finding\'s row, compared as a range', async () => {
        const m = (await load()).model;
        const f = m.contexts[0]!.findings[0]!;
        expect(f.plan!.counts).toEqual([{ column: 'linksCount', bound: 'AtMost', value: 0 }]);
        const cs = generateNet(m).get('Catalogue')!.files;
        const row = cs.get('Components/ComponentUnused.Finding.cs')!;
        expect(row).toContain('[Count<LinksRow>(nameof(LinksRow.Target), Where = nameof(LinksRow.ComponentUnusedFindingLinksCountWhere))]\n    public int LinksCount { get; init; }');
        expect(row).toContain('static (_, q) => q with { Filters = [new("holds", true)], Ranges = [new("links_count", RangeBound.AtMost, 0)] }');
        expect(cs.get('Links/LinksRow.Projection.cs')).toContain('/// <summary>Whether the row counts in the finding component-unused (a rollup over Links): state == Active.</summary>\n    public bool ComponentUnusedFindingLinksCountWhere => State == LinkState.Active;');
    });

    it('reads any as at least one and count(…) compared with a whole number as a range', async () => {
        const at = 'when c.state == Active and not any(Links where target == c and state == Active)';
        const plan = async (to: string) => (await load(model.replace(at, to))).model.contexts[0]!.findings[0]!.plan!;
        expect((await plan('when any(Links where target == c)')).counts).toEqual([{ column: 'linksCount', bound: 'AtLeast', value: 1 }]);
        expect((await plan('when count(Links where target == c) > 2')).counts).toEqual([{ column: 'linksCount', bound: 'Above', value: 2 }]);
        expect((await plan('when 2 > count(Links where target == c)')).counts).toEqual([{ column: 'linksCount', bound: 'Below', value: 2 }]);
        expect((await plan('when count(Links where source == c) == 1 and not any(Links where target == c)')).columns.filter(x => x.rollup).map(x => x.name)).toEqual(['linksCount', 'linksCount2']);
    });

    it('refuses a reverse question the server can\'t read as a range of a rollup', async () => {
        const at = 'when c.state == Active and not any(Links where target == c and state == Active)';
        expect(await errorsOf(at, 'when c.state == Active or not any(Links where target == c)'))
            .toContain('finding component-unused: (c.state == Component.Active) or not any(Links where target == c): a reverse question stands in when on its own, joined to the rest by and (any(<List> where …), not any(…), count(…) > n): the server reads it as a range of a rollup column, not inside or, if or a calculation');
        expect(await errorsOf(at, 'when any(Links where state == Active)')).toContain('finding component-unused: when: any(Links where state == Active): name the one column of Links that refers to c (any(Links where <column> == c and …))');
        expect(await errorsOf(at, 'when any(Links where target == c and source == c)')).toContain('finding component-unused: when: any(Links where (target == c) and (source == c)): name the one column of Links that refers to c (any(Links where <column> == c and …))');
        expect(await errorsOf(at, 'when any(Systems where supportBy == c)')).toContain('finding component-unused: when: any(Systems where supportBy == c): supportBy is a list of references; a reverse question by one isn\'t offered yet (a list may count by it: count Systems by supportBy as …)');
        expect(await errorsOf(at, 'when any(Components where system == c)')).toContain('finding component-unused: when: any(Components where system == c): system doesn\'t refer to a Component (it is SoftwareSystem)');
        expect(await errorsOf(at, 'when any(Links where target == c and c.state == Active)')).toContain('finding component-unused: when: any(Links where (target == c) and (c.state == Active)): the condition reads c, which the rows of Links don\'t hold; only target == c ties them to it');
        expect(await errorsOf(at, 'when all(Links where target == c)')).toContain('finding component-unused: when: all(Links where target == c): a reverse question is any(<List> where …) or count(<List> where …)');
        expect(await errorsOf(at, 'when count(Links where target == c) > c.kind')).toContain('finding component-unused: when: orders Int and Kind');
        expect(await errorsOf('names c.name', 'names c.name, count(Links where target == c) as links')).toContain('finding component-unused: count(Links where target == c): a reverse question stands only in when');
        expect(await errorsOf(at, 'when any(Links where target == c and secret == "x")')).toContain('finding component-unused: count Links by target: where: unknown name secret');
    });

    it('refuses a reverse question outside a finding and a guard', async () => {
        expect(await errorsOf('command RetireComponent on Component { transitions Active -> Retired  emits Retired { } }',
            'command RetireComponent on Component { transitions Active -> Retired  skip when not any(Links where target == this)  emits Retired { } }'))
            .toEqual(expect.arrayContaining([expect.stringContaining('a reverse question (any(<List> where …)) stands only in a finding\'s when or a command\'s guard (any(Links where <column> == this …)); a list counts the rows that refer to its row with a column (count Links by <column> as <name>)')]));
    });
});
