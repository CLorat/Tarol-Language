// The JSON context lists the type inside every option: the converter of Option<T> asks the options for T's metadata, and
// System.Text.Json's source generator doesn't look inside a type with a converter. Without it the OpenAPI document answered 500
// (Tarol-Meridian: a Date? only in a record), and so did a command with a value of an enum or a record in that place.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Probe
enum Kind: Small en "Small", Large en "Large"
enum Mood: Good en "Good", Bad en "Bad"
enum Way: In en "In", Out en "Out"
record Inner { size: Int }
record Part {
  day: Date?
  kind: Kind?
  inner: Inner?
  slots: List<Time?>
}
aggregate Thing {
  name: String
  parts: List<Part>
  mood: Mood?
  event Made { name: String  parts: List<Part>  mood: Mood?  way: Way? }
}
command MakeThing creates Thing {
  name: String
  parts: List<Part>
  count: Long?
  emits Made { name <- input.name  parts <- input.parts }
}
view ThingDetails of Thing { shows all }
role Staff { can execute MakeThing  can read Thing }`;

async function files(text = model) {
    const r = await loadTexts([{ path: 'probe.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Probe')!.files;
}

describe('the JSON context', () => {
    it('lists the types inside the options of records, events and stored state', async () => {
        const json = (await files()).get('Probe.Json.cs')!;
        for (const type of ['DateOnly', 'Kind', 'Inner', 'TimeOnly', 'Mood', 'Way']) expect(json).toContain(`[JsonSerializable(typeof(${type}))]`);
    });

    it('lists a type once, and leaves out what an input holds as T?', async () => {
        const json = (await files()).get('Probe.Json.cs')!;
        const types = [...json.matchAll(/typeof\(([^\n]*?)\)[,)]/g)].map(m => m[1]);
        expect(types.filter((t, i) => types.indexOf(t) !== i)).toEqual([]);
        expect(json).not.toContain('typeof(long)');
    });
});

describe('the JSON of an enum', () => {
    it('is a name, never a number: a number no member has was stored', async () => {
        const values = (await files()).get('Shared/Probe.Values.cs')!;
        expect(values).toContain('public sealed class ProbeEnumConverter<TEnum>() : JsonStringEnumConverter<TEnum>(namingPolicy: null, allowIntegerValues: false) where TEnum : struct, Enum;');
        expect(values).toContain('[JsonConverter(typeof(ProbeEnumConverter<Kind>))]\npublic enum Kind { Small, Large }');
    });

    it('needs no converter where the model has no enum', async () => {
        const values = (await files('context Probe\naggregate Thing { name: String  event Made { name: String } }')).get('Shared/Probe.Values.cs');
        expect(values ?? '').not.toContain('EnumConverter');
    });
});
