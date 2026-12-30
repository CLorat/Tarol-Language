// An enum member that a member of the aggregate hides: inside `Account`, the property `Option<Credential> Credential` would
// read `Credential.Certificate` as a member of the Option (CS1061; found in Tarol-Atlas's catalogue). C#'s "Color Color" rule
// only helps when the property's type is the enum itself.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (field: string) => `context Ids
enum Credential: Password, Certificate
aggregate Account {
  ${field}
  event Set { credential: Credential? }
  error Missing invalid en "Name the certificate."
}
command SetIt on Account {
  credential: Credential
  certificate: String?
  guard named: input.credential != Credential.Certificate or input.certificate != null raises Missing at certificate
  emits Set { credential <- input.credential }
}
role Admin { can execute SetIt  can read Account }`;

async function behaviour(field: string) {
    const r = await loadTexts([{ path: 'ids.tarol', text: model(field) }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Ids')!.files.get('Accounts/Account.Aggregate.cs')!;
}

describe('an enum member hidden by a member', () => {
    it('is written with its namespace where an optional field has the enum\'s name', async () => {
        expect(await behaviour('credential: Credential?'))
            .toContain('if (!(credential != global::Ids.Credential.Certificate || certificate is not null))');
    });

    it('is written with its namespace in a finding\'s row, whose property has the optional field\'s name', async () => {
        const text = model('credential: Credential?') + `
finding password-only info about Account a
  when a.credential == null or a.credential != Certificate`;
        const r = await loadTexts([{ path: 'ids.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        expect(generateNet(r.model).get('Ids')!.files.get('Accounts/PasswordOnly.Finding.cs'))
            .toContain('public bool Holds => Credential is null || Credential != global::Ids.Credential.Certificate;');
    });

    // as a field's: "derived level: Level?" passed the check and didn't compile (CS1061)
    const levels = (member: string, record = '') => `context Ids
enum Level: Low, High
record Part { size: Int  ${record} }
error Wrong invalid en "Too small."
aggregate Account {
  name: String
  parts: List<Part>
  ${member}
  event Opened { name: String  parts: List<Part> }
}
command Open creates Account { name: String  parts: List<Part>  emits Opened from input }
role Admin { can execute Open  can read Account }`;
    async function generated(text: string, file: string) {
        const r = await loadTexts([{ path: 'ids.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        return generateNet(r.model).get('Ids')!.files.get(file)!;
    }
    const derived = (type: string) => `derived level: ${type} = if name == "" then Low else High`;

    it('is written with its namespace where a derived member of the aggregate, an entity or a record has the enum\'s name', async () => {
        const full = '? global::Ids.Level.Low : global::Ids.Level.High;';
        expect(await generated(levels(derived('Level?')), 'Accounts/Account.Aggregate.cs')).toContain(`Level => Name == "" ${full}`);
        const entity = `entity Note in notes { name: String  ${derived('Level?')}  event Added creates { name: String }  event Edited { name: String } }`;
        expect(await generated(levels(entity), 'Accounts/Note.Entity.cs')).toContain(`Level => Name == "" ${full}`);
        expect(await generated(levels('', 'derived level: Level? = if size == 1 then Low else High'), 'Shared/Ids.Values.cs')).toContain(`Level => Size == 1 ${full}`);
        // the enum itself: C# resolves it
        expect(await generated(levels(derived('Level')), 'Accounts/Account.Aggregate.cs')).toContain('Level => Name == "" ? Level.Low : Level.High;');
    });

    it('is written with its namespace in a record\'s derived members and checks, and in an initial value', async () => {
        const values = await generated(levels('', `level: Level?  derived top: Bool = level != null and level == High
  check level == null or level != High raises Wrong at size`), 'Shared/Ids.Values.cs');
        expect(values).toContain('Top => Level.IsSome && Level.GetValueOrThrow() == global::Ids.Level.High;');
        expect(values).toContain('value.Level.GetValueOrThrow() != global::Ids.Level.High');
        expect(await generated(levels(`floor: Level = High  ${derived('Level?')}`), 'Accounts/Account.Aggregate.cs')).toContain('= global::Ids.Level.High;');
        const entity = `entity Note in notes { name: String  floor: Level = High  ${derived('Level?')}  event Added creates { name: String }  event Edited { name: String } }`;
        expect(await generated(levels(entity), 'Accounts/Note.Entity.cs')).toContain('Floor { get; private set; } = global::Ids.Level.High;');
        // an optional field's: it was Option<Level>.High
        expect(await generated(levels('floor: Level? = High'), 'Accounts/Account.Aggregate.cs')).toContain('Option<Level> Floor { get; private set; } = Level.High;');
    });

    it('is written with its namespace in a list\'s row, whose column has the enum\'s name', async () => {
        const row = async (member: string) => (await generated(`${levels(`floor: Level  ${member}`)}
list Accounts of Account { columns name sort default, floor, level }`, 'Accounts/AccountsRow.Projection.cs')).replace(/^ *\/\/\/.*\n/gm, '');
        // CS0120 for the default, and CS0411 for a value that is never missing: it was `… : Level.High.ToNullable()`
        const optional = await row(derived('Level?'));
        expect(optional).toContain('new(r.StreamId, "", global::Ids.Level.Low)');
        expect(optional).toContain('public Level? Level => Name == "" ? global::Ids.Level.Low : global::Ids.Level.High;');
        expect(await row('level: Level?')).toContain('new(r.StreamId, "", global::Ids.Level.Low, null)');
        // the enum itself: C# resolves it
        expect(await row('level: Level')).toContain('new(r.StreamId, "", Level.Low, Level.Low)');
    });

    it('stays short for a derived member where the enum is extern: its namespace isn\'t known', async () => {
        const text = levels(derived('Level?')).replace('enum Level', 'extern enum Level');
        expect(await generated(text, 'Accounts/Account.Aggregate.cs')).toContain('Level => Name == "" ? Level.Low : Level.High;');
    });

    it('stays short where the field is the enum itself (C# resolves it) or no field has its name', async () => {
        expect(await behaviour('credential: Credential')).toContain('if (!(credential != Credential.Certificate || certificate is not null))');
        expect(await behaviour('proof: Credential?')).toContain('if (!(credential != Credential.Certificate || certificate is not null))');
    });
});
