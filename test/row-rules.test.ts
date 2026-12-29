// A `where` on a grant is a row rule the host registers (Add<Context>Rules). The condition must never vanish without it: the
// role map grants nothing for such a grant, the rule itself does, so a host that forgets the call refuses instead of opening.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, hostSteps } from '@tarol/generator-net';
import { accessOf } from '@tarol/generator-ui';

const model = `context Clinic
aggregate Patient {
  name: String
  doctor: User
  states Open initial
  event Admitted { name: String  doctor: User  -> Open }
  event Noted { }
  event Moved { }
  error NotYours forbidden en "Not your patient."
}
command AdmitPatient creates Patient { name: String  emits Admitted from input { doctor <- currentUser } }
command NotePatient on Patient { emits Noted }
command MovePatient on Patient { emits Moved }
view PatientCard of Patient restricted { shows name }
role Doctor {
  can execute AdmitPatient
  can execute NotePatient where doctor == currentUser raises NotYours
  can read Patient where doctor == currentUser
}
role Nurse { can execute MovePatient, NotePatient  can read Patient, PatientCard }
`;

async function clinic(text = model) {
    const r = await loadTexts([{ path: 'clinic.tarol', text }]);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return { context: r.model.contexts[0]!, files: generateNet(r.model).get('Clinic')!.files };
}

describe('row rules fail closed', () => {
    it('grants a conditional command or read in its rule, not in the role map', async () => {
        const { files } = await clinic();
        const map = files.get('Clinic.Security.cs')!;
        expect(map).toContain('roles.Role("doctor").May<AdmitPatient>();');
        expect(map).toContain('roles.Role("nurse").May<MovePatient>().May<NotePatient>().May<Read<Patient>>()');
        const note = files.get('Patients/NotePatientRule.Rules.cs')!;
        expect(note).toContain(`        var actor = user.FindFirst("sub")?.Value;
        if (user.Identity?.IsAuthenticated == true && user.IsInRole("doctor") && patient.Doctor == actor)
            context.Succeed(requirement);
        else if (!user.IsInRole("nurse"))
            Deny(context, PatientErrors.NotYours);`);
    });

    it('denies whoever does not hold the condition where no role holds the grant without one', async () => {
        const { files } = await clinic(model.replace('can execute MovePatient, NotePatient', 'can execute MovePatient'));
        expect(files.get('Patients/NotePatientRule.Rules.cs')).toContain('        else\n            Deny(context, PatientErrors.NotYours);');
    });

    it('leaves a restricted view to its own grant, and grants the read without a row that findings and search ask', async () => {
        const read = (await clinic()).files.get('Patients/ReadPatientRule.Rules.cs')!;
        expect(read).toContain('else if (rowHolds && requirement.View is not { Restricted: true })\n            context.Succeed(requirement);');
        expect(read).toContain('public override Task HandleAsync(AuthorizationHandlerContext context)');
        expect(read).toContain('if (context.Resource is null && context.User.Identity?.IsAuthenticated == true && (context.User.IsInRole("doctor")))');
        expect((await clinic()).files.get('Patients/NotePatientRule.Rules.cs')).not.toContain('HandleAsync');
    });

    const own = model.replace('can read Patient where doctor == currentUser', 'can read Patient where doctor == currentUser raises NotYours  can read PatientCard');

    it('grants a restricted view of rows a role reads only where a condition holds in a rule of the view', async () => {
        const { files } = await clinic(own);
        const map = files.get('Clinic.Security.cs')!;
        // in the map alone, a host without the rules would show every patient's card
        expect(map).toContain('roles.Role("doctor").May<AdmitPatient>();');
        expect(map).toContain('services.AddSingleton<IAuthorizationHandler, PatientCardViewRule>();');
        // Tarol-Net counts no success of a Read<Patient> rule on a restricted view, only that of a ViewHandler
        expect(files.get('Patients/ReadPatientRule.Rules.cs')).not.toContain('PatientCard');
        const rule = files.get('Patients/PatientCardViewRule.Rules.cs')!;
        expect(rule).toContain('public sealed class PatientCardViewRule : ViewHandler<PatientCard, Patient>');
        expect(rule).toContain('protected override Task HandleView(AuthorizationHandlerContext context, ChangeRequirement requirement, Patient patient)');
        expect(rule).toContain('if (user.Identity?.IsAuthenticated == true && user.IsInRole("doctor") && patient.Doctor == actor)\n            context.Succeed(requirement);');
    });

    it('asks each role for a condition of its own: a colleague\'s does not open the view', async () => {
        const { files } = await clinic(own.replace('  name: String\n  doctor: User\n', '  name: String\n  doctor: User\n  carer: User?\n')
            + 'role Carer { can read Patient where carer != null and carer == currentUser  can read PatientCard }\nrole Porter { can read Patient where carer != null and carer == currentUser }\n');
        expect(files.get('Patients/PatientCardViewRule.Rules.cs')).toContain(
            '((user.IsInRole("doctor") && patient.Doctor == actor) || (user.IsInRole("carer") && patient.Carer.IsSome && patient.Carer.GetValueOrThrow() == actor)))\n            context.Succeed(requirement);');
    });

    it('has a rule for each photo of such a view, and none for a view that is not restricted', async () => {
        const photo = own.replace('  name: String\n  doctor: User\n', '  name: String\n  doctor: User\n  picture: Photo?\n').replace('shows name', 'shows name, picture');
        const { files } = await clinic(photo);
        expect(files.get('Patients/PatientCardPictureViewRule.Rules.cs')).toContain('public sealed class PatientCardPictureViewRule : ViewHandler<PatientCardPicture, Patient>');
        expect(files.get('Clinic.Security.cs')).toContain('services.AddSingleton<IAuthorizationHandler, PatientCardPictureViewRule>();');
        // the read's own rule grants it
        const open = (await clinic(photo.replace(' restricted', ''))).files;
        expect([...open.keys()].filter(f => f.endsWith('ViewRule.Rules.cs'))).toEqual([]);
        expect(open.get('Clinic.Security.cs')).toContain('roles.Role("doctor").May<AdmitPatient>();');
    });

    it('tells the UI that such a view depends on the row', async () => {
        const { context } = await clinic(own);
        expect(accessOf(context)['PatientCard']).toEqual({ doctor: 'when', nurse: 'always' });
    });

    it('names the registration as a step of the host, only where there is something to register', async () => {
        expect(hostSteps((await clinic()).context)).toEqual([
            'services.AddClinicRules(), or a grant with a where refuses everyone (Doctor)']);
        const open = model.replace(' where doctor == currentUser raises NotYours', '').replace(' where doctor == currentUser', '');
        expect(hostSteps((await clinic(open)).context)).toEqual([]);
    });
});
