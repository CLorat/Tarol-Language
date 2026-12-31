// A list searched by part of a text (D-94): `search name, key` is the query's [Contains] member and the manifest's `search`.
import { describe, expect, it } from 'vitest';
import { loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = (list = 'columns name sort default, key  search name, key', more = '') => `context Assets
value PartKey: String (pattern "^[a-z-]+$")
enum Level: Low, High
aggregate Maker { name: String  event Added { name: String } }
aggregate Part {
  name: String
  key: PartKey
  note: Text?
  donor: String? pii
  owner: User
  level: Level
  amount: Int
  tags: List<String>
  maker: Maker
  q: String
  derived full: String = name + "!"
  states Active initial
  event Made { name: String  key: PartKey  note: Text?  donor: String? pii  owner: User  level: Level  amount: Int  tags: List<String>  maker: Maker  q: String  -> Active }
}
command AddMaker creates Maker { name: String  emits Added from input }
list Makers of Maker { columns name }
list Parts of Part { ${list} }
role Clerk { can execute AddMaker  can read Maker, Part }
${more}`;

const load = (text: string) => loadTexts([{ path: 'assets.tarol', text }]);
const errorsOf = async (list: string) => (await load(model(list))).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
async function good(text: string) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return r.model;
}
const query = async (list?: string) => {
    const cs = generateNet(await good(model(list))).get('Assets')!.files.get('Parts/PartsRow.Projection.cs')!;
    return cs.match(/public sealed record Parts\(.*/)![0];
};
const reads = async (list?: string) => JSON.parse(generateUi(await good(model(list))).get('tarol-ui.json')!).reads;

describe('search in a list', () => {
    it('is one parameter of the query, over the columns it names', async () => {
        expect(await query()).toBe('public sealed record Parts([Contains(nameof(PartsRow.Name), nameof(PartsRow.Key))] string? Q, PartsSort Sort = PartsSort.Name) : IQuery<PartsRow>;');
        expect(await query('columns name, owner, level, key hidden  forCaller owner  filter level  search key'))
            .toBe('public sealed record Parts([FromClaim("sub")] string Owner, [Contains(nameof(PartsRow.Key))] string? Q, Level? Level) : IQuery<PartsRow>;');
    });

    it('is in the manifest, in the model\'s order', async () => {
        const r = await reads('columns key, name sort default  search name, key');
        expect(r.parts).toEqual({ kind: 'list', aggregate: 'Part', columns: ['key', 'name'], search: ['name', 'key'] });
        expect(r.makers).toEqual({ kind: 'list', aggregate: 'Maker', columns: ['name'] });
    });

    it('changes nothing where a list has none, and nothing that is stored', async () => {
        const list = 'columns name sort default, key  filter key';
        expect(await query(list)).toBe('public sealed record Parts(string? Key, PartsSort Sort = PartsSort.Name) : IQuery<PartsRow>;');
        expect(lockOf(await good(model(`${list}  search name`)))).toEqual(lockOf(await good(model(list))));
    });

    it('takes a value over a text, a long text, an optional one, a derived one and a copy', async () => {
        expect(await query('columns name, key, note, full, maker, maker.name from Makers  search key, note, full, makerName'))
            .toContain('[Contains(nameof(PartsRow.Key), nameof(PartsRow.Note), nameof(PartsRow.Full), nameof(PartsRow.MakerName))] string? Q');
    });

    it('refuses what has no text to search, and says what to do', async () => {
        const columns = 'columns name, donor, owner, level, amount, tags, maker, state';
        for (const [column, why] of [
            ['key', 'key is no column; add it (`key hidden`, if the default list shouldn\'t show it)'],
            ['level', 'level is Level; a search reads texts (String, Text or a value of them). Filter it instead'],
            ['state', 'state is PartState; a search reads texts (String, Text or a value of them). Filter it instead'],
            ['amount', 'amount is Int; a search reads texts (String, Text or a value of them). Filter it instead'],
            ['tags', 'tags is List<String>; a search reads texts (String, Text or a value of them). Filter it instead'],
            ['maker', 'maker is Maker; a search reads texts (String, Text or a value of them). Copy a text of the Maker into the list (e.g. maker.name) and search that'],
            ['owner', 'owner holds a person\'s id, not the name'],
            ['donor', 'donor is personal data, which the row keeps sealed: no part of it can be found']
        ]) expect([column, await errorsOf(`${columns}  search ${column}`)]).toEqual([column, [`Parts: search ${column}: ${why}`]]);
        expect(await errorsOf('columns name  search name, name')).toEqual(['Parts: search name: named twice']);
    });

    it('keeps ?q= to itself', async () => {
        expect(await errorsOf('columns name, q  filter q  search name'))
            .toEqual(["Parts: filter q: a list with search reads ?q= for the text; name it differently (e.g. partQ), or don't filter by it"]);
        expect(await errorsOf('columns name, q  filter q')).toEqual([]);
        // C# calls both members Q
        expect((await load(model('columns name, Q  filter Q  search name').replace('  q: String\n', '  Q: String\n').replace('q: String  -> Active', 'Q: String  -> Active'))).diagnostics.map(d => d.message))
            .toEqual(["Parts: filter Q: a list with search reads ?q= for the text; name it differently (e.g. partQ), or don't filter by it"]);
        const mine = model('columns name  forCaller q  search name').replaceAll('q: String', 'q: User');
        expect((await load(mine)).diagnostics.map(d => d.message)).toEqual(["Parts: forCaller q: the list's query calls the text it searches Q; name the field differently (e.g. partQ)"]);
        // a column named so can be searched like any other
        expect(await query('columns q  search q')).toContain('[Contains(nameof(PartsRow.Q))] string? Q');
    });

    it('leaves `search` a name', async () => {
        const text = model('columns name  search name').replaceAll('q: String', 'search: String').replace('columns name  search name', 'columns name, search  filter search  search name, search');
        const cs = generateNet(await good(text)).get('Assets')!.files.get('Parts/PartsRow.Projection.cs')!;
        expect(cs).toContain('public sealed record Parts([Contains(nameof(PartsRow.Name), nameof(PartsRow.Search))] string? Q, string? Search) : IQuery<PartsRow>;');
    });
});
