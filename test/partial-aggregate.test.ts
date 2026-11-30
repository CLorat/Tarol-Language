// A partial aggregate: the root is hand-written, the model owns some fields and events. Its declarations merge; if … then … else,
// add inside update, any(list) and pii of <subject> come with it.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

// what tarol import -p writes for the hand-written part
const imported = `context Days
extern enum Mode: None, Paper
extern record Mark { subject: String  at: DateTime }
extern record Sheet { version: Int  both: Bool  mode: Mode  minutes: Int  hours: List<Int>  marks: List<Mark>  status: Status }
extern enum Status: Open, Partly, Done, Gone
extern record Note { text: String }
partial aggregate Month {
  extern child: Guid
  extern notes: List<Note>? pii of child
  key (child: Guid, day: Date)
  behaviour Seal(version: Int, actor: String, nowValue: DateTime)
}
`;

const owned = `context Days
partial aggregate Month {
  sheets: List<Sheet>
  event SheetMade {
    version: Int
    both: Bool
    mode: Mode
    hours: List<Int>
    add sheets {
      version <- event.version
      both <- event.both
      mode <- event.mode
      minutes <- sum(event.hours, h => h * 60)
      hours <- event.hours
      status <- if event.mode == None then Done else Open
    }
  }
  event Marked {
    version: Int
    subject: String
    at: DateTime
    child: Guid
    note: Note? pii of child
    update sheets where s => s.version == event.version {
      add marks {
        subject <- event.subject
        at <- event.at
      }
      status <- if s.both and not any(s.marks) then Partly else Done
    }
  }
}
command SealSheet on Month key (input.child, input.day) {
  child: Guid
  day: Date
  version: Int
  does Seal(input.version, currentUser, now)
}
role Carer { can execute SealSheet }
`;

async function load(change?: [string, string]) {
    return loadTexts([
        { path: 'imported.tarol', text: imported },
        { path: 'month.tarol', text: change ? owned.replace(change[0], change[1]) : owned },
    ]);
}

const messages = async (change?: [string, string]) => (await load(change)).diagnostics.map(d => d.message);

describe('partial aggregates', () => {
    it('the declarations merge into one aggregate', async () => {
        const r = await load();
        expect(r.diagnostics).toEqual([]);
        const month = r.model.contexts[0]!.aggregates;
        expect(month).toHaveLength(1);
        expect(month[0]!.fields.map(f => `${f.extern ? 'extern ' : ''}${f.name}`)).toEqual(['extern child', 'extern notes', 'sheets']);
        expect(month[0]!.keyParams.map(p => p.name)).toEqual(['child', 'day']);
    });

    it('the generator writes only the owned part, beside the hand-written root', async () => {
        const r = await load();
        const out = generateNet(r.model).get('Days')!;
        const names = [...out.files.keys()];
        expect(names).toContain('Months/Month.Model.cs');
        expect(names.some(n => n.endsWith('Month.Aggregate.cs') || n.endsWith('Month.Events.cs'))).toBe(false);
        const text = out.files.get('Months/Month.Model.cs')!;
        expect(text).toContain('public partial class Month\n');
        expect(text).toContain('public IReadOnlyList<Sheet> Sheets { get; private set; } = [];');
        expect(text).not.toContain('Notes {');                                   // extern: the hand-written part has it
        // a list the add does not set starts empty (marks)
        expect(text).toContain('new Sheet(e.Version, e.Both, e.Mode, e.Hours.Sum(h => h * 60), e.Hours, [], e.Mode == Mode.None ? Status.Done : Status.Open)');
        expect(text).toContain('[property: PersonalData(Subject = nameof(Marked.Child))] Note? Note');
        // same-name fields apply only to owned state: child is hand-written
        expect(text).not.toContain('Child = e.Child');
        expect(text).toContain('Status = s.Both && !s.Marks.Any() ? Status.Partly : Status.Done, Marks = [.. s.Marks, new Mark(e.Subject, e.At)]');
        // the change calls the hand-written behaviour through the key
        expect([...out.files.values()].join('\n')).toContain('Seal(Version, context.Operation.Actor.Id, context.Now)');
    });

    it('extern marks a hand-written field of a partial aggregate only', async () => {
        const r = await loadTexts([{ path: 'a.tarol', text: 'context A\naggregate Thing {\n  extern name: String\n  event Named { name: String }\n}\n' }]);
        expect(r.diagnostics.map(d => d.message)).toEqual([expect.stringContaining('Thing.name: extern marks a hand-written field of a partial aggregate')]);
    });

    it('a partial aggregate keeps states and its key in the hand-written part, and its changes call behaviours', async () => {
        expect(await messages(['sheets: List<Sheet>', 'sheets: List<Sheet>\n  states Draft, Sent'])).toEqual([expect.stringContaining('states, entities and invariants stay in its hand-written part')]);
        expect(await messages(['  does Seal(input.version, currentUser, now)\n', '  emits SheetMade { version <- input.version }\n'])).toEqual([expect.stringContaining('Month is partial; call its behaviour (does Method(…))')]);
    });

    it('if needs a condition and two values of one type', async () => {
        expect(await messages(['if event.mode == None then Done', 'if event.version then Done'])).toEqual([expect.stringContaining('if needs a condition, not Int')]);
        expect(await messages(['then Done else Open', 'then Done else Paper'])).toEqual([expect.stringContaining('if: then is Status, else is Mode')]);
    });

    it('add inside update names a list of records of the element and gives each required field a value', async () => {
        expect(await messages(['add marks {', 'add hours {'])).toEqual([expect.stringContaining('add hours: Sheet has no list of records hours')]);
        expect(await messages(['        at <- event.at\n', ''])).toEqual([expect.stringContaining('add marks gives at no value')]);
        expect(await messages(['        subject <- event.subject\n', '        subject <- event.version\n'])).toEqual([expect.stringContaining('sheets.marks.subject is String, the value is Int')]);
    });

    it('pii of names a field beside it', async () => {
        expect(await messages(['note: Note? pii of child', 'note: Note? pii of parent'])).toEqual([expect.stringContaining('Month.Marked.note: pii of parent: no field parent beside it')]);
    });

    it('a list an add does not set starts empty', async () => {
        expect(await messages()).toEqual([]);                                  // SheetMade sets no marks
    });
});
