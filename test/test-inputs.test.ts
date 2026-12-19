// A model test step passes its values as the change's inputs. `tarol check` names a value the command has no input for and a
// required input the step doesn't give, instead of the generator stopping on them.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (steps: string) => `context Shop
aggregate Parcel {
  customer: String
  note: String?
  states Open initial, Sent
  event Placed { customer: String  note: String?  -> Open }
  event Shipped { -> Sent }
}
command PlaceParcel creates Parcel { customer: String  note: String?  emits Placed from input }
command ShipParcel on Parcel { transitions Open -> Sent  emits Shipped }
role Clerk { can execute PlaceParcel, ShipParcel  can read Parcel }
test Ships {
${steps}
  then state Sent of parcel
}
`;

const errors = async (steps: string) => {
    const r = await loadTexts([{ path: 'shop.tarol', text: model(steps) }]);
    return r.diagnostics.filter(x => x.severity === 'error').map(x => x.message);
};

describe('test step inputs', async () => {
    it('accepts the inputs a command has, an optional one left out, and on <binding>', async () => {
        const steps = `  given PlaceParcel { customer <- "ann" } by ann -> parcel\n  given ShipParcel on parcel by ann`;
        expect(await errors(steps)).toEqual([]);
        const r = await loadTexts([{ path: 'shop.tarol', text: model(steps) }]);
        expect(() => generateNet(r.model)).not.toThrow();
    });

    it('names a value the command has no input for, and says how to name the aggregate it changes', async () => {
        expect(await errors(`  given PlaceParcel { customer <- "ann" } by ann -> parcel\n  given ShipParcel { parcel <- parcel } by ann`))
            .toEqual(['Ships: ShipParcel has no input parcel (name the Parcel it changes with on <binding>: given ShipParcel on parcel)']);
        expect(await errors(`  given PlaceParcel { customer <- "ann"  colour <- "red" } by ann -> parcel\n  given ShipParcel on parcel by ann`))
            .toEqual(['Ships: PlaceParcel has no input colour']);
    });

    it('names a required input the step leaves out', async () => {
        expect(await errors(`  given PlaceParcel { note <- "x" } by ann -> parcel\n  given ShipParcel on parcel by ann`))
            .toEqual(['Ships: PlaceParcel needs customer']);
    });
});
