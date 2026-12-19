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
