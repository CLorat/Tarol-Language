// What a scenario needs of a test: a name for what a reaction created (D-86), and starting where another test ended (D-87).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const desk = (tests: string) => `context Desk
aggregate Ticket {
  states Open initial, Closed
  event Opened { -> Open }
  event Closed { -> Closed }
}
aggregate Letter {
  ticket: Ticket
  states Written initial, Sent
  event Wrote { ticket: Ticket  -> Written }
  event Posted { -> Sent }
}
aggregate Settings perTenant {
  letters: Int
  event Counted { letters: Int }
}
command OpenTicket creates Ticket { emits Opened }
command CloseTicket on Ticket { transitions Open -> Closed  emits Closed }
command WriteLetter creates Letter internal { ticket: Ticket  reactsTo Ticket.Closed { ticket <- event.stream }  emits Wrote from input }
command SendLetter on Letter { transitions Written -> Sent  emits Posted }
command CountLetter on Settings internal { letters: Int  reactsTo Letter.Posted { letters <- 1 }  emits Counted from input }
role Agent { can execute OpenTicket, CloseTicket, SendLetter  can read Ticket, Letter }
${tests}`;
const closed = 'test Closing {\n  given OpenTicket at 2026-11-02T10:00 -> t\n  given CloseTicket on t\n  then runs WriteLetter\n  then emits Wrote { ticket <- t } -> note\n}\n';

async function load(...texts: string[]) {
    const r = await loadTexts(texts.map((text, i) => ({ path: `m${i}.tarol`, text })));
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const errorsOf = async (tests: string) => (await load(desk(tests))).errors;
const testsOf = async (tests: string) => {
    const { errors, model } = await load(desk(tests));
    expect(errors).toEqual([]);
    return generateNet(model).get('Desk')!.tests.get('Desk.Model.Tests.cs')!;
};

describe('a name for what a reaction created (D-86)', () => {
    it('is the stream of the event the reaction recorded, for the steps after it', async () => {
        const text = await testsOf('test Sending {\n  given OpenTicket -> t\n  given CloseTicket on t\n  then reactions\n  then emits Wrote -> note\n  given SendLetter on note\n  then state Sent of note\n}');
        expect(text).toContain('var note = (Id<Letter>)test.Store.Recorded.Skip(recorded1).Single(r => ReferenceEquals(r.Event.Event, wrote1)).StreamId;');
        expect(text).toContain('test.When(new SendLetter(note), ');
        expect(text).toContain('Assert.Equal(LetterState.Sent, test.Load(note).State);');
    });

    it('is the latest of its kind: a step that names none acts on it', async () => {
        expect(await testsOf('test Sending {\n  given OpenTicket -> t\n  given CloseTicket on t\n  then reactions\n  then emits Wrote -> note\n  given SendLetter\n}')).toContain('new SendLetter(note)');
        expect(await errorsOf('test Sending {\n  given OpenTicket -> t\n  given CloseTicket on t\n  then reactions\n  then emits Wrote\n  given SendLetter\n}')).toEqual(['Sending: SendLetter needs a Letter (on <binding>)']);
    });

    it('is refused where a command creates, for a tenant\'s aggregate, and when the name is taken', async () => {
        expect(await errorsOf('test Opening {\n  given OpenTicket\n  then emits Opened -> t\n}')).toEqual(['Opening: then emits Opened -> t: this names what a reaction created (after then reactions, then runs or later); what a command creates is named on its step (given … -> t)']);
        // a step after the reactions ran ends what they emitted
        expect(await errorsOf('test Closing {\n  given OpenTicket -> t\n  given CloseTicket on t\n  then reactions\n  given OpenTicket -> u\n  then emits Opened -> v\n}')).toHaveLength(1);
        expect(await errorsOf(`${closed}test Counting {\n  from Closing\n  given SendLetter on note\n  then reactions\n  then emits Counted -> sum\n}`)).toEqual(['Counting: then emits Counted -> sum: Settings is per tenant; its commands need no name']);
        expect(await errorsOf(closed.replace('-> note', '-> t'))).toEqual(['Closing: -> t names two things; give the second a name of its own']);
        expect(await errorsOf('test Twice {\n  given OpenTicket -> t\n  given OpenTicket -> t\n}')).toEqual(['Twice: -> t names two things; give the second a name of its own']);
        expect(await errorsOf(closed.replace('emits Wrote', 'emits Wrotten'))).toEqual(['Closing: then emits Wrotten is no event of Desk']);
    });
});

describe('a test starts where another ended (D-87)', () => {
    it('runs the other\'s steps first and knows its names', async () => {
        const text = await testsOf(`${closed}test Sending {\n  from Closing\n  given SendLetter on note\n  then state Sent of note\n}\ntest SentOnce {\n  from Sending\n  when SendLetter on note\n  then error "LetterState.NotAllowed"\n}`);
        const [closing, sending, once] = ['Closing', 'Sending', 'SentOnce'].map(n => text.slice(text.indexOf(`public async Task ${n}()`)).split('\n    }\n')[0]!.split('\n').slice(2));
        const from = (lines: string[]) => lines.filter(l => l !== '' && !l.includes('// from '));
        expect(from(sending!).slice(0, closing!.length)).toEqual(closing);
        expect(from(once!).slice(0, from(sending!).length)).toEqual(from(sending!));
        expect(sending!.filter(l => l.includes('// from '))).toEqual(['        // from Closing']);
        expect(sending!.join('\n')).toContain('new SendLetter(note)');
    });

    it('says in the model which steps are the other\'s', async () => {
        const { model } = await load(desk(`${closed}test Sending {\n  from Closing\n  given SendLetter on note\n}`));
        const [a, b] = model.contexts[0]!.tests;
        expect([a!.from, b!.from]).toEqual([undefined, { test: 'Closing', steps: 4 }]);
        expect(b!.steps.slice(0, 4)).toEqual(a!.steps);
    });

    it('finds it in another file of the context, and not in another context', async () => {
        expect((await load(desk(closed), 'context Desk\ntest Sending {\n  from Closing\n  given SendLetter on note\n}')).errors).toEqual([]);
        expect((await load(desk(closed), 'context Shop\naggregate Order {\n  event Placed { }\n}\ncommand PlaceOrder creates Order internal { emits Placed }\ntest Ordering {\n  from Closing\n  when PlaceOrder\n  then ok\n}')).errors).toEqual(['Ordering: from Closing: Shop has no test Closing']);
    });

    it('is refused in a circle and from stored payloads', async () => {
        expect(await errorsOf('test A {\n  from A\n  given OpenTicket\n}')).toEqual(["A: from A: a test can't start from itself"]);
        expect(await errorsOf('test A {\n  from B\n  given OpenTicket\n}\ntest B {\n  from A\n  given OpenTicket\n}\ntest C {\n  from B\n  given OpenTicket\n}')).toEqual([
            'A: from B: A starts from B starts from A; one of them has to start from nothing', 'B: from A: B starts from A starts from B; one of them has to start from nothing']);
        expect(await errorsOf('test Old {\n  when upcast Ticket.Opened from 1 { }\n  then reads { }\n}\ntest New {\n  from Old\n  given OpenTicket\n}')).toContain('New: from Old: Old reads stored payloads and leaves no state to start from');
        // only at the beginning, once
        expect((await errorsOf(`${closed}test Late {\n  given OpenTicket\n  from Closing\n}`)).length).toBeGreaterThan(0);
    });

    it('a refused creation before does not keep a later one from its name', async () => {
        const text = await testsOf('test Refused {\n  given OpenTicket -> t\n  given CloseTicket on t\n  when CloseTicket on t\n  then error "TicketState.NotAllowed"\n}\ntest Another {\n  from Refused\n  when OpenTicket -> u\n  then state Open of u\n}');
        expect(text).toContain('Assert.Equal(TicketState.Open, test.Load(u).State);');
    });
});

it('refuses two tests of one name: their generated tests would not compile', async () => {
    expect(await errorsOf(`${closed}${closed}`)).toEqual(['test Closing is declared twice in Desk; the generated test needs a name of its own']);
});

it('compares a yes or no the way the test projects accept', async () => {
    const model = (type: string, value: string) => `context Desk\naggregate Ticket {\n  event Opened { urgent: ${type} }\n}\ncommand OpenTicket creates Ticket { urgent: ${type}  emits Opened from input }\nrole Agent { can execute OpenTicket  can read Ticket }\n`
        + `test Opening {\n  when OpenTicket { urgent <- ${value} }\n  then emits Opened { urgent <- ${value} }\n}`;
    const text = async (type: string, value: string) => { const r = await load(model(type, value)); expect(r.errors).toEqual([]); return generateNet(r.model).get('Desk')!.tests.get('Desk.Model.Tests.cs')!; };
    expect(await text('Bool', 'true')).toContain('Assert.True(opened1.Urgent);');
    expect(await text('Bool', 'false')).toContain('Assert.False(opened1.Urgent);');
    expect(await text('Bool?', 'true')).toContain('Assert.True(opened1.Urgent.GetValueOrThrow());');
});
