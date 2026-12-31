// The change history's texts in messages.ts: tarol-components' ChangeHistory asks `event.<Aggregate>[.<Entity>].<Event>`
// (the stored alias, each segment in PascalCase) and `field.<Owner>.<field>` (the entity of an entity event, else the
// aggregate), and labels an enum field's values with `fieldEnums`.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = `context Shop
enum Colour: Red, Blue en "Blue" de "Blau"
value Label: String (length 1..40) en "Label" de "Beschriftung"
aggregate Order {
  name: String en "Name" de "Name"
  colours: List<Colour>
  label: Label?
  states Open initial
  entity Line in lines {
    sku: String en "Article" de "Artikel"
    event Added creates en "Line added" de "Zeile hinzugefügt" { sku: String en "Code" }
  }
  event Placed en "Placed" de "Aufgegeben" { name: String  colours: List<Colour>  -> Open }
  event HTTPChecked { label: Label?  note: String en "Note" }
  event Renamed { name: String }
}
command Place on Order { name: String  colours: List<Colour>  emits Placed from input }
role Clerk { can execute Place  can read Order }`;

async function messages(text = model) {
    const r = await loadTexts([{ path: 'shop.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateUi(r.model).get('messages.ts')!;
}

const catalogue = (file: string, lang: string): Record<string, string> =>
    JSON.parse(new RegExp(`export const ${lang}: Readonly<Record<string, string>> = (\\{[\\s\\S]*?\\});`).exec(file)![1]!);

describe('the change history in messages.ts', () => {
    it('names each event by its alias in PascalCase, with its labels or a readable English name', async () => {
        const file = await messages();
        const en = catalogue(file, 'en'), de = catalogue(file, 'de');
        expect(en['event.Order.Placed']).toBe('Placed');
        expect(de['event.Order.Placed']).toBe('Aufgegeben');
        expect(en['event.Order.Line.Added']).toBe('Line added');        // an entity's event: order.line.added
        expect(de['event.Order.Line.Added']).toBe('Zeile hinzugefügt');
        expect(en['event.Order.HttpChecked']).toBe('Http checked');      // order.http_checked, as the history derives it
        expect(en['event.Order.HTTPChecked']).toBeUndefined();
        expect(en['event.Order.Renamed']).toBe('Renamed');
        expect(de['event.Order.Renamed']).toBeUndefined();               // no German text: ChangeHistory's readable fallback
    });

    it('keeps the text of an older name, which the rows of its time still have (D-92)', async () => {
        const file = await messages(model.replace('{ name: String  colours: List<Colour>  -> Open }', '{ name: String  colours: List<Colour>  upcast from HTTPOpened 1 { }  upcast from HTTPOpened 2 { }  -> Open }')
            .replace('{ sku: String en "Code" }', '{ sku: String en "Code"  upcast from Put 1 { } }').replace('event Renamed { name: String }', 'event Renamed { name: String  upcast from Called 1 { } }'));
        const en = catalogue(file, 'en'), de = catalogue(file, 'de');
        expect([en['event.Order.HttpOpened'], de['event.Order.HttpOpened']]).toEqual(['Placed', 'Aufgegeben']);
        expect([en['event.Order.Line.Put'], de['event.Order.Line.Put']]).toEqual(['Line added', 'Zeile hinzugefügt']);
        expect([en['event.Order.Called'], de['event.Order.Called']]).toEqual(['Renamed', undefined]);
    });

    it("labels an event field as its owner: the owner's field of that name, the event field's labels, or its value", async () => {
        const en = catalogue(await messages(), 'en');
        expect(en['field.Order.note']).toBe('Note');                      // the event field's own label
        expect(en['field.Order.name']).toBe('Name');                      // the aggregate's field
        expect(en['field.Order.label']).toBe('Label');                    // the value's label
        expect(en['field.Line.sku']).toBe('Article');                     // an entity event's field: the entity owns it, its text first
        expect(en['field.Order.sku']).toBeUndefined();                   // not the aggregate's (the event's "Code" would land here)
    });

    it('exports fieldEnums, the enum of each field by <Owner>.<field>, lists included', async () => {
        const file = await messages();
        expect(file).toContain(`export const fieldEnums: Readonly<Record<string, string>> = {
  "Order.colours": "Colour"
};`);
    });

    it('writes the same bytes for the same model', async () => {
        expect(await messages()).toBe(await messages());
    });
});
