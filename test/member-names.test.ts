// Two aggregates declare an error of the same name (Tarol-Atlas's catalogue: `SystemRetired` on the system and on the
// component). A plain name is the referring aggregate's own; from elsewhere it must say which.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

// the component comes first in the files: the old scope took the first declaration of a plain name for every reference
const component = `context Map
aggregate Part {
  owner: Unit
  states Active initial
  error Retired conflict
  event Added { owner: Unit }
}
command AddPart creates Part {
  owner: Unit
  reads Unit at input.owner
  guard open: Unit.state != Closed raises Retired
  emits Added { owner <- input.owner }
}
`;
const unit = `context Map
aggregate Unit {
  name: String
  states Open initial, Closed
  error Retired conflict
  event Opened { name: String }
  event Renamed { name: String }
  event Closed { -> Closed }
}
command CloseUnit on Unit internal { transitions Open -> Closed  emits Closed }
command OpenUnit creates Unit { name: String  emits Opened { name <- input.name } }
command RenameUnit on Unit {
  name: String
  guard open: state != Closed raises Retired
  emits Renamed { name <- input.name }
}
role Editor claim "editor" {
  can execute AddPart, OpenUnit, RenameUnit
}
`;

async function load(extra = '') {
    const r = await loadTexts([{ path: 'part.tarol', text: component }, { path: 'unit.tarol', text: unit + extra }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Map') };
}

describe('the same member name in two aggregates', () => {
    it("resolves a plain name to the referring aggregate's own", async () => {
        const { errors, out } = await load();
        expect(errors).toEqual([]);
        const unitCode = out!.files.get('Units/Unit.Aggregate.cs')!;
        const partCode = out!.files.get('Parts/Part.Aggregate.cs')!;
        expect(unitCode).toContain('return Error.Conflict(UnitErrors.Retired);');
        expect(unitCode).not.toContain('PartErrors');
        expect(partCode).toContain('return Error.Conflict(PartErrors.Retired);');
    });

    it('asks for the aggregate where the name is ambiguous', async () => {
        const test = `test RenameClosed {
  given OpenUnit { name <- "a" } by erik
  when RenameUnit { name <- "b" } by erik
  then error Retired
}
`;
        expect((await load(test)).errors).toEqual([
            "Could not resolve reference to ErrorDecl named 'Retired'. If two aggregates declare it, name one: <Aggregate>.Retired.",
        ]);
        expect((await load(test.replace('then error Retired', 'then error Unit.Retired'))).errors).toEqual([]);
    });
});
