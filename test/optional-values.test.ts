// Optional values in generated C#, found by ThermoSphere's sensors and assets: each of these compiled in the model and
// failed in C# (`null` for an Option, a narrowed Option compared as T, `.ToNullable()` on a sum in a row, a read named like
// the aggregate being created, and a record's Option member compared with `is null` in a finding's row).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Fleet
record Link { asset: Guid  until: DateTime? }
aggregate Asset {
  name: String
  parent: Asset?
  states Active initial
  event Created { name: String  parent: Asset?  -> Active }
}
aggregate Sensor {
  links: List<Link>
  lastAt: DateTime?
  silentAfter: DateTime?
  interval: Duration = 15 min
  event Added { }
  event Linked { asset: Guid  add links { asset <- event.asset  until <- null } }
  event Read { at: DateTime  interval: Duration  apply lastAt <- event.at  apply silentAfter <- event.at + event.interval }
}
command CreateAsset creates Asset { name: String  emits Created from input { parent <- null } }
command AddChild creates Asset { route POST "/assets/children"  parent: Asset  name: String  reads Asset at input.parent  guard named: Asset.name != "" raises Asset.NoName  emits Created from input }
command AddSensor creates Sensor { emits Added { } }
command Receive on Sensor { at: DateTime  interval: Duration  skip when lastAt != null and lastAt >= input.at  emits Read from input }
list Sensors of Sensor { columns interval sort default, links, silentAfter }
finding sensor-silent warning about Sensor s
  when any(s.links, l => l.until == null) and s.silentAfter != null and s.silentAfter < now
  en "Silent."
role Admin { can execute CreateAsset, AddChild, AddSensor, Receive  can read Asset, Sensor }`;

async function files() {
    const text = model.replace('  states Active initial\n', '  states Active initial\n  error NoName conflict en "No name."\n');
    const r = await loadTexts([{ path: 'fleet.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Fleet')!.files;
}

describe('optional values in C#', () => {
    it('writes null as a value as default (an Option is None)', async () => {
        const f = await files();
        expect(f.get('Assets/Asset.Aggregate.cs')).toContain('new Created(name, default)');
        expect(f.get('Sensors/Sensor.Events.cs')).toContain('new Link(e.Asset, default)');
    });

    it('unwraps a narrowed Option on the right of and', async () => {
        expect((await files()).get('Sensors/Sensor.Aggregate.cs')).toContain('if (LastAt.IsSome && LastAt.GetValueOrThrow() >= at)\n            return Result.Success();');
    });

    it("converts an applied value into a row's column by the value's own type", async () => {
        expect((await files()).get('Sensors/SensorsRow.Projection.cs')).toContain('SilentAfter = e.At + e.Interval');
    });

    it('names a read of the aggregate being created apart from the new one', async () => {
        const root = (await files()).get('Assets/Asset.Aggregate.cs')!;
        expect(root).toContain('Asset assetAggregate');
        expect(root).toContain('if (assetAggregate.Name == "")\n            return Error.Conflict(AssetErrors.NoName);');
    });

    it("compares a record's member in a finding's row as an Option", async () => {
        expect((await files()).get('Sensors/SensorSilent.Finding.cs')).toContain('Links.Any(l => l.Until.IsNone)');
    });

    it("hands an input to the aggregate when only its member is read", async () => {
        const text = `context Yard
record Spot { row: Int  note: String? }
aggregate Cart { name: String  row: Int?  event Bought { name: String }  event Named { name: String } }
command BuyCart creates Cart internal { name: String  emits Bought from input }
command NameCart on Cart internal { name: String  spot: Spot  skip when input.spot.row == 0  emits Named from input }
`;
        const r = await loadTexts([{ path: 'yard.tarol', text }]);
        expect(r.diagnostics.map(d => d.message)).toEqual([]);
        const cart = generateNet(r.model).get('Yard')!.files;
        expect(cart.get('Carts/Cart.Aggregate.cs')).toContain('public Result NameCart(string name, Spot spot)');
        expect(cart.get('Carts/NameCart.Change.cs')).toContain('cart.NameCart(Name, Spot)');
    });
});
