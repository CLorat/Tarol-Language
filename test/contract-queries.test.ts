// D-47: a contract query is a question one context asks another, answered from one of its lists through a port in the
// Contracts project. Only a view asks; a reaction never does (D-46). Found by ThermoSphere's temperature report (gap 64).
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateContracts, generateNet } from '@tarol/generator-net';

const flows = `context Flows { tenancy perTenant  namespace "Plant.Flows" }
aggregate Flow {
  reference: String
  states Running initial
  event Started { reference: String  -> Running }
}
command StartFlow creates Flow { reference: String  emits Started from input }
view FlowDetails of Flow {
  shows reference
  asks Quality.FlowEvents(id) as events
}
role Planner { can execute StartFlow  can read Flow }
`;
const quality = `context Quality { tenancy perTenant  namespace "Plant.Quality" }
enum Severity: Minor, Major
value Note: String (length 1..200)
aggregate Excursion {
  flow: Flows.Flow
  severity: Severity
  note: Note
  peak: Decimal?
  reason: Reason?
  reporter: String? pii
  states Open initial, Closed
  event Opened { flow: Flows.Flow  severity: Severity  note: Note  peak: Decimal?  -> Open }
  event Closed { reason: Reason  -> Closed }
}
aggregate Reason {
  name: String
  states Active initial
  event Defined { name: String  -> Active }
}
command OpenExcursion creates Excursion { flow: Flows.Flow  severity: Severity  note: Note  peak: Decimal?  emits Opened from input }
command DefineReason creates Reason { name: String  emits Defined from input }
list Excursions of Excursion {
  columns severity sort default, flow, note, peak, reason, reporter, state
  filter flow, severity, state
}
list Reasons of Reason { columns name sort default }
/// The excursions of one flow.
contract query FlowEvents v1 (flow) from Excursions { severity  note  peak  reason  state }
role Inspector { can execute OpenExcursion, DefineReason  can read Excursion, Reason }
`;

async function load(f = flows, q = quality) {
    const r = await loadTexts([{ path: 'flows.tarol', text: f }, { path: 'quality.tarol', text: q }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('contract queries', () => {
    it('checks', async () => expect((await load()).errors).toEqual([]));

    it('writes the query, its row and its port into the Contracts project, values as the row stores them', async () => {
        const files = generateContracts((await load()).model)!.files;
        const query = files.get('Quality/FlowEventsV1.Query.cs')!;
        expect(query).toContain('public sealed record FlowEventsV1(Id<global::Plant.Contracts.Flows.Flow> Flow);');
        // an enum is shared, a value object travels as its base value, an id as the marker, the state as its name
        expect(query).toContain('public sealed record FlowEventsV1Row(Guid Id, Severity Severity, string Note, decimal? Peak, Id<Reason>? Reason, string State);');
        expect(query).toContain('ValueTask<IReadOnlyList<FlowEventsV1Row>> Ask(FlowEventsV1 query, Guid tenant, CancellationToken cancellationToken);');
        expect(files.get('Quality/Quality.Values.cs')).toContain('public enum Severity');
        expect(files.get('Quality/Quality.Markers.cs')).toContain('public sealed class Reason;');
    });

    it('answers it in the owner from the list\'s store, every page, and registers the adapter', async () => {
        const out = generateNet((await load()).model).get('Quality')!;
        const adapter = out.files.get('Contracts/FlowEventsV1.Adapter.cs')!;
        expect(adapter).toContain('public sealed class FlowEventsV1Adapter(IReadModels readModels) : global::Plant.Contracts.Quality.IFlowEventsV1Port');
        expect(adapter).toContain('var request = new ListQuery(tenant) { Filters = [new("Flow", query.Flow.Value)], Limit = ListQuery.MaxLimit };');
        expect(adapter).toContain('new global::Plant.Contracts.Quality.FlowEventsV1Row(r.Id, r.Severity, r.Note, r.Peak, '
            + 'r.Reason.HasValue ? (Id<global::Plant.Contracts.Quality.Reason>)r.Reason.Value : default(Id<global::Plant.Contracts.Quality.Reason>?), r.State.ToString())');
        expect(adapter).toContain('request = request with { After = page.Next };');
        expect(out.files.get('Contracts/Quality.Contracts.cs')).toContain(
            'services.AddSingleton<global::Plant.Contracts.Quality.IFlowEventsV1Port, FlowEventsV1Adapter>();');
        expect(generateNet((await load()).model).get('Flows')!.files.has('Contracts/Flows.Contracts.cs')).toBe(false);
    });

    it('asks it in the view of the other context, with the view\'s tenant, through the port', async () => {
        const view = generateNet((await load()).model).get('Flows')!.files.get('Flows/FlowDetails.View.cs')!;
        expect(view).toContain('IReadOnlyList<global::Plant.Contracts.Quality.FlowEventsV1Row> Events) : IView<Flow, FlowDetails>');
        expect(view).toContain('public static async ValueTask<FlowDetails> From(Flow flow, ViewContext context, CancellationToken cancellationToken)');
        expect(view).toContain('var events = await services.GetRequiredService<global::Plant.Contracts.Quality.IFlowEventsV1Port>()'
            + '.Ask(new(flow.Id.UnsafeAs<global::Plant.Contracts.Flows.Flow>()), tenant, cancellationToken);');
        expect(view).toContain('return new(flow.Id.Value, flow.Reference, events);');
        expect(view).not.toContain('public static FlowDetails From(Flow flow)');
    });

    it('records each version in the lock, and refuses a change to a released one', async () => {
        const lock = lockOf((await load()).model);
        expect(lock.queries?.['Quality.FlowEvents@1']?.columns.map(c => c.name)).toEqual(['severity', 'note', 'peak', 'reason', 'state']);
        const changed = lockOf((await load(flows, quality.replace('{ severity  note  peak  reason  state }', '{ severity  note }'))).model);
        expect(compareLock(lock, changed)).toEqual([expect.stringContaining('contract query Quality.FlowEvents v1 changed (peak removed, reason removed, state removed)')]);
        const gone = lockOf((await load(flows.replace('  asks Quality.FlowEvents(id) as events\n', ''), quality.replace(/\/\/\/ The excursions[^\n]*\ncontract query[^\n]*\n/, ''))).model);
        expect(compareLock(lock, gone)).toEqual([expect.stringContaining('contract query Quality.FlowEvents v1 is released and gone')]);
    });
});

describe('the checks of contract queries', () => {
    const query = (text: string) => load(flows.replace('  asks Quality.FlowEvents(id) as events\n', ''),
        quality.replace('contract query FlowEvents v1 (flow) from Excursions { severity  note  peak  reason  state }', text));

    it('refuses a parameter that is no filter, the state, a column that isn\'t one, personal data, a list and an unknown list', async () => {
        expect((await query('contract query A v1 (note) from Excursions { severity }')).errors).toEqual([expect.stringContaining('note is no filter of Excursions; a parameter is one of its filters (flow, severity, state)')]);
        expect((await query('contract query A v1 (state) from Excursions { severity }')).errors).toEqual([expect.stringContaining('the state is no parameter of a contract query for now')]);
        expect((await query('contract query A v1 (flow) from Excursions { size }')).errors).toEqual([expect.stringContaining('size is no column of Excursions')]);
        expect((await query('contract query A v1 (flow) from Excursions { reporter }')).errors).toEqual([expect.stringContaining('the column reporter is personal data; a contract carries no personal data')]);
        expect((await query('contract query A v1 (flow) from Nowhere { severity }')).errors).toEqual([expect.stringContaining('Quality has no list Nowhere')]);
        expect((await query('contract query A v0 (flow) from Excursions { severity }')).errors).toEqual([expect.stringContaining('a contract\'s version is v1, v2, … (not v0)')]);
        expect((await query('contract query A v1 (flow) from Excursions { }')).errors).toEqual([expect.stringContaining('name the columns the asker reads')]);
        const listed = quality.replace('  reporter: String? pii\n', '  reporter: String? pii\n  tags: List<String>\n')
            .replace('{ Opened { flow: Flows.Flow', '{ Opened { tags: List<String>  flow: Flows.Flow').replace('columns severity sort default,', 'columns tags, severity sort default,');
        expect((await load(flows.replace('  asks Quality.FlowEvents(id) as events\n', ''), listed.replace('{ severity  note  peak  reason  state }', '{ tags }'))).errors)
            .toEqual([expect.stringContaining('the column tags is a list; a contract query carries single values for now')]);
    });

    it('refuses a view that asks no other context\'s query, with the wrong arguments or a member it already has', async () => {
        const ask = (line: string) => load(flows.replace('  asks Quality.FlowEvents(id) as events', line));
        expect((await ask('  asks Quality.Nothing(id) as events')).errors).toEqual([expect.stringContaining('Quality has no contract query Nothing')]);
        expect((await ask('  asks Nowhere.FlowEvents(id) as events')).errors).toEqual([expect.stringContaining('there is no context Nowhere')]);
        expect((await ask('  asks Quality.FlowEvents(id, id) as events')).errors).toEqual([expect.stringContaining('it takes 1 argument (flow), not 2')]);
        expect((await ask('  asks Quality.FlowEvents(reference) as events')).errors).toEqual([expect.stringContaining('reference is a String, but flow is a Flow')]);
        expect((await ask('  asks Quality.FlowEvents(size) as events')).errors).toEqual([expect.stringContaining('size is no field of Flow')]);
        expect((await ask('  asks Quality.FlowEvents(id) as reference')).errors).toEqual([expect.stringContaining('the view already has a member reference')]);
    });

    it('refuses asking in a reaction (D-46) and in a person\'s command (D-47)', async () => {
        const reacting = quality.replace('/// The excursions of one flow.', `contract event ExcursionOpened v1 from Excursion.Opened { flow }
/// The excursions of one flow.`);
        const command = (members: string) => flows.replace('view FlowDetails', `command NoteExcursion on Flow internal {
  ${members}
  emits Started { reference <- reference }
}
view FlowDetails`);
        expect((await load(command('reactsTo Quality.ExcursionOpened { flow <- event.flow }\n  asks Quality.FlowEvents(id) as events'), reacting)).errors)
            .toEqual([expect.stringContaining('NoteExcursion: a reaction never asks another context (D-46): keep a projection of its contract events in Flows')]);
        expect((await load(command('asks Quality.FlowEvents(id) as events'), reacting)).errors)
            .toEqual([expect.stringContaining('NoteExcursion: only views ask another context for now (D-47)')]);
    });
});
