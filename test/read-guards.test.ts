// A guard that reads the aggregate a command reads: from Tarol-Atlas's AddComponent, which refuses a component of a retired
// system (request 02 there). The behaviour receives the read only because the guard reads it (D-25, D-28).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Catalogue
aggregate SoftwareSystem {
  name: String
  states Active initial, Retired
  event Added { name: String  -> Active }
  event Retired { -> Retired }
  error SystemRetired conflict en "The system is retired."
}
aggregate Component {
  system: SoftwareSystem
  name: String
  event Added { system: SoftwareSystem  name: String }
}
command AddSystem creates SoftwareSystem { name: String  emits Added { name <- input.name } }
command RetireSystem on SoftwareSystem { transitions Active -> Retired  emits Retired { } }
command AddComponent creates Component {
  system: SoftwareSystem
  name: String
  reads SoftwareSystem at input.system
  guard systemInUse: SoftwareSystem.state != Retired raises SoftwareSystem.SystemRetired
  emits Added { system <- input.system  name <- input.name }
}
role Architect { can execute AddSystem, RetireSystem, AddComponent  can read SoftwareSystem, Component }
test NoComponentOfARetiredSystem {
  given AddSystem { name <- "a" } by ada -> s
  given RetireSystem on s by ada
  when AddComponent { system <- s  name <- "c" } by ada
  then error SystemRetired
}
`;

async function generate(text = model) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Catalogue') };
}

const guard = 'guard systemInUse: SoftwareSystem.state != Retired raises SoftwareSystem.SystemRetired';

describe('a guard reads a read aggregate', () => {
    it('checks', async () => expect((await generate()).errors).toEqual([]));

    it('passes the read aggregate to the behaviour and compares its state', async () => {
        const out = (await generate()).out!;
        const root = out.files.get('Components/Component.Aggregate.cs')!;
        expect(root).toContain('public static Result<Component> AddComponent(Id<SoftwareSystem> system, string name, SoftwareSystem softwareSystem, DateTimeOffset now)');
        expect(root).toContain('if (softwareSystem.State == SoftwareSystemState.Retired)\n            return Error.Conflict(SoftwareSystemErrors.SystemRetired);');
        expect(out.files.get('Components/AddComponent.Change.cs')).toContain('Component.AddComponent(System, Name, context.Read<SoftwareSystem>(), context.Now)');
    });

    it('reads a field, and a state named by its aggregate', async () => {
        const out = (await generate(model.replace(guard, 'guard g: SoftwareSystem.name != input.name and SoftwareSystem.state == SoftwareSystem.Active raises SoftwareSystem.SystemRetired'))).out!;
        expect(out.files.get('Components/Component.Aggregate.cs'))
            .toContain('if (!(softwareSystem.Name != name && softwareSystem.State == SoftwareSystemState.Active))\n            return Error.Conflict(SoftwareSystemErrors.SystemRetired);');
    });

    it('binds no id of a creation the test expects to fail', async () => {
        const tests = (await generate()).out!.tests.get('Catalogue.Model.Tests.cs')!;
        expect(tests).toContain('var outcome3 = await test.When(new AddComponent(s, "c"), Actor.User("ada"));\n        Assert.True(outcome3.Result.TryGetValue(out Violation? violation3)');
    });

    it('copies a field of the read aggregate into an event (a mapping reads it as a guard does)', async () => {
        const copied = model
            .replace('aggregate Component {\n  system: SoftwareSystem\n  name: String\n  event Added { system: SoftwareSystem  name: String }',
                'aggregate Component {\n  system: SoftwareSystem\n  name: String\n  systemName: String\n  event Added { system: SoftwareSystem  name: String  systemName: String }')
            .replace('emits Added { system <- input.system  name <- input.name }\n}\nrole', 'emits Added { system <- input.system  name <- input.name  systemName <- SoftwareSystem.name }\n}\nrole');
        const { errors, out } = await generate(copied);
        expect(errors).toEqual([]);
        expect(out!.files.get('Components/Component.Aggregate.cs')).toContain('softwareSystem.Name');
        expect(out!.files.get('Components/AddComponent.Change.cs')).toContain('context.Read<SoftwareSystem>()');
    });

    it('refuses the fields of an optional read', async () => {
        expect((await generate(model.replace('reads SoftwareSystem at input.system', 'reads SoftwareSystem at input.system optional'))).errors)
            .toEqual(['AddComponent.systemInUse: SoftwareSystem.state: SoftwareSystem is read optional and may be missing; read it without optional to use its fields']);
    });

    it('reads at an optional input as Option<Id<X>>: none reads nothing, an id must exist (Tarol-Net N-21)', async () => {
        const optional = model.replace('command AddComponent creates Component {\n  system: SoftwareSystem\n', 'command AddComponent creates Component {\n  system: SoftwareSystem?\n')
            .replace('aggregate Component {\n  system: SoftwareSystem\n', 'aggregate Component {\n  system: SoftwareSystem?\n')
            .replace('event Added { system: SoftwareSystem  name', 'event Added { system: SoftwareSystem?  name');
        expect((await generate(optional)).errors).toEqual([
            'AddComponent.systemInUse: SoftwareSystem.state: SoftwareSystem is read at an optional input and may be absent; make the input required to use its fields']);
        const exists = optional.replace(`  ${guard}\n`, '');
        const { errors, out } = await generate(exists);
        expect(errors).toEqual([]);
        const change = out!.files.get('Components/AddComponent.Change.cs');
        expect(change).toContain('[Read] Option<Id<SoftwareSystem>> System');
    });

    it('refuses a state name two read aggregates have', async () => {
        const two = model.replace('aggregate Component {', 'aggregate Team {\n  states Active initial, Retired\n  event Formed { -> Active }\n}\naggregate Component {')
            .replace('  name: String\n  reads SoftwareSystem', '  name: String\n  team: Team\n  reads Team at input.team\n  reads SoftwareSystem')
            .replace('{ system <- s  name <- "c" }', '{ system <- s  name <- "c"  team <- s }');
        expect((await generate(two)).errors).toContain('AddComponent.systemInUse: Retired is a state of Team and SoftwareSystem; say which (Team.Retired)');
    });
});
