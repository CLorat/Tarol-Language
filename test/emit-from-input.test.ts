// emits E from input: every event field without a mapping takes the input of its name; the generated C# is the same as
// writing `f <- input.f` for each.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const aggregate = `
context Catalogue
value Name: String (length 1..100)
aggregate SoftwareSystem {
  name: Name
  owner: User
  note: String?
  states Active initial
  event Added { name: Name  owner: User  note: String?  -> Active }
  event Renamed { name: Name }
  error Unused conflict en "Unused."
}
role Architect { can execute AddSystem, RenameSystem  can read SoftwareSystem }
`;
const written = `
command AddSystem creates SoftwareSystem { name: Name  note: String?  emits Added { name <- input.name  owner <- currentUser  note <- input.note } }
command RenameSystem on SoftwareSystem { name: Name  emits Renamed { name <- input.name } }
`;
const copied = `
command AddSystem creates SoftwareSystem { name: Name  note: String?  emits Added from input { owner <- currentUser } }
command RenameSystem on SoftwareSystem { name: Name  emits Renamed from input }
`;

async function generate(commands: string) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text: aggregate + commands }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Catalogue') };
}

describe('emits from input', () => {
    it('generates exactly what the written mappings generate', async () => {
        const a = await generate(written);
        const b = await generate(copied);
        expect(a.errors).toEqual([]);
        expect(b.errors).toEqual([]);
        expect([...b.out!.files.entries()]).toEqual([...a.out!.files.entries()]);
    });

    it('lets a written mapping win over the input of the same name', async () => {
        const { errors, out } = await generate(`
command AddSystem creates SoftwareSystem { name: Name  note: String?  emits Added from input { owner <- currentUser  note <- null } }
command RenameSystem on SoftwareSystem { name: Name  emits Renamed from input }
`);
        expect(errors).toEqual([]);
        const root = out!.files.get('SoftwareSystems/SoftwareSystem.Aggregate.cs')!;
        expect(root).toContain('Raise(new Added(name, actor, default));');
    });

    it('still asks for an event field no input gives', async () => {
        const { errors } = await generate(`
command AddSystem creates SoftwareSystem { name: Name  emits Added from input }
command RenameSystem on SoftwareSystem { name: Name  emits Renamed from input }
`);
        expect(errors).toEqual(['AddSystem: Added.owner has no value (owner <- …)']);
    });

    it('checks the copied input against the event field type', async () => {
        const { errors } = await generate(`
command AddSystem creates SoftwareSystem { name: Name  note: String?  emits Added from input { owner <- currentUser } }
command RenameSystem on SoftwareSystem { name: String?  emits Renamed from input }
`);
        expect(errors).toEqual(['RenameSystem: Renamed.name is Name, the value is String?']);
    });

    it('refuses from input that copies nothing', async () => {
        const { errors } = await generate(`
command AddSystem creates SoftwareSystem { name: Name  note: String?  emits Added from input { owner <- currentUser } }
command RenameSystem on SoftwareSystem { title: Name  emits Renamed from input { name <- input.title } }
`);
        expect(errors).toEqual([
            'RenameSystem: emits Renamed from input copies nothing (no field of Renamed without a mapping has an input of its name); remove from input',
        ]);
    });
});
