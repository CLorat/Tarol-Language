// What `tarol check` reports for a model a generator can't follow: one diagnostic each, with its file and line.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';

const base = `context Shop
aggregate Order {
  customer: User
  total: Decimal
  note: Text?
  states Open initial, Paid
  event Placed { customer: User  total: Decimal  -> Open }
  event PaidFor { -> Paid }
  error AlreadyPaid conflict en "Paid already."
}
command PlaceOrder creates Order {
  total: Decimal
  emits Placed { customer <- currentUser  total <- input.total }
}
role Customer { can execute PlaceOrder, Pay  can read Order }
`;

async function check(extra: string, replace?: [string, string]) {
    const text = (replace ? base.replace(replace[0], replace[1]) : base) + extra;
    const r = await loadTexts([{ path: 'shop.tarol', text }]);
    return r.diagnostics.map(d => `${d.line}: ${d.message}`);
}

const pay = 'command Pay on Order {\n  transitions Open -> Paid\n  emits PaidFor { }\n}\n';

describe('diagnostics', () => {
    it('a valid model has none', async () => {
        expect(await check(pay)).toEqual([]);
    });

    it('personal data must be optional', async () => {
        expect(await check(pay, ['note: Text?', 'note: Text pii'])).toEqual([expect.stringContaining('personal data must be optional')]);
    });

    it('an event field must have its state field\'s type', async () => {
        expect(await check(pay, ['event Placed { customer: User  total: Decimal', 'event Placed { customer: User  total: Int'])).toEqual([expect.stringContaining('Order.Placed.total is Int but the state field is Decimal'),
            expect.stringContaining('PlaceOrder: Placed.total is Int, the value is Decimal')]);
    });

    it('a transition no event makes', async () => {
        expect(await check('command Pay on Order {\n  transitions Open -> Paid\n  emits Placed { customer <- currentUser total <- 1 }\n}\n'))
            .toEqual(expect.arrayContaining([expect.stringContaining('Pay transitions to Paid, but none of its events moves there')]));
    });

    it('an event field without a value, and a value for no field', async () => {
        expect(await check(pay, ['emits Placed { customer <- currentUser  total <- input.total }', 'emits Placed { customer <- currentUser  totl <- input.total }']))
            .toEqual([expect.stringContaining('Placed.total has no value'), expect.stringContaining('Placed has no field totl')]);
    });

    it('a creating command has no state to read', async () => {
        expect(await check(pay, ['total <- input.total', 'total <- total'])).toEqual([expect.stringContaining('a creating command has no state yet; use input.total')]);
    });

    it('a guard must be a condition, and its error must exist', async () => {
        expect(await check('command Pay on Order {\n  transitions Open -> Paid\n  guard big: total raises AlreadyPaid\n  emits PaidFor { }\n}\n'))
            .toEqual([expect.stringContaining('Pay.big is Decimal, not a condition')]);
        expect(await check('command Pay on Order {\n  transitions Open -> Paid\n  guard big: total > 0 raises Missing\n  emits PaidFor { }\n}\n'))
            .toEqual([expect.stringContaining("Could not resolve reference to ErrorDecl named 'Missing'")]);
    });

    it('arithmetic on an optional value', async () => {
        expect(await check('command Pay on Order {\n  transitions Open -> Paid\n  guard g: note != null and total + 1 > 2 raises AlreadyPaid\n  emits PaidFor { }\n}\n')).toEqual([]);
        expect(await check('command Pay on Order {\n  transitions Open -> Paid\n  guard g: note == "x" raises AlreadyPaid\n  emits PaidFor { }\n}\n'))
            .toEqual([expect.stringContaining('compare an optional value with null')]);
        expect(await check(pay + 'value Big: Decimal (min 0)\n', ['total: Decimal\n  note', 'total: Decimal\n  extra: Decimal?\n  note'])).toEqual([]);
    });

    it('an HTTP entry no role grants', async () => {
        expect(await check(pay, ['can execute PlaceOrder, Pay', 'can execute PlaceOrder']))
            .toEqual([expect.stringContaining('Pay has an HTTP entry but no role may run it')]);
        expect(await check(pay.replace('command Pay on Order {', 'command Pay on Order internal {'), ['can execute PlaceOrder, Pay', 'can execute PlaceOrder'])).toEqual([]);
    });

    it('a list sorted by an optional column, and a filter that is no column', async () => {
        expect(await check(pay + 'list Orders of Order {\n  columns total, note sort\n  filter customer\n}\n'))
            .toEqual([expect.stringContaining('filter customer is no column'), expect.stringContaining('sort column note must be required')]);
    });

    it('a syntax error stops before the model', async () => {
        expect(await check('command Broken on Order {\n  emits\n}\n', ['PlaceOrder, Pay', 'PlaceOrder'])).toEqual([expect.stringMatching(/Expecting/)]);
    });
    it('refuses a type that hides a namespace the generated C# uses', async () => {
        expect(await check(pay + 'aggregate System {\n  name: String\n  event Added { name: String }\n}\n')).toEqual([
            '20: Shop.System: an aggregate named System hides the namespace System that the generated C# uses; rename it to say what it is (SoftwareSystem, for example)']);
        expect(await check(pay, ['event PaidFor {', 'event Tarol {']).then(x => x.filter(m => m.includes('hides'))))
            .toEqual([expect.stringContaining('Shop.Tarol: an event of Order named Tarol hides the namespace Tarol')]);
        expect(await check(pay + 'enum Shop: A, B\n')).toEqual([expect.stringContaining('Shop.Shop: an enum named Shop hides the namespace Shop')]);
    });
});
