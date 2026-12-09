// A view's title (Tarol-Svelte S-16): `title <member>` names the member that heads the detail; the manifest's read has it,
// and `tarol check` refuses a member the view doesn't show or one that holds several values.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (view: string) => `context Desk
record Step { text: String }
aggregate Ticket {
  number: Int
  reason: String
  steps: List<Step>
  states Open initial, Closed
  event Opened { number: Int  reason: String  steps: List<Step>  -> Open }
}
view TicketDetails of Ticket { ${view} }
role Clerk { can read Ticket }`;

const generate = async (view: string) => {
    const r = await loadTexts([{ path: 'desk.tarol', text: model(view) }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, reads: errors.length ? undefined : JSON.parse(generateUi(r.model).get('tarol-ui.json')!).reads };
};

describe('a view\'s title', () => {
    it('is the read\'s title in the manifest', async () => {
        const { errors, reads } = await generate('shows number, reason, state  title reason');
        expect(errors).toEqual([]);
        expect(reads.ticketDetails.title).toBe('reason');
    });

    it('may be the state or any member of shows all; a view without one has none', async () => {
        expect((await generate('shows all  title state')).reads.ticketDetails.title).toBe('state');
        expect((await generate('shows all  title number')).reads.ticketDetails.title).toBe('number');
        expect((await generate('shows all')).reads.ticketDetails.title).toBeUndefined();
    });

    it('refuses a member the view doesn\'t show, one of several values, and two titles', async () => {
        expect((await generate('shows number  title reason')).errors).toEqual(['TicketDetails: title reason: the view doesn\'t show reason']);
        expect((await generate('shows all  title steps')).errors).toEqual(['TicketDetails: title steps: a title is one value, and steps holds several']);
        expect((await generate('shows all  title reason  title number')).errors).toEqual(['TicketDetails: one title per view']);
    });
});
