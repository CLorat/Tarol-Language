// A command on a row of a view's list of records (D-43, Tarol-Svelte S-12): `on placements when startConflict: Resolve { asset
// <- row.asset  start choose row.start, row.tmsStart }`. The manifest tells the detail which rows offer it and how its form
// starts; the checks refuse what the detail couldn't offer.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (on: string, actions = 'EnterFlow, ResolveStart') => `context Logistics
aggregate Asset { name: String  event Named { name: String } }
record Placement {
  asset: Asset
  start: DateTime
  tmsStart: DateTime?
  startConflict: Bool
  note: String?
}
aggregate Flow {
  placements: List<Placement>
  states Open initial
  event Entered { placements: List<Placement>  -> Open }
  event StartResolved { asset: Asset  start: DateTime }
}
command EnterFlow creates Flow { placements: List<Placement>  emits Entered from input }
command ResolveStart on Flow { asset: Asset  start: DateTime  emits StartResolved from input }
command NoteFlow on Flow { asset: Asset  note: String  emits StartResolved { asset <- input.asset  start <- now } }
view FlowDetails of Flow {
  shows all
  ${on}
}
list AllFlows of Flow { columns state }
screen FlowsScreen { route "/flows"  title en "Flows"  shows AllFlows, FlowDetails  actions ${actions} }
role Clerk { can execute EnterFlow, ResolveStart, NoteFlow  can read Flow }`;

const errors = async (on: string, actions?: string) => {
    const r = await loadTexts([{ path: 'flows.tarol', text: model(on, actions) }]);
    return r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
};

describe('a command on a row', () => {
    it('writes the rows that offer it, the inputs the row fills and the choice among its values', async () => {
        const r = await loadTexts([{ path: 'flows.tarol', text: model('on placements when startConflict: ResolveStart { asset <- row.asset  start choose row.start, row.tmsStart }') }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const ui = JSON.parse(generateUi(r.model).get('tarol-ui.json')!) as { reads: Record<string, unknown> };
        expect(ui.reads['flowDetails']).toEqual({
            kind: 'view', aggregate: 'Flow',
            rowActions: [{ field: 'placements', request: 'resolveStart', when: 'startConflict', fill: { asset: 'asset' }, choose: { start: ['start', 'tmsStart'] } }]
        });
    });

    it('offers a command on every row without when and inputs', async () => {
        expect(await errors('on placements: ResolveStart')).toEqual([]);
    });

    it('refuses what the detail could not offer', async () => {
        expect(await errors('on missing: ResolveStart')).toEqual(['FlowDetails: on missing: the view shows no field missing']);
        expect(await errors('on placements when note: ResolveStart')).toEqual(['FlowDetails: on placements: when note is not a Bool']);
        expect(await errors('on placements when gone: ResolveStart')).toEqual(['FlowDetails: on placements: Placement has no member gone']);
        expect(await errors('on placements: EnterFlow')).toEqual(["FlowDetails: on placements: EnterFlow doesn't change a Flow from outside (a command on Flow, not creating, not internal)"]);
        expect(await errors('on placements: ResolveStart { at <- row.asset }')).toEqual(['FlowDetails: on placements: ResolveStart has no input at']);
        expect(await errors('on placements: ResolveStart { asset <- row.gone }')).toEqual(['FlowDetails: on placements: Placement has no member gone']);
        expect(await errors('on placements: ResolveStart { start <- row.tmsStart }')).toEqual(["FlowDetails: on placements: Placement.tmsStart doesn't fit ResolveStart.start"]);
        expect(await errors('on placements: ResolveStart { start choose row.start, row.note }')).toEqual(["FlowDetails: on placements: Placement.note doesn't fit ResolveStart.start"]);
        expect(await errors('on placements: ResolveStart', 'EnterFlow')).toEqual(["FlowsScreen shows FlowDetails, whose placements offers ResolveStart: add it to the screen's actions"]);
    });

    it('names an entity of the view by its id', async () => {
        const text = (on: string, plate = '') => `context Garage
aggregate Car {
  plate: String
  entity Dent in dents { what: String  open: Bool  event Found creates { what: String  open: Bool }  event Mended deletes { } }
  event Bought { plate: String }
}
command BuyCar creates Car { plate: String  emits Bought from input }
command MendDent on Car { dent: Guid  emits Dent.Mended at input.dent }
view CarDetails of Car { shows all  ${on} }
view CarPlate of Car { shows plate  ${plate} }
role Clerk { can execute BuyCar, MendDent  can read Car }`;
        const of = async (on: string, plate?: string) => { const r = await loadTexts([{ path: 'garage.tarol', text: text(on, plate) }]); return { said: r.diagnostics.map(d => d.message), model: r.model }; };
        const ok = await of('on dents when open: MendDent { dent <- row.id }');
        expect(ok.said).toEqual([]);
        expect(JSON.parse(generateUi(ok.model).get('tarol-ui.json')!).reads.carDetails.rowActions).toEqual([{ field: 'dents', request: 'mendDent', when: 'open', fill: { dent: 'id' } }]);
        expect((await of('on dents: MendDent { dent <- row.what }')).said).toEqual(["CarDetails: on dents: Dent.what doesn't fit MendDent.dent"]);
        expect((await of('', 'on dents: MendDent { dent <- row.id }')).said).toEqual(['CarPlate: on dents: the view shows no field dents']);
        expect((await of('on dents: MendDent { dent <- row.gone }')).said).toEqual(['CarDetails: on dents: Dent has no member gone']);
    });
});
