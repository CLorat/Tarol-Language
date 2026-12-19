// Timed reactions (`reactsTo A.E after field`): Tarol-Net's scheduled reaction, [OnEvent<E>(DueAt = …)]. A workflow's
// timer is a change of the aggregate that raised the event, whose id member has the aggregate's name: the generated nameof
// must name the event's type in full, or the member hides it (CS1061, found by the workflow evaluation).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (due = 'escalateAt: DateTime', extra = '') => `context Desk
aggregate Ticket {
  escalated: Bool = false
  states Open initial, Closed
  frozen in Closed raises TicketClosed
  event Opened { ${due}  -> Open }
  event Handed { escalated: Bool }
  event Closed { -> Closed }
  error TicketClosed conflict en "Closed."
}
command OpenTicket creates Ticket { emits Opened { escalateAt <- now + 3 d } }
command CloseTicket on Ticket { transitions Open -> Closed  emits Closed }
command EscalateTicket on Ticket internal unfreezes {
  reactsTo Ticket.Opened after escalateAt { ticket <- event.stream }
  skip when state != Open
  emits Handed { escalated <- true }
}
role Agent { can execute OpenTicket, CloseTicket  can read Ticket }
${extra}`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'desk.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('timed reactions', () => {
    it('names the event type in full in nameof, past the change\'s member of the aggregate\'s name', async () => {
        const { errors, model: m } = await load(model());
        expect(errors).toEqual([]);
        const change = [...generateNet(m).values()][0]!.files.get('Tickets/EscalateTicket.Change.cs')!;
        expect(change).toContain('public sealed partial record EscalateTicket(Id<Ticket> Ticket)');
        expect(change).toContain('[OnEvent<Ticket.Opened>(DueAt = nameof(global::Desk.Ticket.Opened.EscalateAt))]');
    });
});

describe('checks for workflows (docs/pilots/workflow-evaluation.md, G2)', () => {
    it('refuses a timer on a field that is no required DateTime (Tarol-Net refuses the build, TCHG008)', async () => {
        expect((await load(model('escalateAt: DateTime?'))).errors).toContain(
            'EscalateTicket: after escalateAt: Ticket.Opened.escalateAt is DateTime?; a timed reaction waits for a required DateTime (give the event one, e.g. escalateAt: DateTime, and apply it to an optional state field)');
        expect((await load(model().replace('after escalateAt', 'after missing'))).errors).toContain(
            'EscalateTicket: after missing: Ticket.Opened has no field missing; a timed reaction waits for a date-time the event carries');
    });

    it('refuses a state the lifecycle can\'t reach (Tarol-Net refuses the build, TPRM017)', async () => {
        const unreached = model().replace('command CloseTicket on Ticket { transitions Open -> Closed  emits Closed }', 'command CloseTicket on Ticket { emits Closed }');
        expect((await load(unreached)).errors).toEqual([
            'Ticket: no command\'s transitions lead to Closed (Closed moves there); the lifecycle can\'t reach it: name it in the transitions of the command that emits Closed']);
        const unused = model().replace('states Open initial, Closed', 'states Open initial, Closed, Archived');
        expect((await load(unused)).errors).toEqual([
            'Ticket: no command\'s transitions lead to Archived; the lifecycle can\'t reach it: name it in the transitions of the command that emits its event']);
    });

    it('warns of a reaction that may find its target frozen: it would be retried and end as a dead letter', async () => {
        const r = await loadTexts([{ path: 'desk.tarol', text: model().replace('internal unfreezes {', 'internal {') }]);
        expect(r.diagnostics.filter(d => d.severity === 'warning').map(d => d.message)).toEqual([
            'EscalateTicket reacts to Ticket.Opened, but Ticket may be frozen (Closed) by then: the reaction would answer TicketClosed, be retried and end as a dead letter; write unfreezes and skip when state in (Closed)']);
        const fine = await loadTexts([{ path: 'desk.tarol', text: model() }]);
        expect(fine.diagnostics).toEqual([]);
    });
});
