// The JSON context lists the type inside every option: the converter of Option<T> asks the options for T's metadata, and
// System.Text.Json's source generator doesn't look inside a type with a converter. Without it the OpenAPI document answered 500
// (Tarol-Meridian: a Date? only in a record), and so did a command with a value of an enum or a record in that place.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Probe
enum Kind: Small en "Small", Large en "Large"
enum Mood: Good en "Good", Bad en "Bad"
enum Way: In en "In", Out en "Out"
record Inner { size: Int }
record Part {
  day: Date?
  kind: Kind?
  inner: Inner?
  slots: List<Time?>
}
aggregate Thing {
  name: String
  parts: List<Part>
  mood: Mood?
  event Made { name: String  parts: List<Part>  mood: Mood?  way: Way? }
}
command MakeThing creates Thing {
  name: String
  parts: List<Part>
  count: Long?
  emits Made { name <- input.name  parts <- input.parts }
}
view ThingDetails of Thing { shows all }
role Staff { can execute MakeThing  can read Thing }`;

async function files(text = model) {
    const r = await loadTexts([{ path: 'probe.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Probe')!.files;
}

/** Types that stand in one option only: of a derived member, a command's input, an operation's input or its result, an entity's field or
 * its event's. No record: the context lists every record of the model anyway. */
const once = model
    .replace('aggregate Thing {', `enum Level: Low en "Low", High en "High"
enum Answer: Yes en "Yes", No en "No"
enum Shade: Light en "Light", Dark en "Dark"
enum Reason: Asked en "Asked", Planned en "Planned"
enum Size: Little en "Little", Big en "Big"
value Width: Int (min 1)
value City: Text (length 1..100)
aggregate Thing {`)
    .replace('  event Made', `  derived grade: Level? = if name == "" then Low else High
  entity Label in labels {
    text: String
    shade: Shade?
    event Stuck creates { text: String  reason: Reason? }
    event Reworded { text: String }
  }
  event Made`)
    .replace('  slots: List<Time?>', '  slots: List<Time?>\n  derived class: Size? = if day == null then Little else Big')
    .replace('  count: Long?', '  count: Long?\n  width: Width?')
    .replace('view ThingDetails', `operation Suggest implemented in code {
  route POST "/api/suggest"
  city: City?
  returns List<Answer?>
}
view ThingDetails`)
    .replace('can execute MakeThing', 'can execute MakeThing, Suggest');

describe('the JSON context', () => {
    it('lists the types inside the options of records, events and stored state', async () => {
        const json = (await files()).get('Probe.Json.cs')!;
        for (const type of ['DateOnly', 'Kind', 'Inner', 'TimeOnly', 'Mood', 'Way']) expect(json).toContain(`[JsonSerializable(typeof(${type}))]`);
    });

    it.each([['a derived member', 'Level'], ["a record's derived member", 'Size'], ["a command's input", 'Width'], ["an operation's input", 'City'], ["an operation's result", 'Answer'],
        ["an entity's field", 'Shade'], ["an entity's event", 'Reason']])(
        'lists a type that stands only in the option of %s', async (_, type) => {
            expect((await files(once)).get('Probe.Json.cs')).toContain(`[JsonSerializable(typeof(${type}))]`);
        });

    // a type of C# (`extern record`) is a record the model doesn't know the members of: seen as Option<FormattedText> without
    // FormattedText, which only a [JsonSerializable] written by hand made up for (design of the formatted text)
    it.each([
        ["an aggregate's field", { root: '  shape: Shape?\n' }], ["an entity's field", { entity: '    shape: Shape?\n' }],
        ["an event", { event: '  shape: Shape?' }], ["an entity's event", { stuck: '  shape: Shape?' }], ["a command's input", { input: '  shape: Shape?\n' }],
        ["a list's element", { root: '  shapes: List<Shape?>\n' }], ["a record's member", { part: '  shape: Shape?\n' }]
    ])('lists an extern record that stands only in the option of %s', async (_, at: Partial<Record<'root' | 'entity' | 'event' | 'stuck' | 'input' | 'part', string>>) => {
        const text = `context Probe
extern record Shape
record Part { size: Int
${at.part ?? ''}}
aggregate Thing {
  name: String
  part: Part?
${at.root ?? ''}  entity Label in labels {
    text: String
${at.entity ?? ''}    event Stuck creates { text: String${at.stuck ?? ''} }
  }
  event Made { name: String${at.event ?? ''} }
}
command MakeThing creates Thing {
  name: String
${at.input ?? ''}  emits Made { name <- input.name }
}
role Staff { can execute MakeThing  can read Thing }`;
        const types = [...(await files(text)).get('Probe.Json.cs')!.matchAll(/typeof\((.*?)\)[,)]/g)].map(m => m[1]);
        expect(types.filter(t => t === 'Shape')).toEqual(['Shape']);
    });

    it('lists a type once, and leaves out what an input holds as T?', async () => {
        const json = (await files()).get('Probe.Json.cs')!;
        const types = [...json.matchAll(/typeof\(([^\n]*?)\)[,)]/g)].map(m => m[1]);
        expect(types.filter((t, i) => types.indexOf(t) !== i)).toEqual([]);
        expect(json).not.toContain('typeof(long)');
    });
});

/** What is listed: the type and the name of its metadata, if it has one of its own. */
const listed = (json: string) => new Map([...json.matchAll(/typeof\((.*?)\)(?:, TypeInfoPropertyName = "(\w+)")?\)]/g)].map(m => [m[1]!, m[2]]));

// System.Text.Json names metadata without the namespace: Shop's Id<Order> and Care's were both IdOrder, which doesn't compile (SYSLIB1031)
describe('the names of the metadata', () => {
    const shop = `context Shop { namespace "Acme.Shop" }
aggregate Order { title: String  event Placed { title: String } }
command PlaceOrder creates Order { title: String  emits Placed from input }
role Seller { can execute PlaceOrder  can read Order }`;
    const care = (type: string, declared = '') => `context Care { namespace "Acme.Care"  routePrefix "/care" }
${declared}
aggregate Order {
  origin: ${type}
  event Opened { origin: ${type} }
}
command OpenOrder creates Order { origin: ${type}  emits Opened from input }
view OrderDetails of Order { shows all }
role Nurse { can execute OpenOrder  can read Order }`;
    async function names(type: string, declared?: string) {
        const r = await loadTexts([{ path: 'shop.tarol', text: shop }, { path: 'care.tarol', text: care(type, declared) }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        return listed(generateNet(r.model).get('Care')!.files.get('Care.Json.cs')!);
    }
    const id = 'Id<global::Acme.Shop.Order>', name = 'IdAcme_Shop_Order';

    it.each([
        ['optional', 'Shop.Order?', { [id]: name, [`Option<${id}>`]: `Option${name}` }],
        ['required', 'Shop.Order', { [id]: name }],
        ['in a list', 'List<Shop.Order>', { [id]: name, [`IReadOnlyList<${id}>`]: `IReadOnlyList${name}` }]
    ])("have the namespace for another context's id: %s", async (_, type, expected) => {
        const all = await names(type);
        expect(Object.fromEntries([...all].filter(([t]) => t.includes('global::')))).toEqual(expected);
    });

    it("have the namespace for what another context's record holds under a name of ours", async () => {
        const lines = `context Lines { namespace "Acme.Lines" }
enum Kind: Bus, Tram
enum Speed: Slow, Fast
record Place { nr: Int }
value Code: String (length 1..5)
enum Grade: Good, Bad
record Stop { kind: Kind  other: Kind?  kinds: List<Kind>  speed: Speed  next: Stop?  inner: Inner  derived grade: Grade = if speed == Fast then Good else Bad }
record Inner { codes: List<Code>?  place: Place }`;
        const r = await loadTexts([{ path: 'lines.tarol', text: lines }, { path: 'care.tarol', text: care('Lines.Stop', 'enum Kind: Big, Small\nenum Grade: One, Two\nvalue Code: Int (min 1)\nrecord Place { name: String }') }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const all = listed(generateNet(r.model).get('Care')!.files.get('Care.Json.cs')!);
        const kind = 'global::Acme.Lines.Kind', codes = 'IReadOnlyList<global::Acme.Lines.Code>';
        expect(Object.fromEntries([...all].filter(([t]) => t.includes('global::')))).toEqual({
            [kind]: 'Acme_Lines_Kind', [`Option<${kind}>`]: 'OptionAcme_Lines_Kind', [`IReadOnlyList<${kind}>`]: 'IReadOnlyListAcme_Lines_Kind',
            'global::Acme.Lines.Code': 'Acme_Lines_Code', [codes]: 'IReadOnlyListAcme_Lines_Code', [`Option<${codes}>`]: 'OptionIReadOnlyListAcme_Lines_Code',
            'global::Acme.Lines.Place': 'Acme_Lines_Place', 'global::Acme.Lines.Grade': 'Acme_Lines_Grade'
        });
    });

    it("leave an own aggregate's id to System.Text.Json", async () => {
        expect((await names('Order?')).has('Id<Order>')).toBe(true);
        expect((await names('Order?')).get('Id<Order>')).toBeUndefined();
    });

    it.each([
        ['an enum', 'OrderOpened?', 'enum OrderOpened: Yes, No'], ['a required enum', 'OrderOpened', 'enum OrderOpened: Yes, No'],
        ['a value', 'OrderOpened?', 'value OrderOpened: Int (min 1)'], ['a record', 'OrderOpened?', 'record OrderOpened { size: Int }']
    ])("have the namespace for %s called like an event's metadata", async (_, type, declared) => {
        const all = await names(type, declared);
        expect(all.get('Order.Opened')).toBe('OrderOpened');
        expect(all.get('OrderOpened')).toBe('Acme_Care_OrderOpened');
    });
});
