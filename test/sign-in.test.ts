// signIn within 5 min [with secondFactor]: a command for which the person signs in again (D-88).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Lists
aggregate Checklist {
  name: String
  states Draft initial, Released
  event Added { name: String  -> Draft }
  event Published { -> Released }
}
command AddChecklist creates Checklist { name: String  emits Added { name <- input.name } }
command ReleaseChecklist on Checklist {
  signIn within 5 min with secondFactor
  transitions Draft -> Released
  emits Published { }
}
role Admin { can execute AddChecklist, ReleaseChecklist  can read Checklist }
`;

async function generate(text: string) {
    const r = await loadTexts([{ path: 'lists.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, security: errors.length ? '' : generateNet(r.model).get('Lists')!.files.get('Lists.Security.cs')! };
}

describe('a fresh sign-in', () => {
    it('is said once for the command, beside the roles that may run it', async () => {
        const { errors, security } = await generate(model);
        expect(errors).toEqual([]);
        expect(security).toContain('roles.FreshSignIn<ReleaseChecklist>(TimeSpan.FromSeconds(300), secondFactor: true);');
        expect(security.match(/FreshSignIn/g)).toHaveLength(1);
        expect(security).toContain('.May<ReleaseChecklist>()');
    });

    it('does without a second factor', async () => {
        const { security } = await generate(model.replace('5 min with secondFactor', '90 s'));
        expect(security).toContain('roles.FreshSignIn<ReleaseChecklist>(TimeSpan.FromSeconds(90));');
    });

    it('names the factors the command accepts', async () => {
        const { errors, security } = await generate(model.replace('with secondFactor', 'with hwk, mfa'));
        expect(errors).toEqual([]);
        expect(security).toContain('roles.FreshSignIn<ReleaseChecklist>(TimeSpan.FromSeconds(300), "hwk", "mfa");');
        expect((await generate(model.replace('with secondFactor', 'with hwk, email'))).security).toContain('TimeSpan.FromSeconds(300), "hwk", "email");');
        expect((await generate(model.replace('with secondFactor', 'with pwd'))).errors).toEqual([
            "ReleaseChecklist: pwd is no factor of a sign-in; write some of hwk, swk, mfa, otp, sms, sc, fpt, face, email, or secondFactor for the application's own choice"]);
    });

    it.each(['0 s', '500 ms', '2 d'])('refuses %s', async (age) => {
        expect((await generate(model.replace('5 min', age))).errors).toEqual(['ReleaseChecklist: signIn within takes whole seconds from 1 s to 1 d']);
    });

    it('refuses it twice and on an internal command', async () => {
        expect((await generate(model.replace('signIn within 5 min with', 'signIn within 9 min  signIn within 5 min with'))).errors).toEqual(['ReleaseChecklist says signIn twice']);
        const internal = model.replace('ReleaseChecklist on Checklist', 'ReleaseChecklist on Checklist internal').replace('AddChecklist, ReleaseChecklist', 'AddChecklist');
        expect((await generate(internal)).errors).toEqual(['ReleaseChecklist is internal: nobody signs in for it; put signIn on the command a person runs']);
    });

    it('keeps its words usable as names', async () => {
        const named = model.replace('AddChecklist creates Checklist { name: String', 'AddChecklist creates Checklist { name: String  signIn: Bool  with: String  secondFactor: Bool');
        expect((await generate(named)).errors).toEqual([]);
    });
});
