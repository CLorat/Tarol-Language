// A `where` on a grant is a row rule the host registers (Add<Context>Rules). The condition must never vanish without it: the
// role map grants nothing for such a grant, the rule itself does, so a host that forgets the call refuses instead of opening.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, hostSteps } from '@tarol/generator-net';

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
        if (user.Identity?.IsAuthenticated == true && user.IsInRole("doctor") && patient.Doctor == actor) context.Succeed(requirement);
        else if (!user.IsInRole("nurse")) Deny(context, PatientErrors.NotYours);`);
    });

    it('denies whoever does not hold the condition where no role holds the grant without one', async () => {
        const { files } = await clinic(model.replace('can execute MovePatient, NotePatient', 'can execute MovePatient'));
        expect(files.get('Patients/NotePatientRule.Rules.cs')).toContain('        else Deny(context, PatientErrors.NotYours);');
    });

    it('leaves a restricted view to its own grant, and grants the read without a row that findings and search ask', async () => {
        const read = (await clinic()).files.get('Patients/ReadPatientRule.Rules.cs')!;
        expect(read).toContain('else if (rowHolds && requirement.View is not { Restricted: true }) context.Succeed(requirement);');
        expect(read).toContain('public override Task HandleAsync(AuthorizationHandlerContext context)');
        expect(read).toContain('if (context.Resource is null && context.User.Identity?.IsAuthenticated == true && (context.User.IsInRole("doctor")))');
        expect((await clinic()).files.get('Patients/NotePatientRule.Rules.cs')).not.toContain('HandleAsync');
    });

    it('grants a view of rows a role reads only where a condition holds in that rule too', async () => {
        const { files } = await clinic(model.replace('can read Patient where doctor == currentUser', 'can read Patient where doctor == currentUser  can read PatientCard'));
        // in the map alone, a host without the rule would show every patient's card
        expect(files.get('Clinic.Security.cs')).toContain('roles.Role("doctor").May<AdmitPatient>();');
        expect(files.get('Patients/ReadPatientRule.Rules.cs')).toContain(
            'else if (requirement.View?.View == typeof(PatientCard) && user.Identity?.IsAuthenticated == true && user.IsInRole("doctor")) context.Succeed(requirement);');
    });

    it('names the registration as a step of the host, only where there is something to register', async () => {
        expect(hostSteps((await clinic()).context)).toEqual([
            'services.AddClinicRules(), or a grant with a where refuses everyone (Doctor)']);
        const open = model.replace(' where doctor == currentUser raises NotYours', '').replace(' where doctor == currentUser', '');
        expect(hostSteps((await clinic(open)).context)).toEqual([]);
    });
});
