// A picker's label (Tarol-Svelte S-19): the title of the aggregate's view names a picker's rows when the picker list has it
// as a column; a title that refers to another aggregate is named through that aggregate's picker (`labelRef`). Without one,
// the list's first text column names them, as before.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (view: string, columns = 'goods, start, note, state') => `context Desk
aggregate Goods {
  code: String
  event Added { code: String }
}
list GoodsList of Goods { columns code }
aggregate Incident {
  goods: Goods
  start: DateTime
  note: String?
  states Open initial, Closed
  event Opened { goods: Goods  start: DateTime  -> Open }
}
view IncidentDetails of Incident { shows all  ${view} }
list Incidents of Incident { columns ${columns} }
role Clerk { can read Goods, Incident }`;

const pickers = async (view: string, columns?: string) => {
    const r = await loadTexts([{ path: 'desk.tarol', text: model(view, columns) }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return JSON.parse(generateUi(r.model).get('tarol-ui.json')!).pickers;
};

describe('a picker\'s label', () => {
    it('is the first text column without a title', async () => {
        expect((await pickers('')).Incident).toEqual({ list: 'incidents', label: 'note' });
        expect((await pickers('')).Goods).toEqual({ list: 'goodsList', label: 'code' });
    });

    it('is the view\'s title when the list has it, and names the aggregate a reference title refers to', async () => {
        expect((await pickers('title goods')).Incident).toEqual({ list: 'incidents', label: 'goods', labelRef: 'Goods' });
        expect((await pickers('title note')).Incident).toEqual({ list: 'incidents', label: 'note' });
    });

    it('falls back to the first text column for a title the list lacks or that is neither text nor a reference', async () => {
        expect((await pickers('title goods', 'start, note')).Incident).toEqual({ list: 'incidents', label: 'note' });
        expect((await pickers('title start')).Incident).toEqual({ list: 'incidents', label: 'note' });
        expect((await pickers('title state')).Incident).toEqual({ list: 'incidents', label: 'note' });
    });

    it('needs no text column when the title is a reference: the form names the rows, so tarol check doesn\'t warn', async () => {
        const warnings = async (view: string) => {
            const r = await loadTexts([{ path: 'desk.tarol', text: model(view, 'goods, start') + `
aggregate Remark {
  incident: Incident
  event Made { incident: Incident }
}
command MakeRemark creates Remark { incident: Incident  emits Made { incident <- input.incident } }
role Writer { can execute MakeRemark }` }]);
            expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
            return r.diagnostics.map(d => d.message).filter(m => m.includes('no text column'));
        };
        expect(await warnings('')).toEqual(['MakeRemark.incident: the picker list Incidents has no text column to name its rows; add one to its columns (name, for example), or the form asks for the id as text']);
        expect(await warnings('title goods')).toEqual([]);
    });
});
