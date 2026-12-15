// A max or min within a hierarchy (D-63, Tarol-Net's Within and WithinWhere): a space shows the highest protection level of the
// active needs on it and on the active spaces inside it, to any depth (Tarol Atlas upstream suggestion 45).
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Atlas
enum ProtectionLevel: Public, Internal, Restricted, HighSecurity
aggregate Site { name: String  states Open initial  event Opened { name: String  -> Open } }
aggregate Space {
  name: String
  parent: Space?
  site: Site
  listed: Bool
  states Active initial, Retired
  event Added { name: String  parent: Space?  site: Site  listed: Bool  -> Active }
  event Moved { parent: Space? }
  event Retired { -> Retired }
}
aggregate Need {
  space: Space
  protection: ProtectionLevel
  due: Date?
  states Active initial, Retired
  event Added { space: Space  protection: ProtectionLevel  due: Date?  -> Active }
  event Retired { -> Retired }
}
command OpenSite creates Site { name: String  emits Opened from input }
command AddSpace creates Space { name: String  parent: Space?  site: Site  listed: Bool  emits Added from input }
command MoveSpace on Space { parent: Space?  emits Moved from input }
command RetireSpace on Space { transitions Active -> Retired  emits Retired { } }
command AddNeed creates Need { space: Space  protection: ProtectionLevel  due: Date?  emits Added from input }
command RetireNeed on Need { transitions Active -> Retired  emits Retired { } }
role Planner { can execute OpenSite, AddSpace, MoveSpace, RetireSpace, AddNeed, RetireNeed  can read Site, Space, Need }
list Sites of Site { columns name sort default }
list Needs of Need { columns space, protection, due, state }
list Spaces of Space version 2 {
  columns name sort default, parent, site, site.name as siteName, listed, state,
    max Needs.protection by space where state == Active within parent where state == Active as protection en "Protection level" de "Schutzbedarf",
    min Needs.due by space within parent where listed as nextDue,
    max Needs.protection by space as own
  filter protection, nextDue
}
`;

async function load(text = model) {
    const r = await loadTexts([{ path: 'atlas.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const at = 'max Needs.protection by space as own';
const errorsOf = async (to: string, text = model) => {
    expect(text).toContain(at);
    return (await load(text.replace(at, to))).errors;
};

describe('a max or min within a hierarchy', () => {
    it('reads the parent column and the condition of a row below', async () => {
        const { errors, model: m } = await load();
        expect(errors).toEqual([]);
        const spaces = m.contexts[0]!.lists.find(l => l.name === 'Spaces')!;
        const [protection, nextDue, own] = spaces.columns.filter(x => x.rollup).map(x => x.rollup!);
        expect({ ...protection, where: undefined, withinWhere: undefined }).toEqual({ kind: 'max', list: 'Needs', by: 'space', member: 'protection',
            where: undefined, whereColumn: 'spacesProtectionWhere', within: 'parent', withinWhere: undefined, withinWhereColumn: 'spacesProtectionWithin',
            labels: { en: 'Protection level', de: 'Schutzbedarf' } });
        expect({ ...nextDue, withinWhere: undefined }).toEqual({ kind: 'min', list: 'Needs', by: 'space', member: 'due', within: 'parent', withinWhere: undefined,
            withinWhereColumn: 'listed', labels: {} });
        expect(own!.within).toBeUndefined();
    });

    it('writes Within and WithinWhere, and the condition as a computed column of the row itself', async () => {
        const files = generateNet((await load()).model).get('Atlas')!.files;
        const spaces = files.get('Spaces/SpacesRow.Projection.cs')!;
        expect(spaces).toContain('[Max<NeedsRow>(nameof(NeedsRow.Space), nameof(NeedsRow.Protection), Where = nameof(NeedsRow.SpacesProtectionWhere), '
            + 'Within = nameof(Parent), WithinWhere = nameof(SpacesProtectionWithin))]\n    public ProtectionLevel? Protection { get; init; }');
        expect(spaces).toContain('[Min<NeedsRow>(nameof(NeedsRow.Space), nameof(NeedsRow.Due), Within = nameof(Parent), WithinWhere = nameof(Listed))]\n    public DateOnly? NextDue { get; init; }');
        expect(spaces).toContain('[Max<NeedsRow>(nameof(NeedsRow.Space), nameof(NeedsRow.Protection))]\n    public ProtectionLevel? Own { get; init; }');
        expect(spaces).toContain('public bool SpacesProtectionWithin => State == SpaceState.Active;');
        expect(files.get('Needs/NeedsRow.Projection.cs')!).toContain('public bool SpacesProtectionWhere => State == NeedState.Active;');
        expect(files.get('Needs/NeedsRow.Projection.cs')!).not.toContain('Within');
    });

    it('locks the hierarchy: a change needs the list\'s next version', async () => {
        const before = lockOf((await load()).model);
        expect(before.lists['Atlas/Spaces']!.columns.find(x => x.name === 'protection')!.rollup)
            .toBe('max Needs.protection by space where state == Active within parent where state == Active');
        const changed = lockOf((await load(model.replace('within parent where state == Active', 'within parent'))).model);
        expect(compareLock(before, changed)).toEqual(['Atlas/Spaces\'s columns changed at version 2: make it version 3 (the projection rebuilds)']);
    });

    it('refuses a hierarchy Tarol-Net can\'t follow', async () => {
        expect(await errorsOf('count Needs by space within parent as own')).toContain('Spaces: count Needs by space within parent: within is offered for a max or min (the highest or lowest value of a tree), not a count');
        expect(await errorsOf('collect Needs.id by space within parent as own')).toContain('Spaces: collect Needs.id by space within parent: within is offered for a max or min (the highest or lowest value of a tree), not a collect');
        expect(await errorsOf('max Needs.protection by space within holder as own')).toContain('Spaces: max Needs.protection by space within holder: Spaces has no column holder; add the reference to the row it lies inside to its columns');
        expect(await errorsOf('max Needs.protection by space within parent as own', model.replace('columns name sort default, parent, ', 'columns name sort default, ')))
            .toContain('Spaces: max Needs.protection by space within parent: Spaces has no column parent; add the reference to the row it lies inside to its columns');
        expect(await errorsOf('max Needs.protection by space within name as own')).toContain('Spaces: max Needs.protection by space within name: name doesn\'t refer to a Space (it is String); within names the Space this one lies inside');
        expect(await errorsOf('max Needs.protection by space within siteName as own')).toContain('Spaces: max Needs.protection by space within siteName: siteName is a copied column; within names a reference Space holds itself');
        expect(await errorsOf('max Needs.protection by space within nextDue as own')).toContain('Spaces: max Needs.protection by space within nextDue: nextDue is a rollup; within names a reference Space holds itself');
        expect(await errorsOf('max Needs.protection by space within parent where name as own')).toEqual(expect.arrayContaining([expect.stringContaining('Spaces: max Needs.protection by space within parent: where name is String, not a condition')]));
    });

    it('keeps within usable as a name', async () => {
        expect((await load(model.replace('  listed: Bool\n  states', '  listed: Bool\n  within: Int?\n  states'))).errors).toEqual([]);
    });
});
