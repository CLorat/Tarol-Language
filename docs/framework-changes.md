# What the frameworks need

Found by generating against Tarol-Net and Tarol-Svelte and running the result (the rentals example), or noted in the review.

- **A gap the generator works around** is listed here with its workaround, and the workaround goes when the framework changes.
- **Status:** **done** (with the commit), **open**, or **planned** (needed by a language feature on the roadmap).

## Tarol-Net

| # | Change | Why | Status |
|---|---|---|---|
| N-14 | `Tenant.Required` listed for per-tenant entries; no `NotFound` for a load-or-start change | Tatalu's generated `AttendanceSettings`: the lists said the opposite of what the pipeline answers | **done**: Tarol-Net `a2926fb` (#144, merged) |
| N-15 | A load-or-start change starts its target with the change's own data (`IStartable.Start(id, context)` gets no input) | Tatalu's `AttendanceMonth` is started from the child and the day | not needed: the generator writes `ILoads<T>` / `ILoads<T, TData>` for key targets, which Tarol-Net has |
| N-17 | A rule across an input record's members: the record's own `static void Validate(T value, ref ValidationErrors errors)`, run after its members' rules | the language's record `check` lines; Tatalu's `HandoverInput.Check` is called by hand from the behaviour | **done**: Tarol-Net `af09de1` (#144, merged) |
| N-18 | Upcasters registered by the generated module (`[Upcasts<TAggregate>]`) | a host of modules had no place for `codec.Upcast<T>`; the language's versioned events generate upcasters | **done**: Tarol-Net `24cd42d` (#144, merged) |
| N-16 | Row rules over a relation: a rule with an injected service (who is assigned to which child), applied to lists as an `IListScope` from the same predicate | Tatalu's `IChildAccess` rules and list policies (pilot evaluation item 5) | open |
| N-1 | A value object that only a view shows gets its OpenAPI schema (type and rules), not `{}` | `Euro` in a generated view; `tarol-codegen` refused `{}` | **done**: Tarol-Net `d2090c7` (CLorat/Tarol-Net#144, merged Nov 30), with a test that fails without it |
| N-2 | `x-tarol-errors` lists every code a change can answer: the lifecycle's `<Enum>.NotAllowed` (from `RequireTransitionTo`) and the codes its row rules `Deny` with | `ReturnBike`'s list lacked `RentalState.NotAllowed` and `Rental.NotYourRental`; in Tatalu it surfaced 13 more codes, 2 without a text in the catalogue | **done**: Tarol-Net `3c459ce` (CLorat/Tarol-Net#144, merged Nov 30) |
| N-3 | `Nullable<V>` of a value object shares the schema of `V` (`oneOf [null, $ref V]`), instead of failing "schema name … belongs to two types" | a view of personal data (`Description?`) failed the whole document. The generator's workaround (`Option<T>` in views, D-7) can go once released | **done**: Tarol-Net `9d06314` (#144, merged) |
| N-4 | Declared domain errors with their kind, e.g. a catalogue type the endpoint generator reads instead of scanning source two calls deep | review N1. The generator writes `<Owner>Errors` constants; Tarol-Net finds constant codes today, so this is N-2's general form | open |
| N-5 | Declarative row rules: a grant with a condition as a lambda (`May<C>(where: static (c, a, user) => …)`) | review N3. The generator writes one `ChangeHandler` class plus DI per conditioned grant (30 lines for one condition) | open |
| N-6 | Read rights per view and list are here (`MayRead<A, V>`, `Restricted`); row rules on lists, or a generated `IListScope` from a condition | D-9 restricts lists instead. A list of "my rows" by a relation (a VTP's children today) needs an `IListScope` | open |
| N-7 | Unique constraints declared on the aggregate (`[Unique(…)]` → lookups) | review N5; the language's `unique … raises` (D-33) | **done**: Tarol-Net 0.1.0-preview.13 (#154) |
| N-8 | Fan-out in reactions: one event → changes for each row of a query | review N6; Core's `issue … for each row of` | planned |
| N-9 | Sagas as a library construct (steps, deadlines, compensation) | review N7; Core's `saga` | planned |
| N-10 | Notifications / Web Push (TN-66) | review N9; Core's `notification` | planned |
| N-11 | Money (decimal + currency) | review N8; the language uses `value Euro: Decimal (min 0, scale 2)` meanwhile | open |
| N-12 | A generated `[JsonSerializable]` list | Roslyn can't feed System.Text.Json's generator (TN-39). The Tarol generator writes `<Context>.Json.cs`: no Tarol-Net change needed | done (by generation) |
| N-19 | A list endpoint binds a set filter from the request: an `IQuery<TRow>` member of an array column's type (`string[]? Tags`, `?tags=a&tags=b`) becomes a `SetFilter` | the language's `filter` on a list column (D-29; Tarol-Atlas's "uses .NET 6"). The language refused `filter` on an array column until then | **done**: Tarol-Net 0.1.0-preview.13 (#156); the language writes `T[]?` members |
| N-13 | The module as the one entry point (`GeneratedModule.Module`, `MapModules`) | the example's host is 20 lines through it; no change needed | done (exists) |
| N-20 | `ValueObjectJson` / TVAL009: say (or check) that a same-assembly context needs `GenerationMode = Metadata` | `ValueObjectJson.Options(context)` is documented as the fix, but the context's serialization fast path bypasses the resolver on write, so events are written as `{"value":…}` and fail to read (D-31). The generator sets the mode; a hand-written context now warns (TVAL011) | **done**: Tarol-Net 0.1.0-preview.13 (#152) |
| N-21 | `[Read]` on an optional reference (`Option<Id<X>>`): an absent id reads nothing, a present one is loaded (422 `X.NotFound` when missing, unless `Optional`) | Tarol-Atlas's catalogue: a link's account, an account's system, a system's vendor are optional references, and nothing checks they exist; `reads X at input.x optional` turned the input into a required `Id<X>` and moved it first. before, `tarol check` refused it | **done** in Tarol-Net 0.1.0-preview.14 (`[Read] Option<Id<X>>`); generated for a read at an optional input |
| N-22 | Findings read at query time: `FindingRule<TRow, TAggregate>` (filters plus ranges on `FindingClock.Today`/`Now`, strict `Below`/`Above` bounds), `FindingRegistry`/`AddFindings`, `IFindingScope<T>`, `MapTarolFindings` (`GET /findings`, typed in OpenAPI), `FindingAccess.All` and `ProjectionTest.Findings` for generated tests; mapping resolves the rules, not the read stores | the language's `finding` (D-39, FD-1): each finding is a generated row plus a rule; Tarol-Atlas computed 23 findings in the browser over every list | **done** in Tarol-Net 0.1.0-preview.15 (CLorat/Tarol-Net#162) (`docs/architecture/queries.md` §11) |
| N-23 | Rollup columns: a row that counts or tests the rows of another aggregate that refer to it (`any(Links where target == c)`) | the language's reverse questions in a finding; `tarol check` refuses them until then and a finding that needs one is `implemented in code` | **done** in Tarol-Net (#162, `[Count]`, `[Collect]`); the language doesn't generate them yet, so reverse questions stay refused |
| N-24 | One finding code over several aggregates: a `FindingRegistry` that takes two rules of one code when their aggregates differ (Tarol-Atlas's `vendor-former` is about components and systems) | `AddFindings` refuses a code added twice (`InvalidOperationException`), so the language keeps codes unique across the model and the second one is `implemented in code` or gets a code of its own | not filed in Tarol-Net yet |

## Tarol-Svelte

| # | Change | Why | Status |
|---|---|---|---|
| S-1 | `tarol-codegen` reads the UI manifest (`tarol-ui.json`) beside OpenAPI and fails when a screen names an operation the document lacks | the example's test does this check today; it belongs where the client is generated | open |
| S-2 | Access in OpenAPI (`x-tarol-access`, from Tarol-Net's role map) → a generated `can.<op>(session)` | `access.ts` comes from the model now; it should come from the backend, which is the truth. Needs a Tarol-Net change too | open |
| S-3 | `AutoForm` / `AutoTable`: a form built from a change's input schema, rules and labels; a table from a row schema and its sorts; every part replaceable | the generated screens should start from defaults, not empty files; Tatalu wrote 70 screens with raw inputs | open |
| S-5 | An array query value goes out as repeated keys (`?noteTexts=a&noteTexts=b`), and `QueryValue` takes arrays | Tarol-Net binds a set filter (N-19) and several audit targets from repeated keys; the client's `URLSearchParams.set(k, String(v))` sends `a,b` as one value, and the generated `string[]?` query member is no `QueryValue` | open |
| S-4 | The model's texts (`messages.ts`) merged with the app's catalogue, with the coverage test over both | the generator writes the texts; the catalogue test exists in Tatalu | open (usable now with `defineMessages`) |
| S-5 | Scaffolded screens: generated once from the manifest (a list screen, a details screen, a form per action), then the app's | L-6 | planned |
