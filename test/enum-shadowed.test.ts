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

    it('stays short where the field is the enum itself (C# resolves it) or no field has its name', async () => {
        expect(await behaviour('credential: Credential')).toContain('if (!(credential != Credential.Certificate || certificate is not null))');
        expect(await behaviour('proof: Credential?')).toContain('if (!(credential != Credential.Certificate || certificate is not null))');
    });
});
