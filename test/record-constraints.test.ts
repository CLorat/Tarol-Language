// A constraint stands only where something checks it: a command's or operation's input, a value, and a record's field, whose
// rules run with the input that holds it. Everywhere else the model would state a limit nobody enforces.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (state = '', event = '', record = '') => `context Clinic
record Contact {
  phone: String (length 3..5)
  extension: Int? (range 1..99)
  tags: List<String> (count 0..3)
  note: String (pattern "^[^ ]")
  ${record}
}
aggregate Patient {
  contacts: List<Contact>
  name: String ${state}
  states Open initial
  event Admitted { contacts: List<Contact>  name: String ${event}  -> Open }
}
command AdmitPatient creates Patient { contacts: List<Contact>  name: String (length 1..9)  emits Admitted from input }
role Desk { can execute AdmitPatient  can read Patient }
`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'clinic.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('constraints', () => {
    it('of a record\'s fields are written on its members', async () => {
        const { errors, model: m } = await load(model());
        expect(errors).toEqual([]);
        expect(generateNet(m).get('Clinic')!.files.get('Shared/Clinic.Values.cs')).toContain(
            'public sealed partial record Contact([Length(3, 5)] string Phone, [Range(1, 99)] Option<int> Extension, [Count(0, 3)] IReadOnlyList<string> Tags, [Pattern("^[^ ]")] string Note) : IValidatable;');
    });

    it('of a state, event or entity field are refused: nothing would check them', async () => {
        const where = 'constrain the input it comes from, its value type or its record';
        expect((await load(model('(length 1..9)'))).errors).toEqual([`Patient.name: nothing checks a constraint of a state field; ${where}`]);
        expect((await load(model('', '(length 1..9)'))).errors).toEqual([`Patient.Admitted.name: nothing checks a constraint of an event field; ${where}`]);
        const entity = model().replace('  states Open initial', '  entity Bed in beds { place: String (length 1..9)  event Added creates { place: String } }\n  states Open initial');
        expect((await load(entity)).errors).toContain(`Bed.place: nothing checks a constraint of a state field; ${where}`);
    });

    it('of a task outcome\'s field stand on the command that asks for it, not on the event', async () => {
        const task = `context Clinic
aggregate Request {
  boss: User
  states Open initial, Done
  event Asked { boss: User  -> Open }
  event Rejected { -> Done }
}
command Ask creates Request { boss: User  emits Asked from input }
task Review of Request in Open {
  assignee <- boss
  outcome Refused { reason: String (length 3..80, pattern "^[^()]+$") en "Reason" } by RefuseRequest emits Rejected
}
role Boss { can execute Ask  can work Review  can read Request }
`;
        const { errors, model: m } = await load(task);
        expect(errors).toEqual([]);
        const files = [...generateNet(m).get('Clinic')!.files.values()].join('\n');
        expect(files).toMatch(/record RefuseRequest\([^\n]*\[Length\(3, 80\), Pattern\("\^\[\^\(\)\]\+\$"\)\] string Reason/);
    });

    it('of a hand-written field or record say what the C# has', async () => {
        expect((await load(model().replace('record Contact {', 'extern record Contact {'))).errors).toEqual([]);
    });
});
