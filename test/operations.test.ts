// operation X implemented in code (D-75): an entry that neither changes an aggregate nor reads stored data.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { accessOf, messagesOf } from '@tarol/generator-ui';

const base = `context Lists { tenancy perTenant  routePrefix "/api" }
value Source: Text (length 1..1000)
enum Tone: Plain, Warm
record Draft { source: Source  title: String }
record Contact { name: String  phone: String? pii }
record Card { contacts: List<Contact> }
extern record Request
error AiUnavailable unavailable en "The AI service does not answer."
aggregate Run {
  title: String
  states Open initial
  event Started { title: String -> Open }
  error RunBusy conflict en "Busy."
}
command StartRun creates Run { title: String  emits Started from input }
view RunDetails of Run { shows all }
`;

async function load(body: string, grants = 'can execute Go', extra = '') {
    const r = await loadTexts([{ path: 'l.tarol', text: `${base}${extra}\n${body}\nrole Admin { can execute StartRun  can read Run  ${grants} }` }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), warnings: r.diagnostics.filter(d => d.severity === 'warning').map(d => d.message), model: r.model };
}

async function generated(body: string, name = 'Go') {
    const r = await load(body, `can execute ${name}`);
    expect(r.errors).toEqual([]);
    const out = generateNet(r.model).get('Lists')!;
    return { code: out.files.get(`Operations/${name}.Operation.cs`)!, out, model: r.model };
}

describe('operation … implemented in code (D-75)', () => {
    it('generates the input, the entry as a partial class, the grant, the JSON types and the hole', async () => {
        const { code, out } = await generated(`/// Asks the AI for a draft.
operation DraftList implemented in code {
  route POST "/api/list-draft"
  request: Request
  source: Source?
  returns Draft
  raises AiUnavailable, Run.RunBusy
}`, 'DraftList');
        expect(code).toContain('/// <summary>Asks the AI for a draft.</summary>');
        expect(code).toContain('public sealed partial record DraftList(Request Request, Option<Source> Source) : IValidatable;');
        expect(code).toContain('[Endpoint("POST /api/list-draft", Raises = [ListsErrors.AiUnavailable, RunErrors.RunBusy])]');
        expect(code).toContain('public sealed partial class DraftListOperation : IOperation<DraftList, Draft>');
        expect(code).toContain('public partial Task<Result<Draft>> Run(DraftList input, ChangeContext context, CancellationToken cancellationToken);');
        expect(out.files.get('Lists.Security.cs')).toContain('.May<DraftList>()');
        const json = out.files.get('Lists.Json.cs')!;
        expect(json).toContain('[JsonSerializable(typeof(DraftList))]');
        expect(json).toContain('[JsonSerializable(typeof(Draft))]');
        expect(out.holes).toContainEqual({
            file: 'Operations/DraftList.Operation.cs', why: 'operation DraftList is implemented in code',
            signature: 'DraftListOperation.Run(DraftList input, ChangeContext context, CancellationToken cancellationToken) -> Task<Result<Draft>>'
        });
    });

    it('makes a file from a read aggregate on GET, with a default from the query string', async () => {
        const { code, out } = await generated(`operation Go implemented in code {
  route GET "/api/runs/{run}/pdf"
  trail: Bool = false
  tone: Tone = Warm
  run: Run
  reads Run at input.run
  returns File "application/pdf"
}`);
        // C#: the parameters with a default come last, whatever the model's order
        expect(code).toContain('public sealed partial record Go([Read] Id<Run> Run, bool Trail = false, Tone Tone = Tone.Warm) : IValidatable;');
        expect(code).toContain('[Endpoint("GET /api/runs/{run}/pdf", Produces = "application/pdf")]');
        expect(code).toContain('IOperation<Go, FileAnswer>');
        // a GET has no body and a file is no JSON
        expect(out.files.get('Lists.Json.cs')).not.toContain('typeof(Go)');
        expect(out.files.get('Lists.Json.cs')).not.toContain('FileAnswer');
    });

    it('has a default route below the prefix, and may answer nothing or a list', async () => {
        const silent = await generated('operation RemindAll implemented in code { }', 'RemindAll');
        expect(silent.code).toContain('[Endpoint("POST /api/remind-all")]');
        expect(silent.code).toContain('public partial Task<Result> Run(RemindAll input');
        expect(silent.code).toContain('IOperation<RemindAll>\n');
        const list = await generated('operation Go implemented in code { returns List<Draft> }');
        expect(list.code).toContain('IOperation<Go, IReadOnlyList<Draft>>');
    });

    it('answers unavailable from a command\'s guard too, and is in the access rules and the texts', async () => {
        const r = await load('operation Go implemented in code { tone: Tone en "Tone" }', 'can execute Go, StopRun',
            'command StopRun on Run { guard up: 1 > 2 raises AiUnavailable  emits Started { title <- "x" } }');
        expect(r.errors).toEqual([]);
        expect(generateNet(r.model).get('Lists')!.files.get('Runs/Run.Aggregate.cs')).toContain('Error.Unavailable(ListsErrors.AiUnavailable)');
        const c = r.model.contexts[0]!;
        expect(accessOf(c)['Go']).toEqual({ admin: 'always' });
        expect(messagesOf(c).get('en')).toMatchObject({ 'Lists.AiUnavailable': 'The AI service does not answer.', 'field.Go.tone': 'Tone' });
    });

    it('leaves operation, returns, unavailable and File usable as names', async () => {
        const r = await load('record File { operation: String  returns: Int  unavailable: Bool }\noperation Go implemented in code { returns: Int  returns File }');
        expect(r.errors).toEqual([]);
        expect(generateNet(r.model).get('Lists')!.files.get('Operations/Go.Operation.cs')).toContain('IOperation<Go, File>');
    });

    const refused: [string, string, RegExp, string?][] = [
        ['no grant', 'operation Go implemented in code { }', /Go: no role may run it: grant it \(can execute Go\)/, ''],
        ['a grant to read it', 'operation Go implemented in code { }', /Go is an operation: a role executes it/, 'can execute Go  can read Go'],
        ['a grant with where', 'operation Go implemented in code { }', /Go is an operation, which acts on no aggregate/, 'can execute Go where title == "x"'],
        ['no hand-written code', 'operation Go { }', /say operation Go implemented in code/],
        ['emits', 'operation Go implemented in code { emits Started { title <- "x" } }', /emits belongs to a command/],
        ['transitions', 'operation Go implemented in code { transitions Open -> Open }', /transitions belongs to a command/],
        ['guard', 'operation Go implemented in code { guard g: 1 < 2 raises AiUnavailable }', /guard belongs to a command/],
        ['personal data nothing read', 'operation Go implemented in code { returns Card }', /returns Contact\.phone, which is personal data/],
        ['an optional answer', 'operation Go implemented in code { returns Draft? }', /an answer is there or refused/],
        ['a content type on a record', 'operation Go implemented in code { returns Draft "text/csv" }', /only File has a content type/],
        ['a wrong content type', 'operation Go implemented in code { returns File "pdf" }', /a content type is type\/subtype/],
        ['two answers', 'operation Go implemented in code { returns Int returns Draft }', /says returns twice/],
        ['a list in the query string', 'operation Go implemented in code { route GET "/api/go" tones: List<Tone> }', /a GET's query string can't hold/],
        ['a route value without input', 'operation Go implemented in code { route GET "/api/go/{run}" }', /the route's \{run\} is no input/],
        ['a default of another type', 'operation Go implemented in code { tone: Tone = Loud }', /Go\.tone: Tone can't have this default/],
        ['a default of a value', 'operation Go implemented in code { source: Source = "x" }', /Go\.source: Source can't have this default/],
        ['reads without its input', 'operation Go implemented in code { reads Run }', /say at which input \(reads Run at input\.run\)/],
        ['reads at another type', 'operation Go implemented in code { run: String reads Run at input.run }', /which is String/],
        ['an unknown error', 'operation Go implemented in code { raises Nope }', /unknown error Nope|Could not resolve reference to ErrorDecl named 'Nope'/],
        ['a photo', 'operation Go implemented in code { photo: Photo }', /not of the operation Go/],
        ['a view\'s route', 'operation Go implemented in code { route GET "/api/runs/{id}" id: Run }', /have one route \(GET \/api\/runs\/\{/],
        ['the name of a command', 'operation StartRun implemented in code { route POST "/api/x" }', /StartRun is declared twice/, '']
    ];
    it.each(refused)('refuses %s', async (_, body, message, grants) => {
        expect((await load(body, grants)).errors.join('\n')).toMatch(message);
    });

    it('returns personal data of an aggregate it reads', async () => {
        const r = await load('operation Go implemented in code { run: Run  reads Run at input.run  returns Card }');
        expect(r.errors).toEqual([]);
    });

    it('two contexts with one route are warned about: each may have a host of its own', async () => {
        const other = (n: string) => `context ${n}\noperation Ping${n} implemented in code { route GET "/api/ping" }\nrole R${n} { can execute Ping${n} }`;
        const r = await loadTexts([{ path: 'a.tarol', text: other('Ab') }, { path: 'b.tarol', text: other('Cd') }]);
        expect(r.diagnostics.map(d => [d.severity, d.message])).toEqual([['warning', expect.stringMatching(/Cd\.PingCd and Ab\.PingAb have one route \(GET \/api\/ping\)/)]]);
    });

    it('two commands on one route are refused too', async () => {
        const r = await load('operation Go implemented in code { }', 'can execute Go, StopRun',
            'command StopRun on Run { route POST "/api/runs"  emits Started { title <- "x" } }');
        expect(r.errors.join('\n')).toMatch(/StopRun and StartRun have one route/);
    });
});
