// User values in reads (Tarol-Svelte S-15): a read's `users` lists the list columns and view fields that hold a user id, so
// the client shows the person's name; a read without one has none.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = `context Desk
aggregate Ticket {
  reason: String
  raisedBy: User
  decidedBy: User?
  watchers: List<User>
  states Open initial
  event Raised { reason: String  raisedBy: User  watchers: List<User>  -> Open }
}
view TicketDetails of Ticket { shows all }
view TicketReason of Ticket { shows reason }
list Tickets of Ticket { columns reason, decidedBy, raisedBy }
role Clerk { can read Ticket }`;

describe('user values in reads', () => {
    it('lists the columns and fields of User, User? and List<User>', async () => {
        const r = await loadTexts([{ path: 'desk.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const reads = JSON.parse(generateUi(r.model).get('tarol-ui.json')!).reads;
        expect(reads.ticketDetails.users).toEqual(['raisedBy', 'decidedBy', 'watchers']);
        expect(reads.tickets.users).toEqual(['decidedBy', 'raisedBy']);
        expect(reads.ticketReason.users).toBeUndefined();
    });
});
