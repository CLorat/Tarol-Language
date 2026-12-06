// all(list, x => …) is documented beside any(…), but `all` is a keyword (shows all): the call names it, so it parses and generates.
import { expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

it('parses and generates all(list, x => …)', async () => {
    const text = `context Shop
record Line { quantity: Int }
aggregate Order {
  lines: List<Line>
  states Open initial, Sent
  event Placed { lines: List<Line>  -> Open }
  event Sent { -> Sent }
  error Empty conflict en "Empty."
}
command PlaceOrder creates Order { lines: List<Line>  emits Placed from input }
command SendOrder on Order { transitions Open -> Sent  guard counted: any(lines) and all(lines, l => l.quantity > 0) raises Empty  emits Sent }
view OrderDetails of Order { shows all }
role Clerk { can execute PlaceOrder, SendOrder  can read Order }`;
    const r = await loadTexts([{ path: 'shop.tarol', text }]);
    expect(r.diagnostics.map(d => d.message)).toEqual([]);
    const root = generateNet(r.model).get('Shop')!.files.get('Orders/Order.Aggregate.cs')!;
    expect(root).toContain('Lines.All(l => l.Quantity > 0)');
});
