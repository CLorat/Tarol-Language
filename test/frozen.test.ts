// frozen in S raises E: every command on the aggregate refuses those states first, unless it says unfreezes.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Catalogue
aggregate SoftwareSystem {
  name: String
  states Active initial, Retired
  frozen in Retired raises SystemRetired
  event Added { name: String  -> Active }
  event Renamed { name: String }
  event Retired { -> Retired }
  event Revived { -> Active }
  error SystemRetired conflict en "The system is retired."
}
command AddSystem creates SoftwareSystem { name: String  emits Added { name <- input.name } }
command RenameSystem on SoftwareSystem {
  name: String
  skip when name == input.name
  emits Renamed { name <- input.name }
}
command RetireSystem on SoftwareSystem { transitions Active -> Retired  emits Retired { } }
command ReviveSystem on SoftwareSystem unfreezes { transitions Retired -> Active  emits Revived { } }
role Architect { can execute AddSystem, RenameSystem, RetireSystem, ReviveSystem  can read SoftwareSystem }
`;

async function generate(text = model) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Catalogue') };
}

describe('frozen states', () => {
    it('refuses a frozen stream first, before a skip, in every command that does not unfreeze', async () => {
        const { errors, out } = await generate();
        expect(errors).toEqual([]);
        const root = out!.files.get('SoftwareSystems/SoftwareSystem.Aggregate.cs')!;
        const rename = root.slice(root.indexOf('public Result RenameSystem'), root.indexOf('public Result RetireSystem'));
        const refused = 'if (State is SoftwareSystemState.Retired)\n            return Error.Conflict(SoftwareSystemErrors.SystemRetired);';
        expect(rename).toContain(refused);
        expect(rename.indexOf(refused)).toBeLessThan(rename.indexOf('if (Name == name)\n            return Result.Success();'));
        expect(root.slice(root.indexOf('public Result RetireSystem'), root.indexOf('public Result ReviveSystem'))).toContain(refused);
        expect(root.slice(root.indexOf('public Result ReviveSystem'))).not.toContain(refused);
        expect(root.slice(root.indexOf('public static Result<SoftwareSystem> AddSystem'), root.indexOf('public Result RenameSystem'))).not.toContain(refused);
    });

    it('takes several states', async () => {
        const two = model.replace('states Active initial, Retired', 'states Active initial, Retired, Archived')
            .replace('frozen in Retired raises', 'frozen in Retired, Archived raises')
            .replace('  event Retired { -> Retired }', '  event Retired { -> Retired }\n  event Archived { -> Archived }')
            .replace('command ReviveSystem', 'command ArchiveSystem on SoftwareSystem internal { transitions Active -> Archived  emits Archived { } }\ncommand ReviveSystem');
        const g2 = await generate(two); expect(g2.errors).toEqual([]);
        const root = g2.out!.files.get('SoftwareSystems/SoftwareSystem.Aggregate.cs')!;
        expect(root).toContain('if (State is (SoftwareSystemState.Retired or SoftwareSystemState.Archived))\n            return Error.Conflict(SoftwareSystemErrors.SystemRetired);');
    });

    it('refuses a command that leaves a frozen state without unfreezes', async () => {
        expect((await generate(model.replace('ReviveSystem on SoftwareSystem unfreezes', 'ReviveSystem on SoftwareSystem'))).errors).toEqual([
            'ReviveSystem transitions from Retired, where SoftwareSystem is frozen; say that it may: command ReviveSystem on SoftwareSystem unfreezes']);
    });

    it('refuses a command implemented in code on a frozen aggregate without unfreezes', async () => {
        const inCode = model.replace('command RetireSystem on SoftwareSystem {', 'command RetireSystem on SoftwareSystem implemented in code {')
            .replace('command RetireSystem on SoftwareSystem implemented in code { transitions Active -> Retired  emits Retired { } }', 'command RetireSystem on SoftwareSystem implemented in code { }');
        expect((await generate(inCode)).errors).toContain(
            'RetireSystem is implemented in code on SoftwareSystem, which is frozen in Retired; write unfreezes and check the state in your code');
    });

    it('refuses unfreezes without frozen, an unknown state and an error that is no conflict', async () => {
        expect((await generate(model.replace('  frozen in Retired raises SystemRetired\n', ''))).errors).toEqual([
            'ReviveSystem unfreezes, but SoftwareSystem is frozen in no state (frozen in S raises E)']);
        expect((await generate(model.replace('frozen in Retired raises', 'frozen in Gone raises'))).errors).toEqual([
            'SoftwareSystem: frozen in Gone, which is no state of SoftwareSystem']);
        expect((await generate(model.replace('error SystemRetired conflict', 'error SystemRetired invalid'))).errors).toContain(
            'SoftwareSystem: frozen raises SystemRetired (invalid); a frozen stream is a conflict (error SystemRetired conflict)');
    });

    it('keeps frozen and unfreezes usable as names', async () => {
        const named = model.replace('  name: String\n  states', '  name: String\n  frozen: Bool\n  unfreezes: Bool\n  states');
        expect((await generate(named)).errors).toEqual([]);
    });
});
