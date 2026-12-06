// L-7, first step: contexts that share one project react to each other's published events, and name each other's
// aggregates by id. Found by ThermoSphere, whose six bounded contexts depend on each other both ways.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, shareProject } from '@tarol/generator-net';

const assets = `context Assets { tenancy global  namespace "Plant.Assets" }
aggregate Asset {
  name: String
  sensors: Int
  states Active initial
  event Created { name: String  -> Active }
  event SensorCounted { sensors: Int }
}
command CreateAsset creates Asset { name: String  emits Created from input }
command CountSensor on Asset internal {
  reactsTo Sensors.Sensor.Linked { asset <- event.asset }
  emits SensorCounted { sensors <- sensors + 1 }
}
role Maintainer { can execute CreateAsset  can read Asset }
`;
const sensors = `context Sensors { tenancy global  namespace "Plant.Sensors" }
aggregate Sensor {
  asset: Assets.Asset?
  states Unlinked initial, Linked
  event Registered { -> Unlinked }
  event Linked published { asset: Assets.Asset  -> Linked }
}
command RegisterSensor creates Sensor { emits Registered }
command LinkSensor on Sensor { asset: Assets.Asset  transitions Unlinked -> Linked  emits Linked from input }
role Admin { can execute RegisterSensor, LinkSensor  can read Sensor }
`;

async function load(a = assets, s = sensors) {
    const r = await loadTexts([{ path: 'assets.tarol', text: a }, { path: 'sensors.tarol', text: s }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('reactions across contexts', () => {
    it('checks', async () => expect((await load()).errors).toEqual([]));

    it('reacts to the other context\'s event, changing the aggregate the event names', async () => {
        const change = generateNet((await load()).model).get('Assets')!.files.get('Assets/CountSensor.Change.cs')!;
        expect(change).toContain('[OnEvent<global::Plant.Sensors.Sensor.Linked>]');
        expect(change).toContain('public static CountSensor From(global::Plant.Sensors.Sensor.Linked e, RecordedEvent recorded) => new(e.Asset);');
    });

    it('writes another context\'s aggregate id in full', async () => {
        const events = generateNet((await load()).model).get('Sensors')!.files.get('Sensors/Sensor.Events.cs')!;
        expect(events).toContain('public sealed record Linked(Id<global::Plant.Assets.Asset> Asset) : Event;');
    });

    it('refuses an event that isn\'t published', async () => {
        expect((await load(assets, sensors.replace('event Linked published', 'event Linked'))).errors)
            .toContainEqual(expect.stringContaining('another context reacts only to a published event'));
    });

    it('refuses an unknown context and an unknown input', async () => {
        expect((await load(assets.replace('Sensors.Sensor.Linked', 'Probes.Sensor.Linked'))).errors)
            .toContainEqual(expect.stringContaining('there is no context Probes'));
        expect((await load(assets.replace('asset <- event.asset', 'asset <- event.asset  count <- 1'))).errors)
            .toContainEqual(expect.stringContaining('CountSensor has no input count'));
    });
});

describe('contexts that share one project', () => {
    it('puts each context below its folder, with one module and one set of usings', async () => {
        const out = generateNet((await load()).model);
        const shared = shareProject('Plant', [['Assets', out.get('Assets')!], ['Sensors', out.get('Sensors')!]], ['Plant.Assets', 'Plant.Sensors']);
        expect([...shared.files.keys()].filter(p => !p.includes('/')).sort()).toEqual(['Plant.Module.cs', 'Plant.Usings.cs']);
        expect(shared.files.get('Plant.Module.cs')).toContain('[assembly: Tarol.Changes.GenerateTarolModule("Plant")]');
        expect(shared.files.has('Assets/Assets/Asset.Aggregate.cs')).toBe(true);
        expect(shared.files.has('Sensors/Sensors/Sensor.Aggregate.cs')).toBe(true);
        const usings = shared.files.get('Plant.Usings.cs')!.split('\n').filter(l => l.startsWith('global using'));
        expect(new Set(usings).size).toBe(usings.length);
        expect(usings).toContain('global using Plant.Sensors;');
    });
});

describe('a context of types only', () => {
    it('gets no JSON context, which would be empty', async () => {
        const r = await loadTexts([{ path: 'types.tarol', text: 'context Kinds\nenum Kind: A, B\n' }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect([...generateNet(r.model).get('Kinds')!.files.keys()].some(p => p.endsWith('.Json.cs'))).toBe(false);
    });
});
