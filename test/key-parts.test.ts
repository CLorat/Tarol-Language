// A key's fields become the parts of a derived stream id (Tarol-Net's IdPart: Guid, string, int, long, DateOnly). A key of
// another type compiled in the model and failed in C# (ThermoSphere's readings per sensor and hour, keyed by a DateTime).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';

const model = (hour: string) => `context Ingress
aggregate ReadingHour {
  key sensor, hour
  sensor: Guid
  hour: ${hour}
  count: Int
  event Started { sensor: Guid  hour: ${hour} }
  event Counted { count: Int }
}
command Count on ReadingHour key (input.sensor, input.hour) orStart internal { sensor: Guid  hour: ${hour}  emits Counted { count <- count + 1 } }`;

async function errors(hour: string) {
    const r = await loadTexts([{ path: 'ingress.tarol', text: model(hour) }]);
    return r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
}

describe('key parts', () => {
    it('takes Int, Long, String and Date', async () => {
        for (const t of ['Int', 'Long', 'String', 'Date']) expect(await errors(t)).toEqual([]);
    });
    it('refuses a DateTime, a Decimal and a Bool', async () => {
        expect(await errors('DateTime')).toEqual(['key hour of ReadingHour is DateTime; a key is made of Guid, String, Int, Long, Date, ids and enums (a time as its Date and an Int hour)']);
        expect(await errors('Decimal')).toHaveLength(1);
        expect(await errors('Bool')).toHaveLength(1);
    });
});
