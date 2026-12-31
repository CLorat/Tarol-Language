// What a stored event can become (D-92): its fields copied, an enum's member, another event, or what code makes of it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareLock, compareUpcasts, loadTexts, lockOf, type Lock } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const root = fileURLToPath(new URL('..', import.meta.url));

const facet = (events: string, more = '') => `context Assets
enum Level: Low, High
aggregate Facet {
  name: String
  owner: String? pii
  level: Level?
  mayRead: List<String>
  mayCreate: List<String>
  mayChange: List<String>
  ${events}
}
command DefineFacet creates Facet { name: String  emits Introduced { name <- input.name  mayRead <- input.mayRead  mayCreate <- input.mayRead  mayChange <- input.mayRead }  mayRead: List<String> }
role Admin { can execute DefineFacet  can read Facet }
${more}`.replace(/emits (Introduced .*?\})(  mayRead: List<String>) \}/, '$2  emits $1 }');

const introduced = (upcasts: string, head = 'Introduced', fields = '') => `event ${head} {
    name: String
    mayRead: List<String>
    mayCreate: List<String>
    mayChange: List<String>
    ${fields}
    ${upcasts}
  }`;
const split = 'upcast from Defined 1 { mayCreate <- event.changedBy  mayChange <- event.changedBy  mayRead <- [] }';

const load = (text: string) => loadTexts([{ path: 'assets.tarol', text }]);
const errorsOf = async (text: string) => (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
async function good(text: string) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return r.model;
}
const net = async (text: string) => generateNet(await good(text)).get('Assets')!;
const upcasters = async (text: string) => (await net(text)).files.get('Facets/Facet.Upcasters.cs')!;

/** The lock of a release whose Defined had one list of roles. */
const released = (fields: Lock['events'][string]['fields'] = [
    { name: 'name', type: 'String', pii: false }, { name: 'changedBy', type: 'List<String>', pii: false }
], version = 1): Lock => ({ events: { 'Assets/facet.defined': { version, fields } }, lists: {} });

describe('an upcast copies', () => {
    it('one list into others, and drops what the event no longer has', async () => {
        const code = await upcasters(facet(introduced(split)));
        expect(code).toContain('public sealed class FacetDefinedV1ToIntroduced : IEventUpcaster');
        expect(code).toContain('public EventType From => new("facet.defined", 1);');
        expect(code).toContain('public EventType Into => new("facet.introduced", 1);');
        expect(code).toContain('payload["mayCreate"] = payload["changedBy"]?.DeepClone() ?? new System.Text.Json.Nodes.JsonArray();');
        expect(code).toContain('payload["mayChange"] = payload["changedBy"]?.DeepClone() ?? new System.Text.Json.Nodes.JsonArray();');
        expect(code).toContain('payload["mayRead"] = new System.Text.Json.Nodes.JsonArray();');
        expect(code.match(/payload\.Remove\("changedBy"\);/g)).toHaveLength(1);
        expect(code).not.toContain('var stored');
    });

    it('reads the payload as stored, whatever the steps before did', async () => {
        const code = await upcasters(facet(introduced('upcast from 1 { mayRead <- event.mayCreate  mayCreate <- event.mayRead  rename title to name }', 'Introduced version 2')));
        expect(code).toContain('var stored = payload.DeepClone().AsObject();');
        expect(code).toContain('payload["mayRead"] = stored["mayCreate"]?.DeepClone() ?? ');
        expect(code).toContain('payload["mayCreate"] = stored["mayRead"]?.DeepClone() ?? ');
        expect(code).not.toContain('Remove("mayRead")');
    });

    it('keeps a copied field that a later block reads, and knows a list that is renamed later', async () => {
        const code = await upcasters(facet(introduced('upcast from 1 { creators <- event.changedBy  note <- event.remark }  upcast from 2 { rename creators to mayCreate  mayRead <- event.changedBy  mayChange <- [] }', 'Introduced version 3')));
        const [first, second] = code.split('V2ToV3');
        expect(first).toContain('payload["creators"] = payload["changedBy"]?.DeepClone() ?? new System.Text.Json.Nodes.JsonArray();');
        expect(first).toContain('payload["note"] = payload["remark"]?.DeepClone();');
        expect(first).toContain('payload.Remove("remark");');
        expect(first).not.toContain('payload.Remove("changedBy");');
        expect(second).toContain('payload.Remove("changedBy");');
    });

    it('follows a copy through the later blocks: a list stays one, personal data too', async () => {
        const swap = (head: string) => introduced(`upcast from Defined 1 { mayCreate <- event.roles  mayChange <- []  ${head} }  upcast from 1 { mayRead <- event.mayCreate  mayCreate <- event.mayRead }`, 'Introduced version 2');
        const defined = (await upcasters(facet(swap('')))).split('class FacetDefinedV1ToIntroduced')[1];
        expect(defined).toContain('payload["mayCreate"] = payload["roles"]?.DeepClone() ?? new System.Text.Json.Nodes.JsonArray();');
        const through = facet(introduced('upcast from Defined 1 { owner <- event.person }  upcast from 1 { name <- event.owner }', 'Introduced version 2'));
        expect(compareUpcasts(released([{ name: 'person', type: 'String', pii: true }]), await good(through))).toEqual([
            'Facet.Introduced: upcast from Defined 1: person is personal data and name isn\'t: it would be stored and shown unsealed; mark name pii']);
    });

    it('checks a copy against the fields the release stored', async () => {
        const model = await good(facet(introduced(split)));
        expect(compareUpcasts(released(), model)).toEqual([]);
        expect(compareUpcasts(released(), await good(facet(introduced(split.replace('event.changedBy', 'event.changdBy')))))).toEqual([
            'Facet.Introduced: upcast from Defined 1: mayCreate <- event.changdBy: what is stored has no field changdBy (it has name, changedBy)']);
        // the release stored another version: nothing is known of this one's fields
        expect(compareUpcasts(released([], 2), await good(facet(introduced(split + ' upcast from Defined 2 { mayRead <- [] }'))))).toEqual([]);
        const one = [{ name: 'name', type: 'String', pii: false }, { name: 'changedBy', type: 'String', pii: false }];
        expect(compareUpcasts(released(one), model)[0]).toBe('Facet.Introduced: upcast from Defined 1: mayCreate <- event.changedBy: String is stored, and mayCreate is List<String>');
        const maybe = [{ name: 'title', type: 'String?', pii: false }];
        expect(compareUpcasts(released(maybe), await good(facet(introduced('upcast from Defined 1 { name <- event.title }'))))).toEqual([
            'Facet.Introduced: upcast from Defined 1: name <- event.title: String? may be absent, and name is required']);
    });

    it('copies personal data to personal data only', async () => {
        const stored = released([{ name: 'person', type: 'String', pii: true }]);
        expect(compareUpcasts(stored, await good(facet(introduced('upcast from Defined 1 { owner <- event.person }', 'Introduced', 'owner: String? pii'))))).toEqual([]);
        for (const step of ['name <- event.person', 'rename person to name'])
            expect(compareUpcasts(stored, await good(facet(introduced(`upcast from Defined 1 { ${step} }`))))).toEqual([
                'Facet.Introduced: upcast from Defined 1: person is personal data and name isn\'t: it would be stored and shown unsealed; mark name pii']);
        // without a release the event itself still says it
        expect(await errorsOf(facet(introduced('upcast from 1 { name <- event.owner }', 'Introduced version 2', 'owner: String? pii')))).toEqual([
            'Facet.Introduced: upcast from 1: owner is personal data and name isn\'t: it would be stored and shown unsealed; mark name pii']);
    });

    it('refuses a field that keeps its name and loses its pii, whatever block it passes', async () => {
        const stored = released([{ name: 'name', type: 'String', pii: false }, { name: 'owner', type: 'String?', pii: true }]);
        const plain = (upcasts: string, head = 'Introduced') => facet(introduced(upcasts, head, 'owner: String?')).replace('owner: String? pii', 'owner: String?');
        const refused = (block: string) => [`Facet.Introduced: upcast from ${block}: owner is personal data and owner isn't: it would be stored and shown unsealed; mark owner pii`];
        expect(compareUpcasts(stored, await good(plain('upcast from Defined 1 { }')))).toEqual(refused('Defined 1'));
        // the event's own next version, and a later block that only passes it on
        const own: Lock = { events: { 'Assets/facet.introduced': stored.events['Assets/facet.defined']! }, lists: {} };
        expect(compareUpcasts(own, await good(plain('upcast from 1 { }', 'Introduced version 2')))).toEqual(refused('1'));
        expect(compareUpcasts(own, await good(plain('upcast from 1 { }  upcast from 2 { level <- "Low" }', 'Introduced version 3').replace('owner: String?\n    upcast', 'owner: String?\n    level: Level?\n    upcast')))).toEqual(refused('1'));
        // still pii, another value in its place, renamed to a pii field, or dropped: nothing is unsealed
        expect(compareUpcasts(stored, await good(facet(introduced('upcast from Defined 1 { }', 'Introduced', 'owner: String? pii'))))).toEqual([]);
        expect(compareUpcasts(stored, await good(plain('upcast from Defined 1 { owner <- "" }')))).toEqual([]);
        expect(compareUpcasts(stored, await good(plain('upcast from Defined 1 { rename owner to keeper }').replace('  level: Level?\n', '  level: Level?\n  keeper: String? pii\n').replace('owner: String?\n    upcast', 'owner: String?\n    keeper: String? pii\n    upcast')))).toEqual([]);
        expect(compareUpcasts(stored, await good(facet(introduced('upcast from Defined 1 { }'))))).toEqual([]);
        // on purpose: code
        expect(compareUpcasts(stored, await good(plain('upcast from Defined 1 implemented in code')))).toEqual([]);
    });

    it('refuses a copy that can never be read: a text into a number, a list of one into a list of the other', async () => {
        const text = (type: string, steps: string) => facet(introduced(`upcast from Defined 1 { ${steps} }`, 'Introduced', `count: ${type}`))
            .replace('aggregate Facet {', `value Size: Int (min 1)\nvalue Code: String (length 1..9)\nrecord Place { row: Int }\naggregate Facet {\n  count: ${type}`)
            .replace('mayRead: List<String>  emits', `mayRead: List<String>  count: ${type}  emits`).replace('mayChange <- input.mayRead', 'mayChange <- input.mayRead  count <- input.count');
        const check = async (stored: string, type: string) => compareUpcasts(released([{ name: 'name', type: 'String', pii: false }, { name: 'old', type: stored, pii: false }]), await good(text(type, 'count <- event.old')));
        for (const [stored, type] of [['String', 'Int?'], ['Int', 'String?'], ['Code', 'Size?'], ['Size', 'Text?'], ['Bool', 'Int?'], ['Level', 'Bool?'], ['List<String>', 'List<Int>'], ['Place', 'String?'], ['String', 'Place?'], ['Facet', 'Int?']])
            expect(await check(stored!, type!)).toEqual([`Facet.Introduced: upcast from Defined 1: count <- event.old: ${stored} is stored, and count is ${type}`]);
        // the same in JSON, or of a type the model no longer has
        for (const [stored, type] of [['String', 'Code?'], ['Code', 'Text?'], ['Size', 'Decimal?'], ['Level', 'String?'], ['String', 'Level?'], ['Date', 'String?'], ['FacetState', 'String?'], ['List<Code>', 'List<String>'], ['Gone', 'Int?'], ['Place', 'Place?']])
            expect(await check(stored!, type!)).toEqual([]);
    });

    it('checks nothing beyond a block in code, and leaves the renames there were as they are', async () => {
        const code = 'upcast from Defined 1 { STEP }  upcast from 1 implemented in code';
        const stored = released([{ name: 'person', type: 'String', pii: true }, { name: 'tags', type: 'List<String>', pii: false }]);
        for (const step of ['name <- event.person', 'name <- event.tags'])
            expect(compareUpcasts(stored, await good(facet(introduced(code.replace('STEP', step), 'Introduced version 2'))))).toEqual([]);
        // a rename of what isn't stored, or of what may be absent, passed before D-92 and does still
        for (const step of ['rename gone to name', 'rename title to name'])
            expect(compareUpcasts(released([{ name: 'title', type: 'String?', pii: false }]), await good(facet(introduced(`upcast from Defined 1 { ${step} }`))))).toEqual([]);
    });
});

describe('an upcast gives an enum\'s member', () => {
    const level = (steps: string) => facet(introduced(`upcast from 1 { ${steps} }`, 'Introduced version 2', 'level: Level?'));

    it('by its name', async () => {
        expect(await upcasters(level('level <- High'))).toContain('payload["level"] = System.Text.Json.Nodes.JsonValue.Create("High");');
    });

    it('of another context too', async () => {
        const other = (member: string) => loadTexts([
            { path: 'plant.tarol', text: 'context Plant\nenum Zone: Red, Green' },
            { path: 'assets.tarol', text: `context Assets\naggregate Site { zone: Plant.Zone  event Added version 2 { zone: Plant.Zone  upcast from 1 { zone <- ${member} } } }\ncommand AddSite creates Site { zone: Plant.Zone  emits Added from input }\nrole R { can execute AddSite }` }]);
        expect((await other('Green')).diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect((await other('Gren')).diagnostics.map(d => d.message)).toContainEqual('Site.Added: upcast from 1: zone <- Gren: Zone has no member Gren (Red, Green)');
    });

    it('refuses a misspelt member and one for a field that is no enum', async () => {
        expect(await errorsOf(level('level <- Hihg'))).toEqual(['Facet.Introduced: upcast from 1: level <- Hihg: Level has no member Hihg (Low, High)']);
        expect(await errorsOf(level('name <- High'))).toEqual(['Facet.Introduced: upcast from 1: name <- High: name is String, no enum; write a text in quotes']);
    });
});

describe('an upcast from another event', () => {
    it('goes on through the event\'s own versions, and through the old event\'s', async () => {
        const code = await upcasters(facet(introduced(`upcast from Defined 1 { roles <- event.changedBy }  upcast from Defined 2 { mayRead <- [] rename roles to mayCreate }  upcast from 1 { mayChange <- [] }`, 'Introduced version 2')));
        expect(code).toMatch(/class FacetDefinedV1ToV2 : IEventUpcaster\n\{\n {4}public EventType From => new\("facet.defined", 1\);\n {4}public EventType Into => new\("facet.defined", 2\);/);
        expect(code).toMatch(/class FacetDefinedV2ToIntroduced : IEventUpcaster\n\{\n {4}public EventType From => new\("facet.defined", 2\);\n {4}public EventType Into => new\("facet.introduced", 1\);/);
        expect(code).toMatch(/class FacetIntroducedV1ToV2 : /);
    });

    it('is refused while the old event stays, twice, and with a version left out', async () => {
        const old = 'event Defined { name: String }\n  ';
        expect(await errorsOf(facet(old + introduced(split)))).toEqual(['Facet.Introduced: upcast from Defined 1: Defined is still an event of Facet, and stored as itself; remove it, or this block']);
        expect(await errorsOf(facet(introduced(split.replace('Defined', 'Introduced'))))).toEqual(['Facet.Introduced: upcast from Introduced 1: an event reads its own older versions without its name (upcast from 1)']);
        expect(await errorsOf(facet(introduced(split + ' ' + split)))).toEqual(['Facet.Introduced: two upcasts from Defined 1']);
        expect(await errorsOf(facet(introduced(split) + `\n  event Added { name: String  ${split.replace(/\{.*/, '{ }')} }`))).toEqual(['Facet.Added: upcast from Defined 1: Facet.Introduced reads it already; what is stored reads as one event']);
        expect(await errorsOf(facet(introduced(split.replace('Defined 1', 'Defined 2'))))).toEqual(['Facet.Introduced: Defined 1 is stored too; keep how it reads as version 2 (upcast from Defined 1 { … })']);
        expect(await errorsOf(facet(introduced(split.replace('Defined 1', 'Defined 0'))))).toEqual(['Facet.Introduced: upcast from Defined 0: versions start at 1']);
        // a command that starts its aggregate stores a Started, which stands in no event line
        const starts = facet(introduced(split.replace('Defined', 'Started'))).replace('aggregate Facet {', 'aggregate Facet perTenant {').replace('DefineFacet creates Facet', 'DefineFacet on Facet orStart');
        expect(await errorsOf(starts)).toEqual(['Facet.Introduced: upcast from Started 1: Started is still an event of Facet, and stored as itself; remove it, or this block']);
        // the store knows an event by its name in snake case: IntroDuced would be another, INtroduced the same
        expect(await errorsOf(facet(introduced('upcast from INTRODUCED 1 { }')))).toEqual(['Facet.Introduced: upcast from INTRODUCED 1: it is stored as facet.introduced, as Introduced is; the new name needs no upcast']);
    });

    it('lets the lock take an event that is gone, up to the version it reads', async () => {
        const text = facet(introduced(split));
        const now = lockOf(await good(text));
        expect(now.events['Assets/facet.introduced']!.was).toEqual({ 'Assets/facet.defined': 1 });
        expect(compareLock(released(), now)).toEqual([]);
        // broken: the block is missing, or stops at an older version
        const without = lockOf(await good(facet(introduced(''))));
        expect(without.events['Assets/facet.introduced']).not.toHaveProperty('was');
        expect(compareLock(released(), without)).toEqual([expect.stringMatching(/^Assets\/facet\.defined is stored and gone from the model: .*upcast from <its old name> 1 \{ … \}/)]);
        expect(compareLock(released(undefined, 2), now)).toEqual(['Assets/facet.defined is stored at version 2 and gone from the model, whose upcasts read it up to version 1; add upcast from <its old name> 2 { … }']);
    });

    it('stays forever: the next release still reads it', async () => {
        const now = lockOf(await good(facet(introduced(split))));
        expect(compareLock(now, lockOf(await good(facet(introduced('')))))).toEqual([
            'Assets/facet.introduced no longer reads Assets/facet.defined, which is stored up to version 1: keep its upcast (upcast from <its old name> 1 { … })']);
        // renamed again: the newest name reads both
        const again = facet(introduced(`${split}  upcast from Introduced 1 { }`, 'Set')).replace('emits Introduced', 'emits Set');
        expect(compareLock(now, lockOf(await good(again)))).toEqual([]);
        expect(compareLock(now, lockOf(await good(again.replace(split, ''))))).toEqual([expect.stringContaining('Assets/facet.introduced no longer reads Assets/facet.defined')]);
        // and back to the first name, as a version it never had
        const back = facet(introduced('upcast from 1 { mayRead <- [] }  upcast from Introduced 1 { }', 'Defined version 2')).replace('emits Introduced', 'emits Defined');
        expect(compareLock(now, lockOf(await good(back)))).toEqual([]);
        // as the version that is stored already, its payloads would read as the new shape
        const again1 = facet(introduced('upcast from Introduced 1 { }', 'Defined')).replace('emits Introduced', 'emits Defined');
        expect(compareLock(now, lockOf(await good(again1)))).toEqual([expect.stringContaining('Assets/facet.introduced no longer reads Assets/facet.defined, which is stored up to version 1')]);
    });

    it('may be an entity\'s, known in that entity', async () => {
        const text = (event: string) => facet(`entity Field in fields { label: String  event ${event} }\n  ${introduced('')}`);
        const now = text('Put creates { label: String  upcast from Added 1 { rename name to label } }');
        const code = await upcasters(now);
        expect(code).toContain('class FacetFieldAddedV1ToPut : IEventUpcaster');
        expect(code).toContain('public EventType From => new("facet.field.added", 1);');
        expect(code).toContain('public EventType Into => new("facet.field.put", 1);');
        const before = lockOf(await good(text('Added creates { name: String }')));
        expect(compareLock(before, lockOf(await good(now)))).toEqual([]);
        expect(compareUpcasts(before, await good(now))).toEqual([]);
        // the root's event of that name is another one
        expect(compareLock(before, lockOf(await good(text('Put creates { label: String }').replace(introduced(''), introduced('upcast from Added 1 { }'))))))
            .toEqual([expect.stringContaining('Assets/facet.field.added is stored and gone from the model')]);
    });

    it('is read by a test under the old name', async () => {
        const model = (from: string) => facet(introduced(split), `test OneListOfRoles {
  when upcast Facet.Defined from ${from} { name <- "Site"  changedBy <- ["admin"] }
  then reads { name <- "Site"  mayCreate <- ["admin"]  mayRead <- [] }
}`);
        const tests = [...(await net(model('1'))).tests.values()].join('');
        expect(tests).toContain('Assert.IsType<Facet.Introduced>(codec.Decode(Facet.StreamType, new EventType("facet.defined", 1), """{"name":"Site","changedBy":["admin"]}"""u8))');
        expect(await errorsOf(model('2'))).toContain('OneListOfRoles: when upcast Facet.Defined from 2: Introduced reads Defined of version 1');
        expect(await errorsOf(model('1').replace('Facet.Defined', 'Facet.Defind'))).toContain('OneListOfRoles: when upcast Facet.Defind: Defind is no event of Facet');
    });
});

describe('a test of a stored payload', () => {
    it('reads personal data, which is T? and no Option', async () => {
        const reads = facet(introduced('upcast from Defined 1 { owner <- event.person  code <- event.old  size <- event.size }', 'Introduced', 'owner: String? pii\n    code: Code? pii\n    size: Int? pii\n    level: Level?'), `test Personal {
  when upcast Facet.Defined from 1 { person <- "p"  old <- "c"  size <- 3 }
  then reads { owner <- "p"  code <- "c"  size <- 3 }
}`).replace('aggregate Facet {', 'value Code: String (length 1..9)\naggregate Facet {\n  code: Code? pii\n  size: Int? pii');
        const tests = [...(await net(reads)).tests.values()].join('');
        expect(tests).toContain('Assert.Equal("p", defined1.Owner);');
        expect(tests).toContain('Assert.Equal("c", defined1.Code?.Value);');
        expect(tests).toContain('Assert.Equal(3, defined1.Size);');
    });
});

describe('tarol check', () => {
    it('compares the upcasts with the release in tarol.lock.json', () => {
        const dir = mkdtempSync(join(tmpdir(), 'tarol-upcast-'));
        mkdirSync(join(dir, 'model'));
        writeFileSync(join(dir, 'tarol.json'), JSON.stringify({ net: 'net', skills: false }));
        const check = (upcasts: string) => {
            writeFileSync(join(dir, 'model/assets.tarol'), facet(introduced(upcasts)));
            return spawnSync(process.execPath, ['--import', 'tsx', join(root, 'packages/cli/src/main.ts'), 'check', dir], { encoding: 'utf8', cwd: root });
        };
        writeFileSync(join(dir, 'tarol.lock.json'), JSON.stringify({ ...released(), released: released() }));
        expect(check(split)).toMatchObject({ status: 0 });
        const misspelt = check(split.replace('event.changedBy', 'event.changdBy'));
        expect(misspelt.status).toBe(1);
        expect(misspelt.stderr).toContain('tarol.lock.json: Facet.Introduced: upcast from Defined 1: mayCreate <- event.changdBy: what is stored has no field changdBy');
        expect(check('').stderr).toContain('tarol.lock.json: Assets/facet.defined is stored and gone from the model');
    });
});

describe('an upcast implemented in code', () => {
    it('declares the class and leaves its method to a file of one\'s own', async () => {
        const { files, holes } = await net(facet(introduced('upcast from Defined 1 implemented in code  upcast from 1 implemented in code', 'Introduced version 2')));
        const code = files.get('Facets/Facet.Upcasters.cs')!;
        expect(code).toContain('public sealed partial class FacetDefinedV1ToIntroduced : IEventUpcaster');
        expect(code).toContain('public sealed partial class FacetIntroducedV1ToV2 : IEventUpcaster');
        expect(code).toContain('public partial void Upcast(System.Text.Json.Nodes.JsonObject payload);');
        expect(holes).toContainEqual({ file: 'Facets/Facet.Upcasters.cs', signature: 'FacetDefinedV1ToIntroduced.Upcast(JsonObject payload)', why: 'upcast from Defined 1 of Facet.Introduced is implemented in code' });
    });

    it('keeps the fields a copy before it read: the code may read them too', async () => {
        const code = await upcasters(facet(introduced('upcast from 1 { mayCreate <- event.changedBy }  upcast from 2 implemented in code', 'Introduced version 3')));
        expect(code).not.toContain('payload.Remove("changedBy")');
    });
});
