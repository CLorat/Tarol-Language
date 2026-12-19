// unique: a key claimed in the commit (Tarol-Net's [Unique], N-7). Tarol-Atlas: unique system and component names.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (unique: string, extra = '') => `context Map
aggregate Unit {
  name: String
  code: String
  note: String?
  tags: List<String>
  owner: String? pii
  states Open initial, Closed
  ${unique}
  error NameTaken conflict
  error Bad invalid
  event Opened { name: String  code: String  owner: String? pii }
  event Closed { -> Closed }
}
aggregate Other {
  name: String
  error Taken conflict
  event Made { name: String }
}
command OpenUnit creates Unit { name: String  code: String  owner: String?  emits Opened { name <- input.name  code <- input.code  owner <- input.owner } }
command MakeOther creates Other { name: String  emits Made { name <- input.name } }
command CloseUnit on Unit { transitions Open -> Closed  emits Closed }
role Editor claim "editor" { can execute OpenUnit, MakeOther, CloseUnit }
${extra}`;

async function load(unique: string, extra = '') {
    const r = await loadTexts([{ path: 'map.tarol', text: model(unique, extra) }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Map') };
}

describe('unique', () => {
    it('writes [Unique] on the root', async () => {
        const { errors, out } = await load('unique name raises NameTaken');
        expect(errors).toEqual([]);
        expect(out!.files.get('Units/Unit.Aggregate.cs')).toContain('[Unique(nameof(Name), Error = UnitErrors.NameTaken)]');
    });

    it('writes a key of several fields, ignoring case, released in states', async () => {
        const { errors, out } = await load('unique (name, code) ignoring case raises NameTaken released in Closed');
        expect(errors).toEqual([]);
        expect(out!.files.get('Units/Unit.Aggregate.cs')).toContain(
            '[Unique(nameof(Name), nameof(Code), Error = UnitErrors.NameTaken, Comparison = UniqueComparison.OrdinalIgnoreCase, ReleasedIn = [nameof(UnitState.Closed)])]');
    });

    it.each([
        ['unique missing raises NameTaken', 'Unit: unique missing: no field missing'],
        ['unique note raises NameTaken', "Unit: unique note: note is optional; a key's fields are required"],
        ['unique tags raises NameTaken', 'Unit: unique tags: tags is a list; a key is made of single values'],
        ['unique owner raises NameTaken', 'Unit: unique owner: owner is personal data; a key is stored in clear'],
        ['unique (name, name) raises NameTaken', 'Unit: unique (name, name): a field twice'],
        ['unique name raises Bad', 'Unit: unique name raises Bad (invalid); a taken key is a conflict (error Bad conflict)'],
        ['unique name raises Other.Taken', 'Unit: unique name raises Taken; declare the error in Unit'],
        ['unique name raises NameTaken released in Gone', 'Unit: unique name: released in Gone: Unit has no state Gone'],
    ])('%s is refused', async (unique, message) => {
        expect((await load(unique)).errors).toEqual([message]);
    });

    it('numbers a second unnamed creation of an aggregate in a generated test', async () => {
        const test = `test SecondUnit {
  given OpenUnit { name <- "a" code <- "1" } by erik
  given OpenUnit { name <- "b" code <- "2" } by erik
  when OpenUnit { name <- "A" code <- "3" } by erik
  then error NameTaken
}`;
        const { errors, out } = await load('unique name ignoring case raises NameTaken', test);
        expect(errors).toEqual([]);
        const code = out!.tests.get('Map.Model.Tests.cs')!;
        expect(code).toContain('var unit = (Id<Unit>)outcome1.Result.GetValueOrThrow().StreamId;');
        expect(code).toContain('var unit2 = (Id<Unit>)outcome2.Result.GetValueOrThrow().StreamId;');
    });

    it('keeps its words usable as names', async () => {
        const { errors } = await load('', 'record Box { unique: Bool  released: Bool  ignoring: Bool  case: Bool }');
        expect(errors).toEqual([]);
    });
});
