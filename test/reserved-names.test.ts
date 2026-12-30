// Tarol-Net stores an aggregate's state as one object with its own "id", "version" and "schema" (TPRM025). A field of one of
// these names passed tarol check and failed in C# (ThermoSphere's mapping with the product profile's version).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const errors = async (field: string) => {
    const text = `context Flows\naggregate Mapping {\n  ${field}: Int\n  states Kept initial\n  event Kept { ${field}: Int  -> Kept }\n}\ncommand Keep creates Mapping internal { ${field}: Int  emits Kept from input }`;
    const r = await loadTexts([{ path: 'flows.tarol', text }]);
    return r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
};

describe('reserved state names', () => {
    it('refuses version, id and schema', async () => {
        expect(await errors('version')).toEqual(['Mapping.version: the state reserves the name version; name the field after what it holds (e.g. profileVersion)']);
        expect(await errors('schema')).toHaveLength(1);
        expect(await errors('profileVersion')).toEqual([]);
    });
});

describe('a field named like an event', () => {
    it('is refused: the property and the event record would share one name in C#', async () => {
        const text = `context Q\naggregate Reading {\n  detected: Bool\n  states Open initial\n  event Detected { apply detected <- true  -> Open }\n}\ncommand Detect creates Reading internal { emits Detected }`;
        const r = await loadTexts([{ path: 'q.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message))
            .toEqual(['Reading.detected has the name of its event Detected; name the field after the state it holds (e.g. fromDetection)']);
    });
});

describe('read and execute as names', () => {
    // rights are data in some models (`read: List<Role>`); `can read` and `can execute` of a role stay what they are
    const text = `context Rights
aggregate Area {
  read: List<String>
  execute: Bool
  event Set { read: List<String>  execute: Bool }
}
aggregate Entry { area: Area  event Added { area: Area } }
record Right { read: Bool  execute: Bool }
command Create creates Area {
  read: List<String>
  execute: Bool
  guard some: input.execute or count(input.read) > 0 raises Empty at read
  emits Set from input
}
command Close on Area {
  read: List<String>
  execute: Bool
  guard unused: not any(Entries where area == this) raises InUse
  emits Set { read <- read  execute <- not execute }
}
command Change on Area { read: List<String>  execute: Bool  emits Set from input }
command Add creates Entry { area: Area  emits Added from input }
error Empty invalid en "Name somebody."
error InUse conflict en "Somebody uses it."
list Areas of Area { columns read, execute  filter read, execute }
list Entries of Entry { columns area }
view AreaView of Area { shows read, execute }
record Size { width: Int }
command Measure on Area { read: List<String>  execute: Bool  loads size: Size by "Sizes.Of"  emits Set from input }
aggregate Room { key code  code: String  execute: Bool  event Started { code: String }  event Entered { execute: Bool } }
command Enter on Room key (input.code) orStart { code: String  execute: Bool  emits Entered from input }
role Admin { can execute Create, Close, Change, Add, Measure, Enter  can read Area, Entry }`;
    const load = async () => loadTexts([{ path: 'rights.tarol', text }]);

    it('parses them as fields, inputs, columns, filters and in expressions', async () => {
        const r = await load();
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        expect(r.model.contexts[0]!.lists[0]!.filters).toEqual(['read', 'execute']);
        expect(r.model.contexts[0]!.roles[0]!.name).toBe('Admin');
    });

    it("leaves the name to the input's property: a change's method of that name is the interface's only (CS0102)", async () => {
        const files = generateNet((await load()).model).get('Rights')!.files;
        expect(files.get('Areas/Create.Change.cs')).toContain('    Result<Area> ICreation<Area>.Execute(ChangeContext context) => ');
        expect(files.get('Areas/Change.Change.cs')).toContain('    Result IChange<Area>.Execute(Area area, ChangeContext context) => ');
        const close = files.get('Areas/Close.Change.cs');
        expect(close).toContain('    ValueTask<Result<long>> IReads<Area, QueryRows, long>.Read(QueryRows reader, ');
        expect(close).toContain('    Result IReads<Area, QueryRows, long>.Execute(Area area, long data, ');
        // with data ILoads declares it; without (a key with orStart) IChange does
        expect(files.get('Areas/Measure.Change.cs')).toContain('    Result ILoads<Area, Size>.Execute(Area area, Size data, ChangeContext context) => ');
        expect(files.get('Rooms/Enter.Change.cs')).toContain('    Result IChange<Room>.Execute(Room room, ChangeContext context) => ');
        // any other command keeps its public method
        expect(files.get('Entries/Add.Change.cs')).toContain('    public Result<Entry> Execute(ChangeContext context) => ');
    });
});
