// A view's title (Tarol-Svelte S-16): `title <member>` names the member that heads the detail; the manifest's read has it,
// and `tarol check` refuses a member the view doesn't show or one that holds several values. A derived member may title it
// (L6): `shows all` then shows it too.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = (view: string) => `context Desk
record Step { text: String }
aggregate Ticket {
  number: Int
  reason: String
  steps: List<Step>
  derived heading: String = reason + " · " + number
  derived hint: String = reason hidden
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

    it('may be a derived member: shows all shows it, the C# view reads it, the manifest has it (L6)', async () => {
        const { errors, reads } = await generate('shows all  title heading');
        expect(errors).toEqual([]);
        expect(reads.ticketDetails.title).toBe('heading');
        const r = await loadTexts([{ path: 'desk.tarol', text: model('shows all  title heading') }]);
        const view = generateNet(r.model).get('Desk')!.files.get('Tickets/TicketDetails.View.cs')!;
        expect(view).toContain('public sealed record TicketDetails(Guid Id, int Number, string Reason, IReadOnlyList<Step> Steps, TicketState State, string Heading)');
        expect(view).toContain('ticket.Heading)');
        expect((await generate('shows reason, heading  title heading')).errors).toEqual([]);
        // without the title, shows all shows the stored members only
        const plain = await loadTexts([{ path: 'desk.tarol', text: model('shows all') }]);
        expect(generateNet(plain.model).get('Desk')!.files.get('Tickets/TicketDetails.View.cs')).not.toContain('Heading');
    });

    it('refuses a derived member the view doesn\'t show, a hidden one, and an unknown member', async () => {
        expect((await generate('shows reason  title heading')).errors).toEqual(['TicketDetails: title heading: the view doesn\'t show heading']);
        expect((await generate('shows all  title hint')).errors).toEqual(['TicketDetails: hint is a hidden derived member; a view shows what it writes to JSON']);
        expect((await generate('shows reason, missing')).errors).toEqual(['TicketDetails: Ticket has no field or derived member missing']);
    });

    it('refuses a member the view doesn\'t show, one of several values, and two titles', async () => {
        expect((await generate('shows number  title reason')).errors).toEqual(['TicketDetails: title reason: the view doesn\'t show reason']);
        expect((await generate('shows all  title steps')).errors).toEqual(['TicketDetails: title steps: a title is one value, and steps holds several']);
        expect((await generate('shows all  title reason  title number')).errors).toEqual(['TicketDetails: one title per view']);
    });
});
