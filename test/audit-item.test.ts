// Events about one item of a list (D-93): the member that names it is Tarol-Net's [AuditItem], so the change log keeps each item's
// values apart and says which item a row is about.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const fields = [
    'event FieldAdded { key: Key  label: String  add fields { key <- event.key  label <- event.label  retired <- false } }',
    'event FieldChanged { key: Key  label: String  update fields where f => f.key == event.key { label <- event.label } }',
    'event FieldRetired { key: Key  update fields where f => f.key == event.key { retired <- true } }',
    'event FieldRemoved { key: Key  remove fields where f => f.key == event.key }'
];
const model = (events: string[], state = 'fields: List<Field>', more = '') => `context Assets
value Key: String (pattern "^[a-z]+$")
record Field { key: Key  label: String  retired: Bool }
record Note { text: String  by: String }
aggregate Facet {
  name: String
  notes: List<Note>
  ${state}
  event Defined { name: String }
  ${events.join('\n  ')}
}
command DefineFacet creates Facet { name: String  emits Defined from input }
role Admin { can execute DefineFacet  can read Facet }
${more}`;

/** The generated declaration of each event, with the attribute line before it. */
async function events(list: string[], state?: string, more?: string) {
    const r = await loadTexts([{ path: 'assets.tarol', text: model(list, state, more) }]);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    const cs = [...generateNet(r.model).get('Assets')!.files].filter(([p]) => /\.(Events|Entity|Model)\.cs$/.test(p)).map(([, t]) => t).join('\n');
    return Object.fromEntries([...cs.matchAll(/((?:^\s*\[[^\n]*\]\n)*)^\s*public sealed record (\w+)([^\n]*) : /gm)].map(m => [m[2]!, m[1]!.replace(/\s+/g, '') + m[3]!]));
}
const marked = async (list: string[], state?: string) => Object.entries(await events(list, state)).filter(([, cs]) => cs.includes('AuditItem')).map(([name]) => name);

describe('an event about one item of a list', () => {
    it('marks the member that names the item, where the event adds, changes or removes it', async () => {
        const e = await events(fields);
        expect(e['FieldAdded']).toBe('([property: AuditItem] Key Key, string Label)');
        expect(e['FieldChanged']).toBe('([property: AuditItem] Key Key, string Label)');
        expect(e['FieldRetired']).toBe('([property: AuditItem] Key Key)');
        expect(e['Defined']).toBe('(string Name)');
    });

    it('says that an event takes the item out, when it does nothing else', async () => {
        const e = await events([...fields,
            'event FieldDropped { key: Key  reason: String  remove fields where f => f.key == event.key }',
            'event FieldLetGo { key: Key  remove fields where f => f.retired and f.key == event.key }',
            'event FieldReset { key: Key  remove fields where f => f.key == event.key  add fields { key <- event.key  label <- ""  retired <- false } }',
            'event FieldLast { key: Key  remove fields where f => f.key == event.key  -> Closed }'], 'fields: List<Field>  states Open initial, Closed', 'command CloseFacet on Facet { key: Key  transitions Open -> Closed  emits FieldLast from input }  role Closer { can execute CloseFacet }');
        expect(e['FieldRemoved']).toBe('[AuditRemoved]([property: AuditItem] Key Key)');
        // the log writes one row for a removal: the reason would be lost
        expect(e['FieldDropped']).toBe('([property: AuditItem] Key Key, string Reason)');
        // it may remove nothing
        expect(e['FieldLetGo']).toBe('([property: AuditItem] Key Key)');
        // the item is there again
        expect(e['FieldReset']).toBe('([property: AuditItem] Key Key)');
        // it moves the state too
        expect(e['FieldLast']).toBe('([property: AuditItem] Key Key)');
    });

    it('reads the comparison either way round, and beside other conditions', async () => {
        const turned = fields.map(e => e.replace('f.key == event.key', 'event.key == f.key'));
        expect(await marked(turned)).toEqual(['FieldAdded', 'FieldChanged', 'FieldRetired', 'FieldRemoved']);
        expect(await marked([fields[0]!, 'event FieldRetired { key: Key  update fields where f => f.key == event.key and not f.retired { retired <- true } }'])).toEqual(['FieldAdded', 'FieldRetired']);
        // either condition may hold for another item
        expect(await marked([fields[0]!, 'event FieldRetired { key: Key  update fields where f => f.key == event.key or f.retired { retired <- true } }'])).toEqual([]);
    });

    it('takes the name of the event\'s member, not the record\'s', async () => {
        const e = await events(['event Put { field: Key  label: String  add fields { key <- event.field  label <- event.label  retired <- false } }',
            'event Cut { which: Key  remove fields where f => f.key == event.which }']);
        expect(e['Put']).toBe('([property: AuditItem] Key Field, string Label)');
        expect(e['Cut']).toBe('[AuditRemoved]([property: AuditItem] Key Which)');
    });

    it('leaves a list alone whose items no event finds by one member', async () => {
        const note = 'event Noted { text: String  by: String  add notes { text <- event.text  by <- event.by } }';
        expect(await marked([note, 'event Cleared { remove notes where n => n.text == "" }'])).toEqual([]);
        // by two members together
        expect(await marked([note, 'event Cut { text: String  by: String  remove notes where n => n.text == event.text and n.by == event.by }'])).toEqual([]);
        // by one here, by the other there
        expect(await marked([note, 'event Cut { text: String  remove notes where n => n.text == event.text }', 'event Left { by: String  remove notes where n => n.by == event.by }'])).toEqual([]);
        // a range, not one item
        expect(await marked([note, 'event Cut { text: String  remove notes where n => n.text != event.text }'])).toEqual([]);
    });

    it('leaves out an event that adds several items, or is about two', async () => {
        expect(await marked([...fields, 'event FieldsAdded { keys: List<Key>  add fields for each k in event.keys { key <- k  label <- ""  retired <- false } }']))
            .not.toContain('FieldsAdded');
        expect(await marked([...fields, 'event Labelled { key: Key  labels: List<String>  add fields for each l in event.labels { key <- event.key  label <- l  retired <- false } }']))
            .not.toContain('Labelled');
        expect(await marked([...fields, 'event Swapped { out: Key  into: Key  remove fields where f => f.key == event.out  add fields { key <- event.into  label <- ""  retired <- false } }']))
            .not.toContain('Swapped');
        // and marks one that does two things to the same item
        expect(await marked([...fields, 'event Again { key: Key  label: String  remove fields where f => f.key == event.key  add fields { key <- event.key  label <- event.label  retired <- false } }']))
            .toContain('Again');
        // and one that changes a list without a key beside it
        expect((await events([...fields, 'event Cleaned { key: Key  text: String  by: String  update fields where f => f.key == event.key { retired <- true }  remove notes where n => n.text == event.text and n.by == event.by }']))['Cleaned'])
            .toBe('([property: AuditItem] Key Key, string Text, string By)');
    });

    it('never marks personal data', async () => {
        const e = await events(['event Cut { key: Key? pii  remove fields where f => event.key != null and f.key == event.key }']);
        expect(e['Cut']).toBe('([property: PersonalData] Key? Key)');
        // not in the event, but in the list
        const member = model(['event Cut { by: String  remove notes where n => n.by != null and n.by == event.by }']).replace('by: String }', 'by: String? pii }');
        const r = await loadTexts([{ path: 'assets.tarol', text: member }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(generateNet(r.model).get('Assets')!.files.get('Facets/Facet.Events.cs')).toContain('public sealed record Cut(string By) : Event;');
    });

    it('leaves a list alone when an event about an item says something about the whole object too', async () => {
        // the log compares every value of a marked event with the item's last one: the object's total would have a wrong "before" or none
        const put = 'event Put { key: Key  total: Int  add fields { key <- event.key  label <- ""  retired <- false } }';
        const total = 'total: Int  fields: List<Field>';
        expect(await marked(fields, total)).toEqual(['FieldAdded', 'FieldChanged', 'FieldRetired', 'FieldRemoved']);
        // not the event alone: the others would compare with what the item was before it
        expect(await marked([...fields, put], total)).toEqual([]);
        expect(await marked([...fields, put.replace('Int  add', 'Int  apply total <- event.sum  add').replace('total: Int', 'sum: Int')], total)).toEqual([]);
        expect(await marked([...fields.slice(0, 3), 'event FieldRemoved { key: Key  total: Int  remove fields where f => f.key == event.key }'], total)).toEqual([]);
        // the member that names the item is such a value too
        expect(await marked(fields, 'key: Key  fields: List<Field>')).toEqual([]);
        // an event that finds no item by the key says nothing about this list, and what is worked out from an event is no value of the log
        expect(await marked([...fields, 'event Cleared { total: Int  remove fields where f => f.retired }', 'event Again { key: Key  by: Int  apply total <- total + event.by  update fields where f => f.key == event.key { retired <- false } }'], total))
            .toEqual(['FieldAdded', 'FieldChanged', 'FieldRetired', 'FieldRemoved', 'Again']);
        // another list of the object keeps its marks
        expect(await marked([...fields, 'event Noted { text: String  total: Int  add notes { text <- event.text  by <- "" } }', 'event Cut { text: String  remove notes where n => n.text == event.text }'], total))
            .toEqual(['FieldAdded', 'FieldChanged', 'FieldRetired', 'FieldRemoved']);
    });

    it('marks the events of an entity and of a partial aggregate', async () => {
        const entity = 'entity Part in parts { fields: List<Field>  event Made creates { name: String }  ' + fields.join('  ') + ' }';
        expect(await marked([entity])).toEqual(['FieldAdded', 'FieldChanged', 'FieldRetired', 'FieldRemoved']);
        // the event that deletes the entity is about it, whatever else it says
        expect((await events([entity.replace(' }', ' }  event Gone deletes { key: Key  remove fields where f => f.key == event.key }')]))['Gone']).toBe('(Key Key)');
        const text = `context Assets
record Field { key: String  label: String }
partial aggregate Sheet {
  fields: List<Field>
  event FieldPut { key: String  label: String  add fields { key <- event.key  label <- event.label } }
  event FieldCut { key: String  remove fields where f => f.key == event.key }
}`;
        const r = await loadTexts([{ path: 'a.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const cs = [...generateNet(r.model).get('Assets')!.files.values()].join('\n');
        expect(cs).toContain('public sealed record FieldPut([property: AuditItem] string Key, string Label) : Event;');
        expect(cs).toMatch(/\[AuditRemoved\]\n\s*public sealed record FieldCut\(\[property: AuditItem\] string Key\) : Event;/);
    });
});
