// A keyed aggregate started by a command (orStart) raises Started. Its fields beyond the key used to be filled with
// `default` without a word: ThermoSphere's sensors, keyed by device and channel, all started as the first sensor type.
// They now come from the starting command's input of the same name, and tarol check refuses a command without one.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (inputs: string) => `context Ingress
enum Kind: Temperature, Door
aggregate Sensor {
  key device
  device: String
  kind: Kind
  note: String?
  count: Int
  event Started { device: String  kind: Kind  note: String? }
  event Counted { count: Int }
}
command Count on Sensor key (input.device) orStart internal { device: String  ${inputs}  emits Counted { count <- count + 1 } }`;

async function load(inputs: string) {
    const r = await loadTexts([{ path: 'ingress.tarol', text: model(inputs) }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Ingress') };
}

describe("Started's fields beyond the key", () => {
    it('come from the starting command', async () => {
        const { errors, out } = await load('kind: Kind');
        expect(errors).toEqual([]);
        const files = [...out!.files.values()].join('\n');
        expect(files).toContain('public static Sensor Begin(string device, Kind kind)');
        expect(files).toContain('sensor.Raise(new Started(device, kind, default));');
        expect(files).toContain('Sensor.Begin(Device, Kind)');
    });
    it('are refused when the command has no such input', async () => {
        expect((await load('')).errors).toEqual(['Count: starting Sensor raises Started, whose kind is no key field: give Count an input kind: Kind']);
        expect((await load('kind: String')).errors).toEqual(['Count: Started.kind is Kind, the input kind is String']);
    });
});
