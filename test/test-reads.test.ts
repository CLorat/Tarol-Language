// Model tests that read: a stored payload of an older version read through the upcasters (when upcast … then reads), and a
// list projected from the test's store (then list … row … { … } / count n). Each check fails on a broken model.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const base = `context Sites
enum Level: Internal, Restricted, HighSecurity
value SpaceName: String
aggregate Space {
  name: SpaceName
  level: Level?
  head: Space?
  tags: List<String>
  notes: List<Note>
  sizes: List<Decimal>
  open: Bool
  states Planned initial, Used
  event Added version 3 {
    name: SpaceName
    level: Level?
    head: Space?
    tags: List<String>
    upcast from 1 { rename title to name  tags <- [] }
    upcast from 2 { level <- "Internal" }
    -> Planned
  }
  event Used { open: Bool  -> Used }
}
record Note { text: String }
list Spaces of Space {
  columns name sort default, level, head, tags, notes, sizes, open, state
  filter level, name
}
command AddSpace creates Space {
  name: SpaceName
  level: Level?
  tags: List<String>
  emits Added { name <- input.name  level <- input.level  head <- null  tags <- input.tags }
}
command UseSpace on Space { transitions Planned -> Used  emits Used { open <- true } }
role Admin { can execute AddSpace, UseSpace  can read Space }
`;

async function load(tests: string) {
    const r = await loadTexts([{ path: 'sites.tarol', text: base + tests }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

async function generated(tests: string) {
    const { errors, model } = await load(tests);
    expect(errors).toEqual([]);
    return generateNet(model).get('Sites')!.tests.get('Sites.Model.Tests.cs')!;
}

describe('when upcast … then reads', () => {
    it('reads the stored payload through the module codec and asserts the fields', async () => {
        const cs = await generated(`
test SpaceStoredWithoutALevel {
  when upcast Space.Added from 2 { name <- "Server room"  head <- null  tags <- ["a", "b"]  size <- 12  at <- 2026-01-01T10:00 }
  then reads { name <- "Server room"  level <- Internal  head <- null  tags <- ["a", "b"] }
}`);
        expect(cs).toContain('using Tarol.Persistence;');
        expect(cs).toContain('public void SpaceStoredWithoutALevel()');
        expect(cs).toContain('var codec = new EventCodec(Json);');
        expect(cs).toContain('global::Sites.GeneratedModule.Module.Aggregates!(codec);');
        expect(cs).toContain('var added1 = Assert.IsType<Space.Added>(codec.Decode(Space.StreamType, new EventType("space.added", 2), '
            + '"""{"name":"Server room","head":null,"tags":["a","b"],"size":12,"at":"2026-01-01T10:00:00+00:00"}"""u8));');
        expect(cs).toContain('Assert.Equal("Server room", added1.Name.Value);');
        expect(cs).toContain('Assert.Equal(Level.Internal, added1.Level);');
        expect(cs).toContain('Assert.True(added1.Head.IsNone);');
        expect(cs).toContain('Assert.Equal(new string[] { "a", "b" }, added1.Tags);');
        expect(cs).not.toContain('ChangeTest');
    });

    it('reads a version 1 payload of a version 3 event: every version in between has its upcast', async () => {
        const cs = await generated(`
test SpaceStoredWithATitle {
  when upcast Space.Added from 1 { title <- "Server room" }
  then reads { name <- "Server room"  level <- Internal  tags <- [] }
}`);
        expect(cs).toContain('codec.Decode(Space.StreamType, new EventType("space.added", 1), """{"title":"Server room"}"""u8)');
        expect(cs).toContain('Assert.Equal("Server room", added1.Name.Value);');
        expect(cs).toContain('Assert.Equal(Level.Internal, added1.Level);');
    });

    it('refuses an enum member the enum does not have, and the member as a string', async () => {
        const { errors } = await load(`
test Misspelt {
  when upcast Space.Added from 2 { name <- "x" }
  then reads { level <- Internl }
  then reads { level <- "Internal" }
}`);
        expect(errors).toContain('Misspelt: then reads { level … }: Internl is no member of Level (Internal, Restricted, HighSecurity)');
        expect(errors).toContain('Misspelt: then reads { level … }: Level? is an enum: name its member (Internal, Restricted, HighSecurity), not a literal');
    });

    it('refuses a version the upcasters do not read, a field the event lacks and a name in a stored payload', async () => {
        // without the block from 1, a version 1 payload stops at version 1: the event and the test that reads it are refused
        const r = await loadTexts([{ path: 'sites.tarol', text: base.replace('    upcast from 1 { rename title to name  tags <- [] }\n', '') + `
test Versions {
  when upcast Space.Added from 3 { }
  when upcast Space.Added from 1 { }
  when upcast Space.Gone from 1 { }
  when upcast Space.Added from 2 { level <- Internal }
  then reads { size <- 1  name <- null }
}` }]);
        const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
        expect(errors).toContain('Space.Added is version 3: version 1 is stored too; keep how it reads as version 2 (upcast from 1 { … })');
        expect(errors).toContain('Versions: when upcast Space.Added from 3: Space.Added is version 3; a stored payload is of version 1 to 2');
        expect(errors).toContain('Versions: when upcast Space.Added from 1: no upcast from 1 reads version 1 as 2');
        expect(errors).toContain('Versions: when upcast Space.Gone: Gone is no event of Space');
        expect(errors).toContain('Versions: when upcast Space.Added { level <- Internal }: a stored payload holds what was stored, literals: an enum member as its name in a string ("Internal")');
        expect(errors).toContain('Versions: then reads { size … }: Added has no field size');
        expect(errors).toContain('Versions: then reads { name … }: SpaceName is required: null is no value of it');
    });

    it('keeps a test of stored payloads to them, and then reads after a when upcast', async () => {
        const mixed = await load(`
test Mixed {
  given AddSpace { name <- "x"  tags <- [] }
  when upcast Space.Added from 2 { }
}`);
        expect(mixed.errors).toContain('Mixed: a test that reads stored payloads (when upcast) holds only when upcast and then reads; run the commands in a test of their own');
        const alone = await load(`
test Alone {
  given AddSpace { name <- "x"  tags <- [] }
  then reads { name <- "x" }
}`);
        expect(alone.errors).toContain('Alone: then reads follows a when upcast');
    });
});

describe('then list', () => {
    it('projects the list from the test store and asserts a row or a count through its filters', async () => {
        const cs = await generated(`
test Rows {
  given AddSpace { name <- "Server room"  level <- HighSecurity  tags <- [] } -> server
  given AddSpace { name <- "Archive"  level <- Restricted  tags <- ["old"] } -> archive
  given UseSpace on archive
  then list Spaces row server { level <- HighSecurity  head <- null  tags <- []  notes <- []  open <- false  state <- Planned }
  then list Spaces row where name == "Archive" { state <- Used  open <- true }
  then list Spaces where level >= Restricted count 2
  then list Spaces where level == HighSecurity and state == Planned count 1
}`);
        expect(cs).toContain('var tenant = Id<ITenant>.New();');
        expect(cs).toContain('var spacesRows = ProjectionTest<SpacesRow>.Over(test.Store);');
        expect(cs.match(/ProjectionTest<SpacesRow>\.Over/g)).toHaveLength(1);
        expect(cs.match(/await spacesRows\.CatchUp\(\);/g)).toHaveLength(4);
        expect(cs).toContain('var row1 = spacesRows.Row(server.Value, tenant);\n        Assert.NotNull(row1);');
        expect(cs).toContain('Assert.Equal(Level.HighSecurity, row1.Level);');
        expect(cs).toContain('Assert.Null(row1.Head);');
        expect(cs).toContain('Assert.Empty(row1.Tags);');
        expect(cs).toContain('Assert.Empty(row1.Notes);');
        expect(cs).toContain('Assert.False(row1.Open);');
        expect(cs).toContain('Assert.Equal(SpaceState.Planned, row1.State);');
        expect(cs).toContain('var page2 = (await spacesRows.Search(new ListQuery(tenant.Value) { Filters = [new ColumnFilter(nameof(SpacesRow.Name), "Archive")], Limit = ListQuery.MaxLimit })).GetValueOrThrow();');
        expect(cs).toContain('var row2 = Assert.Single(page2.Items);');
        expect(cs).toContain('Assert.True(row2.Open);');
        expect(cs).toContain('Ranges = [new RangeFilter(nameof(SpacesRow.Level), RangeBound.AtLeast, Level.Restricted)], Count = true');
        expect(cs).toContain('Assert.Equal(2L, page3.Total);');
        expect(cs).toContain('Filters = [new ColumnFilter(nameof(SpacesRow.Level), Level.HighSecurity), new ColumnFilter(nameof(SpacesRow.State), SpaceState.Planned)], Count = true');
    });

    it('refuses a row or a count it cannot ask', async () => {
        const { errors } = await load(`
test Broken {
  then list Spaces count 0
  given AddSpace { name <- "x"  tags <- [] } -> x
  then list Rooms count 1
  then list Spaces row x count 1
  then list Spaces row
  then list Spaces row { name <- "x" }
  then list Spaces row x where name == "x" { name <- "x" }
  then list Spaces { name <- "x" }
  then list Spaces where name == "x"
  then list Spaces where size == 1 count 1
  then list Spaces where tags == "a" count 1
  then list Spaces where open >= true count 1
  then list Spaces where level == Secret count 1
  then list Spaces where level == "Internal" count 1
  then list Spaces row x { size <- 1  sizes <- [1]  state <- Gone  open <- x }
}`);
        for (const e of [
            'Broken: then list Spaces: the list projects what the commands before it stored; give a command first',
            'Broken: then list Rooms: Sites has no list Rooms',
            'Broken: then list Spaces row … count: a row has columns ({ … }), a list a count',
            'Broken: then list Spaces row: say the columns the row holds ({ column <- value })',
            'Broken: then list Spaces row: name the row, by a binding (row ride) or by a where',
            'Broken: then list Spaces row x where …: name the row by its binding or by a where, not both',
            'Broken: then list Spaces { … }: the columns are a row\'s: then list Spaces row … { … }',
            'Broken: then list Spaces: say what it holds: a row (row … { … }) or a count (count <n>)',
            'Broken: then list Spaces where size: Spaces has no column size',
            'Broken: then list Spaces where tags: tags is a list; a where compares a column with one value',
            'Broken: then list Spaces where open >=: open (Bool) has no order; compare it with ==',
            'Broken: then list Spaces where level: Secret is no member of Level (Internal, Restricted, HighSecurity)',
            'Broken: then list Spaces where level: Level? is an enum: name its member (Internal, Restricted, HighSecurity), not a literal',
            'Broken: then list Spaces row { size … }: Spaces has no column size',
            'Broken: then list Spaces row { sizes … }: sizes is kept in the row\'s JSON; a test compares it empty ([]), its items in a hand-written test',
            'Broken: then list Spaces row { state … }: Gone is no member of SpaceState (Planned, Used)',
            'Broken: then list Spaces row { open … }: x is no value of Bool: a name stands for a member of an enum or an aggregate the test bound',
        ]) expect(errors).toContain(e);
    });
});

describe('then emits', () => {
    it('refuses an enum member the field\'s enum does not have', async () => {
        const { errors } = await load(`
test Emits {
  when AddSpace { name <- "x"  level <- Internal  tags <- [] }
  then emits Added { level <- Secret }
}`);
        expect(errors).toContain('Emits: then emits Added { level … }: Secret is no member of Level (Internal, Restricted, HighSecurity)');
    });
});
