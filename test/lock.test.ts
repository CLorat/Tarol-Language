// Event and projection versions: what tarol.lock.json lets a model change.
import { describe, expect, it } from 'vitest';
import { baselineOf, compareLock, loadTexts, lockFileOf, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (event: string, list = 'columns total', emit = 'total <- input.total') => `context Shop
aggregate Order {
  total: Int
  note: Text?
  ${event}
}
command Place creates Order { total: Int  emits Placed { ${emit} } }
list Orders of Order { ${list} }
role Clerk { can execute Place  can read Order }
`;

async function lock(text: string) {
    const r = await loadTexts([{ path: 'shop.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return lockOf(r.model);
}

const v1 = 'event Placed { total: Int }';

describe('tarol.lock.json', () => {
    it('records the stored alias, version and fields', async () => {
        expect((await lock(model(v1))).events).toEqual({ 'Shop/order.placed': { version: 1, fields: [{ name: 'total', type: 'Int', pii: false }] } });
    });

    it('lets an event gain an optional field', async () => {
        expect(compareLock(await lock(model(v1)), await lock(model('event Placed { total: Int  note: Text? }')))).toEqual([]);
    });

    it('refuses a removed, retyped or required new field at the same version', async () => {
        const old = await lock(model(v1));
        expect(compareLock(old, await lock(model('event Placed { sum: Int }', 'columns total', 'sum <- input.total'))))
            .toEqual([expect.stringContaining('Shop/order.placed changed (total removed, sum added as required) at version 1')]);
        expect(compareLock(old, await lock(model('event Placed { total: Int  code: String }', 'columns total', 'total <- input.total  code <- "x"'))))
            .toEqual([expect.stringContaining('code added as required')]);
    });

    it('takes the next version with its upcast', async () => {
        const next = 'event Placed version 2 { total: Int  code: String  upcast from 1 { code <- "none" } }';
        expect(compareLock(await lock(model(v1)), await lock(model(next, 'columns total', 'total <- input.total  code <- "x"')))).toEqual([]);
    });

    it('gives a list added at the next version an empty list (upcast … <- [])', async () => {
        const tagged = (event: string) => model(event, 'columns total', 'total <- input.total  tags <- input.tags')
            .replace('  note: Text?\n', '  note: Text?\n  tags: List<String>\n')
            .replace('command Place creates Order { total: Int ', 'command Place creates Order { total: Int  tags: List<String> ');
        const next = tagged('event Placed version 2 { total: Int  tags: List<String>  upcast from 1 { tags <- [] } }');
        const old = await lock(model(v1));
        expect(compareLock(old, await lock(next))).toEqual([]);
        const r = await loadTexts([{ path: 'shop.tarol', text: next }]);
        expect(generateNet(r.model).get('Shop')!.files.get('Orders/Order.Upcasters.cs')).toContain('payload["tags"] = new System.Text.Json.Nodes.JsonArray();');
        const scalar = await loadTexts([{ path: 'shop.tarol', text: model('event Placed version 2 { total: Int  upcast from 1 { total <- [] } }') }]);
        expect(scalar.diagnostics.map(d => d.message)).toEqual([expect.stringContaining('upcast total <- []: total is no list')]);
    });

    it('refuses a skipped version and a removed event', async () => {
        const old = await lock(model(v1));
        expect(compareLock(old, await lock(model('event Placed version 3 { total: Int  upcast from 1 { }  upcast from 2 { } }'))))
            .toEqual([expect.stringContaining('the next is 2, not 3')]);
        const gone = { ...old, events: { ...old.events, 'Shop/order.cancelled': { version: 1, fields: [] } } };
        expect(compareLock(gone, old)).toEqual([expect.stringContaining('Shop/order.cancelled is stored and gone from the model')]);
    });

    it('asks a list for a new version when its columns change', async () => {
        const old = await lock(model(v1));
        expect(compareLock(old, await lock(model(v1, 'columns total, note')))).toEqual([expect.stringContaining("Shop/Orders's columns changed at version 1")]);
        expect(compareLock(old, await lock(model(v1).replace('list Orders of Order', 'list Orders of Order version 2').replace('columns total', 'columns total, note')))).toEqual([]);
    });

    it('refuses a version 2 event without its upcast from 1', async () => {
        const r = await loadTexts([{ path: 'shop.tarol', text: model('event Placed version 2 { total: Int }') }]);
        expect(r.diagnostics.map(d => d.message)).toEqual([expect.stringContaining('say how version 1 reads (upcast from 1')]);
    });

    // what is stored is forever: a version 3 event still reads what versions 1 and 2 stored, one upcaster after the other
    describe('an event of version 3', () => {
        const emit = 'total <- input.total  code <- "x"';
        const v3 = (upcasts: string) => model(`event Placed version 3 { total: Int  code: String  ${upcasts} }`, 'columns total', emit);
        const errors = async (upcasts: string) => (await loadTexts([{ path: 'shop.tarol', text: v3(upcasts) }])).diagnostics.filter(d => d.severity === 'error').map(d => d.message);

        it('keeps the upcast of every older version and generates the chain, by version', async () => {
            // the block from 1 writes version 2's field (label), which version 3 renamed: it stays as it was written
            const text = v3('upcast from 2 { rename label to code }  upcast from 1 { label <- "none" }');
            const r = await loadTexts([{ path: 'shop.tarol', text }]);
            expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
            const cs = generateNet(r.model).get('Shop')!.files.get('Orders/Order.Upcasters.cs')!;
            const first = cs.indexOf('public sealed class OrderPlacedV1ToV2 : IEventUpcaster'), second = cs.indexOf('public sealed class OrderPlacedV2ToV3 : IEventUpcaster');
            expect(first).toBeGreaterThan(-1);
            expect(second).toBeGreaterThan(first);
            expect(cs).toContain('public EventType From => new("order.placed", 1);\n    public EventType Into => new("order.placed", 2);');
            expect(cs).toContain('public EventType From => new("order.placed", 2);\n    public EventType Into => new("order.placed", 3);');
            expect(cs.slice(first, second)).toContain('payload["label"] = System.Text.Json.Nodes.JsonValue.Create("none");');
            expect(cs.slice(second)).toContain('payload["code"] = payload["label"]?.DeepClone();');
        });

        it('refuses a version left without its upcast: version 1 payloads would not read', async () => {
            expect(await errors('upcast from 2 { code <- "none" }'))
                .toEqual(['Order.Placed is version 3: version 1 is stored too; keep how it reads as version 2 (upcast from 1 { … })']);
            expect(await errors('upcast from 1 { code <- "none" }'))
                .toEqual(['Order.Placed is version 3: say how version 2 reads (upcast from 2 { … })']);
        });

        it('refuses two upcasts from one version and one from a version it does not read', async () => {
            expect(await errors('upcast from 1 { }  upcast from 2 { }  upcast from 2 { code <- "none" }')).toEqual(['Order.Placed: two upcasts from 2']);
            expect(await errors('upcast from 1 { }  upcast from 2 { }  upcast from 3 { }')).toEqual(['Order.Placed: upcast from 3: version 3 reads versions 1 to 2']);
        });

        it('checks the newest upcast against the fields of the event', async () => {
            expect(await errors('upcast from 1 { label <- "none" }  upcast from 2 { label <- "none" }')).toEqual(['Order.Placed: upcast label: no field of the event']);
        });
    });

    it('compares with the last release, not the last generated model (gap 54)', async () => {
        const v1Lock = await lock(model(v1));
        const changed = await lock(model('event Placed { sum: Int }', 'columns total', 'sum <- input.total'));
        // nothing released yet: a prototype without stored data may still change what it generated
        const unreleased = lockFileOf(v1Lock, undefined, null);
        expect(baselineOf(unreleased)).toBeUndefined();
        // generating keeps the baseline as it was
        expect(lockFileOf(changed, unreleased)).toEqual({ ...changed, released: null });
        // once released, the same change is refused
        const released = lockFileOf(v1Lock, unreleased, v1Lock);
        expect(compareLock(baselineOf(released)!, changed)).toEqual([expect.stringContaining('Shop/order.placed changed')]);
        expect(lockFileOf(changed, released).released).toEqual(v1Lock);
        // a lock written before releases were recorded counts as released as a whole
        expect(compareLock(baselineOf(v1Lock)!, changed)).toEqual([expect.stringContaining('Shop/order.placed changed')]);
    });
});
