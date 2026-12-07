// D-48: a contract command is a request one context sends another, owned by the receiver and run as one of its internal
// changes: in process through a port, or as a message the sender publishes when its event commits.
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateContracts, generateNet } from '@tarol/generator-net';

const stations = `context Stations { tenancy perTenant  namespace "Bikes.Stations" }
aggregate Dock {
  code: Workshop.Code
  states Free initial
  event Opened { code: Workshop.Code  -> Free }
  event RepairAsked { at: DateTime  note: String? }
}
command OpenDock creates Dock { code: Workshop.Code  emits Opened from input }
command AskRepair on Dock { emits RepairAsked { at <- now  note <- null } }
/// The dock asks the workshop to repair it.
send Workshop.Repair from Dock.RepairAsked { dock <- event.stream  code }
role Staff { can execute OpenDock, AskRepair  can read Dock }
`;
const workshop = `context Workshop { tenancy perTenant  namespace "Bikes.Workshop" }
value Code: String (length 1..20)
aggregate Job {
  dock: Stations.Dock
  code: Code
  urgent: Bool?
  states Waiting initial, Done
  event Asked { dock: Stations.Dock  code: Code  urgent: Bool?  -> Waiting }
  event Escalated { }
}
command StartJob creates Job internal { dock: Stations.Dock  code: Code  urgent: Bool?  emits Asked from input }
command EscalateJob on Job internal { emits Escalated }
/// A dock needs a repair.
contract command Repair v1 -> StartJob
contract command Escalate v1 -> EscalateJob
role Mechanic { can read Job }
`;

async function load(s = stations, w = workshop) {
    const r = await loadTexts([{ path: 'stations.tarol', text: s }, { path: 'workshop.tarol', text: w }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('contract commands', () => {
    it('checks', async () => expect((await load()).errors).toEqual([]));

    it('writes the command and its port into the Contracts project: the change\'s target id and inputs', async () => {
        const files = generateContracts((await load()).model)!.files;
        expect(files.get('Workshop/RepairV1.Command.cs')).toContain('public sealed record RepairV1(Id<global::Bikes.Contracts.Stations.Dock> Dock, Code Code, bool? Urgent);');
        expect(files.get('Workshop/RepairV1.Command.cs')).toContain('ValueTask<global::Tarol.Results.Result> Send(RepairV1 command, Guid tenant, string? key, CancellationToken cancellationToken);');
        // a change of one aggregate takes its id, named after it: the Contracts project's marker
        expect(files.get('Workshop/EscalateV1.Command.cs')).toContain('public sealed record EscalateV1(Id<Job> Job);');
        expect(files.get('Workshop/Workshop.Markers.cs')).toContain('public sealed class Job;');
        expect(files.get('Workshop/Code.Value.cs')).toContain('public readonly partial record struct Code(');
    });

    it('runs it in the receiver: a [Consumes] factory per sending context, and an adapter as a system actor', async () => {
        const out = generateNet((await load()).model).get('Workshop')!;
        const repair = out.files.get('Contracts/RepairV1.Command.cs')!;
        expect(repair).toContain('[Consumes("stations.workshop.repair", 1, Name = "Workshop-StartJob")]');
        expect(repair).toContain('public static StartJob From(global::Bikes.Contracts.Workshop.RepairV1 command) => new(command.Dock, command.Code, command.Urgent);');
        expect(repair).toContain('public sealed class RepairV1Adapter(ChangePipeline pipeline, TimeProvider clock) : global::Bikes.Contracts.Workshop.IRepairV1Port');
        expect(repair).toContain('global::Tarol.Kernel.Actor.System("Workshop")');
        expect(repair).toContain('new ChangeOptions(Key: new IdempotencyKey(scope, "workshop.repair", key))');
        // nobody sends Escalate as a message: no consumer; the marker id becomes the context's own
        const escalate = out.files.get('Contracts/EscalateV1.Command.cs')!;
        expect(escalate).not.toContain('[Consumes(');
        expect(escalate).toContain('public static EscalateJob From(global::Bikes.Contracts.Workshop.EscalateV1 command) => new(command.Job.UnsafeAs<Job>());');
        expect(out.files.get('Contracts/Workshop.Contracts.cs')).toContain('services.AddSingleton<global::Bikes.Contracts.Workshop.IEscalateV1Port, EscalateV1Adapter>();');
    });

    it('sends it from the sender when its event commits, under the sender\'s prefix, an optional field not given as none', async () => {
        const out = generateNet((await load()).model).get('Stations')!;
        const send = out.files.get('Contracts/SendRepairV1.Publication.cs')!;
        expect(send).toContain('[Publishes<Dock.RepairAsked>("stations.workshop.repair", 1)]');
        expect(send).toContain('public static global::Bikes.Contracts.Workshop.RepairV1 SendRepairV1(Dock.RepairAsked e, Dock state) => '
            + 'new(state.Id.UnsafeAs<global::Bikes.Contracts.Stations.Dock>(), state.Code, default);');
    });

    it('records each version\'s fields in the lock, and refuses a change to a released one', async () => {
        const lock = lockOf((await load()).model);
        expect(lock.contracts?.['workshop.repair@1']?.fields.map(f => f.name)).toEqual(['dock', 'code', 'urgent']);
        const changed = lockOf((await load(stations, workshop.replace('urgent: Bool?  emits Asked from input', 'emits Asked { dock <- input.dock  code <- input.code  urgent <- null }'))).model);
        expect(compareLock(lock, changed)).toEqual([expect.stringContaining('contract workshop.repair v1 changed (urgent removed)')]);
    });
});

describe('the checks of contract commands', () => {
    const declared = (line: string) => load(stations.replace(/\/\/\/ The dock asks[^\n]*\nsend [^\n]*\n/, ''), workshop.replace('contract command Escalate v1 -> EscalateJob', line));

    it('refuses a change that isn\'t the receiver\'s, isn\'t internal, or does more than take an id and inputs', async () => {
        expect((await declared('contract command A v1 -> Nothing')).errors).toEqual([expect.stringContaining('Workshop has no command Nothing')]);
        expect((await declared('contract command A v1 -> Stations.OpenDock')).errors).toEqual([expect.stringContaining('Workshop has no command Stations.OpenDock')]);
        const person = workshop.replace('command EscalateJob on Job internal', 'command EscalateJob on Job').replace('can read Job', 'can read Job  can execute EscalateJob');
        expect((await load(stations, person)).errors).toEqual([expect.stringContaining('a contract command runs as a system actor, as a reaction does; make EscalateJob internal')]);
        const keyed = workshop.replace('command EscalateJob on Job internal', 'command EscalateJob on Job key (input.dock, input.code) internal { dock: Stations.Dock  code: Code').replace('{ emits Escalated }', ' emits Escalated }')
            .replace('  states Waiting initial, Done', '  key dock, code\n  states Waiting initial, Done');
        expect((await load(stations, keyed)).errors).toEqual([expect.stringContaining('EscalateJob finds its aggregate by key; a contract command maps to a change of an id and inputs for now')]);
        const pii = workshop.replace('command EscalateJob on Job internal { emits Escalated }', 'command EscalateJob on Job internal { caller: String? pii  emits Escalated }');
        expect((await load(stations, pii)).errors).toEqual([expect.stringContaining('caller is personal data; a contract carries no personal data')]);
        expect((await declared('contract command Repair v1 -> EscalateJob')).errors).toEqual([expect.stringContaining('Workshop: contract Repair v1 is declared twice')]);
    });

    it('refuses a send to no other context\'s command, with fields it doesn\'t take, of the wrong type, or without a required one', async () => {
        const sending = (line: string) => load(stations.replace('send Workshop.Repair from Dock.RepairAsked { dock <- event.stream  code }', line));
        expect((await sending('send Workshop.Nothing from Dock.RepairAsked { code }')).errors).toEqual([expect.stringContaining('Workshop has no contract command Nothing')]);
        expect((await sending('send Stations.Repair from Dock.RepairAsked { code }')).errors).toEqual([expect.stringContaining('send names another context\'s contract command')]);
        expect((await sending('send Workshop.Repair from Dock.Gone { code }')).errors).toEqual([expect.stringContaining('a contract is mapped from an event of an aggregate of Stations')]);
        expect((await sending('send Workshop.Repair from Dock.RepairAsked { dock <- event.stream  code  colour <- code }')).errors)
            .toEqual([expect.stringContaining('Workshop.Repair v1 has no field colour (dock, code, urgent)')]);
        expect((await sending('send Workshop.Repair from Dock.RepairAsked { dock <- event.stream  code  urgent <- code }')).errors)
            .toEqual([expect.stringContaining('but Workshop.Repair takes a Bool?')]);
        expect((await sending('send Workshop.Repair from Dock.RepairAsked { code }')).errors).toEqual([expect.stringContaining('fill dock (Workshop.Repair v1 requires it)')]);
    });
});
