// What a model needs outside itself: the host's reaction worker (D-74), and routes written with the context's prefix (D-72).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, hostSteps } from '@tarol/generator-net';

const model = (prefix: string, route: string, more = '') => `context Shop { ${prefix} }
aggregate Order {
  total: Int
  states Open initial, Paid
  event Placed { total: Int  -> Open }
  event Settled { -> Paid }
}
aggregate Receipt { total: Int  event Issued { total: Int } }
command PlaceOrder creates Order { ${route}  total: Int  emits Placed from input }
command Pay on Order implemented in code { transitions Open -> Paid }
command Print on Receipt implemented in code { }
view OrderDetails of Order { shows all }
list Orders of Order { columns total sort default }
role Customer { can execute PlaceOrder, Pay, Print  can read Order }
${more}`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'shop.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return { warnings: r.diagnostics.filter(d => d.severity === 'warning').map(d => d.message), model: r.model };
}

describe('routes and routePrefix (D-72)', () => {
    it('warns about a written route outside the prefix, and keeps the route as written', async () => {
        const r = await load(model('routePrefix "/api"', 'route POST "/shop/orders"'));
        expect(r.warnings).toEqual(['PlaceOrder: route POST "/shop/orders" is outside the context\'s routePrefix "/api", which a written route doesn\'t get; write "/api/shop/orders"']);
        expect([...generateNet(r.model).get('Shop')!.files.values()].join('\n')).toContain('"POST /shop/orders"');
    });

    it('warns for views and lists too, and not fooled by a longer first segment', async () => {
        const text = model('routePrefix "/api"', 'route POST "/apiary/orders"').replace('{ shows all }', '{ route GET "/details/{order}"  shows all }')
            .replace('{ columns total', '{ route GET "/orders"  columns total');
        expect((await load(text)).warnings.map(w => w.split(' ').slice(0, 4).join(' '))).toEqual([
            'PlaceOrder: route POST "/apiary/orders"', 'OrderDetails: route GET "/details/{order}"', 'Orders: route GET "/orders"']);
    });

    it('says nothing inside the prefix, or without one', async () => {
        expect((await load(model('routePrefix "/api"', 'route POST "/api/shop/orders"'))).warnings).toEqual([]);
        expect((await load(model('', 'route POST "/shop/orders"'))).warnings).toEqual([]);
    });
});

describe('what generate says beside the files', () => {
    it('names the reaction worker for a model with reactions, and nothing for one without (D-74)', async () => {
        const context = async (more: string) => (await load(model('', '', more))).model.contexts[0]!;
        expect(hostSteps(await context(''))).toEqual([]);
        expect(hostSteps(await context('command IssueReceipt creates Receipt internal { total: Int  reactsTo Order.Placed { total <- event.total }  emits Issued from input }')))
            .toEqual(['.AddReactionWorker() on AddTarol(…) in one process, or the reactions never run (IssueReceipt)']);
    });

    it('says at the hole of a code command that a moving event needs transitions; not where no event moves', async () => {
        const holes = generateNet((await load(model('', ''))).model).get('Shop')!.holes.map(h => h.why);
        expect(holes).toEqual(['command Pay is implemented in code; an event that moves the state needs the command\'s transitions',
            'command Print is implemented in code']);
    });
});
