// A reaction to a command that finds its aggregate by key, with optional event fields: the factory passed a target id the
// keyed command has no member for, and an event's Option<T> where the input is a T? (ThermoSphere's temperature class
// mapping and its profiled goods). Both failed only in C#.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Flows
aggregate Goods {
  key customer, code
  customer: String
  code: String
  limit: Decimal?
  states In initial
  event Started { customer: String  code: String  -> In }
  event Limited { limit: Decimal? }
  event Asked { customer: String  limit: Decimal? }
}
aggregate Mapping {
  key customer
  customer: String
  asked: Int
  states Kept initial
  event Started { customer: String  -> Kept }
  event Noted { asked: Int }
}
command Ask on Mapping key (input.customer) orStart internal {
  customer: String
  reactsTo Goods.Asked { customer <- event.customer }
  emits Noted { asked <- asked + 1 }
}
command Limit on Goods internal {
  limit: Decimal?
  reactsTo Goods.Asked { limit <- event.limit }
  emits Limited from input
}`;

describe('reactions', () => {
    it('pass no target to a command found by key, and an optional event field as the nullable input', async () => {
        const r = await loadTexts([{ path: 'flows.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const files = [...generateNet(r.model).get('Flows')!.files.values()].join('\n');
        expect(files).toContain('public static Ask From(Goods.Asked e, RecordedEvent recorded) => new(e.Customer);');
        expect(files).toContain('public static Limit From(Goods.Asked e, RecordedEvent recorded) => new((Id<Goods>)recorded.StreamId, e.Limit.ToNullable());');
    });
});
