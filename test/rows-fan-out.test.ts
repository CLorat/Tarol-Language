// Fan-out over a list's rows (N-8, the half that was open): a reaction runs its change once for each row of a list whose
// columns hold the event's values. Tarol-Net (after 0.1.0-preview.20) runs an [OnEvent] factory that takes QueryRows last and
// returns IAsyncEnumerable<T>; the factory reads the rows after the projection has handled the event.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const base = `context Fleet
value Name: String (length 1..40)
value Policy: String (length 1..40)
enum Kind: Reefer, Box
record Note { text: String }
aggregate AssetType {
  name: Name
  states Defined initial
  event Defined { name: Name  -> Defined }
  event PolicyAdded published { policy: Policy  kind: Kind  owner: User? pii  holder: Name? }
}
aggregate Asset {
  type: AssetType
  name: Name
  kind: Kind
  owner: User? pii
  holder: Name?
  notes: List<Note>
  tags: List<String>
  policies: List<Policy>
  wait: Duration
  states Active initial, Retired
  event Registered { type: AssetType  name: Name  kind: Kind  owner: User? pii  holder: Name?  notes: List<Note>  tags: List<String>  wait: Duration  -> Active }
  event PolicyApplied { policy: Policy }
  event Retired { -> Retired }
}
list Assets of Asset { columns type, name sort default, kind, owner, holder, notes, tags, wait, state  filter type }
command RetireAsset on Asset internal { transitions Active -> Retired  emits Retired }
role Keeper { can read Asset }
`;

async function load(extra: string) {
    const r = await loadTexts([{ path: 'fleet.tarol', text: base + extra }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

const apply = (reacts: string, command = 'command ApplyPolicy on Asset internal') => `${command} {
  policy: Policy
  name: Name?
  ${reacts}
  emits PolicyApplied from input
}`;

describe('fan-out over a list\'s rows (for each a in List where …)', () => {
    it('reads the rows whose columns hold the event\'s values, one change per row', async () => {
        const r = await load(apply('reactsTo AssetType.PolicyAdded for each a in Assets where type == event.stream and state == Active and kind == event.kind { asset <- a.id  policy <- event.policy  name <- a.name }'));
        expect(r.errors).toEqual([]);
        const files = [...generateNet(r.model).get('Fleet')!.files.values()].join('\n');
        expect(files).toContain('[OnEvent<AssetType.PolicyAdded>]\n'
            + '    public static IAsyncEnumerable<ApplyPolicy> From(AssetType.PolicyAdded e, RecordedEvent recorded, QueryRows rows)\n'
            + '        => rows.Rows<AssetsRow>([new ColumnFilter("type", recorded.StreamId), new ColumnFilter("state", AssetState.Active), new ColumnFilter("kind", e.Kind)])'
            + '.Select(a => new ApplyPolicy((Id<Asset>)a.Id, e.Policy, new Name(a.Name)));');
        // without the construct nothing reads: a model without it generates what it did for 0.1.0-preview.20
        expect(files).not.toContain('IEnumerable<ApplyPolicy>');
    });

    it('reads every row of the tenant without a where, and a value object or an absent value as the stored value', async () => {
        const r = await load(apply('reactsTo AssetType.PolicyAdded for each a in Assets where holder == event.holder { asset <- a.id  policy <- event.policy }')
            + '\ncommand Retire on Asset internal { reactsTo AssetType.Defined for each x in Assets { asset <- x.id }  transitions Active -> Retired  emits Retired }');
        expect(r.errors).toEqual([]);
        const files = [...generateNet(r.model).get('Fleet')!.files.values()].join('\n');
        expect(files).toContain('rows.Rows<AssetsRow>([new ColumnFilter("holder", e.Holder.Map(static v => v.Value).ToNullable())])');
        expect(files).toContain('=> rows.Rows<AssetsRow>().Select(x => new Retire((Id<Asset>)x.Id));');
    });

    it('reads another context\'s list by its context\'s name, its row in full', async () => {
        const r = await loadTexts([
            { path: 'fleet.tarol', text: base },
            { path: 'care.tarol', text: `context Care
aggregate Visit {
  key asset
  asset: Fleet.Asset
  states Planned initial
  event Started { asset: Fleet.Asset  -> Planned }
  event Noted { at: DateTime }
}
command NoteVisit on Visit key (input.asset) orStart internal {
  asset: Fleet.Asset
  reactsTo Fleet.AssetType.PolicyAdded for each a in Fleet.Assets where type == event.stream { asset <- a.id }
  emits Noted { at <- now }
}
` }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const files = [...generateNet(r.model).get('Care')!.files.values()].join('\n');
        expect(files).toContain('rows.Rows<global::Fleet.AssetsRow>([new ColumnFilter("type", recorded.StreamId)]).Select(a => new NoteVisit((Id<global::Fleet.Asset>)a.Id));');
    });

    it.each([
        ['a known list column', 'for each a in Assets where colour == event.kind { asset <- a.id  policy <- event.policy }', 'Assets has no column colour'],
        ['a column of one value', 'for each a in Assets where tags == event.policy { asset <- a.id  policy <- event.policy }', 'Assets.tags holds several values'],
        ['a stored column', 'for each a in Assets where notes == event.policy { asset <- a.id  policy <- event.policy }', 'Assets.notes holds several values'],
        ['a column Tarol-Net filters', 'for each a in Assets where wait == event.policy { asset <- a.id  policy <- event.policy }', 'Assets.wait is a duration'],
        ['personal data as a column', 'for each a in Assets where owner == event.owner { asset <- a.id  policy <- event.policy }', 'Assets.owner is personal data'],
        ['personal data as a value', 'for each a in Assets where holder == event.owner { asset <- a.id  policy <- event.policy }', 'event.owner is personal data'],
        ['the column\'s type', 'for each a in Assets where kind == event.policy { asset <- a.id  policy <- event.policy }', 'kind is Kind, the value is Policy'],
        ['a reference of the column\'s aggregate', 'for each a in Assets where type == event.kind { asset <- a.id  policy <- event.policy }', 'type is AssetType, the value is Kind'],
        ['an equality', 'for each a in Assets where type != event.stream { asset <- a.id  policy <- event.policy }', 'compare a column of Assets with a value'],
        ['a value of the event', 'for each a in Assets where type == a.type { asset <- a.id  policy <- event.policy }', 'the value reads the row a'],
        ['two columns', 'for each a in Assets where name == holder { asset <- a.id  policy <- event.policy }', 'compares two columns'],
        ['times', 'for each a in Assets where type == event.stream times 2 { asset <- a.id  policy <- event.policy }', 'takes no times or numbered'],
        ['a column the row has', 'for each a in Assets where type == event.stream { asset <- a.id  policy <- a.colour }', 'Assets has no column colour'],
        ['a column that holds a value', 'for each a in Assets where type == event.stream { asset <- a.id  policy <- event.policy  name <- a.holder }', 'Assets.holder may be absent'],
        ['the input\'s type', 'for each a in Assets where type == event.stream { asset <- a.id  policy <- a.kind }', 'policy is Policy, the value is Kind'],
        ['a target', 'for each a in Assets where type == event.stream { policy <- event.policy }', 'say which Asset each row changes'],
        ['a free name', 'for each rows in Assets where type == event.stream { asset <- rows.id  policy <- event.policy }', 'rows is a name of the generated factory']
    ])('refuses a fan-out over rows without %s', async (_, reacts, message) => {
        const r = await load(apply(`reactsTo AssetType.PolicyAdded ${reacts}`));
        expect(r.errors.join('\n')).toContain(message);
    });

    it('refuses a test that runs reactions while the fan-out reads rows: ReactionTest has no services yet (N-46)', async () => {
        const fan = apply('reactsTo AssetType.PolicyAdded for each a in Assets where type == event.stream { asset <- a.id  policy <- event.policy }');
        const define = '\ncommand DefineType creates AssetType internal { name: Name  emits Defined from input }\n';
        const test = (step: string) => `test Defines {\n  given DefineType { name <- "Reefer" } -> t\n${step}  then state Defined of t\n}\n`;
        expect((await load(fan + define + test(''))).errors).toEqual([]);
        expect((await load(fan + define + test('  then reactions\n'))).errors).toEqual([
            'Defines: ApplyPolicy fans out over a list\'s rows, and a test that runs reactions has no services to read one with yet (Tarol-Net N-46); run its steps with given and when']);
    });

    it('refuses a creation (Tarol-Net\'s TCHG006: a factory that reads can\'t create)', async () => {
        const r = await load(`command CopyType creates AssetType internal {
  name: Name
  reactsTo AssetType.PolicyAdded for each a in Assets where type == event.stream { name <- a.name }
  emits Defined from input
}`);
        expect(r.errors.join('\n')).toContain('a creation can\'t fan out over a list\'s rows');
    });

    it('asks which context\'s list a name means when two other contexts have one', async () => {
        const r = await loadTexts([
            { path: 'fleet.tarol', text: base },
            { path: 'yard.tarol', text: `context Yard
aggregate Bay { states Open initial  event Opened { -> Open } }
list Assets of Bay { columns state }
role Yarder { can read Bay }
` },
            { path: 'care.tarol', text: `context Care
aggregate Visit { key asset  asset: Fleet.Asset  states Planned initial  event Started { asset: Fleet.Asset  -> Planned }  event Noted { at: DateTime } }
command NoteVisit on Visit key (input.asset) orStart internal {
  asset: Fleet.Asset
  reactsTo Fleet.AssetType.PolicyAdded for each a in Assets where type == event.stream { asset <- a.id }
  emits Noted { at <- now }
}
` }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message).join('\n')).toContain('Fleet and Yard have a list Assets; say which (Fleet.Assets)');
    });
});
