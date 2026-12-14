// max and min rollups (D-59, Tarol-Net's [Max], [Min]): the highest or lowest value of an orderable column among the rows of
// another list that refer to the row, absent when none has one. The Atlas case: a space shows the highest protection level of
// the needs on it, counting only needs of processes that are in scope, a column the need copies from its process.
import { describe, expect, it } from 'vitest';
import { columnType, compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = `
context Atlas
enum ProtectionLevel: Public, Internal, Restricted, HighSecurity
record Contact { name: String }
aggregate Process {
  name: String
  protection: ProtectionLevel
  inScope: Bool
  states Rated initial, Archived
  event Added { name: String  protection: ProtectionLevel  inScope: Bool  -> Rated }
  event Archived { -> Archived }
}
aggregate Space { name: String  states Active initial  event Added { name: String  -> Active } }
aggregate Need {
  process: Process
  space: Space
  hours: Int
  due: Date?
  contacts: List<Contact>
  tags: List<String>
  done: Bool
  owner: String? pii
  states Active initial, Retired
  event Added { process: Process  space: Space  hours: Int  due: Date?  contacts: List<Contact>  tags: List<String>  done: Bool  owner: String? pii  -> Active }
  event Retired { -> Retired }
}
command AddProcess creates Process { name: String  protection: ProtectionLevel  inScope: Bool  emits Added from input }
command ArchiveProcess on Process { transitions Rated -> Archived  emits Archived { } }
command AddSpace creates Space { name: String  emits Added from input }
command AddNeed creates Need {
  process: Process  space: Space  hours: Int  due: Date?  contacts: List<Contact>  tags: List<String>  done: Bool  owner: String? pii
  emits Added from input
}
command RetireNeed on Need { transitions Active -> Retired  emits Retired { } }
role Planner { can execute AddProcess, ArchiveProcess, AddSpace, AddNeed, RetireNeed  can read Process, Space, Need }
list Processes of Process { columns name sort default, protection, inScope, state }
list Needs of Need { columns process, space, hours, due, contacts, tags, done, state, process.protection, process.inScope, process.state as processState }
list Spaces of Space version 2 {
  columns name sort default,
    max Needs.processProtection by space where state == Active and processInScope as protection en "Protection level" de "Schutzbedarf",
    min Needs.due by space as nextDue,
    min Needs.hours by space as fewestHours
  filter protection, nextDue
}
`;

async function load(text = model) {
    const r = await loadTexts([{ path: 'atlas.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const at = 'min Needs.hours by space as fewestHours';
const errorsOf = async (to: string, text = model) => {
    expect(text).toContain(at);
    return (await load(text.replace(at, to))).errors;
};

describe('max and min rollups', () => {
    it('reads them with the column they compare, typed as that column made optional', async () => {
        const { errors, model: m } = await load();
        expect(errors).toEqual([]);
        const c = m.contexts[0]!;
        const spaces = c.lists.find(l => l.name === 'Spaces')!;
        const [protection, nextDue] = spaces.columns.slice(1);
        expect({ ...protection!.rollup, where: undefined }).toEqual({ kind: 'max', list: 'Needs', by: 'space', member: 'processProtection', where: undefined,
            whereColumn: 'spacesProtectionWhere', labels: { en: 'Protection level', de: 'Schutzbedarf' } });
        expect(columnType(c, spaces, 'protection')!.type).toEqual({ kind: 'enum', name: 'ProtectionLevel', optional: true });
        expect(nextDue!.rollup).toEqual({ kind: 'min', list: 'Needs', by: 'space', member: 'due', labels: {} });
        expect(columnType(c, spaces, 'fewestHours')!.type).toEqual({ kind: 'builtin', name: 'Int', optional: true });
    });

    it('writes [Max] and [Min] as nullable members, and a condition that reads a copied column', async () => {
        const files = generateNet((await load()).model).get('Atlas')!.files;
        const spaces = files.get('Spaces/SpacesRow.Projection.cs')!;
        expect(spaces).toContain('[Max<NeedsRow>(nameof(NeedsRow.Space), nameof(NeedsRow.ProcessProtection), Where = nameof(NeedsRow.SpacesProtectionWhere))]\n    public ProtectionLevel? Protection { get; init; }');
        expect(spaces).toContain('[Min<NeedsRow>(nameof(NeedsRow.Space), nameof(NeedsRow.Due))]\n    public DateOnly? NextDue { get; init; }');
        expect(spaces).toContain('[Min<NeedsRow>(nameof(NeedsRow.Space), nameof(NeedsRow.Hours))]\n    public int? FewestHours { get; init; }');
        expect(spaces).toContain('public sealed record Spaces(ProtectionLevel? Protection, DateOnly? NextDue, SpacesSort Sort = SpacesSort.Name) : IQuery<SpacesRow>;');
        const needs = files.get('Needs/NeedsRow.Projection.cs')!;
        expect(needs).toContain('public bool SpacesProtectionWhere => State == NeedState.Active && ProcessInScope;');
    });

    it('compares a copied state with that aggregate\'s states, by name or qualified', async () => {
        const where = (w: string) => model.replace('min Needs.hours by space as fewestHours', `count Needs by space where ${w} as fewestHours`);
        for (const w of ['processState != Archived', 'processState != Process.Archived']) {
            const { errors, model: m } = await load(where(w));
            expect(errors).toEqual([]);
            expect(generateNet(m).get('Atlas')!.files.get('Needs/NeedsRow.Projection.cs')).toContain('public bool SpacesFewestHoursWhere => ProcessState != ProcessState.Archived;');
        }
        // a name both aggregates' states hold is the counted row's own: its state, not the copy's
        expect((await load(where('processState != Active'))).errors.join()).toContain('Spaces: count Needs by space: where:');
    });

    it('labels the column and shows it as its enum', async () => {
        const files = generateUi((await load()).model);
        expect(files.get('messages.ts')).toContain('"field.Space.protection": "Schutzbedarf"');
        const ui = JSON.parse(files.get('tarol-ui.json')!) as { reads: Record<string, { columns: string[], fields?: Record<string, unknown>, filters?: unknown }> };
        expect(ui.reads['spaces']!.columns).toEqual(['name', 'protection', 'nextDue', 'fewestHours']);
    });

    it('locks what it compares: a change needs both lists\' next version', async () => {
        const before = lockOf((await load()).model);
        expect(before.lists['Atlas/Spaces']!.columns.find(x => x.name === 'protection')).toEqual({ name: 'protection', type: 'ProtectionLevel?', pii: false,
            rollup: 'max Needs.processProtection by space where (state == Active) and processInScope' });
        const changed = lockOf((await load(model.replace('max Needs.processProtection', 'min Needs.processProtection'))).model);
        expect(compareLock(before, changed)).toEqual(['Atlas/Spaces\'s columns changed at version 2: make it version 3 (the projection rebuilds)']);
    });

    it('refuses a max or min over a column that has no order, or that it can\'t keep', async () => {
        expect(await errorsOf('max Needs.contacts by space as fewestHours')).toContain('Spaces: max Needs.contacts by space: contacts is List<Contact>; a max compares an enum, a number (Int, Long, Decimal), a Date, a DateTime or a text, not List<Contact>');
        expect(await errorsOf('min Needs.tags by space as fewestHours')).toContain('Spaces: min Needs.tags by space: tags is List<String>; a min compares an enum, a number (Int, Long, Decimal), a Date, a DateTime or a text, not List<String>');
        expect(await errorsOf('max Needs.done by space as fewestHours')).toContain('Spaces: max Needs.done by space: done is Bool; a max compares an enum, a number (Int, Long, Decimal), a Date, a DateTime or a text, not Bool');
        expect(await errorsOf('max Needs.process by space as fewestHours')).toContain('Spaces: max Needs.process by space: process is Process; a max compares an enum, a number (Int, Long, Decimal), a Date, a DateTime or a text, not Process');
        expect(await errorsOf('max Needs by space as fewestHours')).toEqual(expect.arrayContaining([expect.stringContaining('Spaces: max Needs by space: max names the column it compares')]));
        expect(await errorsOf('max Needs.id by space as fewestHours')).toEqual(expect.arrayContaining([expect.stringContaining('Spaces: max Needs.id by space:')]));
        expect(await errorsOf('max Needs.weight by space as fewestHours')).toEqual(expect.arrayContaining([expect.stringContaining('Needs has no column weight')]));
        expect(await errorsOf('max Needs.owner by space as fewestHours', model.replace('columns process, space,', 'columns owner, process, space,')))
            .toContain('Spaces: max Needs.owner by space: owner is personal data; a rollup holds none');
        // absent when no row has one: Tarol-Net sorts no column that may be absent yet
        expect(await errorsOf('min Needs.hours by space as fewestHours sort')).toEqual(expect.arrayContaining([expect.stringContaining('fewestHours is a min, absent when no row has a value')]));
    });

    it('reports an unorderable max through tarol check at its list', async () => {
        const text = model.replace(at, 'max Needs.contacts by space as fewestHours');
        const r = await loadTexts([{ path: 'atlas.tarol', text }]);
        const line = text.split('\n').findIndex(l => l.startsWith('list Spaces')) + 1;
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => `${d.file}:${d.line}`)).toContain(`atlas.tarol:${line}`);
    });
});
