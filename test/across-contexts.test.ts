// D-46: contexts talk through contract events, and each context is a project that references only the Contracts project.
// Found by ThermoSphere, whose six bounded contexts react to each other both ways (L-7, D-41 replaced).
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateContracts, generateNet } from '@tarol/generator-net';

const assets = `context Assets { tenancy global  namespace "Plant.Assets" }
aggregate Asset {
  name: String
  sensors: Int
  kind: Sensors.Kind?
  states Active initial
  event Created { name: String  -> Active }
  event SensorCounted { sensors: Int  kind: Sensors.Kind }
}
command CreateAsset creates Asset { name: String  emits Created from input }
command CountSensor on Asset internal {
  kind: Sensors.Kind
  reactsTo Sensors.SensorLinked { asset <- event.asset  kind <- event.kind }
  emits SensorCounted { sensors <- sensors + 1  kind <- input.kind }
}
role Maintainer { can execute CreateAsset  can read Asset }
`;
const sensors = `context Sensors { tenancy global  namespace "Plant.Sensors" }
enum Kind: Probe, Door
aggregate Sensor {
  serial: String
  kind: Kind
  asset: Assets.Asset?
  states Unlinked initial, Linked
  event Registered { serial: String  kind: Kind  -> Unlinked }
  event Linked { asset: Assets.Asset  -> Linked }
}
/// A sensor was linked to an asset.
contract event SensorLinked v1 from Sensor.Linked {
  asset
  sensor <- event.stream
  serial
  kind
}
command RegisterSensor creates Sensor { serial: String  kind: Kind  emits Registered from input }
command LinkSensor on Sensor { asset: Assets.Asset  transitions Unlinked -> Linked  emits Linked from input }
role Admin { can execute RegisterSensor, LinkSensor  can read Sensor }
`;

async function load(a = assets, s = sensors) {
    const r = await loadTexts([{ path: 'assets.tarol', text: a }, { path: 'sensors.tarol', text: s }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('contract events', () => {
    it('checks', async () => expect((await load()).errors).toEqual([]));

    it('publishes the contract from the event and the aggregate\'s state, own ids as the Contracts project\'s markers', async () => {
        const out = generateNet((await load()).model).get('Sensors')!;
        const publication = out.files.get('Contracts/SensorLinkedV1.Publication.cs')!;
        expect(publication).toContain('public static partial class SensorsPublications');
        expect(publication).toContain('[Publishes<Sensor.Linked>("sensors.sensor-linked", 1)]');
        expect(publication).toContain('public static global::Plant.Contracts.Sensors.SensorLinkedV1 SensorLinkedV1(Sensor.Linked e, Sensor state) => '
            + 'new(e.Asset, state.Id.UnsafeAs<global::Plant.Contracts.Sensors.Sensor>(), state.Serial, state.Kind);');
        expect(out.files.get('Sensors.Json.cs')).toContain('[JsonSerializable(typeof(global::Plant.Contracts.Sensors.SensorLinkedV1), TypeInfoPropertyName = "SensorsSensorLinkedV1")]');
    });

    it('consumes it in the other context, mapping the marker ids of its own aggregates to its own', async () => {
        const out = generateNet((await load()).model).get('Assets')!;
        const change = out.files.get('Assets/CountSensor.Change.cs')!;
        expect(change).toContain('[Consumes("sensors.sensor-linked", 1, Name = "Assets-CountSensor")]');
        expect(change).toContain('public static CountSensor From(global::Plant.Contracts.Sensors.SensorLinkedV1 e) => new(e.Asset.UnsafeAs<Asset>(), e.Kind);');
        expect(change).not.toContain('OnEvent');
        expect(out.files.get('Assets.Json.cs')).toContain('[JsonSerializable(typeof(global::Plant.Contracts.Sensors.SensorLinkedV1), TypeInfoPropertyName = "SensorsSensorLinkedV1")]');
    });

    it('writes the Contracts project: the records, the types another context names, a marker per aggregate named by id', async () => {
        const out = generateContracts((await load()).model)!;
        expect([...out.files.keys()].sort()).toEqual(['Assets/Assets.Markers.cs', 'Contracts.Usings.cs', 'Sensors/SensorLinkedV1.Contract.cs',
            'Sensors/Sensors.Markers.cs', 'Sensors/Sensors.Values.cs']);
        const record = out.files.get('Sensors/SensorLinkedV1.Contract.cs')!;
        expect(record).toContain('namespace Plant.Contracts.Sensors;');
        expect(record).toContain('/// A sensor was linked to an asset.');
        expect(record).toContain('public sealed record SensorLinkedV1(Id<global::Plant.Contracts.Assets.Asset> Asset, Id<Sensor> Sensor, string Serial, Kind Kind);');
        expect(out.files.get('Sensors/Sensors.Markers.cs')).toContain('public sealed class Sensor;');
        expect(out.files.get('Assets/Assets.Markers.cs')).toContain('public sealed class Asset;');
        expect(out.files.get('Sensors/Sensors.Values.cs')).toContain('public enum Kind { Probe, Door }');
    });

    it('names another context\'s types from the Contracts project, and its own shared types through a global using', async () => {
        const net = generateNet((await load()).model);
        expect(net.get('Sensors')!.files.get('Sensors/Sensor.Events.cs')).toContain('public sealed record Linked(Id<global::Plant.Contracts.Assets.Asset> Asset) : Event;');
        expect(net.get('Assets')!.files.get('Assets/Asset.Events.cs')).toContain('global::Plant.Contracts.Sensors.Kind Kind');
        expect(net.get('Sensors')!.files.has('Shared/Sensors.Values.cs')).toBe(false);
        expect(net.get('Sensors')!.files.get('Sensors.Usings.cs')).toContain('global using Plant.Contracts.Sensors;');
        expect(net.get('Assets')!.files.get('Assets.Usings.cs')).toContain('global using Plant.Contracts.Assets;');
        expect(net.get('Assets')!.files.get('Assets.Module.cs')).toContain('[assembly: Tarol.Changes.GenerateTarolModule("Assets")]');
    });

    it('generates no Contracts project for a context alone', async () => {
        const r = await loadTexts([{ path: 'types.tarol', text: 'context Kinds\nenum Kind: A, B\n' }]);
        expect(generateContracts(r.model)).toBeUndefined();
    });
});

describe('the checks of contract events', () => {
    it('refuses a reaction to another context\'s domain event, naming its contract', async () => {
        expect((await load(assets.replace('reactsTo Sensors.SensorLinked', 'reactsTo Sensors.Sensor.Linked'))).errors)
            .toContainEqual(expect.stringContaining('CountSensor reacts to Sensors.Sensor.Linked, a domain event of another context; react to a contract event of Sensors (D-46): reactsTo Sensors.SensorLinked'));
        expect((await load(assets.replace('reactsTo Sensors.SensorLinked', 'reactsTo Sensors.Sensor.Registered'))).errors)
            .toContainEqual(expect.stringContaining('declare `contract event SensorRegistered v1 from Sensor.Registered { … }` in Sensors'));
    });

    it('refuses published, which contract events replace', async () => {
        expect((await load(assets, sensors.replace('event Linked {', 'event Linked published {'))).errors)
            .toContainEqual(expect.stringContaining('event Linked published: other contexts react to contract events, not to domain events (D-46)'));
    });

    it('refuses a contract field the sender can\'t fill', async () => {
        expect((await load(assets, sensors.replace('  serial\n  kind\n}', '  serial\n  kind\n  colour\n}'))).errors)
            .toContainEqual(expect.stringContaining('contract event SensorLinked: Sensor.Linked and Sensor have no colour to fill it with'));
        expect((await load(assets, sensors.replace('sensor <- event.stream', 'sensor <- event.sensor'))).errors)
            .toContainEqual(expect.stringContaining('contract event SensorLinked: sensor: Linked has no field sensor'));
        expect((await load(assets, sensors.replace('sensor <- event.stream', 'sensor <- now'))).errors)
            .toContainEqual(expect.stringContaining('sensor reads now, which a publication doesn\'t know'));
        expect((await load(assets, sensors.replace('from Sensor.Linked', 'from Sensor.Moved'))).errors)
            .toContainEqual(expect.stringContaining('contract event SensorLinked from Sensor.Moved: a contract is mapped from an event of an aggregate of Sensors'));
        expect((await load(assets, sensors.replace('SensorLinked v1', 'SensorLinked V1'))).errors)
            .toContainEqual(expect.stringContaining('a contract\'s version is v1, v2, …'));
        expect((await load(assets, sensors.replace('  serial: String\n  kind: Kind\n  asset', '  serial: String? pii\n  kind: Kind\n  asset').replace('event Registered { serial: String ', 'event Registered { serial: String? pii '))).errors)
            .toContainEqual(expect.stringContaining('serial is personal data; a contract carries no personal data'));
    });

    it('refuses a receiver that names no contract, reads the sender\'s stream, waits or leaves its target unmapped', async () => {
        expect((await load(assets.replace('Sensors.SensorLinked', 'Sensors.SensorMoved'))).errors)
            .toContainEqual(expect.stringContaining('CountSensor reacts to Sensors.SensorMoved, but Sensors has no contract event SensorMoved'));
        expect((await load(assets.replace('kind <- event.kind', 'kind <- event.kind  name <- event.stream'))).errors)
            .toContainEqual(expect.stringContaining('event.stream is the sender\'s stream, which a contract event doesn\'t name'));
        expect((await load(assets.replace('asset <- event.asset  kind', 'kind'))).errors)
            .toContainEqual(expect.stringContaining('CountSensor: map the Asset to change (asset <- event.x)'));
        expect((await load(assets.replace('reactsTo Sensors.SensorLinked', 'reactsTo Probes.SensorLinked'))).errors)
            .toContainEqual(expect.stringContaining('CountSensor reacts to Probes.SensorLinked, which isn\'t declared'));
    });

    it('refuses what would make the context projects reference each other (a project cycle)', async () => {
        const withRecord = (record: string, use: string) => load(assets.replace('  kind: Sensors.Kind?\n', `  kind: Sensors.Kind?\n  spot: ${use}?\n`),
            sensors.replace('enum Kind: Probe, Door', `enum Kind: Probe, Door\n${record}\nerror TooLow unprocessable`));
        expect((await withRecord('record Spot { sensor: Sensor }', 'Sensors.Spot')).errors)
            .toContainEqual(expect.stringContaining('Sensors.Spot is named by another context or a contract, so it lives in the Contracts project (D-46), but its field sensor names Sensors\'s aggregate Sensor'));
        expect((await withRecord('record Spot { x: Int  check x > 0 raises TooLow at x }', 'Sensors.Spot')).errors)
            .toContainEqual(expect.stringContaining('but its checks raise Sensors\'s errors, which Contracts can\'t reference (a project cycle)'));
        expect((await withRecord('extern record Spot { x: Int }', 'Sensors.Spot')).errors)
            .toContainEqual(expect.stringContaining('but it is extern'));
    });
});

describe('the lock of contract events', () => {
    it('records each version\'s fields, and refuses a change to a released one (gap 54)', async () => {
        const before = lockOf((await load()).model);
        expect(before.contracts).toEqual({
            'sensors.sensor-linked@1': { fields: [
                { name: 'asset', type: 'Asset', pii: false }, { name: 'sensor', type: 'Sensor', pii: false },
                { name: 'serial', type: 'String', pii: false }, { name: 'kind', type: 'Kind', pii: false }] }
        });
        const changed = lockOf((await load(assets, sensors.replace('  serial\n  kind\n}', '  kind\n}'))).model);
        expect(compareLock(before, changed)).toEqual(['contract sensors.sensor-linked v1 changed (serial removed): a released contract doesn\'t change; declare v2 beside it']);
        const gone = lockOf((await load(assets.replace(/command CountSensor[\s\S]*?\n}\n/, ''), sensors.replace(/\/\/\/ A sensor[\s\S]*?\n}\n/, ''))).model);
        expect(compareLock(before, gone)).toContainEqual(expect.stringContaining('contract sensors.sensor-linked v1 is released and gone from the model'));
    });
});
