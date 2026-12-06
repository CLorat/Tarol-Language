// Field texts in messages.ts: a record's members (`field.<Record>.<member>`, how a form or a value names them) and a
// command input without labels, which takes its aggregate's field of the same name (the form shows the field it changes).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = `context Fleet
enum Kind: Probe en "Probe" de "Fühler", Door
record Policy {
  kind: Kind en "Sensor type" de "Sensortyp"
  minimum: Int en "Minimum" de "Mindestens"
  maximum: Int
}
aggregate Trailer {
  policies: List<Policy> en "Policies" de "Vorgaben"
  note: String
  states Defined initial
  event Defined { policies: List<Policy>  note: String  -> Defined }
}
command Define creates Trailer { policies: List<Policy>  note: String en "Remark" de "Bemerkung"  emits Defined from input }
role Clerk { can execute Define  can read Trailer }`;

const catalogue = (file: string, lang: string): Record<string, string> =>
    JSON.parse(new RegExp(`export const ${lang}: Readonly<Record<string, string>> = (\\{[\\s\\S]*?\\});`).exec(file)![1]!);

describe('field texts in messages.ts', () => {
    it("names a record's members by their labels", async () => {
        const r = await loadTexts([{ path: 'fleet.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const file = generateUi(r.model).get('messages.ts')!;
        const en = catalogue(file, 'en'), de = catalogue(file, 'de');
        expect(de['field.Policy.kind']).toBe('Sensortyp');
        expect(de['field.Policy.minimum']).toBe('Mindestens');
        expect(en['field.Policy.maximum']).toBeUndefined();
    });

    it("gives a command input without labels its aggregate's field labels, and keeps its own", async () => {
        const r = await loadTexts([{ path: 'fleet.tarol', text: model }]);
        const file = generateUi(r.model).get('messages.ts')!;
        const de = catalogue(file, 'de');
        expect(de['field.Define.policies']).toBe('Vorgaben');
        expect(de['field.Define.note']).toBe('Bemerkung');
        expect(de['field.Trailer.note']).toBeUndefined();
    });
});
