// Collection expressions, member paths, derived members, record checks and field errors: their diagnostics.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';

const base = `context Shop
record Line {
  sku: String
  quantity: Int
  derived big: Bool = quantity > 10 hidden
  check quantity >= 1 raises QuantityTooSmall at quantity
}
error QuantityTooSmall invalid
error Empty conflict
error Late invalid
aggregate Order {
  lines: List<Line>
  due: Date
  event Placed { lines: List<Line>  due: Date }
  derived total: Int = sum(lines, l => l.quantity)
}
command PlaceOrder creates Order {
  lines: List<Line>
  due: Date
  guard hasLines: count(input.lines) > 0 raises Empty
  guard inTime: input.due >= today raises Late at due
  emits Placed { lines <- input.lines  due <- input.due }
}
role Clerk { can execute PlaceOrder }
`;

async function check(replace?: [string, string]) {
    const r = await loadTexts([{ path: 'shop.tarol', text: replace ? base.replace(replace[0], replace[1]) : base }]);
    return r.diagnostics.map(d => d.message);
}

describe('collections and records', () => {
    it('a valid model has none', async () => expect(await check()).toEqual([]));

    it('any, all, count and sum take a list and a condition of its elements', async () => {
        expect(await check(['count(input.lines) > 0', 'count(input.due) > 0'])).toEqual([expect.stringContaining('count takes a list, not Date')]);
        expect(await check(['sum(lines, l => l.quantity)', 'sum(lines, l => l.sku)'])).toEqual([expect.stringContaining('sum adds numbers or durations, not String')]);
        expect(await check(['count(input.lines) > 0', 'any(input.lines, l => l.quantity)'])).toEqual([expect.stringContaining('x => … must be a condition, not Int')]);
        expect(await check(['sum(lines, l => l.quantity)', 'sum(lines, l => l.weight)'])).toEqual([expect.stringContaining('Line has no member weight')]);
    });

    it('a derived member has its declared type', async () => {
        expect(await check(['derived big: Bool = quantity > 10', 'derived big: Bool = quantity'])).toEqual([expect.stringContaining('Line.big is Bool, the value is Int')]);
    });

    it('a check is a condition on the record, raises an invalid error, at one of its fields', async () => {
        expect(await check(['raises QuantityTooSmall at quantity', 'raises Empty at quantity'])).toEqual([expect.stringContaining('a check raises an invalid error')]);
        expect(await check(['raises QuantityTooSmall at quantity', 'raises QuantityTooSmall at amount'])).toEqual([expect.stringContaining('check … at amount: no such field')]);
    });

    it('an invalid error names its input; another error names none', async () => {
        expect(await check(['raises Late at due', 'raises Late'])).toEqual([expect.stringContaining('raises the invalid Late: say at which input')]);
        expect(await check(['raises Empty\n', 'raises Empty at due\n'])).toEqual([expect.stringContaining('only an invalid error names an input')]);
    });
});
