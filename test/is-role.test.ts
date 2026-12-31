// isRole(x) (D-90): whether a text is the claim of one of the model's roles, written into the C# as the claims they are.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const access = (more = '') => `context Access
value RoleKey: String (pattern "^[a-z-]+$")
aggregate Duty {
  key: RoleKey
  name: String
  alias: String?
  event Added { key: RoleKey  name: String  alias: String?  own: Bool }
  error BuiltIn invalid en "Built in."
}
command AddDuty creates Duty {
  key: RoleKey
  name: String
  alias: String?
  guard free: not isRole(input.key) raises BuiltIn at key
  guard plain: input.alias == null or not isRole(input.alias) raises BuiltIn at alias
  emits Added from input { own <- isRole(input.name) }
}
role Viewer { can read Duty }
role Admin claim "administrator" { can execute AddDuty  can read Duty }
${more}`;
// a claim counts in every context (D-83), once
const other = (more = '') => `context Fleet
aggregate Van { name: String  event Bought { name: String } }
command BuyVan creates Van { name: String  emits Bought from input }
role Editor { can execute BuyVan }
role Boss claim "administrator" { can execute BuyVan }
${more}`;

const load = (a = access(), b = other()) => loadTexts([{ path: 'access.tarol', text: a }, { path: 'fleet.tarol', text: b }]);
const errorsOf = async (a: string, b?: string) => (await load(a, b)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
const duty = async (a = access(), b = other()) => {
    const r = await load(a, b);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return generateNet(r.model).get('Access')!.files.get('Duties/Duty.Aggregate.cs')!;
};

describe('isRole', () => {
    it('compares with the claims of every context, each once and sorted', async () => {
        const cs = await duty();
        expect(cs).toContain('if (key.Value is "administrator" or "editor" or "viewer")');
        expect(cs).toContain('name is "administrator" or "editor" or "viewer"');
    });

    it('unwraps an optional text that a null check found', async () => {
        expect(await duty()).toContain('alias is null || alias is not ("administrator" or "editor" or "viewer")');
        const value = access().replaceAll('alias: String?', 'alias: RoleKey?');
        expect(await duty(value)).toContain('alias.IsNone || alias.GetValueOrThrow().Value is not ("administrator" or "editor" or "viewer")');
    });

    it('names a role declared later, in any context', async () => {
        expect(await duty(access(), other('role Driver { can execute BuyVan }'))).toContain('if (key.Value is "administrator" or "driver" or "editor" or "viewer")');
    });

    it('is written without a double negation', async () => {
        const cs = await duty(access().replace('not isRole(input.key)', 'isRole(input.key)').replace('not isRole(input.alias)', 'not (not isRole(input.alias))'));
        expect(cs).toContain('if (key.Value is not ("administrator" or "editor" or "viewer"))');
    });

    it('refuses what is no text of a value there: an optional one, a user, a number, a literal', async () => {
        const guard = (x: string) => access().replace('not isRole(input.key)', `not isRole(${x})`);
        expect(await errorsOf(guard('input.alias'))).toEqual([expect.stringContaining('isRole(input.alias): String? may be absent; compare it with null first')]);
        expect(await errorsOf(guard('currentUser'))).toEqual([expect.stringContaining('isRole(currentUser): a role\'s claim is a text, and this is User')]);
        expect(await errorsOf(guard('1'))).toEqual([expect.stringContaining('isRole(1): a role\'s claim is a text, and this is Int')]);
        expect(await errorsOf(guard('"viewer"'))).toEqual([expect.stringContaining('isRole("viewer"): the model says already')]);
        expect(await errorsOf(guard('input.key, input.key'))).toEqual([expect.stringContaining('isRole takes one text (isRole(input.key))')]);
    });

    it('refuses a model without roles', async () => {
        const none = access().replace(/role .*\n/g, '').replace('creates Duty {', 'creates Duty internal {');
        const r = await errorsOf(none, 'context Fleet\n');
        expect(r).toContainEqual(expect.stringContaining('isRole(input.key): the model declares no role'));
    });

    // a role added later changes the answer: what was stored or replayed with the old one would be wrong without a word
    it('refuses it where the answer is stored or replayed', async () => {
        const where = 'isRole stands where something is decided (a guard, skip when, let, emits, a role\'s where)';
        expect(await errorsOf(access().replace('  event Added', '  derived builtIn: Bool = isRole(key)\n  event Added'))).toEqual([`Duty.builtIn: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        expect(await errorsOf(access().replace('own: Bool }', 'own: Bool  apply name <- if isRole(event.key) then "x" else event.name }'))).toEqual([`Duty.Added: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        expect(await errorsOf(access('rule builtIn(key: RoleKey) -> Bool = isRole(key)'))).toEqual([`rule builtIn: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        expect(await errorsOf(access('record Line { key: RoleKey  derived builtIn: Bool = isRole(key) }'))).toEqual([`Line.builtIn: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        expect(await errorsOf(access('finding taken warning about Duty d when isRole(d.key) en "x"'))).toEqual([`finding taken: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        const counted = access(`aggregate Shift { duty: Duty  key: String  event Set { duty: Duty  key: String } }
command SetShift creates Shift { duty: Duty  key: String  reads Duty at input.duty  emits Set from input }
list Shifts of Shift { columns duty, key }
list Duties of Duty { columns name, count Shifts by duty where isRole(key) as odd en "Odd" }
role Clerk { can execute SetShift  can read Shift }`);
        expect(await errorsOf(counted.replace('list Duties', 'command DropDuty on Duty internal { guard free: not any(Shifts where duty == this and isRole(key)) raises Busy  emits Dropped }\nerror Busy conflict\nlist Duties').replace('  error BuiltIn', '  event Dropped { }\n  error BuiltIn'))).toContainEqual(expect.stringContaining('DropDuty: isRole stands'));
        // an entity's own derived member, and what an event puts into a list
        expect(await errorsOf(access().replace('  event Added', `  entity Holder in holders {
    key: RoleKey
    derived builtIn: Bool = isRole(key)
    event Named creates { key: RoleKey }
  }
  event Added`))).toEqual([`Duty.Holder.builtIn: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        const lines = (add: string) => access('record Line { text: String  own: Bool }').replace('  event Added', '  lines: List<Line>\n  event Added').replace('own: Bool }', `own: Bool  others: List<RoleKey>  ${add} }`).replace('  alias: String?\n  guard', '  alias: String?\n  others: List<RoleKey>\n  guard');
        for (const add of ['add lines { text <- event.name  own <- isRole(event.key) }', 'add lines for each k in filter(event.others, x => isRole(x)) { text <- event.name  own <- true }'])
            expect(await errorsOf(lines(add))).toEqual([`Duty.Added: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        // a finding's severity and what its message names
        for (const parts of [['about Duty d severity if isRole(d.key) then error else warning', ''], ['warning about Duty d', 'names isRole(d.key) as taken']])
            expect(await errorsOf(access(`finding taken ${parts[0]} when d.name == "x" ${parts[1]} en "x"`))).toEqual([`finding taken: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        // which rows above count, in a rollup within a hierarchy
        const nested = (within: string) => access(`aggregate Shift { duty: Duty  hours: Int  event Set { duty: Duty  hours: Int } }
command SetShift creates Shift { duty: Duty  hours: Int  reads Duty at input.duty  emits Set from input }
list Shifts of Shift { columns duty, hours }
list Duties of Duty { columns name, above, max Shifts.hours by duty within above where ${within} as longest en "Longest" }
role Clerk { can execute SetShift  can read Shift }`).replace('  error BuiltIn', '  above: Duty?\n  error BuiltIn');
        expect(await errorsOf(nested('name == "x"'))).toEqual([]);
        expect(await errorsOf(nested('isRole(name)'))).toEqual([`Duties.longest: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`]);
        expect(await errorsOf(counted)).toContainEqual(`Duties.odd: ${where}; its answer changes with the model's roles, and this one would be kept or replayed`);
    });

    it('leaves a rule of the model\'s own that has the name', async () => {
        const own = access('rule isRole(key: String) -> Bool = key == "boss"').replace('not isRole(input.key)', 'input.key != "x"');
        expect(await duty(own)).toContain('AccessRules.IsRole(');
    });

    it('stands in a row rule and in a condition over a list', async () => {
        const r = await load(access().replace('can execute AddDuty', 'can execute AddDuty, DropDuty where not isRole(key)').replace('command AddDuty', `command DropDuties on Duty internal {
  keys: List<RoleKey>
  guard none: not any(input.keys, k => isRole(k)) raises BuiltIn at keys
  emits Dropped
}
command DropDuty on Duty { emits Dropped }
command AddDuty`).replace('  error BuiltIn', '  event Dropped { }\n  error BuiltIn').replace('creates Duty {', 'creates Duty internal {').replace('can execute AddDuty, ', 'can execute '));
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const files = generateNet(r.model).get('Access')!.files;
        expect(files.get('Duties/Duty.Aggregate.cs')).toContain('keys.Any(k => k.Value is "administrator" or "editor" or "viewer")');
        expect([...files.values()].join('\n')).toContain('duty.Key.Value is not ("administrator" or "editor" or "viewer")');
    });
});
