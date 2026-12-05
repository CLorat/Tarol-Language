// List columns (D-29, Tarol-Atlas request 04): a list of values is an array column (set filters, never a sort), a list of records
// is kept in the row's JSON (returned, never filtered). The row's When methods keep both in step with the events.
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (list = 'columns name sort default, kinds, tags, owners, uses', tagBase = 'String') => `
context Catalogue
value Tag: ${tagBase} (length 1..20)
enum Kind: Service, Library
record FrameworkUse { framework: String  major: Int }
aggregate Team { name: String  event Added { name: String } }
aggregate Component {
  name: String
  kinds: List<Kind>
  tags: List<Tag>
  owners: List<Team>
  uses: List<FrameworkUse>
  event Added { name: String  kinds: List<Kind>  tags: List<Tag>  owners: List<Team> }
  event Tagged { tags: List<Tag> }
  event Retagged { newTags: List<Tag>  apply tags <- event.newTags }
  event FrameworkUsed { framework: String  major: Int  add uses { framework <- event.framework  major <- event.major } }
  event FrameworkUpgraded { framework: String  major: Int  update uses where u => u.framework == event.framework { major <- event.major } }
  event FrameworkDropped { framework: String  remove uses where u => u.framework == event.framework }
}
command AddTeam creates Team { name: String  emits Added { name <- input.name } }
command AddComponent creates Component {
  name: String
  kinds: List<Kind>
  tags: List<Tag>
  owners: List<Team>
  emits Added { name <- input.name  kinds <- input.kinds  tags <- input.tags  owners <- input.owners }
}
list Components of Component {
  ${list}
}
role Architect { can execute AddTeam, AddComponent  can read Team, Component }
`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text }]);
    return r;
}

async function errors(text: string) {
    return (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
}

async function row(text = model()) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return generateNet(r.model).get('Catalogue')!.files.get('Components/ComponentsRow.Projection.cs')!;
}

describe('list columns', () => {
    it('writes a list of values as an array column and a list of records as a JSON-only member', async () => {
        const text = await row();
        // enum[] (stored as int[]), a value object of a string as string[], ids as Guid[], records in the row's JSON
        expect(text).toContain('public sealed partial record ComponentsRow(Guid Id, [Sort] string Name, Kind[] Kinds, string[] Tags, Guid[] Owners, IReadOnlyList<FrameworkUse> Uses)');
        expect(text).toContain('public static ComponentsRow Empty(RecordedEvent r) => new(r.StreamId, "", [], [], [], []);');
    });

    it('keeps the columns in step with same-name fields, apply, add, update and remove', async () => {
        const text = await row();
        expect(text).toContain('public ComponentsRow When(Component.Added e) => this with { Name = e.Name, Kinds = [.. e.Kinds], Tags = [.. e.Tags.Select(static v => v.Value)], Owners = [.. e.Owners.Select(static v => v.Value)] };');
        expect(text).toContain('public ComponentsRow When(Component.Tagged e) => this with { Tags = [.. e.Tags.Select(static v => v.Value)] };');
        expect(text).toContain('public ComponentsRow When(Component.Retagged e) => this with { Tags = [.. e.NewTags.Select(static v => v.Value)] };');
        expect(text).toContain('public ComponentsRow When(Component.FrameworkUsed e) => this with { Uses = [.. Uses, new FrameworkUse(e.Framework, e.Major)] };');
        expect(text).toContain('public ComponentsRow When(Component.FrameworkUpgraded e) => this with { Uses = [.. Uses.Select(u => u.Framework == e.Framework ? u with { Major = e.Major } : u)] };');
        expect(text).toContain('public ComponentsRow When(Component.FrameworkDropped e) => this with { Uses = [.. Uses.Where(u => !(u.Framework == e.Framework))] };');
    });

    it('filters an array column with a set filter: no request parameter until Tarol-Net binds one (N-19)', async () => {
        expect(await errors(model('columns name sort default, tags\n  filter tags')))
            .toEqual([expect.stringContaining('Components: filter tags: tags is an array column; Tarol-Net filters it with a set filter (ListQuery.Sets, IListScope) but its list endpoints bind no set filter from the request yet (framework change N-19)')]);
    });

    it('refuses a sort on a list column', async () => {
        expect(await errors(model('columns name, tags sort default')))
            .toEqual([expect.stringContaining('Components: tags is a list; a list column is never a sort')]);
        expect(await errors(model('columns name, uses sort')))
            .toEqual([expect.stringContaining('Components: uses is a list; a list column is never a sort')]);
    });

    it('refuses a filter on a list of records: it is kept in the row\'s JSON only', async () => {
        expect(await errors(model('columns name sort default, uses\n  filter uses')))
            .toEqual([expect.stringContaining('Components: filter uses: uses is a List<FrameworkUse>, kept in the row\'s JSON only; it can\'t be filtered')]);
    });

    it('refuses a statement on a list column that reads a field the row doesn\'t hold as the aggregate does', async () => {
        const text = model('columns name sort default, uses').replace('add uses { framework <- event.framework', 'add uses { framework <- name');
        expect(await errors(text)).toEqual([]);                    // name is a column of plain type: the row reads it as it is
        expect(await errors(text.replace('columns name sort default, uses', 'columns uses'))).toEqual([expect.stringContaining(
            'Components: column uses follows Component.FrameworkUsed, whose add uses reads name: a row has only its columns; read the event, or a column it holds as the aggregate does (a builtin, an enum or a list of records)')]);
    });

    it('refuses an event that changes a list column twice: the row takes one statement per event', async () => {
        const twice = model('columns name sort default, uses').replace('remove uses where u => u.framework == event.framework }', 'remove uses where u => u.framework == event.framework  add uses { framework <- event.framework  major <- 0 } }');
        expect(await errors(twice))
            .toEqual([expect.stringContaining('Components: column uses follows Component.FrameworkDropped, which changes uses 2 times: the row takes one statement per event')]);
        const both = model('columns name sort default, tags').replace('event Tagged { tags: List<Tag> }', 'event Tagged { tags: List<Tag>  apply tags <- event.tags }');
        expect(await errors(both))
            .toEqual([expect.stringContaining('Components: column tags follows Component.Tagged, which sets tags and changes it again')]);
    });

    it('refuses personal data in a list column', async () => {
        const text = model('columns name sort default, tags').replace('tags: List<Tag>\n  owners', 'tags: List<Tag>? pii\n  owners')
            .replace('event Added { name: String  kinds: List<Kind>  tags: List<Tag>', 'event Added { name: String  kinds: List<Kind>  tags: List<Tag>? pii')
            .replace('event Tagged { tags: List<Tag> }', 'event Tagged { tags: List<Tag>? pii }')
            .replace('event Retagged { newTags: List<Tag>  apply tags <- event.newTags }', '')
            .replace('  tags: List<Tag>\n  owners: List<Team>\n  emits', '  tags: List<Tag>?\n  owners: List<Team>\n  emits');
        expect(await errors(text)).toEqual([expect.stringContaining('Components: tags is personal data in a list; a list column holds none yet')]);
    });
});

describe('list columns in tarol.lock.json', () => {
    async function lock(text: string) {
        const r = await load(text);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        return lockOf(r.model);
    }

    it('records how a list column is stored', async () => {
        expect((await lock(model())).lists['Catalogue/Components']!.columns).toEqual([
            { name: 'name', type: 'String', pii: false },
            { name: 'kinds', type: 'List<Kind>', pii: false, column: 'int[]' },
            { name: 'tags', type: 'List<Tag>', pii: false, column: 'text[]' },
            { name: 'owners', type: 'List<Team>', pii: false, column: 'uuid[]' },
            { name: 'uses', type: 'List<FrameworkUse>', pii: false, column: 'json' }
        ]);
    });

    it('needs the next version when an array column changes, even when the model\'s type name stays', async () => {
        const old = await lock(model());
        // Tag becomes a number: still List<Tag>, but the column is bigint[] now
        expect(compareLock(old, await lock(model(undefined, 'Long').replace('(length 1..20)', ''))))
            .toEqual([expect.stringContaining('Catalogue/Components\'s columns changed at version 1: make it version 2')]);
        expect(compareLock(old, await lock(model(undefined, 'Long').replace('(length 1..20)', '').replace('list Components of Component {', 'list Components of Component version 2 {')))).toEqual([]);
    });
});
