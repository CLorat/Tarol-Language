// `PlanSheets` and `PlaceOnPlan` as members of a record: an application whose fields are defined at run time stores a value of any kind in
// one record. What such a value allows is in its definition, so the model says `(rules in code)` and nothing more, and no generated code
// claims to check it, to keep its pictures or to know what a page may offer.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, hostSteps } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const ENTRY = 'record Entry {\n  key: String\n  note: String?\n  drawing: PlanSheets? (rules in code)\n  spot: PlaceOnPlan? (rules in code)\n}\n';
const FORM = `aggregate Form {
  name: String
  entries: List<Entry>
  main: Entry?
  entity Section in sections {
    entries: List<Entry>
    event Begun creates { entries: List<Entry> }
    event Noted { entries: List<Entry> }
  }
  event Opened { name: String }
  event Renamed { name: String }
  event Listed { entries: List<Entry>  main: Entry? }
}
command OpenForm creates Form { name: String  emits Opened from input }
command RenameForm on Form { name: String  emits Renamed from input }
command WriteForm on Form implemented in code { entries: List<Entry> (count 0..100)  main: Entry? }
command WriteSection on Form implemented in code { section: Guid  entries: List<Entry> }
operation CheckForm implemented in code { route POST "/forms/check"  entries: List<Entry>  returns Bool }
view FormDetails of Form { shows all  title name }
list Forms of Form { columns name sort default }
`;
const FORMS = `context Papers\n${ENTRY}${FORM}`;

const load = async (...texts: string[]) => {
    const r = await loadTexts(texts.map((text, i) => ({ path: `${i}.tarol`, text })));
    return { ...r, diagnostics: r.diagnostics.filter(d => !/no role may (run it: grant|read it \(can)/.test(d.message)) };
};
const messages = async (...texts: string[]) => (await load(...texts)).diagnostics.map(d => d.message);
async function net(text: string, context = 'Papers') {
    const r = await load(text);
    expect(r.diagnostics.map(d => d.message)).toEqual([]);
    return generateNet(r.model).get(context)!;
}
/** The model with one thing said otherwise: a pair of what stands there and what stands there instead. */
const changed = (...pairs: [string, string][]) => pairs.reduce((text, [from, to]) => { expect(text).toContain(from); return text.replace(from, () => to); }, FORMS);

describe('a plan and a place in a record, in C#', () => {
    it('are Tarol.Plans\' types in the record, with the using and the metadata they need, and no extern record', async () => {
        const { files } = await net(FORMS);
        expect(files.get('Shared/Papers.Values.cs')).toContain('public sealed partial record Entry(string Key, Option<string> Note, Option<PlanSheets> Drawing, Option<PlaceOnPlan> Spot) : IValidatable;');
        expect(files.get('Papers.Usings.cs')).toContain('global using Tarol.Plans;');
        for (const type of ['Entry', 'PlanSheets', 'PlaceOnPlan']) expect(files.get('Papers.Json.cs')).toContain(`[JsonSerializable(typeof(${type}))]`);
        expect(files.get('Forms/Form.Events.cs')).toContain('record Listed(IReadOnlyList<Entry> Entries, Option<Entry> Main) : Event;');
    });

    it('need the package only where a record of the model has one', async () => {
        const without = changed(['  drawing: PlanSheets? (rules in code)\n  spot: PlaceOnPlan? (rules in code)\n', '']);
        expect([...(await net(without)).files.values()].join('\n')).not.toMatch(/Tarol\.(Plans|Files)|PlanSheets|PlaceOnPlan/);
    });

    it('have no scope, no events that keep their pictures and no check: the application has them, and the host is told', async () => {
        const r = await load(FORMS), { files, holes } = await net(FORMS);
        expect([...files.keys()]).not.toContain('Papers.Files.cs');
        expect([...files.values()].join('\n')).not.toMatch(/PlanCheck|PlaceCheck|PlanOf|PlanRules|KeepFiles|PlanScopeOf/);
        expect(holes.map(h => h.signature).join('\n')).not.toMatch(/PlansOf/);
        expect(hostSteps(r.model.contexts[0]!)).toEqual(['services.KeepFiles<Form, …>(…) for each event that may hold a plan in a record (Listed, Section.Begun, Section.Noted: Entry.drawing), and .AddScopedFiles() on AddTarol(…), or its pictures are deleted after a week, also from a saved plan; their scope and the two endpoints are the application\'s too']);
        // a place has no pictures
        expect(hostSteps((await load(changed(['  drawing: PlanSheets? (rules in code)\n', '']))).model.contexts[0]!)).toEqual([]);
    });

    it('beside a plan whose rules the model says, that one is checked and kept as ever', async () => {
        const text = changed(['  name: String\n  entries', '  name: String\n  sheets: PlanSheets? (max 3)\n  entries'], ['  event Renamed', '  event Drawn { sheets: PlanSheets  entries: List<Entry> }\n  event Renamed'])
            + 'command DrawForm on Form { sheets: PlanSheets  emits Drawn { sheets <- input.sheets  entries <- entries } }\n';
        const r = await load(text), { files } = await net(text);
        expect(files.get('Papers.Files.cs')).toContain('services.KeepFiles<Form, Form.Drawn>(static (form, e) => [new KeptFiles(PlanScopeOf(form), e.Sheets.Files)]);');
        expect(hostSteps(r.model.contexts[0]!)).toEqual([expect.stringContaining('services.AddPapersFiles()'), expect.stringContaining('(Drawn, Listed, Section.Begun, Section.Noted: Entry.drawing)')]);
    });

    it('a record\'s place is an Option wherever it is compared', async () => {
        const text = changed(['  main: Entry?\n', '  main: Entry?\n  spot: PlaceOnPlan? (rules in code)\n  derived placed: Bool = any(entries, v => v.spot != null)\n'],
            ['{ name: String  emits Renamed', '{ name: String  one: Entry  skip when input.one.spot == spot  guard same: any(entries, v => v.spot == spot and v.drawing == input.one.drawing) raises NotThere  emits Renamed'],
            ['  event Opened', '  error NotThere conflict en "It isn\'t there."\n  event Opened']);
        const cs = (await net(text)).files.get('Forms/Form.Aggregate.cs')!;
        expect(cs).toContain('Entries.Any(v => v.Spot.IsSome)');
        expect(cs).toContain('public Result RenameForm(string name, Entry one)');
        expect(cs).toContain('if (one.Spot == Spot)');
        expect(cs).toContain('Entries.Any(v => v.Spot == Spot && v.Drawing == one.Drawing)');
    });

    it('a record that holds one may be personal data as a whole', async () => {
        const { files } = await net(FORMS.replaceAll('main: Entry?', 'main: Entry? pii'));
        expect(files.get('Forms/Form.Events.cs')).toContain('[property: PersonalData] Entry? Main');
    });

    it('a record of another context brings its own context\'s types', async () => {
        const r = await load(`context Fields\n${ENTRY}`, 'context Papers\naggregate Form { name: String  entries: List<Fields.Entry>  event Opened { name: String }  event Listed { entries: List<Fields.Entry> } }\ncommand OpenForm creates Form { name: String  emits Opened from input }\n');
        expect(r.diagnostics.map(d => d.message)).toEqual([]);
        const all = generateNet(r.model);
        expect(all.get('Fields')!.files.get('Fields.Usings.cs')).toContain('Tarol.Plans');
        expect([...all.get('Papers')!.files.values()].join('\n')).not.toContain('Tarol.Plans');
        expect(hostSteps(r.model.contexts.find(c => c.name === 'Papers')!)).toEqual([expect.stringContaining('services.KeepFiles<Form, …>(…) for each event that may hold a plan in a record (Listed: Entry.drawing)')]);
    });

    it('one in a record of another context that stands in a record there is found too', async () => {
        const r = await load(`context Fields\n${ENTRY}record Box { inside: List<Entry> }\n`, 'context Papers\naggregate Form { name: String  box: Fields.Box?  event Opened { name: String }  event Packed { box: Fields.Box } }\ncommand OpenForm creates Form { name: String  emits Opened from input }\n');
        expect(r.diagnostics.map(d => d.message)).toEqual([]);
        expect(hostSteps(r.model.contexts.find(c => c.name === 'Papers')!)).toEqual([expect.stringContaining('(Packed: Entry.drawing)')]);
    });

    it('a place in a row\'s record is compared with the row\'s own as nullable values', async () => {
        const text = changed(['  drawing: PlanSheets? (rules in code)\n', ''], ['  main: Entry?\n  entity', '  main: Entry?\n  spot: PlaceOnPlan? (rules in code)\n  entity'])
            + 'finding form-twice warning about Form f when any(f.entries, v => v.spot == f.spot) names f.name en "{name} is there twice"\n';
        expect([...(await net(text)).files].find(([path]) => path.endsWith('FormTwice.Finding.cs'))![1]).toContain('Entries.Any(v => v.Spot.ToNullable() == Spot)');
    });

    it('a record of C# says its members, and needs no rules and no package', async () => {
        const text = changed([ENTRY, 'extern record Entry { key: String  drawing: PlanSheets?  spot: PlaceOnPlan? }\n']);
        const { files } = await net(text);
        expect([...files.values()].join('\n')).not.toMatch(/Tarol\.Plans|PlanSheets|PlaceOnPlan/);
        expect(hostSteps((await load(text)).model.contexts[0]!)).toHaveLength(1);
    });

    it('a record of C# is held to what its members say: none are known where it names none, as `tarol import` writes it', async () => {
        const named = (record: string) => messages(changed([ENTRY, record], ['columns name sort default }', 'columns name sort default, entries }']) + DRAW);
        expect(await named('extern record Entry\n')).toEqual([]);
        expect(await named('extern record Entry { key: String  drawing: PlanSheets? }\n')).toEqual([expect.stringContaining('ListForm: Listed.entries may hold a plan (Entry.drawing)'), expect.stringContaining('Forms: entries holds a plan (Entry.drawing)')]);
        expect(await named('extern record Entry { key: String  spot: PlaceOnPlan? }\n')).toEqual([expect.stringContaining('ListForm: Listed.entries may hold a place (Entry.spot)')]);
    });

    it('a seed gives neither: an optional one isn\'t in the schema, and a value that needs one is left out', async () => {
        const seeded = (text: string) => text.replace('context Papers\n', 'context Papers { seed }\n');
        const input = async (text: string) => {
            const schema = JSON.parse((await net(seeded(text))).files.get('Papers.seed.schema.json')!);
            return schema.properties.steps.items.oneOf.find((x: { properties: object }) => 'WriteForm' in x.properties)?.properties.WriteForm;
        };
        expect(Object.keys((await input(FORMS)).properties.entries.items.properties)).toEqual(['key', 'note']);
        const required = changed(['drawing: PlanSheets? (', 'drawing: PlanSheets (']);
        expect(Object.keys((await input(required)).properties)).toEqual(['form']);
        // a list can be empty, so what holds a list of them can be given, without the list
        const boxed = required.replace('aggregate Form {', 'record Box { label: String  inside: List<Entry> }\naggregate Form {').replace('main: Entry? }\ncommand WriteSection', 'box: Box }\ncommand WriteSection');
        expect(Object.keys((await input(boxed)).properties.box.properties)).toEqual(['label']);
        expect(await input(required.replace('main: Entry? }\ncommand WriteSection', 'main: Entry }\ncommand WriteSection'))).toBeUndefined();
    });
});

/** A case whose task ends in an outcome with these members, and the case's event carries them on. */
const task = (fields: string) => `context Papers\n${ENTRY}aggregate Job {
  owner: User
  states Open initial, Done
  event Begun { owner: User  -> Open }
  event Ended ${fields.replace(' }', '  -> Done }')}
}
command BeginJob creates Job { owner: User  emits Begun from input }
task Inspection of Job in Open { assignee <- owner  outcome Failed ${fields} by FailInspection emits Ended }
`;
/** What starts by its key, with a member of this type in Started, in the state of this one. */
const keyed = (type: string, stored = type) => `context Papers\n${ENTRY}aggregate Sheet {
  key nr
  nr: String
  main: ${stored}
  event Started { nr: String  main: ${type} }
  event Noted { main: ${type} }
}
command FillSheet on Sheet key (input.nr) orStart implemented in code { nr: String  main: ${type} }
`;
const DRAW = 'command ListForm on Form { entries: List<Entry>  emits Listed from input }\n';
const CHECKS: [string, string, string][] = [
    ['a plan that says nothing', changed(['drawing: PlanSheets? (rules in code)', 'drawing: PlanSheets?']), 'Entry.drawing: nothing in the model checks a plan in a record; say that the application\'s code does: drawing: PlanSheets? (rules in code)'],
    ['a place that says nothing', changed(['spot: PlaceOnPlan? (rules in code)', 'spot: PlaceOnPlan']), 'Entry.spot: nothing in the model checks a place in a record; say that the application\'s code does: spot: PlaceOnPlan (rules in code)'],
    ['the most sheets', changed(['drawing: PlanSheets? (rules in code)', 'drawing: PlanSheets? (max 12)']), 'Entry.drawing: what a plan in a record allows is known to the application only: (rules in code) is the one rule there'],
    ['the most sheets beside rules in code', changed(['drawing: PlanSheets? (rules in code)', 'drawing: PlanSheets? (rules in code, max 12)']), 'Entry.drawing: what a plan in a record allows is known to the application only: (rules in code) is the one rule there'],
    ['rules in code twice', changed(['drawing: PlanSheets? (rules in code)', 'drawing: PlanSheets? (rules in code, rules in code)']), 'Entry.drawing: rules in code is said twice'],
    ['what a place is on', changed(['spot: PlaceOnPlan? (rules in code)', 'spot: PlaceOnPlan? (on form)']), 'Entry.spot: a record doesn\'t say what it is stored with, so on whose plan a place in it may be is known to the application only: write (rules in code)'],
    ['a list of plans in a record', changed(['drawing: PlanSheets? (rules in code)', 'drawings: List<PlanSheets>']), 'List<PlanSheets>: a plan is a field of an aggregate, a member of its event or of a record, or a command\'s input'],
    ['a plan as personal data', changed(['drawing: PlanSheets? (rules in code)', 'drawing: PlanSheets? (rules in code) pii']), 'drawing: pictures are encrypted already; personal data isn\'t offered for a plan'],
    ['a place as personal data', changed(['spot: PlaceOnPlan? (rules in code)', 'spot: PlaceOnPlan? (rules in code) pii']), 'Entry.spot: a record is sealed as a whole: mark the member that holds it pii, not its place'],
    ['a place that starts with something', changed(['spot: PlaceOnPlan? (rules in code)', 'spot: PlaceOnPlan? (rules in code) = null']), 'spot: a place has no initial value; it starts absent'],
    ['a list\'s column with a plan in it', changed(['columns name sort default }', 'columns name sort default, entries }']), 'Forms: entries holds a plan (Entry.drawing); a row holds none (its view shows it)'],
    ['a finding that reads one', FORMS + 'finding form-empty warning about Form f when any(f.entries, v => v.drawing == null) names f.name en "{name} lacks a plan"\n', 'finding form-empty reads entries, which holds a plan (Entry.drawing), and a row doesn\'t hold one; write it in code'],
    ['a command that the model writes', FORMS + DRAW, 'ListForm: Listed.entries may hold a plan (Entry.drawing), whose rules are in code, so ListForm is implemented in code and checks it (PlanCheck.Check): as the model writes it, it would be stored as it was sent'],
    ['a command that the model writes, with a place', changed(['  drawing: PlanSheets? (rules in code)\n', '']) + DRAW, 'ListForm: Listed.entries may hold a place (Entry.spot), whose rules are in code, so ListForm is implemented in code and checks it (PlaceCheck.Check)'],
    ['a command on an entity', FORMS + 'command BeginSection on Form { entries: List<Entry>  emits Section.Begun from input }\n', 'BeginSection: Section.Begun.entries may hold a plan'],
    ['a command that creates', changed(['event Opened { name: String }', 'event Opened { name: String  main: Entry? }'], ['command OpenForm creates Form { name: String ', 'command OpenForm creates Form { name: String  main: Entry? ']), 'OpenForm: Opened.main may hold a plan'],
    ['a reaction that copies one', FORMS + 'command CopyForm on Form { entries: List<Entry>  reactsTo Form.Listed { form <- event.stream  entries <- event.entries }  emits Listed from input }\n', 'CopyForm: Listed.entries may hold a plan'],
    ['a record in a record', changed(['aggregate Form {', 'record Box { inside: List<Entry> }\naggregate Form {'], ['main: Entry? }\n}', 'main: Entry?  box: Box? }\n}'], ['  main: Entry?\n', '  main: Entry?\n  box: Box?\n']) + 'command BoxForm on Form { box: Box  emits Listed { entries <- entries  main <- main  box <- input.box } }\n', 'BoxForm: Listed.box may hold a plan (Entry.drawing)'],
    ['a place that starts with a name', changed(['spot: PlaceOnPlan? (rules in code)', 'spot: PlaceOnPlan? (rules in code) = Nowhere']), 'spot: a place has no initial value; it starts absent'],
    ['a record with the name of its derived member', FORMS + 'record Total { net: Int  derived total: Int = net }\n', 'Total.total: C# takes no member with the name of its own type; rename one of them (totalName or totalText, for example)'],
    ['a record with its member\'s name', FORMS + 'record Plan { plan: PlanSheets? (rules in code) }\n', 'Plan.plan: C# takes no member with the name of its own type; rename one of them (sheets, for a plan)'],
    ['a record that always holds a plan, always there', changed(['drawing: PlanSheets? (', 'drawing: PlanSheets ('], ['  main: Entry?\n  entity', '  main: Entry\n  entity']), 'Form.main holds a value before any event sets it, and main.drawing is a plan, which starts absent; make it optional (PlanSheets?)'],
    ['a task\'s outcome', task('{ found: List<Entry> }'), 'outcome Failed of Inspection: found may hold a plan (Entry.drawing), and the model writes what an outcome stores, so nothing would check it; store it with a command on Job that is implemented in code, before the outcome'],
    ['a task\'s outcome, with a place', task('{ found: Entry? }').replace('  drawing: PlanSheets? (rules in code)\n', ''), 'outcome Failed of Inspection: found may hold a place (Entry.spot), and'],
    ['a key that starts with a record', keyed('Entry'), 'FillSheet: starting Sheet stores Started.main as it was sent, before any code can check it, and it may hold a plan (Entry.drawing): leave main out of Started, and let FillSheet\'s code store it in an event that follows'],
    ['a key that starts with a list of them', keyed('List<Entry>'), 'FillSheet: starting Sheet stores Started.main as it was sent, before any code can check it, and it may hold a plan (Entry.drawing): leave main out of Started'],
    ['a key that starts with a place in a record', keyed('Entry').replace('  drawing: PlanSheets? (rules in code)\n', ''), 'and it may hold a place (Entry.spot): leave main out of Started'],
    ['a key that starts with a plan', keyed('PlanSheets', 'PlanSheets? (max 3)'), 'FillSheet: starting Sheet stores Started.main as it was sent, before any code can check it, and it is a plan: leave main out of Started'],
];

describe('the checks of a plan and a place in a record', () => {
    it.each(CHECKS)('%s', async (_, text, message) => {
        expect(await messages(text)).toEqual([expect.stringContaining(message)]);
    });

    it('a command that the model writes may take one on that is stored, or take it off', async () => {
        expect(await messages(FORMS + 'command KeepForm on Form { emits Listed { entries <- entries  main <- main } }\ncommand CutForm on Form { emits Listed { entries <- entries  main <- null } }\n'
            + 'command KeepSection on Form { section: Guid  emits Section.Noted at input.section { entries <- section.entries } }\n')).toEqual([]);
        // the model's checks of a text beside it stay
        expect(await messages(FORMS + 'command NameForm on Form { one: Entry  emits Renamed { name <- input.one.key } }\n')).toEqual([]);
    });

    it('what starts by its key starts without one, and its code stores it in the event that follows', async () => {
        for (const type of ['Entry', 'List<Entry>']) {
            const text = keyed(type).replace(`Started { nr: String  main: ${type} }`, 'Started { nr: String }');
            expect((await net(text)).files.get('Sheets/Sheet.Aggregate.cs')).toContain('public static Sheet Begin(string nr)');
        }
        // an optional one starts empty, whatever was sent
        const optional = (await net(keyed('Entry?'))).files;
        expect(optional.get('Sheets/Sheet.Aggregate.cs')).toContain('sheet.Raise(new Started(nr, default));');
        expect(optional.get('Sheets/FillSheet.Change.cs')).toContain('existing : Sheet.Begin(Nr);');
    });

    it('a row may hold a record with a place', async () => {
        expect(await messages(changed(['  drawing: PlanSheets? (rules in code)\n', ''], ['columns name sort default }', 'columns name sort default, entries }']))).toEqual([]);
    });

    it('a record of C# may have a member of its own name: its C# is there already', async () => {
        expect(await messages(FORMS + 'extern record Plan { plan: PlanSheets? }\n')).toEqual([]);
    });

    it('a record that holds itself comes to an end', async () => {
        expect(await messages(changed(['  note: String?\n', '  note: String?\n  within: List<Entry>\n']))).toEqual([]);
    });

    it('the spot and the sheets aren\'t read', async () => {
        expect((await messages(changed(['  main: Entry?\n', '  main: Entry?\n  derived onSheet: Bool = any(entries, v => v.spot != null and v.spot.sheet != null)\n']))).join('\n')).toContain('a place\'s spot isn\'t read in the model');
    });
});

describe('a plan and a place in a record, for the page', () => {
    it('the manifest says nothing of them but what their fields are called', async () => {
        const ui = async (text: string) => generateUi((await load(text)).model);
        const files = await ui(FORMS), without = await ui(changed(['  drawing: PlanSheets? (rules in code)\n  spot: PlaceOnPlan? (rules in code)\n', '']));
        for (const name of files.keys()) {
            if (name === 'messages.ts') continue;
            expect([name, files.get(name)]).toEqual([name, without.get(name)]);
        }
        expect(files.get('tarol-ui.json')).not.toMatch(/"plans"|"places"/);
    });
});
