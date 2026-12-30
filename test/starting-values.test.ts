// What a state, a record in it and a list's row hold before an event sets them: the model's `= value`, else the type's start. A
// required record in the state was null (CS8618, CS8625), a value object's `= value` a plain string (CS0029), and a row started with
// its types' defaults whatever the model said: `active: Bool = true` was false in the list (Tarol-Meridian).
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = ({ fields = '', columns = '', version = '', types = '', entity = '' }) => `context Shop
value Code: String (length 2..5, notEmpty)
value Euro: Decimal (min 0, max 9, scale 2)
value Colour: String
value Day: Date
value Wait: Duration
enum Level: Low, High
${types}
aggregate Thing {
  label: String
  ${fields}
  ${entity}
  event Made { label: String }
}
command Make creates Thing { label: String  emits Made from input }
list Things of Thing ${version} { columns label sort default${columns} }
role Clerk { can execute Make  can read Thing }`;

const load = async (m: Parameters<typeof model>[0], ...others: string[]) =>
    loadTexts([{ path: 'shop.tarol', text: model(m) }, ...others.map((text, i) => ({ path: `other${i}.tarol`, text }))]);
const errors = async (m: Parameters<typeof model>[0]) => (await load(m)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
async function generated(m: Parameters<typeof model>[0], ...others: string[]) {
    const r = await load(m, ...others);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    const files = generateNet(r.model).get('Shop')!.files;
    const text = (file: string) => files.get(`Things/${file}`) ?? '';
    return {
        /** Each state field as `Type Name = value`. */
        state: [...text('Thing.Aggregate.cs').matchAll(/public (\S+ \w+) \{ get; private set; \}(?: (= .*);)?$/gm)].map(x => [x[1], x[2]].filter(y => y).join(' ')).slice(1),
        entity: text('Part.Entity.cs'),
        json: files.get('Shop.Json.cs')!,
        row: /=> new\(r\.StreamId, "", ?(.*)\);/.exec(text('ThingsRow.Projection.cs'))?.[1],
        lock: lockOf(r.model).lists['Shop/Things']!
    };
}

const place = 'record Place { name: String  dock: Int  code: Code  level: Level  note: Text?  phone: Text? pii  marks: List<String>  at: DateTime  thing: Thing }';
const area = 'record Area { place: Place  open: Bool = true  level: Level = High  code: Code = "A1"  hint: String? = "none"  dock: Int = 0 }';
const newPlace = 'new Place("", default, default, Level.Low, Option.None, null, [], default, default)';
const newArea = `new Area(${newPlace}, true, Level.High, Code.Create("A1").GetValueOrThrow(), "none", 0)`;

describe('a record that is always there', () => {
    it("starts with its members' starting values: in the state, an entity, a list's row and inside another record", async () => {
        const g = await generated({ types: `${place}\n${area}`, fields: 'place: Place  area: Area  last: Area?', columns: ', place, area, last',
            entity: 'entity Part in parts { area: Area  event Added creates { area: Area } }' });
        expect(g.state).toEqual([`Place Place = ${newPlace}`, `Area Area = ${newArea}`, 'Option<Area> Last']);
        expect(g.entity).toContain(`public Area Area { get; private set; } = ${newArea};`);
        expect(g.row).toBe(`${newPlace}, ${newArea}, null`);
    });

    it("is another context's too", async () => {
        const g = await generated({ fields: 'stop: Lines.Stop', columns: ', stop' }, 'context Lines\nenum Kind: Bus, Tram\nrecord Stop { name: String = "main"  kind: Kind = Tram  other: Kind }');
        expect(g.state).toEqual(['Stop Stop = new Stop("main", global::Lines.Kind.Tram, global::Lines.Kind.Bus)']);
        expect(g.lock.columns.at(-1)).toEqual({ name: 'stop', type: 'Stop', pii: false, start: 'Stop { name = "main", kind = Tram }' });
        // held by the state alone, it is stored all the same (TPRM035)
        expect((await generated({ fields: 'stop: Lines.Stop' }, 'context Lines\nrecord Stop { name: String }')).json).toContain('[JsonSerializable(typeof(Stop))]');
    });

    it("means the other context's types by the names in it, whatever this context calls so", async () => {
        const lines = `context Lines
value Code: Int
enum Level: Low, Mid
record Place { nr: Int = 7 }
record Stop { code: Code = 4  level: Level = Mid  other: Level  place: Place }`;
        const types = 'record Place { name: String = "here" }';
        const stop = 'new Stop(new global::Lines.Code(4), global::Lines.Level.Mid, global::Lines.Level.Low, new global::Lines.Place(7))';
        const g = await generated({ types, fields: 'stop: Lines.Stop  level: String', columns: ', stop, level' }, lines);
        expect(g.state).toEqual([`Stop Stop = ${stop}`, 'string Level = ""']);
        expect(g.row).toBe(`${stop}, ""`);
        expect(g.lock.columns.find(c => c.name === 'stop')!.start).toBe('Stop { code = 4, level = Mid, place = Place { nr = 7 } }');
        // Low is the first of both, Mid only a member there
        const first = await generated({ fields: 'stop: Lines.Stop', columns: ', stop' }, 'context Lines\nenum Level: Mid, Low\nrecord Stop { level: Level = Mid }');
        expect(first.lock.columns.at(-1)!.start).toBe('Stop');
        const field = await generated({ fields: 'x: Lines.Level = Mid  y: Lines.Speed = Slow', columns: ', x, y' }, 'context Lines\nenum Level: Mid, Low\nenum Speed: Slow, Fast');
        expect(field.lock.columns.slice(-2).map(c => c.start)).toEqual([undefined, undefined]);
        // two other contexts have a Stop: the one that is named
        const two = await generated({ fields: 'stop: Lines.Stop' }, 'context Buses\nrecord Stop { nr: Int }', 'context Lines\nrecord Stop { name: String }');
        expect(two.state).toEqual(['Stop Stop = new Stop("")']);
        // a field of another context's enum, whose name a member hides
        const hidden = await generated({ fields: 'kind: String  x: Lines.Kind = Tram  y: Lines.Speed = Fast', columns: ', kind, x, y' }, 'context Lines\nenum Kind: Bus, Tram\nenum Speed: Slow, Fast');
        expect(hidden.state).toEqual(['string Kind = ""', 'Kind X = global::Lines.Kind.Tram', 'Speed Y = Speed.Fast']);
        expect(hidden.row).toBe('"", global::Lines.Kind.Tram, Speed.Fast');
    });

    it('is refused where the model doesn\'t know its members, or it never ends', async () => {
        const types = 'extern record Capture\nrecord Shot { takes: List<Capture>  capture: Capture }\nrecord Node { next: Node }';
        const unknown = "an extern record: the model doesn't know what one starts with; make it optional (Capture?)";
        expect(await errors({ types, fields: 'capture: Capture' })).toEqual([`Thing.capture holds a value before any event sets it, and capture is a Capture, ${unknown}`]);
        expect(await errors({ types, entity: 'entity Part in parts { shot: Shot  event Added creates { shot: Shot } }' }))
            .toEqual([`Part.shot holds a value before any event sets it, and shot.capture is a Capture, ${unknown}`]);
        expect(await errors({ types, fields: 'node: Node' }))
            .toEqual(['Thing.node holds a value before any event sets it, and node.next is another Node, which never ends; make it optional (Node?) or a list']);
        // absent, empty, or a member its hand-written type has: nothing to make
        expect(await errors({ types, fields: 'capture: Capture?  captures: List<Capture>  node: Node?  empty: Capture = Empty', columns: ', capture, empty' })).toEqual([]);
    });

    it('is refused in the row of a hand-written state only: that state makes its own', async () => {
        const text = (columns: string) => `context Shop
extern record Capture
extern aggregate Thing { label: String  capture: Capture }
list Things of Thing { columns ${columns} }
role Clerk { can read Thing }`;
        const of = async (columns: string) => (await loadTexts([{ path: 'shop.tarol', text: text(columns) }])).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
        expect(await of('label')).toEqual([]);
        const refused = [expect.stringContaining('Thing.capture holds a value before any event sets it, and capture is a Capture')];
        expect(await of('label, capture')).toEqual(refused);
        // a finding's row is generated too
        const finding = 'finding taken warning about Thing t when t.capture == t.capture and t.label == ""';
        expect((await loadTexts([{ path: 'shop.tarol', text: `${text('label')}\n${finding}` }])).diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual(refused);
        // the hand-written fields of a partial aggregate are its own part's
        const part = (field: string) => loadTexts([{ path: 'shop.tarol', text: `context Shop\nextern record Capture\npartial aggregate Thing { extern label: String  ${field}: Capture  event Made { label: String } }` }]);
        expect((await part('extern capture')).diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect((await part('capture')).diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual(refused);
    });
});

describe("the model's = value", () => {
    // [field, the state's member, the row's value, what the lock records]: the last where it differs from what the row held before
    const cases: [string, string, string, string | undefined][] = [
        ['x: Bool = true', 'bool X = true', 'true', 'true'],
        ['x: Bool = false', 'bool X = false', 'false', undefined],
        ['x: Bool', 'bool X', 'default', undefined],
        ['x: Int = 3', 'int X = 3', '3', '3'],
        ['x: Int = 0', 'int X = 0', '0', undefined],
        ['x: Long? = 0', 'Option<long> X = 0', '0', '0'],
        ['x: Decimal = 2.5', 'decimal X = 2.5m', '2.5m', '2.5'],
        ['x: Decimal = 0.00', 'decimal X = 0.00m', '0.00m', undefined],
        ['x: String = "new"', 'string X = "new"', '"new"', '"new"'],
        ['x: Text = ""', 'string X = ""', '""', undefined],
        ['x: User', 'string X = ""', '""', undefined],
        ['x: Text? = "n" pii', 'string? X = "n"', '"n"', '"n"'],
        ['x: Date = 2026-01-02', 'DateOnly X = new DateOnly(2026, 1, 2)', 'new DateOnly(2026, 1, 2)', '2026-01-02'],
        ['x: DateTime = 2026-01-02T08:30', 'DateTimeOffset X = new DateTimeOffset(2026, 1, 2, 8, 30, 0, TimeSpan.Zero)', 'new DateTimeOffset(2026, 1, 2, 8, 30, 0, TimeSpan.Zero)', '2026-01-02T08:30'],
        ['x: Duration = 2 h', 'TimeSpan X = TimeSpan.FromHours(2)', 'TimeSpan.FromHours(2)', '2 h'],
        ['x: Duration = 0 h', 'TimeSpan X = TimeSpan.FromHours(0)', 'TimeSpan.FromHours(0)', undefined],
        ['x: Level = High', 'Level X = Level.High', 'Level.High', 'High'],
        ['x: Level = Low', 'Level X = Level.Low', 'Level.Low', undefined],
        ['x: Level? = Low', 'Option<Level> X = Level.Low', 'Level.Low', 'Low'],
        ['x: Code = "A1"', 'Code X = Code.Create("A1").GetValueOrThrow()', '"A1"', '"A1"'],
        ['x: Code', 'Code X', '""', undefined],
        // no rule, no Create (CS1929)
        ['x: Colour = "red"', 'Colour X = new Colour("red")', '"red"', '"red"'],
        ['x: Day = 2026-01-02', 'Day X = new Day(new DateOnly(2026, 1, 2))', 'new DateOnly(2026, 1, 2)', '2026-01-02'],
        ['x: Wait? = 2 h', 'Option<Wait> X = new Wait(TimeSpan.FromHours(2))', 'TimeSpan.FromHours(2)', '2 h'],
        ['x: Day', 'Day X', 'default', undefined],
        ['x: Euro = 5', 'Euro X = Euro.Create(5).GetValueOrThrow()', '5', '5'],
        ['x: List<Code>', 'IReadOnlyList<Code> X = []', '[]', undefined],
        ['x: Bool? = null', 'Option<bool> X', 'null', undefined]
    ];
    it.each(cases)("%s: the state, the list's row and the lock", async (field, state, row, start) => {
        const g = await generated({ fields: field, columns: ', x' });
        expect(g.state).toEqual([state]);
        expect(g.row).toBe(row);
        expect(g.lock.columns.at(-1)!.start).toBe(start);
        // a member of a record: as the state
        const nested = await generated({ types: `record Box { ${field} }`, fields: 'box: Box', columns: ', box' });
        const inside = state.includes(' = ') ? state.slice(state.indexOf(' = ') + 3) : field.includes('?') ? 'Option.None' : 'default';
        expect(nested.state).toEqual([`Box Box = new Box(${inside})`]);
        expect(nested.lock.columns.at(-1)!.start).toBe(start === undefined ? 'Box' : `Box { x = ${start} }`);
    });

    it('is written with its namespace where a member of another type has the value object\'s name', async () => {
        const g = await generated({ fields: 'code: String  x: Code = "A1"  level: Level?  y: Level = High', types: 'record Box { z: Code = "B2" }', columns: ', code' });
        expect(g.state).toContain('Code X = global::Shop.Code.Create("A1").GetValueOrThrow()');
        const box = await generated({ fields: 'code: String  box: Box', types: 'record Box { z: Code = "B2" }', columns: ', code, box' });
        expect(box.row).toBe('"", new Box(global::Shop.Code.Create("B2").GetValueOrThrow())');
        // what an aggregate has by itself hides a name too (CS0236)
        const inherited = await generated({ types: 'value Version: String (length 1..9)\nenum State: Old, New', fields: 'x: Version = "1.0"  y: State = New  states Draft initial' });
        expect(inherited.state).toEqual(['Version X = global::Shop.Version.Create("1.0").GetValueOrThrow()', 'State Y = global::Shop.State.New', 'ThingState State']);
        const root = await generated({ types: 'enum Root: Oak, Fir\nenum Version: One, Two', entity: 'entity Part in parts { x: Root = Fir  y: Version = Two  event Added creates { x: Root } }' });
        expect(root.entity).toContain('= global::Shop.Root.Fir;');
        expect(root.entity).toContain('= Version.Two;');
        // the value object itself: C# resolves it
        expect((await generated({ fields: 'code: Code = "A1"' })).state).toEqual(['Code Code = Code.Create("A1").GetValueOrThrow()']);
    });

    it('is refused where the value object refuses it: the aggregate could never be made', async () => {
        const refused = async (field: string) => errors({ fields: field });
        expect(await refused('x: Code = "A"')).toEqual(['Thing.x starts with "A", which Code refuses (length 2..5)']);
        expect(await refused('x: Code = "   "')).toEqual(['Thing.x starts with "   ", which Code refuses (notEmpty)']);
        expect(await refused('x: Euro = 10')).toEqual(['Thing.x starts with 10, which Euro refuses (max 9)']);
        expect(await refused('x: Euro = 1.234')).toEqual(['Thing.x starts with 1.234, which Euro refuses (scale 2)']);
        expect(await refused('x: Euro = 1.500')).toEqual([]);
        const least = async (rule: string) => errors({ types: `value N: Int (${rule})`, fields: 'x: N = 4' });
        expect(await least('min 5')).toEqual(['Thing.x starts with 4, which N refuses (min 5)']);
        expect(await least('min 4')).toEqual([]);
        expect(await least('range 5..9')).toEqual(['Thing.x starts with 4, which N refuses (range 5..9)']);
        expect(await least('range 1..3')).toEqual(['Thing.x starts with 4, which N refuses (range 1..3)']);
        // another context's rules, not those of ours with the name
        expect((await load({ fields: 'x: Lines.Code = "A1"' }, 'context Lines\nvalue Code: String (length 5..9)')).diagnostics.filter(d => d.severity === 'error').map(d => d.message))
            .toEqual(['Thing.x starts with "A1", which Code refuses (length 5..9)']);
        expect(await errors({ types: 'record Box { x: Code = "toolong" }' })).toEqual(['Box.x starts with "toolong", which Code refuses (length 2..5)']);
        expect(await errors({ entity: 'entity Part in parts { x: Code = "A"  event Added creates { x: Code } }' })).toEqual(['Part.x starts with "A", which Code refuses (length 2..5)']);
    });
});

describe("tarol.lock.json and what a row starts with", () => {
    const lock = async (fields: string, version = '', types = '') => lockOf((await load({ fields, columns: ', x', version, types })).model);
    // a lock written before `start` was recorded
    const before = async (fields: string, types = '') => {
        const l = await lock(fields, '', types);
        for (const c of l.lists['Shop/Things']!.columns) delete c.start;
        return l;
    };

    it('keeps a list whose rows were right, and asks for the next version of one whose rows were not', async () => {
        expect(compareLock(await before('x: Bool = false'), await lock('x: Bool = false'))).toEqual([]);
        expect(compareLock(await before('x: Bool = true'), await lock('x: Bool = true')))
            .toEqual(["Shop/Things's rows started with another x at version 1: make it version 2 (the projection rebuilds)"]);
        expect(compareLock(await before('x: Bool = true'), await lock('x: Bool = true', 'version 2'))).toEqual([]);
    });

    it("holds a finding's row to the same", async () => {
        const finding = (fields: string) => load({ fields }, 'context Shop\nfinding unlabelled warning about Thing t when t.x and t.label == ""');
        const right = await finding('x: Bool = true');
        expect(right.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        expect(generateNet(right.model).get('Shop')!.files.get('Things/Unlabelled.Finding.cs')).toContain('=> new(r.StreamId, true, "");');
        expect(compareLock(lockOf((await finding('x: Bool')).model), lockOf(right.model)))
            .toEqual(["finding Shop/unlabelled's row started with another x at version 1: make it version 2 (the projection rebuilds)"]);
    });

    it("reads another context's record in a finding's row", async () => {
        const r = await load({ fields: 'stop: Lines.Stop' }, 'context Shop\nfinding stopless warning about Thing t when t.stop == t.stop and t.label == ""', 'context Lines\nrecord Stop { open: Bool = true }');
        expect(lockOf(r.model).findings!['Shop/stopless']!.columns.find(c => c.name === 'stop')!.start).toBe('Stop { open = true }');
    });

    it('sees a start that is given, changed or taken away later, also inside a record', async () => {
        const started = ["Shop/Things's rows started with another x at version 1: make it version 2 (the projection rebuilds)"];
        expect(compareLock(await lock('x: Int = 3'), await lock('x: Int = 3'))).toEqual([]);
        expect(compareLock(await lock('x: Int = 3'), await lock('x: Int = 4'))).toEqual(started);
        expect(compareLock(await lock('x: Int'), await lock('x: Int = 4'))).toEqual(started);
        expect(compareLock(await lock('x: Int = 4'), await lock('x: Int'))).toEqual(started);
        expect(compareLock(await lock('x: Box', '', 'record Box { a: Int = 1 }'), await lock('x: Box', '', 'record Box { a: Int = 2 }'))).toEqual(started);
        // a member that starts as its type does is no other start
        expect(compareLock(await lock('x: Box', '', 'record Box { a: Int }'), await lock('x: Box', '', 'record Box { a: Int  b: Int? }'))).toEqual([]);
        // other columns: said as before
        expect(compareLock(await lock('x: Int = 3'), await lock('x: Long = 4'))).toEqual(["Shop/Things's columns changed at version 1: make it version 2 (the projection rebuilds)"]);
    });
});
