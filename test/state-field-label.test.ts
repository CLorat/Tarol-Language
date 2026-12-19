// The state field's heading (ThermoSphere gap 73): `states en "…" de "…" Open initial, …` labels `field.<Aggregate>.state`;
// without labels the generator writes "State" / "Status" in the model's languages.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (states: string, lang = 'de "Schaden"') => `context Desk
aggregate Ticket {
  title: String en "Title" ${lang}
  ${states}
  event Opened { title: String  -> Open }
  event Closed { -> Closed }
}
aggregate Note { text: String  event Written { text: String } }
list Tickets of Ticket { columns title, state }
command CloseTicket on Ticket internal { transitions Open -> Closed  emits Closed }
role Clerk { can read Ticket }`;

const catalogue = (file: string, lang: string): Record<string, string> | undefined => {
    const m = new RegExp(`export const ${lang}: Readonly<Record<string, string>> = (\\{[\\s\\S]*?\\});`).exec(file);
    return m ? JSON.parse(m[1]!) : undefined;
};

const generate = async (states: string, lang?: string) => {
    const r = await loadTexts([{ path: 'desk.tarol', text: model(states, lang) }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), files: generateUi(r.model) };
};

describe('the state field label', () => {
    it('takes the texts after states', async () => {
        const { errors, files } = await generate('states en "Status" de "Bearbeitungsstand" Open initial en "Open", Closed');
        expect(errors).toEqual([]);
        expect(catalogue(files.get('messages.ts')!, 'en')!['field.Ticket.state']).toBe('Status');
        expect(catalogue(files.get('messages.ts')!, 'de')!['field.Ticket.state']).toBe('Bearbeitungsstand');
        expect(catalogue(files.get('messages.ts')!, 'en')!['state.Ticket.Open']).toBe('Open');
    });

    it('writes the default texts in the model\'s languages, and none for an aggregate without states', async () => {
        const { files } = await generate('states Open initial, Closed');
        expect(catalogue(files.get('messages.ts')!, 'en')!['field.Ticket.state']).toBe('State');
        expect(catalogue(files.get('messages.ts')!, 'de')!['field.Ticket.state']).toBe('Status');
        expect(catalogue(files.get('messages.ts')!, 'en')!['field.Note.state']).toBeUndefined();
    });

    it('adds no catalogue for a language the model doesn\'t use', async () => {
        const { files } = await generate('states Open initial, Closed', '');
        expect(catalogue(files.get('messages.ts')!, 'en')!['field.Ticket.state']).toBe('State');
        expect(catalogue(files.get('messages.ts')!, 'de')).toBeUndefined();
    });

    it('refuses two states lines that both label the field', async () => {
        const { errors } = await generate('states en "Status" Open initial  states en "Stand" Closed');
        expect(errors).toEqual(['Ticket: the state field is labelled twice; label it on one states line']);
    });
});
