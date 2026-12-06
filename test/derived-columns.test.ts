// map(list, x => …), derived list columns and apply on a column (D-30): the steps request 04 left after list columns (D-29).
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (list = 'columns name sort default, uses, majors, total', derived = 'derived majors: List<Major> = map(uses, u => u.major)') => `
context Catalogue
value Major: Int (min 0)
enum Framework: DotNet, Java
record FrameworkUse { framework: Framework  major: Major }
aggregate Component {
  name: String
  uses: List<FrameworkUse>
  total: Int
  label: String
  event Added { name: String }
  event FrameworkUsed { framework: Framework  major: Major
    add uses { framework <- event.framework  major <- event.major }
    apply total <- total + 1 }
  event Renamed { newName: String  apply name <- event.newName }
  event Labelled { label: String  apply total <- total + count(uses) }
  ${derived}
  derived dotnet: Bool = any(uses, u => u.framework == DotNet)
}
command AddComponent creates Component { name: String  emits Added { name <- input.name } }
list Components of Component {
  ${list}
}
role Architect { can execute AddComponent  can read Component }
`;

async function load(text: string) {
    return loadTexts([{ path: 'catalogue.tarol', text }]);
}

async function errors(text: string) {
    return (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
}

async function files(text = model()) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return generateNet(r.model).get('Catalogue')!.files;
}

describe('map', () => {
    it('makes a list of each element\'s value', async () => {
        const aggregate = (await files()).get('Components/Component.Aggregate.cs')!;
        expect(aggregate).toContain('public IReadOnlyList<Major> Majors => [.. Uses.Select(u => u.Major)];');
    });

    it('takes a list and a value of its element', async () => {
        expect(await errors(model(undefined, 'derived majors: List<Major> = map(total, u => u.major)')))
            .toEqual([expect.stringContaining('Component.majors: map takes a list, not Int')]);
        expect(await errors(model(undefined, 'derived majors: List<Major> = map(uses)')))
            .toEqual([expect.stringContaining('Component.majors: map(list, x => …) takes a list and a value of its element')]);
        expect(await errors(model(undefined, 'derived majors: List<String> = map(uses, u => u.major)')))
            .toEqual([expect.stringContaining('Component.majors is List<String>, the value is List<Major>')]);
    });
});

describe('derived columns', () => {
    it('writes a derived member as a computed member of the row: an array column, never stored by an event', async () => {
        const row = (await files()).get('Components/ComponentsRow.Projection.cs')!;
        expect(row).toContain('public sealed partial record ComponentsRow(Guid Id, [Sort] string Name, IReadOnlyList<FrameworkUse> Uses, int Total)');
        // a list of a value object of an int: its base values, an array column
        expect(row).toContain('public int[] Majors => [.. Uses.Select(u => u.Major).Select(static v => v.Value)];');
        expect(row).toContain('public static ComponentsRow Empty(RecordedEvent r) => new(r.StreamId, "", [], default);');
    });

    it('filters a scalar derived column; refuses a sort on a derived column and filters a derived array (N-19)', async () => {
        const text = (await files(model('columns name sort default, uses, dotnet\n  filter dotnet'))).get('Components/ComponentsRow.Projection.cs')!;
        expect(text).toContain('public bool Dotnet => Uses.Any(u => u.Framework == Framework.DotNet);');
        expect(text).toContain('public sealed record Components(bool? Dotnet, ComponentsSort Sort = ComponentsSort.Name) : IQuery<ComponentsRow>;');
        expect(await errors(model('columns name, uses, dotnet sort default')))
            .toEqual([expect.stringContaining('Components: dotnet is derived; a derived column is computed, never a sort')]);
        // a derived array is a set filter like a stored one (N-19); it reads uses, so the row holds that too
        const majors = (await files(model('columns name sort default, uses, dotnet, majors\n  filter majors'))).get('Components/ComponentsRow.Projection.cs');
        expect(majors ?? '').toContain('public sealed record Components(int[]? Majors, ComponentsSort Sort = ComponentsSort.Name) : IQuery<ComponentsRow>;');
    });

    it('refuses a derived column that reads what the row doesn\'t hold as the aggregate does', async () => {
        expect(await errors(model('columns name sort default, majors')))
            .toEqual([expect.stringContaining('Components: derived column majors reads uses: a row has only its columns; read a column it holds as the aggregate does (a builtin, an enum or a list of records)')]);
    });
});

describe('apply on a column', () => {
    it('keeps a scalar column in step with apply, reading the event and the row\'s own columns', async () => {
        const row = (await files()).get('Components/ComponentsRow.Projection.cs')!;
        expect(row).toContain('public ComponentsRow When(Component.FrameworkUsed e) => this with { Uses = [.. Uses, new FrameworkUse(e.Framework, e.Major)], Total = Total + 1 };');
        expect(row).toContain('public ComponentsRow When(Component.Renamed e) => this with { Name = e.NewName };');
        expect(row).toContain('public ComponentsRow When(Component.Labelled e) => this with { Total = Total + Uses.Count };');
    });

    it('refuses an apply that reads a field the row lacks', async () => {
        expect(await errors(model('columns name sort default, total')))
            .toEqual([
                expect.stringContaining('Components: column total follows Component.Labelled, whose apply total reads uses: a row has only its columns'),
            ]);
    });

    it('refuses an apply that reads a column the event changed before it: the row would read the old value', async () => {
        const text = model().replace('event Renamed { newName: String  apply name <- event.newName }', 'event Renamed { name: String  apply total <- total + count(uses)  apply label <- name }')
            .replace('columns name sort default, uses, majors, total', 'columns name sort default, uses, majors, total, label');
        expect(await errors(text))
            .toEqual([expect.stringContaining('Components: column label follows Component.Renamed, whose apply label reads name, which the event changes before: the row would read the old value')]);
    });
});

describe('derived columns in tarol.lock.json', () => {
    async function lock(text: string) {
        const r = await load(text);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        return lockOf(r.model);
    }

    it('records a derived column\'s value', async () => {
        expect((await lock(model())).lists['Catalogue/Components']!.columns.find(c => c.name === 'majors'))
            .toEqual({ name: 'majors', type: 'List<Major>', pii: false, column: 'int[]', derived: 'map(uses, u => u.major)' });
    });

    it('needs the next version when a derived column\'s value changes', async () => {
        const old = await lock(model());
        const other = 'derived majors: List<Major> = map(uses, u => if u.framework == DotNet then u.major else u.major)';
        expect(compareLock(old, await lock(model(undefined, other))))
            .toEqual([expect.stringContaining('Catalogue/Components\'s columns changed at version 1: make it version 2')]);
        expect(compareLock(old, await lock(model(undefined, other).replace('list Components of Component {', 'list Components of Component version 2 {')))).toEqual([]);
    });
});
