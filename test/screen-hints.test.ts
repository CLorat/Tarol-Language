// What the manifest tells a screen beyond names (D-91): columns it carries but doesn't show, the states a command can be called in,
// and the help of a command's form.
import { describe, expect, it } from 'vitest';
import { loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = (columns = 'name sort default, level hidden, state', more = '') => `context Shop
enum Level: Low, High
aggregate Item {
  name: String
  level: Level
  parent: Item?
  states Draft initial, Live, Paused, Gone
  frozen in Gone raises ItemGone
  event Made { name: String  level: Level  parent: Item?  -> Draft }
  event Named { name: String }
  event WentLive { -> Live }
  event Stopped { -> Paused }
  event Went { -> Gone }
  event Back { -> Draft }
  error ItemGone conflict en "Gone."
}
command MakeItem creates Item { name: String  level: Level  parent: Item?  emits Made from input }
command NameItem on Item { name: String  emits Named from input }
command NoteItem on Item unfreezes { name: String  emits Named from input }
command StartItem on Item { transitions Paused, Draft -> Live  emits WentLive }
command StopItem on Item { transitions Live -> Paused  emits Stopped }
command DropItem on Item {
  label en "Drop"
  help en "Nobody finds it any more." de "Niemand findet es mehr."
  transitions Draft, Live, Paused -> Gone
  emits Went
}
command RestoreItem on Item unfreezes { transitions Draft, Live, Paused, Gone -> Draft  emits Back }
view ItemDetails of Item { shows all }
list Items of Item { columns ${columns}  filter level }
role Clerk { can execute MakeItem, NameItem, NoteItem, StartItem, StopItem, DropItem, RestoreItem  can read Item }
screen ItemsScreen { route "/items"  title en "Items"  shows Items, ItemDetails  actions MakeItem, NameItem, NoteItem, StartItem, StopItem, DropItem, RestoreItem }
${more}`;

const load = (text: string) => loadTexts([{ path: 'shop.tarol', text }]);
const errorsOf = async (text: string) => (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
async function manifest(text = model()) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    const files = generateUi(r.model);
    return { json: JSON.parse(files.get('tarol-ui.json')!), messages: files.get('messages.ts')!, screens: files.get('screens.ts')!, model: r.model };
}

describe('a hidden column', () => {
    it('is said in the manifest and changes nothing else', async () => {
        const hidden = await manifest(), shown = await manifest(model('name sort default, level, state'));
        expect(hidden.json.reads.items.columns).toEqual(['name', { name: 'level', hidden: true }, 'state']);
        expect(shown.json.reads.items.columns).toEqual(['name', 'level', 'state']);
        expect(hidden.screens).toContain('hidden: true');
        expect({ ...hidden.json, reads: undefined }).toEqual({ ...shown.json, reads: undefined });
        expect(lockOf(hidden.model)).toEqual(lockOf(shown.model));
        expect([...generateNet(hidden.model).get('Shop')!.files]).toEqual([...generateNet(shown.model).get('Shop')!.files]);
    });

    it('may be a rollup, before its texts, and a column may be called hidden', async () => {
        const { json } = await manifest(model('name sort default, level, count Parts by parent as parts hidden en "Parts"', 'list Parts of Item { columns name, parent }').replace('list Items of Item {', 'list Items of Item { picker '));
        expect(json.reads.items.columns).toEqual(['name', 'level', { name: 'parts', hidden: true }]);
        const named = model('name sort default, hidden, level').replaceAll('parent: Item?', 'hidden: Bool');
        expect((await manifest(named)).json.reads.items.columns).toEqual(['name', 'hidden', 'level']);
    });

    it('is refused on a sort, a copy, the label of a picker and on every column', async () => {
        expect(await errorsOf(model('name, level sort hidden, state'))).toEqual(['Items: level is a sort, and nobody can sort by a column that isn\'t shown; drop hidden or sort']);
        expect(await errorsOf(model('name, level, parent, parent.level as above from Items hidden')
            .replace('list Items', 'list Others of Item { columns name, level  picker }\nlist Items').replace('from Items', 'from Others')))
            .toEqual(['Items: above is copied to be shown with its reference; leave the copy out instead of hiding it']);
        expect(await errorsOf(model('name hidden, level'))).toEqual(['Items: name names the rows in a form\'s picker; it can\'t be hidden']);
        expect(await errorsOf(model('level hidden, state hidden').replace('  name: String\n  level', '  name: Int\n  level').replaceAll('{ name: String', '{ name: Int'))).toEqual(['Items: every column is hidden; show one']);
    });
});

describe('an action', () => {
    it('says the states it can be called in: its from-states, else those that aren\'t frozen; nothing when any', async () => {
        const { json } = await manifest();
        expect(Object.fromEntries(json.screens[0].actions.map((a: { operation: string, states?: string[] }) => [a.operation, a.states]))).toEqual({
            MakeItem: undefined, NameItem: ['Draft', 'Live', 'Paused'], NoteItem: undefined, StartItem: ['Draft', 'Paused'],
            StopItem: ['Live'], DropItem: ['Draft', 'Live', 'Paused'], RestoreItem: undefined
        });
        expect(json.screens[0].actions[0]).not.toHaveProperty('states');
    });

    it('says none where nothing is frozen', async () => {
        const { json } = await manifest(model().replace('  frozen in Gone raises ItemGone\n', '').replaceAll(' unfreezes', ''));
        expect(json.screens[0].actions[1]).not.toHaveProperty('states');
    });
});

describe('the help of a command', () => {
    it('is a text beside its label', async () => {
        const { messages, json } = await manifest();
        expect(messages).toContain('"command.DropItem.help": "Nobody finds it any more."');
        expect(messages).toContain('"command.DropItem.help": "Niemand findet es mehr."');
        expect(messages).not.toContain('command.StopItem.help');
        expect(JSON.stringify(json)).not.toContain('help');
    });

    it('may be a name too', async () => {
        expect(await errorsOf(model().replace('command NameItem on Item { name: String', 'command NameItem on Item { name: String  help: String?  help en "Its name."'))).toEqual([]);
    });
});
