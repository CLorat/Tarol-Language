// A model beside hand-written code: extern aggregates with their key and behaviours, loads, implements, does; and keyed
// aggregates the generator writes itself.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Care {
  partial
  uses "Acme.Shared"
}
extern record Capture
extern value Note: Text (length 1..200)
extern enum Role: Lead, Helper
extern constant defaultRules: Capture "Capture.Default"
extern aggregate Child { status: Bool }
extern aggregate Month {
  key (child: Guid, day: Date)
  behaviour Add(day: Date, note: Text?, open: Bool, actor: User, at: DateTime, role: Role)
  behaviour Close(rules: Capture, at: DateTime)
}
command AddEntry on Month key (input.child, input.day) orStart {
  implements IEntryChange
  reads Child at input.child
  loads role: Role by "Roles.Of"
  child: Child
  day: Date
  note: Note?
  does Add(input.day, input.note, Child.status, currentUser, now, role)
}
command CloseMonth on Month key (input.child, input.day) {
  child: Child
  day: Date
  does Close(defaultRules, now)
}
`;

async function check(text = model) {
    const r = await loadTexts([{ path: 'care.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').length;
    return { diagnostics: r.diagnostics.map(d => d.message), out: errors > 0 ? undefined : [...generateNet(r.model).values()][0] };
}

describe('extern aggregates and keys', () => {
    it('a valid model checks and generates the changes only', async () => {
        const { diagnostics, out } = await check();
        expect(diagnostics).toEqual([]);
        expect([...out!.files.keys()].sort()).toEqual(['Care.Model.Json.cs', 'Months/AddEntry.Change.cs', 'Months/CloseMonth.Change.cs']);
        const add = out!.files.get('Months/AddEntry.Change.cs')!;
        expect(add).toContain('using Acme.Shared;');
        expect(add).toContain('ILoads<Month, Role>, IValidatable, IEntryChange');
        expect(add).toContain('var data = await Roles.Of(reader, context, cancellationToken);');
        expect(add).toContain('Month.Begin(Child.Value, Day)');
        expect(add).toContain('month.Add(Day, Note.Map(static v => v.Value).ToNullable(), context.Read<Child>().Status, context.Operation.Actor.Id, context.Now, data)');
        const close = out!.files.get('Months/CloseMonth.Change.cs')!;
        expect(close).toContain('Id<Month> IChange<Month>.Target => Month.IdOf(Child.Value, Day);');
        expect(close).toContain('month.Close(Capture.Default, context.Now)');
    });

    // it became an IChange<Asset> whose Execute took the data: C# that did not compile (Tarol-Meridian)
    it('loads data for a command that finds its aggregate by id', async () => {
        const own = `context Shop
enum Level: Low en "Low", High en "High"
aggregate Asset {
  name: String
  event Added { name: String }
  event Renamed { name: String }
  error TooLow conflict en "Too low."
}
aggregate Desk perTenant { name: String  event Named { name: String } }
command RenameAsset on Asset {
  loads level: Level by "Levels.Of"
  name: String
  guard allowed: level == High raises TooLow
  emits Renamed from input
}
command AddAsset creates Asset { name: String  emits Added from input }
command NameDesk on Desk { name: String  emits Named from input }
role Staff { can execute RenameAsset, AddAsset, NameDesk }
`;
        const { diagnostics, out } = await check(own);
        expect(diagnostics).toEqual([]);
        const rename = out!.files.get('Assets/RenameAsset.Change.cs')!;
        expect(rename).toContain('record RenameAsset(Id<Asset> Asset, string Name) : ILoads<Asset, Level>, IValidatable');
        expect(rename).toContain('var data = await Levels.Of(reader, context, cancellationToken);');
        expect(rename).toContain('var found = await reader.Load(Asset, context.Operation, cancellationToken);');
        expect(rename).toContain('new Loaded<Asset, Level>(existing, data) : Error.NotFound("Asset.NotFound");');
        expect(rename).toContain('public Result Execute(Asset asset, Level data, ChangeContext context) => asset.RenameAsset(Name, data);');

        const loads = '  loads level: Level by "Levels.Of"\n';
        expect((await check(own.replace('creates Asset { ', `creates Asset {\n${loads}  `))).diagnostics)
            .toEqual([expect.stringContaining('AddAsset loads level, but it creates Asset: data is loaded with an aggregate found by its id or key')]);
        expect((await check(own.replace('on Desk { ', `on Desk {\n${loads}  `))).diagnostics)
            .toEqual([expect.stringContaining('NameDesk loads level, but Desk is perTenant: data is loaded with an aggregate found by its id or key')]);
    });

    it('reports a key of the wrong length or type', async () => {
        expect((await check(model.replace('on Month key (input.child, input.day) {', 'on Month key (input.child) {'))).diagnostics)
            .toEqual([expect.stringContaining("Month's key takes 2 values")]);
        expect((await check(model.replace('on Month key (input.child, input.day) {', 'on Month key (input.day, input.day) {'))).diagnostics)
            .toEqual([expect.stringContaining('key child is Guid, the value is Date')]);
    });

    it('reports a does that misses its behaviour, its arity or an argument type', async () => {
        expect((await check(model.replace('does Close(defaultRules, now)', 'does Shut(defaultRules, now)'))).diagnostics)
            .toEqual([expect.stringContaining('Month has no behaviour Shut')]);
        expect((await check(model.replace('does Close(defaultRules, now)', 'does Close(now)'))).diagnostics)
            .toEqual([expect.stringContaining('Close takes 2 values, not 1')]);
        expect((await check(model.replace('does Close(defaultRules, now)', 'does Close(now, now)'))).diagnostics)
            .toEqual([expect.stringContaining("Close's rules is Capture, the value is DateTime")]);
    });

    it('an extern aggregate is changed only through its behaviour', async () => {
        expect((await check(model.replace('  does Close(defaultRules, now)\n', ''))).diagnostics)
            .toEqual([expect.stringContaining('Month is extern; call its behaviour')]);
    });

    it('a generated aggregate started by key needs an event Started with the key fields', async () => {
        const own = `context Fleet {}
aggregate RideDay {
  key bike, day
  bike: String
  day: Date
  rides: Int
  event Counted { rides: Int }
}
command Count on RideDay key (input.bike, input.day) orStart {
  bike: String
  day: Date
  emits Counted { rides <- rides + 1 }
}
role Staff { can execute Count }
`;
        expect((await check(own)).diagnostics).toEqual([expect.stringContaining('starting RideDay by its key needs an event Started with the key fields (bike, day)')]);
        const fixed = own.replace('  event Counted', '  event Started { bike: String  day: Date }\n  event Counted');
        const r = await check(fixed);
        expect(r.diagnostics).toEqual([]);
        expect(r.out!.files.get('RideDays/RideDay.Aggregate.cs')).toContain('public static Id<RideDay> IdOf(string bike, DateOnly day) => Id<RideDay>.Derive("ride-day", bike, day);');
    });
});
