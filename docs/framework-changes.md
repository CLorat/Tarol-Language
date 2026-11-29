# What the frameworks need

Found by generating against Tarol-Net and Tarol-Svelte and running the result (the rentals example), or noted in the review.

- **A gap the generator works around** is listed here with its workaround, and the workaround goes when the framework changes.
- **Status:** **done** (with the commit), **open**, or **planned** (needed by a language feature on the roadmap).

## Tarol-Net

| # | Change | Why | Status |
|---|---|---|---|
| N-1 | A value object that only a view shows gets its OpenAPI schema (type and rules), not `{}` | `Euro` in a generated view; `tarol-codegen` refused `{}` | **done**: CLorat/Tarol-Net `d2090c7` (branch `claude/tarol-language-framework-review-qr3g37`), with a test that fails without it |
| N-2 | `x-tarol-errors` lists every code a change can answer: the lifecycle's `<Enum>.NotAllowed` (from `RequireTransitionTo`) and the codes its row rules `Deny` with. A `[Raises("…")]` attribute on a change, or reading `RequireTransitionTo` and the `ChangeHandler`s, would do | `ReturnBike`'s list lacks `RentalState.NotAllowed` and `Rental.NotYourRental`, so the client's `ReturnBikeCode` union is incomplete and the catalogue test can't see those codes. The generator knows them all | open |
| N-3 | `Nullable<V>` of a value object shares the schema of `V` (in place, as `Option<V>`), instead of failing "schema name … belongs to two types" | a view of personal data (`Description?`) failed the whole document. Workaround: views use `Option<T>` (D-7) | open |
| N-4 | Declared domain errors with their kind, e.g. a catalogue type the endpoint generator reads instead of scanning source two calls deep | review N1. The generator writes `<Owner>Errors` constants; Tarol-Net finds constant codes today, so this is N-2's general form | open |
| N-5 | Declarative row rules: a grant with a condition as a lambda (`May<C>(where: static (c, a, user) => …)`) | review N3. The generator writes one `ChangeHandler` class plus DI per conditioned grant (30 lines for one condition) | open |
| N-6 | Read rights per view and list are here (`MayRead<A, V>`, `Restricted`); row rules on lists, or a generated `IListScope` from a condition | D-9 restricts lists instead. A list of "my rows" by a relation (a VTP's children today) needs an `IListScope` | open |
| N-7 | Unique constraints declared on the aggregate (`[Unique(…)]` → lookups) | review N5; the language's `unique … raises` (planned) | planned |
| N-8 | Fan-out in reactions: one event → changes for each row of a query | review N6; Core's `issue … for each row of` | planned |
| N-9 | Sagas as a library construct (steps, deadlines, compensation) | review N7; Core's `saga` | planned |
| N-10 | Notifications / Web Push (TN-66) | review N9; Core's `notification` | planned |
| N-11 | Money (decimal + currency) | review N8; the language uses `value Euro: Decimal (min 0, scale 2)` meanwhile | open |
| N-12 | A generated `[JsonSerializable]` list | Roslyn can't feed System.Text.Json's generator (TN-39). The Tarol generator writes `<Context>.Json.cs`: no Tarol-Net change needed | done (by generation) |
| N-13 | The module as the one entry point (`GeneratedModule.Module`, `MapModules`) | the example's host is 20 lines through it; no change needed | done (exists) |

## Tarol-Svelte

| # | Change | Why | Status |
|---|---|---|---|
| S-1 | `tarol-codegen` reads the UI manifest (`tarol-ui.json`) beside OpenAPI and fails when a screen names an operation the document lacks | the example's test does this check today; it belongs where the client is generated | open |
| S-2 | Access in OpenAPI (`x-tarol-access`, from Tarol-Net's role map) → a generated `can.<op>(session)` | `access.ts` comes from the model now; it should come from the backend, which is the truth. Needs a Tarol-Net change too | open |
| S-3 | `AutoForm` / `AutoTable`: a form built from a change's input schema, rules and labels; a table from a row schema and its sorts; every part replaceable | the generated screens should start from defaults, not empty files; Tatalu wrote 70 screens with raw inputs | open |
| S-4 | The model's texts (`messages.ts`) merged with the app's catalogue, with the coverage test over both | the generator writes the texts; the catalogue test exists in Tatalu | open (usable now with `defineMessages`) |
| S-5 | Scaffolded screens: generated once from the manifest (a list screen, a details screen, a form per action), then the app's | L-6 | planned |
