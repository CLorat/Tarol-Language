// Tarol-Net stores an aggregate's state as one object with its own "id", "version" and "schema" (TPRM025). A field of one of
// these names passed tarol check and failed in C# (ThermoSphere's mapping with the product profile's version).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';

const errors = async (field: string) => {
    const text = `context Flows\naggregate Mapping {\n  ${field}: Int\n  states Kept initial\n  event Kept { ${field}: Int  -> Kept }\n}\ncommand Keep creates Mapping internal { ${field}: Int  emits Kept from input }`;
    const r = await loadTexts([{ path: 'flows.tarol', text }]);
    return r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
};

describe('reserved state names', () => {
    it('refuses version, id and schema', async () => {
        expect(await errors('version')).toEqual(['Mapping.version: the state reserves the name version; name the field after what it holds (e.g. profileVersion)']);
        expect(await errors('schema')).toHaveLength(1);
        expect(await errors('profileVersion')).toEqual([]);
    });
});

describe('a field named like an event', () => {
    it('is refused: the property and the event record would share one name in C#', async () => {
        const text = `context Q\naggregate Reading {\n  detected: Bool\n  states Open initial\n  event Detected { apply detected <- true  -> Open }\n}\ncommand Detect creates Reading internal { emits Detected }`;
        const r = await loadTexts([{ path: 'q.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message))
            .toEqual(['Reading.detected has the name of its event Detected; name the field after the state it holds (e.g. fromDetection)']);
    });
});
