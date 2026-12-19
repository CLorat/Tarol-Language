// Model tests that run reactions and move the clock (D-66): `then reactions` drains Tarol-Net's ReactionTest, `later <duration>`
// moves its clock first, so a timed reaction comes due. Each reaction must answer Done; a retry or a dead letter fails the test.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (tests: string, extra = '') => `context Desk
aggregate Ticket {
  escalated: Bool = false
  states Open initial, Closed
  event Opened { escalateAt: DateTime  -> Open }
  event Handed { escalated: Bool }
  event Closed { -> Closed }
}
command OpenTicket creates Ticket { emits Opened { escalateAt <- now + 3 d } }
command CloseTicket on Ticket { transitions Open -> Closed  emits Closed }
command EscalateTicket on Ticket internal {
  reactsTo Ticket.Opened after escalateAt { ticket <- event.stream }
  skip when state != Open
  emits Handed { escalated <- true }
}
role Agent { can execute OpenTicket, CloseTicket  can read Ticket }
${extra}
${tests}`;

const escalates = `test EscalatesAfterThreeDays {
  given OpenTicket at 2026-11-02T10:00 -> t
  then reactions
  then emits nothing
  later 3 d
  then emits Handed { escalated <- true }
  then state Open
}`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'desk.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('model tests that run reactions (D-66)', () => {
    it('runs the test in ReactionTest over the generated reaction set, moves its clock and checks what the reactions emitted', async () => {
        const { errors, model: m } = await load(model(escalates));
        expect(errors).toEqual([]);
        const test = generateNet(m).get('Desk')!.tests.get('Desk.Model.Tests.cs')!;
        expect(test).toContain('using Tarol.Sagas;');
        expect(test).toContain('ReactionTest.At(');
        expect(test).toContain('global::Desk.GeneratedReactions.Set, Json)');
        expect(test).toContain('test.Later(TimeSpan.FromMilliseconds(259200000));');
        expect(test).toContain('var attempts2 = await test.Drain();');
        expect(test).toContain('Assert.All(attempts2, a => Assert.True(a.Verdict == Verdict.Done,');
        expect(test).toContain('var reacted2 = test.Store.Recorded.Skip(recorded2).Select(r => r.Event.Event).ToArray();');
        expect(test).toMatch(/reacted1/);
    });

    it('keeps ChangeTest for a test without reactions', async () => {
        const plain = `test Opens {\n  when OpenTicket\n  then state Open\n}`;
        const { errors, model: m } = await load(model(plain));
        expect(errors).toEqual([]);
        const test = generateNet(m).get('Desk')!.tests.get('Desk.Model.Tests.cs')!;
        expect(test).toContain('ChangeTest.At(');
        expect(test).not.toContain('Tarol.Sagas');
    });

    it('refuses then error after the reactions ran, a step before any command, and a clock that moves back', async () => {
        expect((await load(model(escalates.replace('  then state Open', '  then error "Desk.Closed"')))).errors).toContain(
            'EscalatesAfterThreeDays: then error after the reactions ran: a reaction that fails fails the test already; test the refusal with its command (when …)');
        expect((await load(model(`test Early {\n  then reactions\n  when OpenTicket\n  then state Open\n}`))).errors).toContain(
            'Early: then reactions before any given or when: there is nothing to react to');
        expect((await load(model(escalates.replace('later 3 d', 'later 0 d')))).errors).toContain(
            'EscalatesAfterThreeDays: later 0 d: the clock moves forward only');
    });

    it('refuses an event two aggregates have unless it names the aggregate', async () => {
        const other = `aggregate Queue {\n  event Handed { escalated: Bool }\n}\ncommand OpenQueue creates Queue { emits Handed { escalated <- false } }\nrole Lead { can execute OpenQueue  can read Queue }`;
        expect((await load(model(escalates, other))).errors).toContain(
            'EscalatesAfterThreeDays: then emits Handed: Ticket and Queue have an event Handed; name it with its aggregate (Ticket.Handed)');
        expect((await load(model(escalates.replace('then emits Handed', 'then emits Ticket.Handed'), other))).errors).toEqual([]);
    });
});
