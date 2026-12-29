// A guard that asks a list (D-58): `not any(Components where system == this and state == Active)`. The change counts the list's
// rows before it decides (Tarol-Net's IReads and QueryRows.Count, N-37). Every check here is triggered by a model that breaks it.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Catalogue
aggregate SoftwareSystem {
  name: String
  states Live initial, Retired
  event Added { name: String  -> Live }
  event Retired { -> Retired }
  error HasComponents conflict en "Its components are active."
}
aggregate Component {
  name: String
  system: SoftwareSystem
  states Active initial, Decommissioned
  event Added { name: String  system: SoftwareSystem  -> Active }
  event Decommissioned { -> Decommissioned }
}
command AddSystem creates SoftwareSystem { name: String  emits Added from input }
command AddComponent creates Component { name: String  system: SoftwareSystem  emits Added from input }
command DecommissionComponent on Component { transitions Active -> Decommissioned  emits Decommissioned { } }
/// The system is switched off once none of its components is active.
command RetireSystem on SoftwareSystem {
  transitions Live -> Retired
  guard noActiveComponents: not any(Components where system == this and state == Active) raises HasComponents
  emits Retired { }
}
role Architect {
  can execute AddSystem, AddComponent, DecommissionComponent, RetireSystem
  can read SoftwareSystem, Component
}
list Systems of SoftwareSystem { columns name sort default, state }
list Components of Component { columns name sort default, system, state }

test RetiredOnceDecommissioned {
  given AddSystem { name <- "Shop" } -> shop
  given AddComponent { name <- "Shop API"  system <- shop } -> api
  when RetireSystem on shop
  then error HasComponents
  given DecommissionComponent on api
  when RetireSystem on shop
  then state Retired of shop
}
`;

async function load(text = model) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const guard = 'guard noActiveComponents: not any(Components where system == this and state == Active) raises HasComponents';
const errorsOf = async (from: string, to: string) => {
    expect(model).toContain(from);
    return (await load(model.replace(from, to))).errors;
};

describe('a guard that asks a list', () => {
    it('reads the question as a count of the list\'s rows, filtered by a Bool column of its row', async () => {
        const { errors, model: m } = await load();
        expect(errors).toEqual([]);
        const cmd = m.contexts[0]!.commands.find(x => x.name === 'RetireSystem')!;
        expect({ ...cmd.count, rollup: { ...cmd.count!.rollup, where: undefined } }).toEqual({
            name: 'componentsCount', guard: 'noActiveComponents',
            rollup: { kind: 'count', list: 'Components', by: 'system', where: undefined, whereColumn: 'retireSystemNoActiveComponentsWhere', labels: {} }
        });
    });

    it('writes a reading change, the count as the behaviour\'s parameter and the condition in the list\'s row', async () => {
        const out = generateNet((await load()).model).get('Catalogue')!;
        const change = out.files.get('SoftwareSystems/RetireSystem.Change.cs')!;
        expect(change).toContain('public sealed partial record RetireSystem(Id<SoftwareSystem> SoftwareSystem) : IReads<SoftwareSystem, QueryRows, long>, IValidatable');
        expect(change).toContain('public ValueTask<Result<long>> Read(QueryRows reader, SoftwareSystem softwareSystem, ChangeContext context, CancellationToken cancellationToken)\n'
            + '        => reader.Count<ComponentsRow>([new ColumnFilter("system", softwareSystem.Id.Value), new ColumnFilter("retire_system_no_active_components_where", true)], cancellationToken);');
        expect(change).toContain('public Result Execute(SoftwareSystem softwareSystem, long data, ChangeContext context) => softwareSystem.RetireSystem(data);');
        const aggregate = out.files.get('SoftwareSystems/SoftwareSystem.Aggregate.cs')!;
        expect(aggregate).toContain('public Result RetireSystem(long componentsCount)');
        expect(aggregate).toContain('if (componentsCount > 0)\n            return Error.Conflict(SoftwareSystemErrors.HasComponents);');
        expect(out.files.get('Components/ComponentsRow.Projection.cs')).toContain(
            '/// <summary>Whether the row counts in the guard RetireSystem.noActiveComponents (a rollup over Components): state == Active.</summary>\n'
            + '    public bool RetireSystemNoActiveComponentsWhere => State == ComponentState.Active;');
        // the model's test projects the list from its store and catches it up before each step that asks it
        const tests = out.tests.get('Catalogue.Model.Tests.cs')!;
        expect(tests).toContain('using Tarol.Queries;');
        expect(tests).toContain('var asked = ProjectionTest<ComponentsRow>.Over(test.Store);\n        test.WithServices(asked.Services);');
        expect(tests.match(/await asked\.CatchUp\(\);\n {8}var outcome\d+ = await test\.When\(new RetireSystem/g)).toHaveLength(2);
        expect(tests.match(/await asked\.CatchUp\(\);/g)).toHaveLength(2);
    });

    it('reads any as more than none and count as the number, in any part of the condition', async () => {
        const at = (g: string) => model.replace(guard, g);
        const behaviour = async (g: string) => generateNet((await load(at(g))).model).get('Catalogue')!.files.get('SoftwareSystems/SoftwareSystem.Aggregate.cs')!;
        expect(await behaviour('guard g: count(Components where system == this) < 3 or name == "x" raises HasComponents'))
            .toContain('if (!(componentsCount < 3 || Name == "x"))\n            return Error.Conflict(SoftwareSystemErrors.HasComponents);');
        expect(await behaviour('guard g: any(Components where system == this) raises HasComponents'))
            .toContain('if (componentsCount <= 0)\n            return Error.Conflict(SoftwareSystemErrors.HasComponents);');
        // no condition beyond the reference: no Bool column, only the reference's filter
        const change = generateNet((await load(at('guard g: not any(Components where system == this) raises HasComponents'))).model).get('Catalogue')!.files.get('SoftwareSystems/RetireSystem.Change.cs')!;
        expect(change).toContain('reader.Count<ComponentsRow>([new ColumnFilter("system", softwareSystem.Id.Value)], cancellationToken);');
    });

    it('refuses a question it can\'t answer before the change decides', async () => {
        expect(await errorsOf(guard, guard.replace('== this', '== id'))).toContain(
            'RetireSystem.noActiveComponents: any(Components where (system == id) and (state == Active)): name the one column of Components that refers to this (any(Components where <column> == this and …))');
        expect(await errorsOf(guard, guard.replace('Components where system', 'Systems where system'))).toEqual(
            expect.arrayContaining([expect.stringContaining('Systems has no column system')]));
        expect(await errorsOf(guard, `${guard}\n  guard g2: not any(Components where system == this) raises HasComponents`)).toContain(
            'RetireSystem: its guards ask 2 reverse questions (any(Components where (system == this) and (state == Active)), any(Components where system == this)); a command asks one before it decides (one count of one list)');
        expect(await errorsOf('command AddSystem creates SoftwareSystem { name: String  emits Added from input }',
            'command AddSystem creates SoftwareSystem { name: String  guard g: not any(Components where system == this) raises HasComponents  emits Added from input }')).toContain(
            'AddSystem.g: any(Components where system == this): a creating command has no SoftwareSystem yet to ask about; a list refers to existing streams');
        // a test runs its counting commands over one projected list
        const two = model.replace('list Systems of SoftwareSystem { columns name sort default, state }',
            'list Systems of SoftwareSystem { columns name sort default, state }\ncommand RenameComponent on Component { name: String  guard g: not any(Systems where name == this) raises HasComponents  emits Added from input }');
        expect((await load(two)).errors).toEqual(expect.arrayContaining([expect.stringContaining('name doesn\'t refer to a Component')]));
    });

    it('refuses a condition the list\'s row can\'t hold, and a load besides the question', async () => {
        const pii = model.replace('  name: String\n  system: SoftwareSystem\n', '  name: String\n  secret: String? pii\n  system: SoftwareSystem\n')
            .replace('list Components of Component { columns name sort default, system, state }', 'list Components of Component { columns name sort default, system, state, secret }')
            .replace(guard, guard.replace('state == Active', 'secret != null'));
        expect((await load(pii)).errors).toEqual(expect.arrayContaining([expect.stringContaining('RetireSystem.noActiveComponents: any(Components where (system == this) and (secret != null)): where reads secret: a rollup\'s condition reads the columns of Components')]));
        const loads = model.replace(guard, `loads role: String by "Roles.Of"\n  ${guard}`);
        expect((await load(loads)).errors).toEqual(expect.arrayContaining([expect.stringContaining('the command loads role already; a command loads data or asks a list, not both')]));
    });

    it('refuses a command that may start its aggregate, and an input named like the count', async () => {
        const started = model.replace('list Systems of SoftwareSystem { columns name sort default, state }', `list Systems of SoftwareSystem { columns name sort default, state }
aggregate Budget perTenant { limit: Int  states Open initial  event Set { limit: Int  -> Open } }
aggregate Spend { budget: Budget  states Booked initial  event Booked { budget: Budget  -> Booked } }
command SetBudget on Budget orStart { limit: Int  guard g: not any(Spends where budget == this) raises HasComponents  emits Set from input }
list Spends of Spend { columns budget }`).replace('can read SoftwareSystem,', 'can read Budget, Spend, SoftwareSystem,').replace('can execute AddSystem,', 'can execute SetBudget, AddSystem,');
        expect((await load(started)).errors).toContain(
            'SetBudget.g: any(Spends where budget == this): a command that may start its Budget (orStart) can\'t ask a list; ask in a command on an existing one');
        expect(await errorsOf('  transitions Live -> Retired\n', '  componentsCount: Int\n  transitions Live -> Retired\n')).toContain(
            'RetireSystem.noActiveComponents: any(Components where (system == this) and (state == Active)): the behaviour receives the count as componentsCount, which is an input\'s name; rename the input');
    });

    it('refuses a test whose commands ask two lists', async () => {
        const two = model
            .replace('list Systems of SoftwareSystem { columns name sort default, state }', `list Systems of SoftwareSystem { columns name sort default, state }
aggregate Interface { system: SoftwareSystem  states Offered initial  event Offered { system: SoftwareSystem  -> Offered } }
command OfferInterface creates Interface { system: SoftwareSystem  emits Offered from input }
command RenameSystem on SoftwareSystem { name: String  guard g: not any(Interfaces where system == this) raises HasComponents  emits Added from input }
list Interfaces of Interface { columns system }`)
            .replace('can execute AddSystem,', 'can execute OfferInterface, RenameSystem, AddSystem,').replace('can read SoftwareSystem,', 'can read Interface, SoftwareSystem,');
        expect((await load(two)).errors).toEqual([]);
        expect((await load(two.replace('  then state Retired of shop\n', '  then state Retired of shop\n  when RenameSystem { name <- "Shop 2" } on shop\n  then ok\n'))).errors).toContain(
            'RetiredOnceDecommissioned: its commands ask Components and Interfaces; a test projects one list for the guards that ask one (split the test)');
    });
});

describe('a test that runs reactions (D-66)', () => {
    it('refuses a command that asks a list: ReactionTest has no services to read one with yet (N-46)', async () => {
        expect(await errorsOf('  then state Retired of shop\n', '  then state Retired of shop\n  then reactions\n')).toEqual([
            "RetiredOnceDecommissioned: RetireSystem asks a list, and a test that runs reactions has no services to read one with yet (Tarol-Net N-46); test it without its reactions"]);
    });
});
