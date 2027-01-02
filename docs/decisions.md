# Decisions

## The owner's decisions (Nov 29, 2026)

The review [Tarol-Core `docs/working/framework-fit-review.md`](https://github.com/CLorat/Tarol-Core/blob/claude/tarol-language-framework-review-qr3g37/docs/working/framework-fit-review.md)
asked nine questions (its §7). The owner's answer: *"Go with your recommendation."* The owner also said:

- the generator may write code as a person would write it by hand;
- the language is remodelled to fit the frameworks, and the frameworks are extended so that as much as possible is generated;
- the language and its generators live here, in Tarol-Language.

| # | Question | Decision |
|---|---|---|
| L-1 | Paradigm | Generate what the model decides. Hand-write only the holes, which the model names with typed signatures; the model's tests check the holes. |
| L-2 | Generator | A TypeScript CLI that writes committed C# and TypeScript source, not a Roslyn generator that reads `.tarol` files. |
| L-3 | Vocabulary | Keep `command`. Split Core's `query` into `view` and `list` here; `row` and `search` are planned. |
| L-4 | Error codes | Tarol-Net's form `<Aggregate or Context>.<Name>`, derived from the name; an explicit `code` is allowed. |
| L-5 | Harness for .NET | Generated xUnit tests through Tarol-Net's `ChangeTest`. Structural checks are planned as Roslyn analyzers. |
| L-6 | UI | A UI manifest and default components from schemas. Screens a person may edit are scaffolded once, never regenerated. |
| L-7 | Across contexts | Only published events and published queries; a direct load across contexts is a structural error (planned with contracts). |
| L-8 | Event evolution | Every event versioned against the last released model; a breaking change is refused without an upcast (planned before the first production context). |
| L-9 | Repository | Tarol-Language, with generator packages beside the language. |

## Design decisions of version 2

These decisions were taken while building the generator. Each is the most reasonable reading of the decisions above, and each
is open to the owner. Each entry gives its reason.

### Events

- **D-1 An event applies its same-name fields.** An event's fields are assigned to the state fields of the same name, and `-> State` sets the state.
  - Why: this is what a person writes in `On` nine times out of ten, and it keeps `On` free of logic (TPRM014). It replaces Core's `set` lines in commands, which put state changes in the command instead of the event.
  - Checks: the types must match, and so must `pii`.
  - Not yet: a field computed from several event fields in `On`. Today that needs an event field of its own.
- **D-2 The lifecycle's edges are the commands' transitions.** No `[To]` is written by hand, so the commands and the lifecycle can't disagree. A command that allows fewer from-states than the lifecycle gets an explicit check; otherwise `RequireTransitionTo`.

### Files and syntax

- **D-3 Several declarations per file, whitespace not significant.** Core allowed one artifact per file and made line breaks significant, for its edit UI with stable ids. Without that UI, files grouped by aggregate read better, and the grammar is simpler.
  - Ids (`#abc…`) are dropped. They return if the edit UI comes back.

### Commands

- **D-4 `internal` commands.** A command without an HTTP entry is declared `internal`. A reaction or a schedule implies it.
  - `tarol check` reports an entry no role grants, as Tarol-Net's host would at start (VA-3); the example's host found the first one.
- **D-5 Default routes from names.** `POST /<aggregates>[/{id}]/<command>` and `GET /<aggregates>/{id}`, so a model needs no HTTP unless it wants other routes.
  - `route` overrides.
  - Tarol-Net binds route values to members of the same name, so `{rental}` is the `Rental` id member.
- **D-6 Idempotency is the protocol's.** Tarol-Net deduplicates by `Idempotency-Key`, so a command has no request-id field and no `idempotencyKey`, unlike Core.

### Types

- **D-7 Absent values.**

  | Where | Written as |
  |---|---|
  | state, events, inputs, views | `Option<T>` (Tarol-Net's rule) |
  | personal data in state and events | `T?` (TPRM030) |
  | projection rows | `T?` (a nullable scalar is a column) |
  | personal data in views | `Option<T>`: a view isn't stored, and `T?` of a value object clashes with `T` in OpenAPI (framework change N-3) |

- **D-8 Value objects in rows are their base value.** A column must be a scalar to be filtered or sorted, so `BikeCode` is stored as `string` in a row.

### Access

- **D-9 Lists and conditional reads.** Tarol-Net runs row rules on views, not on lists. So when any role reads an aggregate under a `where`, every list of that aggregate is `Restricted`, and only these roles get `MayRead<A, List>()`:
  - roles that read without condition;
  - roles whose condition is exactly the list's `forCaller`.

  This closes a leak that hand-written code could easily open: a role allowed only its own rentals reading every row of a staff list.
- **D-10 A row rule denies unless some grant holds.** One rule per command or read:
  - it denies with the grant's `raises` error, or `Auth.Forbidden`;
  - unless the caller has a role that grants without condition, or a role whose condition holds.

  Tarol-Net's "a grant and no deny" then gives exactly the model's meaning.

### Generated files

- **D-11 Generated files are plain `Name.Role.cs`, with no `<auto-generated>` mark and no `.g.cs` suffix.** Either mark would switch Tarol-Net's analyzers off for that code; they should check generated code as they check hand-written code.
  - `tarol.generated.json` lists what the generator owns, with hashes.
- **D-12 Holes are partial members.** A missing implementation is a compile error (CS8795), not a runtime surprise. `tarol generate` prints each signature.

### UI

- **D-13 UI texts are keyed by code or role.** An error's text is keyed by its code, as tarol-design looks up server codes. Other texts have stable keys (`field.<Owner>.<name>`, `state.<Aggregate>.<State>`, …).
- **D-14 The UI names operations as the client does.** It uses the C# type, which is the OpenAPI operationId, and `requests.<camelCase>`, which tarol-codegen exports. A test checks every name against the generated client.

### Licence

- **D-15** The repository is `UNLICENSED` like Tarol-Core until the owner decides. Tarol-Net and Tarol-Svelte are AGPL-3.0-only with a commercial licence.

### From the Anwesenheit pilot (Nov 29, 2026)

- **D-16 A partial context.** A model can own part of a hand-written project. Adoption then goes one aggregate at a time and needs
  no rewrite. In a partial context, the project keeps its module, usings, JSON options and role map, and the model's grants are
  not checked (`docs/pilots/anwesenheit.md`).
- **D-17 `apply` for a field of another name.** Stored events keep their names forever, while state fields get renamed. `apply`
  keeps D-1's rule for every other field and handles the exception explicitly.
- **D-18 `skip when`.** An idempotent no-op ("the same value again") is a model statement, so the generated behaviour returns
  `Result.Success()` without an event. It is written before the from-state check and the guards.
- **D-19 A load-or-start view answers the started state.** A per-tenant aggregate with an `orStart` command is `IStartable`, so its
  view answers 200 with the defaults before the first change, not 404. This is Tarol-Net's documented behaviour. The first client
  it met (Tatalu) handles both.

### Part of an aggregate (Nov 30, 2026)

- **D-20 `partial aggregate`: the model owns some fields and events of a hand-written root.** Its declarations merge like C#'s
  partial classes, so `tarol import -p` keeps the hand-written part regenerable beside the model's part. The generator writes one
  more part of the class (`<Name>.Model.cs`). Adoption then goes one event at a time inside an aggregate, as D-16 does one
  aggregate at a time inside a context.
- **D-21 Same-name fields apply only to the state the model owns.** An event of the model never writes a hand-written (`extern`)
  field by accident; it does so only through `apply`. Found by the test that first combined both.
- **D-22 An event whose fold needs a hand-written helper stays hand-written.** In Tatalu, `ListObjected` also seals a comment into
  `Notes` through `AttendanceFold.Note`; the model would need a rule over a personal-data list for it, so the event stays in C#.
  The model owns `MonthLocked`, `ListGenerated`, `ListConfirmed` and `ListInvalidated`.

### References between aggregates (Dec 5, 2026)

From Tarol-Atlas's `Link` (an aggregate keyed by two components and a kind), built against Tarol-Net 0.1.0-preview.10.

- **D-23 An enum in a key is its name.** `IdPart` takes no enum; its name rather than its number keeps every derived id when
  the enum's members are reordered. Renaming a member changes the ids, as renaming any key value does.
- **D-24 A reference in a list row is its `Guid`.** Tarol.Queries has no column for `Id<T>`, so the row kept it only in its JSON
  and a filter on it matched nothing; as a `Guid` it is a column, filtered like any other.
- **D-25 A `reads` is passed to the behaviour only when the behaviour reads its fields.** Reading only to check existence is the
  common case (the pipeline answers `X.NotFound`); the behaviour then takes nothing it doesn't use, and two reads of one type
  don't collide.
- **D-26 `then emits E` names an event of the aggregate the command before acts on**, so two aggregates may share an event's
  name; `tarol check` refuses an event or a field that isn't there (it used to pass and `generate` crashed).

### Reserved names (Dec 5, 2026)

From Tarol-Atlas's request 05: its catalogue has a `System` aggregate.

- **D-27 A generated type may not hide a namespace the generated C# names.** `System`, `Tarol` and the first part of the
  context's namespace are refused with a rename to suggest, rather than written as `global::System…`: the generated code stays
  what a person writes, and hand-written code beside it would trip over the same name.

### Guards on a read aggregate (Dec 5, 2026)

From Tarol-Atlas's request 02: `AddComponent` reads the `SoftwareSystem` it belongs to and refuses a retired one.

- **D-28 A guard reads the aggregate its command `reads`**: its fields and its state, through the one read of that type (D-25
  refuses fields of two). The behaviour receives the read only then, as before. A state is named by its aggregate
  (`SoftwareSystem.Retired`) or bare when only one read has it; a bare name the command's own aggregate has stays its own. The
  fields of an `optional` read are refused: it may be missing, and the behaviour would read off nothing.

### List columns (Dec 5, 2026)

From Tarol-Atlas's request 04 ("who is still on .NET 6?": a component lists the framework majors it uses), built against
Tarol-Net 0.1.0-preview.10.

- **D-29 A list column is an array column for a list of values, JSON only for a list of records, and never a sort.** A list of
  values, enums or references is what Tarol.Queries stores as an array column (`T[]` of `Guid`, `string`, `int`, `long` or an int
  enum, TN-6): it is written as the base values (`string[]` for a value object of a string, `Guid[]` for references) and takes
  set filters. A list of records, or of a type Tarol.Queries has no array for (`Decimal`, dates), stays in the row's JSON: it
  is returned and can't be filtered. Neither can be a sort (Tarol.Queries refuses one, TQRY004). The row's `When` replays the
  event's `apply`, `add`, `update` and `remove` on the field, so those may read only the event, not the state the row doesn't
  hold. `tarol.lock.json` records how a list column is stored, so a change the type text hides (a value's base type) needs
  `version n` too. `filter` on an array column waits for Tarol-Net to bind a set filter from the request (N-19): the language
  refuses it rather than generate a filter the endpoint would refuse (TQRY005) or silently drop.

### Derived columns and apply in rows (Dec 5, 2026)

The rest of Tarol-Atlas's request 04, and a gap found doing D-29.

- **D-30 `map`, derived columns, and `apply` on any column.** `map(list, x => value)` makes a list of each element's value
  (`.Select`). A `derived` member may be a list's column: the row gets it as a computed member over its other columns, which
  Tarol.Queries stores and filters like any column (an array column for a list of values), never a sort. A row's `When` now also
  follows `apply` on a scalar column, which it used to skip (a column set by `apply` stayed at its start value). All of these run
  on the row, not the aggregate, so they read only the event and the columns the row holds as the aggregate does (a builtin, an
  enum, a list of records), and never a column the event changed before them; anything else is refused with what to do. The lock
  records a derived column's value, so changing it rebuilds the projection. The language has no string building yet, so
  Atlas's "framework and major" needs a column per framework asked about (`map(frameworks, f => if f.framework == DotNet then
  f.major else 0)`) or a record field that holds the key.

### JSON contexts (Dec 5, 2026)

From Tarol-Atlas's catalogue: its seed failed to load a stored event.

- **D-31 The JSON context is metadata only** (`GenerationMode = JsonSourceGenerationMode.Metadata`). The serialization fast
  path writes a value object of the context's own assembly with the context's metadata (`{"value":"x"}`), past
  `ValueObjectJson`'s resolver; reading goes through the resolver and wants `"x"`, so an event with a value object failed to
  load from the store. A hand-written context of a `partial` model needs the same setting (Tarol-Net change N-20).

### Names two aggregates share (Dec 5, 2026)

From Tarol-Atlas's catalogue: `SystemRetired` on the component (no component in a retired system) made the system's own
guards raise the component's error, because a plain name went to the first declaration found.

- **D-32 A plain name is the referring aggregate's own.** Inside an aggregate, or in a command on it, a name its aggregate
  declares is that one; elsewhere a name two aggregates declare doesn't resolve and the message says to write
  `<Aggregate>.<Name>`. Each aggregate keeps its own error names (`Component.SystemRetired`, `SoftwareSystem.SystemRetired`),
  as Tarol-Net's error codes already do.

### Unique keys (Dec 5, 2026)

From Tarol-Atlas's request 03 (unique system and component names), on Tarol-Net 0.1.0-preview.13's `[Unique]` (N-7).

- **D-33 `unique` is a key the commit claims.** `unique field raises E` or `unique (a, b) [ignoring case] raises E [released in
  S, …]` on an aggregate writes `[Unique(nameof(A), nameof(B), Error = …, Comparison = …, ReleasedIn = […])]`. The store claims
  the key with the events, so no guard reads a list (a projection lags, two commands race). `E` is a conflict declared in the
  same aggregate; Tarol-Net lists it in the `x-tarol-errors` of every change of the aggregate. A key's fields are required,
  single and not personal data (an empty value claims nothing in Tarol-Net, so an optional field would be unique only where
  set; it is refused until someone needs that). An `extern` or `partial` aggregate's class is hand-written, so the language
  refuses `unique` there rather than write a second declaration. The rentals example: one active rental per bike.

### Copied columns and set filters (Dec 5, 2026)

From Tarol-Atlas's request Net 03 (a component's system name in the list of components), on Tarol-Net 0.1.0-preview.13's
`[From<TRow>]` and its set filters from the request (N-19).

- **D-34 A column copied through a reference: `system.name`.** A list may name a column of the referenced aggregate's list
  row; the generator writes an `init` member with `[From<TRow>(nameof(Reference), nameof(TRow.Member))]` and Tarol-Net keeps it in
  step, in the same batch as the referenced row's change. The copy reads a list's row, not the aggregate, because that is what
  Tarol-Net copies from (another aggregate's event can't reach a row, TQRY003): so the referenced list must have the column, and
  `from` names it where two lists have it (no silent choice). The name is the reference and the member (`systemName`) unless
  `as` says otherwise. The reference must be a column, the copied column a stored scalar that is not personal data (a derived
  member is computed, so Tarol.Queries can't select it from the other table; a copy of personal data would escape erasure's
  crypto-shredding). A sort on a copy needs a required value. With N-19 released, `filter` on an array column is a set filter
  from the repeated key, and D-29's refusal goes. The rentals example: `Invoices` shows and sorts by its rental's bike.

### Frozen states (Dec 6, 2026)

From Tarol-Atlas's catalogue, where 8 commands repeated `guard notRetired: state != Retired raises SystemRetired`.

- **D-35 `frozen in S raises E` on the aggregate, `unfreezes` on the command that may still run** (owner, 2026-12-06: "I like
  the freeze, and commands could ignore it where we actually want to unfreeze"). The refusal is the first line of every
  generated behaviour, before `skip when` (a repeated request on a frozen stream is still refused, not a silent success) and
  before `transitions` (the domain's error, not `State.NotAllowed`). Opting out is explicit and visible in the command's header;
  a command that leaves a frozen state must opt out, so the exits are written down, not inferred. A command implemented in code
  must opt out too: its behaviour is hand-written, so the generator cannot put the check in it. Tarol-Net needs nothing new: it
  is a generated `if (State is …) return Error.Conflict(E)`.

### Copying inputs (Dec 6, 2026)

From Tarol-Atlas's catalogue: 102 of its 119 event mappings were `f <- input.f`.

- **D-36 `emits E from input`** (owner, 2026-12-06: "implement copying inputs"). Same-name only and opt-in per `emits`, so
  a reader sees where a value comes from; a written mapping wins (`from input { owner <- currentUser }`). The builder writes
  the copies into the IR as ordinary mappings, so the checks, the generators and the generated C# are exactly those of the
  written form (tested byte for byte). Not chosen: copying implicitly without `from input` (an input renamed later would
  silently stop reaching the event, and a new event field would silently take an input), copying by type.

### Licence and distribution (Dec 6, 2026)

- **D-37 `@clorat/tarol`, AGPL-3.0-only, in lockstep with Tarol-Net** (owner, 2026-12-06: "same license as .NET and Svelte;
  yes lockstep; yes [the skill in the app]"). The repository takes Tarol-Net's and Tarol-Svelte's licence (AGPL-3.0-only plus
  the owner's commercial licence, the CLA in `CONTRIBUTING.md`). It ships one npm package on GitHub Packages, never the
  public registry: the CLI bundled with esbuild into one file without dependencies or install scripts, the `tarol-model`
  skill and the source of the import tool (run with the user's `dotnet`, nothing downloaded). Its version is Tarol-Net's:
  `tarol X` writes code for Tarol-Net `X`, and `check`/`generate` refuse another `TarolVersion` in the project, so a mismatch
  is one clear message instead of a compile error. `generate` writes the skill into the app (`skills` in `tarol.json`,
  default `.claude/skills`) as a generated folder, so an app's agents read the skill of the installed version and an upgrade
  replaces it. Not chosen: a separate skill plugin or marketplace (it drifts from the installed version), a `postinstall`
  copy (install scripts stay off), versions of its own with a compatibility table.

### Change-history texts (Dec 6, 2026)

- **D-38 Events have labels; `messages.ts` carries the change history's keys** (Tarol-Svelte's ChangeHistory, request
  `tarol-svelte-05-change-history.md` of Tarol Atlas). Keys are `event.<Aggregate>[.<Entity>].<Event>` and
  `field.<Owner>.<field>`, derived from the stored alias so the component can find them from an audit row alone; the
  owner of an entity event's fields is the entity. `fieldEnums` maps `<Owner>.<field>` to its enum.
  - Why: the audit row has only the alias and the payload's member names; a key the component can compute needs no
    mapping table in the app. The owner's field key is the one forms already use, so one text serves both.
  - Fallback: an event without labels gets its name made readable in English only (`Marked overdue`); other languages
    stay without it, so ChangeHistory's own readable fallback shows and a missing translation stays visible. Fields get no
    generated fallback, as before.
  - Open to the owner: a check that every event has a label in each of the model's languages.

### Findings (Dec 6, 2026)

From Tarol-Atlas's request 06 (`catalogue/docs/upstream/tarol-language-06-findings.md`): 23 findings the catalogue writes by
hand in TypeScript and computes in the browser over every list.

- **D-39 `finding <code> <severity> about <Aggregate> <item> when … names …`** (language.md §14). The item is named
  (`c.system.state`, not `system.state`) because a finding reads the item and the items it refers to, and the name says which
  is which. A reference is followed through the same copied columns a list uses (D-34), so the server reads one row per
  finding and keeps it in step without a join. `today` and `now` stand only where the server can read them as a range (a
  comparison of a date with them, joined by `and`; any or all over a list as its earliest or latest date); anything else is
  refused with the form to write, not evaluated somewhere else. Reverse questions (`any(Links where target == c)`) were
  specified and refused until the generator wrote Tarol-Net's rollup columns (Tarol-Net #162; N-23); they are answered by a
  rollup since D-50. The severity may depend on the item, never on the clock; the values of the message are printable
  scalars, never personal data (they are plain text for every reader). Each finding has its own row and `version`, so a
  changed condition rebuilds its own row only.

- **FD-1 Findings are evaluated when they are read, in SQL, with today as a parameter** (proposed for the owner; Tarol-Net
  `docs/architecture/queries.md` §11). A finding's row holds the columns it reads and its condition without the clock as a
  computed bool; the comparisons with today are range filters of a list query; `GET /findings` (`MapTarolFindings`) runs one
  list query per finding, merges them and sorts errors first; `?id=` is the per-item view. Measured on PostgreSQL 17 with
  100,000 rows of which 1,000 have the finding (minimum of 5 runs, Tarol-Net's `Measure_where_findings_are_evaluated`):

  | Where | Time |
  |---|---|
  | query time, in SQL, with the total | 18 ms |
  | one item (`?id=`) | 3 ms |
  | reading every row and evaluating in C# (what the browser does today) | 644 ms |
  | rewriting every row, the cost of a materialized projection's daily job | 2,144 ms |

  Not chosen: a materialized findings projection plus a daily job (wrong between the job's runs for findings that depend on
  the date, and it rewrites every row every day for a few changes); a per-item `findings` member on the view (the same
  conditions a second time, in C#; `?id=` answers it from the same rule). A materialized projection stays possible later
  for notifications ("a finding appeared"), fed by the same rules.

### Contexts that depend on each other (Dec 6, 2026)

From ThermoSphere (`docs/14-implementation` there), whose six bounded contexts react to each other's events both ways
(asset management ↔ sensor ingress, logistics flows ↔ quality events). The first step of L-7.

- **D-40 `event X published`; `reactsTo Context.Aggregate.Event`.** Another context reacts only to a published event, so what
  a context offers others is visible in its model; `tarol check` names the event that isn't. A reaction that changes an
  aggregate other than the event's own stream picks it with a mapping to the aggregate's name (`asset <- event.asset`); without
  it the reaction changes the event's stream, as before. Another context's aggregate is named by id (`asset: Assets.Asset`),
  written in full in C# (`Id<global::Plant.Assets.Asset>`); its fields are never read (L-7).
- **D-41 Contexts that react to each other share one project.** C# projects can't reference each other both ways, and Tarol-Net
  has one module per assembly, so `tarol.json`'s `projects` may map several contexts to one folder: each context is written
  below a folder of its name, the project gets one module attribute named after the folder and one set of global usings that imports every context's namespace, so names must be unique across the contexts of a project.
  Not chosen for now: a contracts project per context with its published events (needs the events outside the aggregate's
  class, and versions checked against the last release); it stays possible when contexts are deployed apart.

- **D-42 A reaction learns what it needs from the events, not by reading another aggregate (Dec 6, 2026).** ThermoSphere's
  reporting context kept relay aggregates only to learn a quality event's and a deviation's logistics flow. Two ways out
  were open: let a reaction read another aggregate (a factory that loads before it maps, a Tarol-Net change), or have the
  events carry what later reactions need. The second needs no framework change and keeps a reaction a pure mapping, which
  Tarol-Net's reaction contract asks for; with fan-out (N-8) the owning aggregate relays to its parts itself. Chosen: events
  carry it. Reading another aggregate in a reaction stays in `cannot-say.md`; it may come back with sagas (N-9).

### Screens for ThermoSphere's work lists (Dec 7, 2026)

Decided by the owner from S-11 and S-12 (`framework-changes.md`), whose screens (W-004, W-009) the default screens couldn't
show.

- **D-43 A command on a row of a view's list of records.** `on placements when startConflict: ResolveStartConflict { asset <-
  row.asset  start choose row.start, row.tmsStart }` in a view: the detail shows the command on each row of the list for which
  the Bool member holds; `<-` fills an input from the row and hides it, `choose` offers the row's values as the only choice
  (an empty one is left out). The command changes the view's aggregate and is among the actions of a screen that shows the
  view; it leaves that screen's menu. Not chosen: the row on the command (`command … row placements`), which ties a command
  to one screen; the view knows where the button is.
- **D-44 Tabs of fixed filters in the screen.** `tab "unlinked" Sensors where openLink = false en "…"`: the list with fixed query
  values, a tab of the screen; only a field the list `filter`s, compared with `=` (or `in [ … ]`). Not chosen: a list derived
  from another (`list Unlinked from Sensors where …`), a second endpoint and projection for what is only a way of showing.
- **D-45 A detail lists the rows of another list that refer to it, through a reference column the list filters.**
  `related Sensors by linkedAssets en "…"` in a view: the detail shows the list filtered by its id. The column holds a
  reference to the view's aggregate (or a list of them, often `derived … = map(…)`); no join in the backend.

### Related lists by two columns (Dec 8, 2026)

Proposed and implemented by an agent for the owner's review, from Tarol Atlas's request 09 (a link's `source` and `target`,
a system's `vendor` and `supportBy`).

- **D-49 A related list's heading names its column only when the view lists that list by another column too.**
  `related.<View>.<List>` stays the id of a view's only related list of a list, so existing texts keep their ids;
  `related.<View>.<List>.<column>` when the view has two or more of that list. The same list by the same column twice is
  refused. Not chosen: always naming the column (every existing message id would change); refusing two related lists of one
  list (a link's two ends are what the catalogue needs).

### Rollup columns and reverse questions (Dec 8, 2026)

Proposed and implemented by an agent, confirmed by the owner on Dec 8, 2026, from Tarol Atlas's request 10 (its catalogue computes these
columns in the browser over every row, and keeps six findings in the UI only because they are reverse questions). Tarol-Net
has had `[Count<TFrom>]` and `[Collect<TFrom>]` since 0.1.0-preview.16 (N-23).

- **D-50 A list column may count or collect the rows of another list that refer to the row; a finding's reverse question is
  answered by one.** `count Invoices by rental where state == Open as openInvoices` and `collect Invoices.id by rental as
  invoices` in `columns`: the list (not the aggregate) is named because a rollup reads that list's row, as a copy does (D-34);
  `by` names its reference column; `where` is a condition over its columns, which the generator writes as a computed Bool
  column of that row (`<list><Rollup>Where`) unless it is one, because Tarol-Net filters by a Bool column; `as` is required,
  since no name follows from the rollup. A collect gathers what Tarol-Net's array columns hold (texts, whole numbers,
  references; `.id` the rows themselves). In a finding, `any(<List> where <column> == <item> and …)`, `not any(…)` and
  `count(…) <op> n`, each on its own joined by `and`, become a count column of the finding's row compared as a range, so the
  server keeps reading one row per item (FD-1). The lock records the rollup and the counted row's condition column, so both
  lists ask for their next version. Not chosen: a Bool column the person adds to the counted list by hand (`where active` stays
  possible, but asking for one per rollup is the copying the generator exists to do); `any` in a finding read through a list's
  rollup column (the finding's row would copy a rollup, which Tarol-Net refuses, TQRY007); a syntax `Invoices.rental` for the
  reference (it reads like a copy). Left open: a `where` over a copied column (`target.state`), a reverse question by a list of
  references, rollups over another context's list.


### State field label, detail title, navigation order (Dec 8, 2026)

Proposed and implemented by an agent, confirmed by the owner on Dec 9, 2026, from ThermoSphere's gaps 72 to 74 (Tarol-Svelte S-15, S-16).

- **D-51 The state field is labelled by texts right after `states`; without them "State" / "Status".** `states en "Status" de
  "Status" Open initial, Closed` writes `field.<Aggregate>.state`, the key every other field's heading has, so a list's state
  column and a view's state read like any field. The texts sit before the first state because a state's own texts follow its
  name (`Open en "Open"`); `states` starts the line, so nothing new is a keyword. Without texts the generator writes "State"
  and "Status" in those of the model's languages (English when it has none), so no heading stays untranslated.
  Not chosen: a `label` line in the aggregate (it would label the aggregate, as `label` does on commands and reads); a default
  only in Tarol-Svelte (the model's languages are known here).
- **D-52 A view names the member that heads its detail: `title reason`.** A member the view shows and one value; the manifest's
  read carries it (`reads.<view>.title`) and Tarol-Svelte heads the detail with its formatted value. It changes no C#. Not
  chosen: a heading per aggregate (two views of one aggregate may be headed differently); an expression or a template of
  several members (one member covers the cases seen; a derived field can combine more).
- **D-53 `navigation order "A", "B", …` orders the navigation groups, once per model.** The menu spans the model's contexts,
  so the order is one statement, in any file, naming every group once; the screens without a group stay first, where
  ScreenApp shows them. Not chosen: `order n` on a screen's group (numbers spread over files, and two screens of a group could
  disagree); the order in `tarol.json` (it is the model's menu, and `tarol check` can refuse an unknown group).
- **S-15's language part: `users` per read.** The manifest lists a read's columns and view fields of `User`, `User?` and
  `List<User>`, so the client can show names from a users source without guessing from values. Members of records and entity
  sets inside a view are not listed yet.

### Global search (Dec 8, 2026)

Proposed and implemented by an agent, confirmed by the owner on Dec 9, 2026, from ThermoSphere's gap 50 (US-001-08: find logistics flows,
assets and sensors). Tarol-Net has had global search (`Tarol.Search`, `MapTarolSearch`) and Tarol-Svelte its `SearchBox`.

- **D-54 `searchable title name, notes weight C, owner exact` in an aggregate or an entity names what global search finds it
  by.** One line per aggregate or entity, its members fields or derived members: `title` heads the hit (`[SearchTitle]`,
  weight A unless given), `weight A`…`D` ranks a member (B without one), `exact` matches only the whole value, the one way
  personal data is searchable. The generator writes Tarol.Search's attributes, `[Searchable]` on the class and
  `<Context>Search.Add<Context>()` for the host's one `AddSearch`, as `<Context>Findings.Rules` is for `AddFindings`; the host
  picks the index and maps the entry. Search runs no row rules, so a role that reads the aggregate `where <User field> ==
  currentUser` finds its own hits through a generated `[SearchAudience]` (that field and the roles that read every one), the
  same owner column findings use; any other read condition is refused. `tarol check` refuses what Tarol.Search can't index
  as text (numbers, dates, references, records, `User`), a title that is no single text, personal data as text or as a title,
  and an optional field that isn't personal data (its `Option<T>` would be indexed as `Some(…)`, N-34). The UI manifest's
  `search` maps a hit's document type to the aggregate whose page opens it: the stream type and the entity suffix are
  Tarol-Net's names, which the client can't derive from the model, while the page follows from `screens` as for references
  and findings. Not chosen: an attribute per field (`name: String search A`; one line keeps the title and the weights
  together and reads like `unique`); a label for the type in `[Searchable("…")]` (one language; the client's texts are per
  language); generating `AddSearch` into the module (N-33: Tarol-Net refuses a second `AddSearch`, and a module has no search
  part yet). Left open: other read conditions as an audience, `[SearchLanguage]`; the index version is D-78.

### Fan-out over a list's rows (Dec 8, 2026)

Proposed and implemented by an agent, confirmed by the owner on Dec 9, 2026, from N-8's open half (ThermoSphere's `FlowGoods`, gap 71).
Tarol-Net's branch runs a reaction factory that reads (`QueryRows`, `IAsyncEnumerable<X>`); it is not released yet.

- **D-55 `reactsTo A.E for each x in List where column == event.v [and …] { … }` runs the change once per row of a list
  whose columns hold the values.** The fan-out keeps its form: the source names a `list` (`Ctx.List` for another context's)
  instead of a list the event carries, so a reader sees one construct with two sources. `where` is a conjunction of
  `column == value`, one `ColumnFilter` each (by the stored column's name), the values read from the event, literals, enum
  members or the list's states; the mappings read `x.id` and the row's columns. That is what Tarol-Net's reader does without
  reflection and what a list's projection stores; the reader waits for the projection to reach the event, reads the event's
  tenant and keys each change by its target. `tarol check` refuses a creation (Tarol-Net's TCHG006), a change that doesn't
  name the aggregate each row changes, columns that are no single stored value (lists, records, durations) or personal data,
  other comparisons, a value of another type, `times`/`numbered`, and an absent column in a mapping (its `T?` would need a
  conversion per position; the id is always there). Another context's list is read as another context's events are: both
  contexts in one project (D-41). A model without the construct generates the same code, so a project stays on
  0.1.0-preview.20 until it uses it. Not chosen: a new keyword (`for each row of`; Core's form, but a second fan-out syntax
  for the same idea); a query (`IQuery` with its filters) as the source (the reader reads projections, and a list is what the
  model names); a free condition evaluated in memory (it would read every row of the tenant). Left open: set and range
  filters (a list column holding the value, `>=`), which `QueryRows` takes through its query overload; a row read as it was
  at the event (Tarol-Net reads the rows as they are when the reaction runs, so a value that moved on is missed: ThermoSphere's
  `FlowGoods` keeps membership exactly for that reason).

### A derived title, and the title naming a picker's rows (Dec 10, 2026)

Proposed and implemented by an agent on Dec 10, 2026, from ThermoSphere's gaps 74 and 60 (L6, Tarol-Svelte S-19); not yet
confirmed by the owner.

- **D-56 A view's `title` may be a derived member; `shows all` then shows it, and `shows a, b` may name derived members.**
  The view record gets the member (`string Name`), read from the aggregate's computed member in `From`, so the OpenAPI
  schema, the typed client and the manifest have it like any field; a `hidden` derived member is refused (it is kept out of
  JSON). `shows all` stays the stored members, the state and the entity sets, plus a derived title: a model without a
  derived title generates the same views. Not chosen: `shows all` showing every derived member (it would change every view
  of every model with derived members, lists and maps included, for one heading); a title that the view need not show (the
  client reads the heading from the view's record).
- **D-57 The view's title names a picker's rows when the picker list has it as a column.** `pickers.<Aggregate>` is
  `{ list, label, labelRef? }`: `label` is the title of the aggregate's first view with one, when the picker list has it as
  a plain column (not a copy or a rollup) and it is a text or a reference; else the list's first text column, as before.
  When it is a reference (`Id<X>`, `X?`), `labelRef` is `X`, and the client names the row as `pickers.X` names the referenced
  row (an id when it can't). `label` stays a member name, so a client that ignores `labelRef` shows the referenced id where
  it showed the first text column; `tarol check` no longer warns about a picker list without a text column when the title
  names the rows. Not chosen: a `label` line on the list (a second statement of what the title already says); the title
  without the column (a picker shows the rows of its list, not the view).
### Guards that ask a list (Dec 10, 2026)

Asked by the owner on Dec 10, 2026, for Tarol-Atlas: a system is retired only once none of its components is active.
Tarol-Net's branch `claude/zealous-pasteur-xxcov5` runs a reading change (N-37, `IReads<T, QueryRows, long>`); it is not
released yet.

- **D-58 A command's guard may ask a reverse question: `guard g: not any(List where column == this [and …]) raises E`.**
  `this` is the command's aggregate; `any`/`none`/`count` ask the rows of a list that refer to it, as a finding's `when`
  does (D-50). The generated change reads the count through Tarol-Net's `QueryRows.Count` before it decides (one
  `ColumnFilter` per condition, the column's stored name), and the behaviour takes the count as a parameter. One question
  per command: one count of one list. `tarol check` refuses a second question (two lists, or the same list with other
  conditions), a creation or `orStart` command (nothing to refer to yet), a command that loads another aggregate (a
  change loads once), and an input named like the count. A model test projects the list it asks, so one test asks one
  list. The count is as fresh as the list's projection: a row changed in the same moment can be missed, and while the
  projection rebuilds the command answers 503 `Projection.Building`; the list's documentation says so. A model without
  the construct generates the same code. Not chosen: a load of every referring aggregate (unbounded, and no index); a
  counter on the aggregate kept by a reaction (the same lag, and a field per question); several questions (several reads
  per change; asked once there is a model that needs it).
- **D-59 A list may keep the highest or lowest value of another list's column: `max L.column by ref [where …] as name`, `min …`
  (2026-12-14).** Asked by Tarol Atlas (its D-21, upstream suggestion 36): a space shows the highest protection need of the
  processes on it, and the list must filter by it instead of computing it in the browser. It generates Tarol-Net's
  `[Max<LRow>(nameof(LRow.Ref), nameof(LRow.Column), Where = …)]` (`[Min]`, CLorat/Tarol-Net#183) on a nullable member. The
  column is an enum (by declaration order, as `ProtectionLevel` declares it), `Int`, `Long`, `Decimal`, `Date`, `DateTime`,
  a text, or a value object over one of them; `tarol check` refuses a list, a record, a `Bool`, a reference, the id,
  personal data and a rollup of the other list. The result is that column made optional: absent when no row has a value,
  never the first enum member. It filters (`filter protection`) and shows as its type (an enum as its label), but is not a
  sort until Tarol-Net sorts a nullable column (N-38). With it, a rollup's `where` may read a copied column of the counted
  list (`where processInScope`, the other open half of N-23): the computed condition column sees the list's copies, and
  Tarol-Net keeps the rollup in step when the copy changes upstream. Not chosen: a sum (no Tarol-Net support, and Atlas
  doesn't need it yet); a transitive rollup over `Space.parent` (proposed to Tarol-Net as a follow-up: an ancestor
  reference on the rollup, a recursive query in the Npgsql store and a recompute of every ancestor on a write).

### A screen's icon (Dec 15, 2026)

Asked by the owner on Dec 15, 2026, for Tarol Atlas, whose `App.svelte` writes one snippet per screen (about 30) only to map a
screen to its picture; proposed and implemented by an agent, not yet confirmed by the owner.

- **D-60 A screen may name its navigation entry's icon: `icon "server"`.** The name is a kebab-case key, written into the
  screen's manifest entry (`screens[].icon`); the app maps it to a picture, e.g. through Tarol-Svelte ScreenApp's `icon`
  snippet, which receives the name, so one snippet serves every screen. `tarol check` refuses a name that isn't kebab-case and
  a second `icon` line; `icon` stays usable as a name. A screen without one has no `icon` in the manifest, so a model without
  icons generates the same files. Not chosen: a path or SVG markup in the model (a picture is the app's design, not the
  domain's); a built-in icon set the name must come from (Tarol-Svelte ships none, and a set is a dependency decision there).

### Tabs of screens, and the app's own pages (Dec 25, 2026)

From Tarol Atlas's menu: 59 entries from the model and 17 the app wrote by hand, one per list, link and diagram. The owner
agreed to the grouping and its two additions ("yes, start with the menu changes", Dec 25, 2026); the forms below are an
agent's and not yet confirmed.

- **D-81 A screen may be a tab of another one's page: `navigation under ProcessesScreen`.** The screens stay screens, with
  their routes, reads, actions and access; only the menu changes. The manifest writes `navigation.under` beside the group of the
  screen it is under, so a client that ignores `under` shows the entry in the right group, as before. One level: a row of tabs
  inside a row of tabs is a menu again. Not chosen: a list of tabs on the parent (`tabs A, B`; it would have to be kept beside
  each screen's own `navigation` line, and `tab` already means a list with fixed filters); several `shows` lists on one screen
  (one title, one set of actions and one icon for what are different things).
- **D-82 A page the app writes may be a screen: `screen MapScreen implemented in code { … }`.** So the whole menu, its order,
  its texts and its tabs are in the model, and the app writes only the page. The words are those of a rule, command or operation
  whose body is code. `shows` keeps its meaning for access (who may read one of them may open it) and generates no list or detail
  route. A model without either construct generates the same files. Not chosen: the app adding tabs through a property of
  `ScreenApp` (a second place that says what the menu is, without the model's texts and roles).

### Tests of lists and of stored events (Dec 15, 2026)

Proposed and implemented by an agent on Dec 15, 2026, for the owner's review, from Tarol Atlas's hand-written
`UpcastTests.cs` and `ProtectionRollupTests.cs` (and its upstream suggestion 33) and the rentals example's hand-written list
and upcaster tests. Tarol-Net offers what the tests need (`ProjectionTest<TRow>.Row`, `Search` with `ColumnFilter`,
`RangeFilter` and `Count`, `EventCodec.Decode` over the module's upcasters): no framework change.

- **D-61 A model test may assert a list's rows and read an event as an older version stored it (proposed).** `then list L row
  <binding> { column <- value }`, `then list L row where column == value [and …] { … }` (exactly one row) and `then list L
  [where …] count n` project the list from the test's store (`ProjectionTest<LRow>.Over(test.Store)`, once per list and
  test, caught up before each step) and search it as the API does: `==` a `ColumnFilter`, `>=` `<=` `>` `<` a
  `RangeFilter`, the count the page's `Total`. A test of its own, `when upcast A[.Entity].E from n { field <- literal }` and
  `then reads { field <- value }`, decodes the payload with `EventCodec` and the module's registrations (the upcasters in
  their chain, then the event's JSON) and checks the fields as `then emits` does. `tarol check` now checks a test's values
  against their field or column (`then emits`, `then reads`, `then list`): a misspelt enum member, a literal for an enum,
  `null` for a required value or a literal of another type is refused, so an upcast that writes an enum member as a
  string is guarded by an example that names the member (suggestion 33's "meanwhile", generated). Not chosen: a stored
  payload as a JSON string (escaping, and no field names to read); typed stored fields (the version's fields are gone from
  the model); `then reads` against the upcast step's own values (it would test the generator, not the stored data); a
  sort in a test (one more construct for what Tarol-Net tests); seeding a test from a file (Atlas's rollup test also checks
  its seed: that stays hand-written).

### A generated seed loader (Dec 15, 2026)

Proposed for Tarol-Atlas, whose hand-written `AtlasSeed.cs` (462 lines) reads `seed/organisation.json` through the generated
commands and grows with every model step. **Not yet confirmed by the owner.**

- **D-62 `seed` in a context's block generates a seed loader, `<Context>Seed`, and the JSON schema of its file,
  `<Context>.seed.schema.json` (proposed 2026-12-15, not yet confirmed by the owner).** A seed file is an ordered list of
  steps; a step names one command with its input as the API takes it (`{ "StartRental": { "bike": "B-1" }, "as": "ride" }`),
  read with the context's source-generated JSON options (no reflection, AOT-safe) and run through the change pipeline as
  `Actor.System("Seed")`, so the values' rules, guards, unique keys and states refuse a step as they refuse the API. A
  reference to an aggregate of the context (and a change's target) is the name of an item an earlier step created or changed:
  its title, which is the input the creation sets the aggregate's title member from (the search title, else a view's title,
  else a one-column unique key, when it is a text), or the name the step gives it with `"as"`. Names are per aggregate; a
  title two items share names neither, a name given with `"as"` wins over another item's title, and two steps may not give
  the same one. An absent optional input is none and an absent list empty. The first failing step stops the seed with an
  `InvalidOperationException` naming the step, the item and the refusal; so do an unknown command, an unknown input, a
  missing one and an unknown name. `RunIfEmpty` runs into a store without events only. Measured on Tarol-Atlas: its
  `organisation.json` converted to 398 steps (404 lines instead of 3068) and loaded by the generated `AtlasSeed` writes the
  same 399 events as the hand-written loader, which it replaces whole. Opt-in, because the loader runs every command of the
  context unchecked by grants. Not chosen: a seed per aggregate in the model (`seed Team { … }`: data in the model, and it
  can't order steps across aggregates); a flat step with reserved keys (`{ "run": "StartRental", "bike": … }`: `as` and
  `run` may be input names); resolving names against items already stored (a query per reference, and a seed runs into an
  empty store); a time per step (`"at"`: a clock of our own in generated code; a seed runs at the time of its run). What
  the framework should own is N-40.

  reference on the rollup, a recursive query in the Npgsql store and a recompute of every ancestor on a write; D-63).

- **D-63 A max or min may follow a hierarchy of the row's own aggregate: `max L.column by ref [where …] within parent
  [where …] as name`** (proposed for the owner, 2026-12-15). Asked by Tarol Atlas (upstream suggestion 45): a space earns the
  highest level of the active spaces inside it (`Space.parent`, recursively), a technical system the highest C/I/A of its
  parts. It generates Tarol-Net's `Within = nameof(Parent)` and `WithinWhere = nameof(…)` on `[Max]`/`[Min]` (Tarol-Net
  queries.md §27, released in 0.1.0-preview.27): the value also covers the rows referencing every row below
  this one through its own column `parent`, to any depth; a row below is entered, with the rows below it, only where the
  second condition holds; the row itself always counts. A loop in the hierarchy ends (the model has no cycle check).
  `tarol check` refuses `within` on a count or collect, a `within` column the list doesn't have, one that refers to another
  aggregate, a copied column and a rollup; the condition reads the list's own columns and becomes a computed Bool column of its
  row (`<list><Rollup>Within`), or is a Bool column itself. The lock records `within parent where …`, so a change needs the
  list's next `version`. The example's StationRentals (version 5) keeps the largest open invoice of a journey (a ride and the
  returned rides that continue it, `ContinueRental`). For the owner: the word (`within`; `below` and `under` were the other
  candidates), and whether the row itself should obey the condition too (Atlas shows a retired space's own needs, so it does
  not). Not chosen, written down in Tarol-Net §27.7: a second reference (a space earns its type's needs at its site, matched by
  two of its own columns) and a chain (a host earns from the systems on it, a rollup over a rollup).

- **D-64 A rollup may be matched by the row's own references, and read another list's rollup: `max L.column by ref on column
  [and ref2 on column2] … as name`, `by id on column`** (owner, 2026-12-15: "i am ok with the words and the scope": `on`, and
  the scope below). Asked by Tarol Atlas (upstream
  suggestion 55, the other half of 45): a space earns the needs of its *type* by an active process whose sites include the
  space's site; a host earns what the technical systems of the applications and data stores on it earn. It generates Tarol-Net's
  `On`, `AndReference` and `AndOn` on `[Count]`/`[Collect]`/`[Max]`/`[Min]` (Tarol-Net queries.md §29, released in 0.1.0-preview.28): `by spaceType on type`
  counts the rows whose `spaceType` holds this row's `type` instead of its id; `and sites on site` adds a second pair that must
  match too (a list holding the value counts); `by id on process` reads the other list's row whose id this row's `process`
  holds, which is how a need keeps its process's sites (`collect Processes.sites by id on process where state == Active`: a
  list can't be copied, and the condition says "while the process is active"). A max, min or count of the other list may be
  read as the member, and a collect of its references as `by` or `and … on`: a rollup over a rollup, which Tarol-Net recomputes
  when the rollup it reads changes; `tarol check` refuses a chain that comes back to its list (Systems → Hosts → Systems).
  `on` names a reference the list holds itself, not copied and not a rollup; it combines with `within` (Atlas's space type
  needs reach the spaces above). The lock records `on` and `and … on`, so a change needs the list's next `version`. The
  example's AccessoryLoans show the open invoices of the loan's ride (`count Invoices by rental on rental where …`). For the
  owner: the words (`on`; `=` and `matching` were the other candidates; `by id on` for a row named by a reference), and
  whether a rollup over a rollup should stay limited to a max, min or count as the member and a collect as the reference. Not
  built: the value of the nearest row above that has one (Atlas: a technical system part nothing needs is covered by its
  whole), which is no max; N-43. With it, a copy (`system.name`) that finds the column in several lists of the aggregate reads
  the one marked `picker` instead of being refused: Atlas keeps rollups in lists no screen shows, beside its main lists.

- **D-68 An input may be typed or scanned: `scan` on a `String` value or a command input, with optional barcode formats**
  (owner, 2026-12-19; numbered after the workflow decisions D-65 … D-67: "both, values first, scan by later"). Asked for scanning on Android (the camera) and Zebra devices
  (DataWedge in keyboard mode) in a PWA. `value Sku: String (…) scan "ean_13", "code_128"` makes every command input of the
  value a scan field; `note: String scan "qr_code"` one input. The formats are the Barcode Detection API's; none means every
  format. Only the UI manifest changes: `hints` says `scan`, a new `scans` holds the formats per command and input (absent, and
  `screens.ts` unchanged, when the model scans nothing); the generated C# is the same and the server checks the value as
  before. `tarol check` refuses a scan on a type that is no `String` (an `Int` would drop an EAN's leading zeros), on a list,
  on a field no form asks for, on an input whose value says it already, and an unknown or repeated format. The component is
  Tarol-Svelte's (S-21); until it ships, a scan field is a text field, which a scanner in keyboard mode already fills. The word
  `scan` (`barcode` was the other candidate) was accepted with the release of 0.1.0-preview.35. Not built, in this order: a reference found by a scanned key
  (`to: Bin scan by code`, through a one-column `unique` key of the target and a list filtering it exactly), and a screen that
  opens the record a scan names (`scan opens PalletDetails by code`).

## Workflows (Dec 19, 2026)

The evaluation [pilots/workflow-evaluation.md](pilots/workflow-evaluation.md) modelled a purchase request in two styles. Both
check, build and pass their tests, but only with workarounds, and the workarounds are about work done by people (who, until
when, what may come out of it), not about orchestration, which Tarol-Net's saga model already covers (a saga is an aggregate
whose steps are reactions, Tarol-Net sagas.md S-4). The owner asked for the proposal and to start (2026-12-19). Two fixes need
no decision and come first: the timed reaction that didn't compile (gap G1) and the checks that let broken models through
(G2). The three decisions below build on them, in this order.

- **D-65 Work done by people is a `task`, generated as aggregates and reactions; there is no `saga` construct** (proposed for
  the owner, 2026-12-19). A `task` declares a kind of work: its assignee, an optional deputy, a due time with escalation, and
  its outcomes (each with inputs). A case aggregate opens it in a state (`step S opens T { assignee <- … }`), and the
  outcomes move the case (`on approve when amount > 10000 -> FinanceApproval`). It generates what the evaluation's style (b)
  wrote by hand, as a person would write it:
  - the task aggregate `<Case><Task>` (`Open initial` and one state per outcome, plus `Cancelled`, frozen once done), its
    `Opened`, `Escalated` and outcome events, `Cancelled`;
  - one command per outcome, whose row rule is the task's (`can work T where assignee == currentUser`), and the opening
    reaction to the case's event that enters the step;
  - the timer (`after dueAt`, `unfreezes`, `skip when state != Open`) that hands the task to the deputy, and the reactions of
    the case to each outcome, with D-67's targets;
  - closing on leaving the step: a reaction of the task to each case event that leaves the step's state;
  - the lists `My<Task>s` (`forCaller assignee`) and `Open<Task>s`, and the finding `<task>-overdue`.

  Nothing new in Tarol-Net: aggregates, reactions, scheduled reactions, lists and findings exist. Hand-written `reactsTo`
  stays for system reactions; a `task` is for people. Not in this decision, but sketched for later decisions: tasks in
  parallel (`opens all (A, B)`, `opens any (A, B)`), a group inbox (needs Tarol-Net to bind the caller to an array column,
  N-44), reminders (N-10), working days (N-45), and a visual editor. A generic `saga` keyword is not planned: it would rename
  `reactsTo`, `after`, `skip when` and `unfreezes`, which say it already. For the owner: the words (`task`, `step … opens`,
  `outcome`, `can work`), and whether a case may have two steps open at once before `opens all` exists (proposal: no).

  The first part is built (2026-12-19), with the words proposed above, a few of them settled by building it: the case gives
  its step in the task (`task RepairWork of Repair in Open`) rather than in a `step` line of the case; the task aggregate has
  the task's name; an outcome names its command and the case's event (`outcome Unfixable { reason: … } by ScrapBike emits
  WrittenOff`), so the case's events and texts stay the model's own; the task is keyed by its case and reopened for the next
  round, so opening, cancelling and the outcomes are keyed (no fan-out over rows, which a test with `then reactions` can't
  run, N-46) and an escalation timer of an earlier round compares its due time; the task starts in `Waiting`, the state a
  keyed stream starts in. Not yet: parallel tasks, several targets of an outcome, the overdue finding and the list of all open
  tasks. For the owner, besides the words: whether the generated texts of the task's errors are enough, or a task carries
  its own (`en "…" de "…"`).

  Tasks in parallel and several targets are built too (2026-12-19), without a word beyond `joins`: the tasks of one step
  are the parallel ones, so `opens all` / `opens any` became the outcome's choice. An outcome that `emits` decides alone
  and cancels the step's other tasks ("any"); one that `joins E` waits until every task of the step has joined ("all"),
  counted by a join aggregate keyed by the case and reset when the case enters the step. Several targets reuse D-67's
  form, `emits SentToFinance when amount > 10000, ReviewApproved`, generated as one follow-up per event, each skipped
  unless its condition is the first that holds, so that each is a command with one target. For the owner: `joins` as the
  word, and whether a join should allow several targets as an outcome does.

  The group inbox is built too (2026-12-19): `candidates <- handlers` instead of `assignee <-` offers the task to a
  required `List<User>` of the case. One of them takes it (`Take<Task>`, renamed with `take by C`), and then it is that
  user's like an assigned task; each round starts untaken. The inbox `<Task>Inbox` is a `forCaller` list over the
  candidates, which `forCaller` now takes generally: a `List<User>` column is written as Tarol-Net's `IListScope` with
  `ListScope.In`, so N-44 needs no framework change for a list of users (a group by claim stays open). Reading lists with a
  condition now also recognises `any(fs, u => u == currentUser)` and an `assignee != null and assignee == currentUser`
  side, which fixes the first slice: nobody was granted `My<Task>s`. For the owner: `candidates` and `take by` as the
  words, and whether the group should come from a claim instead (N-44's open part).

  Working days are built too (2026-12-19): `deputy <- backup after 2 working days`, written as `dueAt <-
  addWorkingDays(now, 2)`, a builtin any expression may use. The counting is Tarol-Net's (`Tarol.Kernel.WorkingCalendar`,
  new there, N-45), not the generated code's: Monday to Friday in UTC, the local time of day kept. For the owner: the words,
  and where holidays and a tenant's working week and zone come from (a setting the opening reads, then
  `MondayToFriday.WithHolidays(…).InZone(…)`).

  Calendars are built too (owner, 2026-12-19: "build it with the region per calendar"): a working week can be every day,
  roles work different weeks (the office Monday to Friday, the workshop Monday to Sunday), and a tenant configures its own
  days off. `calendar Workshop { week Mon..Sun  zone "Europe/Vienna"  region "AT" }` gives the defaults and writes a
  perTenant settings aggregate (week, region, days off, public holidays worked); `role Mechanic { calendar Workshop … }`
  says where a role's tasks count, and a task names one (`in Office`) when its roles disagree. Public holidays depend on the
  country and region, so they come from a host-registered `IHolidayProvider` (Tarol-Net), asked by a generated nightly job
  per tenant whose answer is recorded as an event of the calendar: a due time is then reproducible, testable without the
  provider, and computed when the provider is down. The region is per calendar, not per case (the owner's choice); holidays
  imported for another region don't count. Due times are fixed when a task opens. For the owner: the words (`calendar`,
  `week`, `region`). Due times stay fixed (owner, 2026-12-19: "keep due times fixed"): a later change of the calendar, its
  days off or its holidays doesn't move the due time of a task that is already open; the escalation compares the due time
  the task opened with.

- **D-66 A model test may run the reactions and move the clock: `then reactions` and `later <duration>`** (proposed for the
  owner, 2026-12-19). A test with either line is generated on Tarol-Net's `ReactionTest` (`Tarol.Sagas`) with the assembly's
  `GeneratedReactions.Set`, instead of `ChangeTest`: `given`/`when` run the change only, `then reactions` drains the due
  reactions (`Drain()`), and `later 3 d` moves the clock and drains (`Later(…)`, then `Drain()`). The `then` lines after it
  read the aggregates as they are then (`then state S of x`, `then list …`), and `then emits E` reads the events the drain
  committed, of any aggregate (`Aggregate.Event` when two have it). A reaction that fails is a failing test with its error,
  not a dead letter to look up, so `then error` after either line is refused. `tarol check` refuses `later` with a duration
  that isn't positive, and both lines in a test whose commands ask a list (a guard or a fan-out over a
  list's rows), because `ReactionTest`'s pipeline has no services to read a list with yet (the test says so; a Tarol-Net
  change to add them is N-46). For the owner: the words (`then reactions`; `later 3 d` or `after 3 d`; proposal: `later`,
  since `after` already times a reaction).

- **D-67 A command may move to one of several states: `transitions A -> B, C`** (proposed for the owner, 2026-12-19). Its
  events decide which, with `emits … when`; the lifecycle gets an edge from each from-state to each target (Tarol-Net's
  `[To(…)]` takes several already). The generated behaviour checks that a target is allowed from the current state
  (`RequireTransitionTo` when there is one target; with several, a from-state check before the guards, as when a command
  allows fewer from-states than the lifecycle). `tarol check` refuses a target no event of the command moves to, an event that
  moves to a state that isn't a target, and a target twice. Whether the conditions cover every case isn't checked (exhaustive
  conditions such as `amount > 10000` and `amount <= 10000` are the natural form, and a check can't prove them). It replaces the evaluation's workaround, an intermediate state with one reaction
  per branch. For the owner: whether the order of targets means anything (proposal: no).

- **D-69 A photo is a type: `Photo`, stored by Tarol.Files and kept as a `FileRef`** (owner, 2026-12-19: the proposals below accepted by merging
  them and asking for the release). The
  owner asked for taking or picking a picture that is saved, stored in PostgreSQL in a dedicated store, online only, with the
  store swappable for another provider later (Tarol-Net's Files family, FI-A to FI-F). `Photo` is a builtin like `User`: a
  command input is uploaded (`[File(Types = [Jpeg, Png, WebP], MaxBytes = 10 MiB)] FileRef`, Tarol.Files' `FileRules.Photos`),
  the aggregate's field and its event's member keep the reference, `FileRef?`: optional, because the file can be gone (an
  erased tenant, a provider switched without migration), and a nullable reference rather than an `Option`, because Tarol-Net's
  TWEB008 refuses a `FileRef` in an `Option` for a change and the same type everywhere lets `from input` copy it. A view that
  shows it gets a file view per photo, `<View><Field>` at `<view route>/<field>`, read as the view is; the UI manifest names it
  on the read (`photos`), so a detail screen shows the picture through a signed link. Refused for now: a list of photos, a
  photo of an entity or a record, a list's column (a row holds no file), search, keys, a seed's photo (a seed gives no file)
  and a model test's (a test can't give a file yet). Decided: the word `Photo` (a general `File` with types later), the 10 MiB limit and the three types (Tarol.Files'
  photo rules), and the example's photo on StartRental (the bike as the rider found it).

- **D-70 An edit keeps the stored photo it leaves out; removing it is `photo <- null`** (owner, 2026-12-19: "go on with the photo on edit
  forms"; the proposal accepted by merging it and asking for the release). An edit form on a detail shows the stored photo (Tarol-Svelte fills a form from the
  view by name; a photo input named like the read's `photos[].field` gets the stored photo). Tarol-Net reads an absent file
  part as null, and preview.35 copied it (`photo <- input.photo`), so such a form sent without a new photo cleared the stored
  one. Now an optional photo input of a command that changes an aggregate, copied into an event member whose apply writes a
  stored photo field, is generated as `photo ?? Photo` (the aggregate's method reads its state). A creation and a required
  photo copy as before, and a photo member the emits leaves unmapped is null as before. Removing is said in the model,
  `emits PhotoRemoved { photo <- null }`. No new manifest entry and no new check: the name rule is what forms already use.
  The rentals example has `ChangeRentalNote` (the note and the photo) and `RemoveRentalPhoto`. Decided: an edit keeps by default
  (clearing by default with a word to keep was the other option), the safe default for a form that shows the photo.

The next four come from Tarol Workbook's suggestions (WS-1, WS-2, WS-7, WS-9, WS-19), which the owner asked for on 2026-12-24
("do the full recommended set upstream"); the forms below are proposals until the owner merges them.

- **D-71 `else emits F`: the other branch of an `emits E when c`** (2026-12-24). Raised when the condition of the `emits` right
  before it didn't hold, generated as `if (c) … else …`. Workbook's answer is either a deviation or an ordinary answer; until
  now every command needed an event without a condition, so it raised both. Two opposite `when`s are no substitute: the
  second is read after the first event was applied, so both or neither could hold. Refused: `else` without a conditional
  `emits` right before it, and with a `when` of its own. No model's output changes.
- **D-72 A written `route` stays absolute; outside the `routePrefix` it is a warning** (2026-12-24). Applying the prefix to
  written routes would move the URLs of existing models, or double the prefix where it is written already.
- **D-73 `transitions A -> A` is allowed** (2026-12-24): publishing a published checklist again. It passed `tarol check` and
  then failed the build (Tarol-Net's TPRM018, a lifecycle has no edge from a state to itself). The generator writes no edge
  and checks the from-states in the behaviour. Not chosen: refusing it in `tarol check`, since the step is a real one that
  models would then say with a guard.
- **D-74 `tarol generate` prints what the host must add** (2026-12-24): `host: .AddReactionWorker() …` for a model with
  reactions, beside the holes. Not generated, since the host is the project's own and the worker may run in another process.
  The hole of a command in code says that an event that moves the state needs the command's `transitions` (WS-7); whether
  the code raises such an event can't be checked from the model.
- **D-77 An event keeps the upcast of every older version** (2026-12-24, from the ecosystem review: LANG-1, Atlas' suggestion
  32). An event took only `upcast from n-1`, so going from version 2 to 3 meant deleting the block from 1; only the last
  upcaster was written and a stored version 1 no longer read, against L-8. Now a version n event has one block from each of 1
  to n - 1, each written as its own upcaster (`V1ToV2`, `V2ToV3`); Tarol-Net's `EventCodec` already runs them one after the
  other, so no framework change. `tarol check` refuses a missing block, two from one version and one out of range. The
  newest block is checked against the event's fields; an older one names the fields of the version after its own, which the
  model no longer knows, so it is left as written and a `when upcast … from 1` test reads it. A model that dropped the older
  blocks is refused until they are written again. Not built here: the lock remembering released upcasts (a changed step of a
  released block isn't refused), expressions over the old payload in a step, retiring or renaming an event or aggregate
  (Atlas' suggestions 33, 39, 68, 81).
- **D-78 The search index version is counted in `tarol.lock.json`** (2026-12-24, from the ecosystem review: DATA-2; D-54 left
  it open). Tarol.Search refuses an index version built for other searchable members, and the version was a number the host
  author raised by hand: Atlas changed its searchable set in nine commits and still ran version 1, which a database that
  outlives such a change answers with a stale search and a logged error. Now the lock records, per context, what each
  document type is found by (members with type, weight, `exact`; the audience; the aggregate's entities, which Tarol.Search's
  fingerprint names even without searchable members) and a version; `tarol generate` writes the next version when that differs from the lock file's entry or its released one, and the generated `Add<Context>()` raises the
  registry's `Version` by the context's steps past 1 (`<Context>Search.Version`). Contexts add up, so every change of any of
  them is a new index, and the host keeps `s.Version` for what it marks by hand. The count goes on from the file, not only
  from the release, because a test site's database outlives changes between releases; a version too many only rebuilds.
  Not chosen: `version n` on the `searchable` line with a refusal like a list's (a number per aggregate where Tarol.Search
  has one per host, and one more thing to forget and be told); a version derived from a hash of the members (it must go up,
  since search answers from the newest built index); an error asking for a number in the host (the hand-bump again).
  Because the host's one version is 1 plus every context's steps, a context that becomes searchable beside others starts at
  2, and a context whose last searchable member went keeps a generated `Add<Context>()` that only raises the version.
  Known limits: a context taken out of the model or of a host's `AddSearch` takes its steps along (add its entry's version
  by hand); a lock merged from two branches that both counted to the same version keeps that version for the merged
  members, and an index built before this change may hold other members at version 1; Tarol.Search's own check catches
  both, and it should stop the start or show in readiness rather than log and retry (N-49).
- **D-79 Releases have an SBOM, and products roll forward from it** (2026-12-25, asked by the owner: an SBOM in the releases of the
  three repositories, and a pipeline with which products roll forward). `tarol upgrade` lives in the CLI, because every product has
  it and lockstep is its rule already (D-37); `roll-forward.yml` is a reusable workflow here, which runs it and opens a pull
  request ([roll-forward.md](roll-forward.md)). The SBOM is attached last, so it also marks a version as complete. Chosen while
  building, open to the owner's change: the SBOM is not signed; the product asks on a schedule (a release telling the products
  needs a token with write access to each of them); it never merges.
  Not chosen: Dependabot, which can't move NuGet and npm together, nor run `tarol generate`; an SBOM tool per ecosystem, since
  none of them sees what esbuild bundled, or ties the packed files' hashes to the packages.

- **D-89 Dependabot, whose updates merge themselves** (2026-12-26, owner: yes, if the dependencies are trustworthy and the pipelines
  green; minor updates always, also of container images; a major needs an accept). This repository had no Dependabot. `dependabot-merge.yml` runs every 30 minutes and merges at most one pull request: the oldest
  whose checks are all green, and only while CI is green on `main`'s head; it then starts CI and CodeQL on `main`.
  `eng/dependabot-merge.mjs`, the same file as in Tarol-Net (RL-12) and Tarol-Svelte (SV-57), decides, and the run's summary says why.
  - *Taken*: npm minor and patch updates, one day after their release (security updates at once; 7 days were
    proposed first, the owner wants updates as fast as possible). `langium`, which the package
    bundles, and `esbuild`, `vitest` and `tsx` publish with provenance; `typescript` doesn't, and is Microsoft's.
  - *Images too*: `eng/images/Dockerfile` lists those of the workflows (`eng/image.sh`); one is merged once the jobs that run it are
    green as well.
  - *Left to a person*: majors, pre-releases, updates of actions (workflows hold the rights to
    publish, and `GITHUB_TOKEN` may not change them), and any pull request with more than Dependabot's one signed commit.
  - *Not covered*: `tools/import`'s Roslyn, raised by hand, and `examples/`, which `tarol generate` and the framework's releases move.
  - The limits were chosen while building, open to the owner's change. **[unverified]** until the first merge: that `GITHUB_TOKEN`
    may merge and start the workflows here. D-79 stays: products roll forward with `roll-forward.yml`, which never merges.
  - *Not chosen*: GitHub's own auto-merge, which needs branch protection with required checks; a trigger on `workflow_run`, which would
    let a pull request's run start a job with a write token.

## Proposals: operations and computed values (Dec 24, 2026)

**Accepted by the owner on 2026-12-24, with the four answers below as proposed; `let` is built, `operation` is not yet.** Asked for by the owner on 2026-12-24 ("should the language still define the commands for custom and mark in
language it is custom implementation"; "yes write the proposal for operation and let"). The principle behind both: *the model names
everything an application can do; what it can't express is a typed hole, never something the model doesn't know about.*
Commands, rules, guards and findings follow it already (`implemented in code`). Two gaps are left, both seen in Tarol Workbook:

| By hand in Workbook today | Why | With the proposal |
|---|---|---|
| `POST /api/checklists/preview` (parse a text) | no construct for an entry that changes nothing and reads no stored data | `operation` |
| `GET /api/checklist-language` (description, prompt) | the same | `operation` |
| `POST /api/checklist-draft` (an AI writes a checklist) | the same, with a service and a call that may fail | `operation` |
| `GET` a run's PDF | a file made from an aggregate, not a stored one | `operation`, `returns File` |
| the whole of `PublishChecklist` | one parse gives three values and a refusal | `let`, one rule in code |

Each of the four entries brings its own route, role check and JSON registration, is left out of the OpenAPI document, and is
untyped in the browser.

- **D-75 `operation X implemented in code`: an entry that is no change and no read of stored data** (built 2026-12-24).

  ```text
  operation DraftChecklist implemented in code {
    route POST "/api/checklist-draft"
    request: AiRequest
    source: ChecklistSource?
    returns DraftResult
    raises AiUnavailable
  }

  operation RunPdf implemented in code {
    route GET "/api/runs/{run}/pdf"
    run: Run
    trail: Bool = false
    reads Run at input.run
    returns File "application/pdf"
  }

  error AiUnavailable unavailable en "The AI service does not answer."
  role Admin { can execute DraftChecklist }
  ```

  - **What it is.** One action, not a service: route, roles and client all work per action. A service (`ChecklistAi`) stays
    ordinary C# that the hole uses. `command` changes an aggregate, `view` and `list` read stored data, `rule` is a pure
    calculation; an operation is the rest: calling another system, making a document, trying something out.
  - **Members.** Fields (the input, checked as a command's are), `route` (default `POST /<operation-in-kebab-case>` below the
    `routePrefix`; on `GET` the inputs outside the path are query parameters), `reads` (loaded and authorized before the hole
    runs: 404, and the read grant's row rules), `returns` a record, a value or `File "<content type>"`, or nothing, and
    `raises`, the context's errors it may answer with, so they are in the document and the client's codes.
  - **What it generates.** The input record, the entry with its role check and problem details, the JSON metadata, the OpenAPI
    operation (`x-tarol-kind: operation`), and the hole, which takes services through its constructor:

    ```csharp
    // generated
    [Endpoint("POST /api/checklist-draft", Raises = [WorkbookErrors.AiUnavailable])]
    public sealed partial class DraftChecklistOperation : IOperation<DraftChecklist, DraftResult>
    {
        public partial Task<Result<DraftResult>> Run(DraftChecklist input, ChangeContext context, CancellationToken cancellationToken);
    }

    // yours
    public sealed partial class DraftChecklistOperation(ChecklistAi ai)
    {
        public async partial Task<Result<DraftResult>> Run(DraftChecklist input, ChangeContext context, CancellationToken cancellationToken) => …;
    }
    ```

    The build fails until the body is written, as for every hole; the host starts only when its services are registered.
  - **It changes nothing by itself.** An operation that has to change an aggregate runs a command through the pipeline, so
    every change stays an event with its actor, its guards and its idempotency. The operation itself has no idempotency: the
    same request twice runs twice, which the skill has to say (an AI call costs money).
  - **A new error kind `unavailable`** (503), Tarol-Net's `Error.Unavailable`, which the model has no word for.
  - **`tarol check` refuses**: an operation no role may execute (as for a command), `emits`, `transitions` or `guard` in it, an
    operation without `implemented in code`, `returns` a type with personal data that isn't read from a stored aggregate, and
    two entries on one route.
  - **Large return types** stay in C#: `returns` may name an `extern record` (Workbook's parse result is a tree), typed in
    the browser from the OpenAPI document.
  - **Frameworks first**: Tarol-Net's `[Endpoint]` took changes, views, file views and lists only (N-47), and tarol-codegen
    refused an unknown `x-tarol-kind` (S-22). Both are built; a model with an `operation` needs the release that has them.
  - **Built differently from the sketch**: `Run` takes Tarol-Net's `ChangeContext`, which already holds the actor, the time and
    the read aggregates, instead of a type of its own; `[Endpoint]` is on the operation's class, not on its input; the check for
    two entries on one route covers commands, views and lists too, because two creating commands of one aggregate had the same
    default route and nothing said so.
  - **Not chosen**: a `service` with methods (grants would name a class, and its methods would need all of the above anyway);
    declaring the parser's classes in the model (everything written twice); a command without events (it would load, lock
    and audit for nothing, and "a command changes something" would no longer hold).

- **D-76 `let` in a command: a value computed once** (built 2026-12-24).

  ```text
  record ParsedDraft { definition: Text?  items: Int }
  rule parseDraft(source: ChecklistSource) -> ParsedDraft implemented in code

  command PublishChecklist on Checklist {
    transitions Draft, Published -> Published
    let parsed = parseDraft(draft)
    guard changed: publishedSource == null or publishedSource != draft raises NothingToPublish
    guard readable: parsed.definition != null raises DraftInvalid
    emits Published {
      currentVersion <- currentVersion + 1
      publishedSource <- draft
      definition <- parsed.definition
      itemCount <- parsed.items
      publishedAt <- now
    }
  }
  ```

  - **Meaning.** `let name = expression`, computed once, after the frozen check, `skip when` and the transition check, and
    before the first guard. Guards, `emits … when` and mappings read it. It keeps its value while the command's events are
    applied, unlike a state field, which an event changes. A later `let` may read an earlier one.
  - **What it generates**: a local variable. No stored shape, no public API.
  - **What it brings.** `PublishChecklist` leaves the code: the refusals, the step that stays in `Published` (D-73), the event
    and its fields are in the model and checked by it, the frozen state is refused by the generated check instead of by hand,
    and only the parse stays a hole, a pure function that is easy to test.
  - **`tarol check` refuses**: a name that is an input, a field, a read or a load; reading it in `skip when`; one that nothing
    reads; `let` in a command `implemented in code`.
  - **Presence**: a guard `parsed.definition != null` makes it present in the guards and events after it. Only for a `let`: a
    state field may be changed by the command's own events. A guard that raises a `confirm` error proves nothing, since the
    user may answer yes.
  - **Refused too**: the aggregate's entities as a value, since the events change them in place.
  - **Not chosen**: calling the rule in each place (Workbook would parse the text three times per publication); `loads`,
    which exists for reading other data before the decision and is asynchronous.

**`let` proved** (2026-12-24): in a copy of Workbook, `PublishChecklist` moved into the model as above and its hand-written body
became the one rule `parseDraft`; Workbook's 256 .NET tests passed unchanged.

**Order and proof.** `let` first: it needs no framework change. Then N-47, S-22 and `operation`. The proof for both is Workbook:
its four entries and `PublishChecklist` move into the model with the same answers over HTTP, its own tests unchanged. What
doesn't fit changes the design, not Workbook.

**`operation` proved** (2026-12-24): in a copy of Workbook the four hand-written entries became four operations; its 256 .NET
tests passed unchanged, and both hosts, seeded alike, answered the same requests. The language's description and the PDFs (with
and without the trail) came out the same, and so did the preview, except that members without a value are now written as `null`.
What differs: a refusal carries a code and field errors; an AI that fails is 503 `Workbook.AiUnavailable`, not 502; a body over
Tarol-Net's `MaxBody` (64 KiB by default) is 413 before its length is checked; `?changes=true`, the trail's earlier name, isn't
read. The hole must be in the context's project, so the PDF writer became an interface there that the host implements.

**The owner's answers** ("yes agree with all four", 2026-12-24)

1. The words `operation` and `let`. Proposal: both as written.
2. May an operation run commands? Proposal: yes, through the pipeline only.
3. Is `raises` required to be complete? Proposal: `tarol check` can't see the hole, so the generated entry logs an error code
   that isn't declared and answers it anyway.
4. Should operations appear in the UI manifest (a button, a form)? Proposal: not yet; the typed client is enough for Workbook.

- **D-80 The packages are on the public registries too** (2026-12-25, owner: "Soll auch dort erscheinen"): `@clorat/tarol` on
  registry.npmjs.org besides GitHub Packages, by trusted publishing, once the owner has set it up
  ([roll-forward.md](roll-forward.md)). It changes the registry part of D-37 only; licence and lockstep stay. Tarol-Net does the
  same with nuget.org (RL-11), Tarol-Svelte with npm (SV-52).
- **D-83 `person rita: Rider`: who plays in the tests, and access decided for them** (2026-12-25, owner: "add what you think is
  needed", for scenarios of several people in Tarol Lens). A step `by rita` runs through the generated role map and row rules,
  so a test can say "a rider may not": until now a test's pipeline had no principal, and `by` was only a name.
  - *One declaration, three uses*: the generated .NET test, `tarol-lens test` on the running product (which had to guess the
    roles from the grants), and the people somebody sees side by side in Tarol Lens.
  - *`by` a name nobody has is refused once the model declares people.* The alternative, running it unchecked as before, would
    turn a misspelt name into a test that checks less than it says. A model adopts people as a whole; one without them keeps
    its tests unchanged.
  - *By claim, not by role*: a person's claims count in every context, as a token's do.
  - *Not chosen*: roles on the step (`by rita as Rider`), which every step would repeat; the people in a file of Tarol Lens,
    which the .NET tests couldn't read.
- **D-84 `then waits X` and `then runs X`: the order of reactions in a test** (2026-12-25, with D-83). A scenario is what happens
  between two reactions: the bike is back and the invoice isn't written. `then reactions` runs all of them, so that moment
  couldn't be said. Tarol-Net's `ReactionTest` gets `Waiting()`, `Run(reaction)` and an authorization for D-83 (N-52).
- **D-85 A scenario is a `test`** (2026-12-25, owner: "let a scenario be a test"). What Tarol Lens records and plays is a test of
  the model, with the words of a test; there is no second construct. What a scenario needs and a test can't say is added to the
  test, as D-83 and D-84 do.
- **D-86 `then emits Issued { … } -> bill`: a name for what a reaction created** (2026-12-25, for D-85; owner: "you can update
  the language as necessary"). The next step of nearly every scenario acts on it (the invoice is paid, the task is done), and
  only a creating step could give a name. The event is where the test learns of it, so the name stands there; a line of its own
  (`let bill = …`) would need a way to find the aggregate again.
- **D-87 `from OtherTest`: a test starts where another one ended** (2026-12-25, with D-86). A saved state is a test: it is
  played through the domain on every version, so it can't go stale as a database dump does. The steps are copied into the
  generated test, which reads and fails on its own. First line only, and of the same context: a state put together from two
  tests would need rules for their names and clocks.
  - *Not chosen*: a word to deliver an event a second time. A generated reaction is keyed by its event, so the second delivery
    records nothing, always; a line that can't fail checks nothing.
  - *Later*: the outside systems of a scenario (who sends which webhook), once a second product needs them.
- **D-88 `signIn within 5 min with secondFactor`: a command for which the person signs in again** (2026-12-26, owner: "this is something for
  Tarol: a reauthentication, best case with 2 factor", for releasing a checklist version in Tarol Workbook). Built as Tarol-Net's
  `FreshSignIn` (N-53) and Tarol-Svelte's "Sign in again" (S-24).
  - *On the command, not on the grant*: the act is sensitive whoever does it; on `can execute` a second role would forget it.
  - *The second factor is said in the model*, the values that prove one are the host's (`roles.SignIn.SecondFactors`), as they depend on the
    identity provider.
  - *A command may name its factors* (`with hwk, mfa`; owner, same day: "per command what is fine, what we expect"). `pwd` is refused, as a
    password is no second factor.
  - *`email`* (owner, same day: "tarol should provide a default way via email"): Tarol-Net's one-time code by e-mail (N-54). Never part of
    `secondFactor`'s default: whoever has the person's open browser often has their mailbox too.
  - *Not chosen*: a password field in the form. The application would see passwords, and Entra ID's second factor can't be asked that way.
  - *Limit*: the sign-in proves who is there, not that they agreed to this one change; within the time it holds for the next one too.
- **D-90 `isRole(x)`: whether a text is one of the model's roles** (2026-12-31, on the owner's standing instruction to follow our
  recommendations; needed by Tarol Meridian, whose guard listed its roles a second time). Where a tenant names roles or duties of its own,
  a new one must not take the name of a role the model has: it would be granted what that role may do.
  - *The claims, written out*: `key.Value is "administrator" or "editor"`, of every context (D-83: a claim counts in each), sorted. The
    generated line changes when a role is added, which a review sees; there is no list to look up when the application runs.
  - *Refused where the answer is kept*: a `derived` member, an event's `apply` and list changes, a rollup's `where`, a finding, and a rule, which
    those may call. A role added later would leave stored rows and replayed state with the old answer, and no version would say so.
  - *Not chosen*: a constant with the claims (`roles`), which would invite to compute with them; the caller's roles, which are `role … can
    execute`'s to decide.
- **D-91 What a screen knows about a column and a command: `hidden`, `states`, `help`** (2026-12-31, on the owner's standing instruction to
  follow our recommendations; needed by Tarol Meridian, whose app hid columns and buttons by hand).
  - *`columns name, mayCreate hidden`* changes the manifest only: the column stays in the row, in the endpoint's answer and in its
    filters, so neither the projection nor the lock changes. **It is no protection**, and the skill says so. In the manifest `columns` stays
    a list of names, and a hidden one is `{ "name": …, "hidden": true }` there: Tarol-Svelte reads both, and a model without `hidden`
    keeps its `columns` as they were. Refused where a person needs the column: a sort, a copy, a picker's label, every column of a list.
  - *`states` of an action* is what the model says for certain: the from-states of `transitions`, else the states not frozen. A guard's
    `state in (…)` isn't read out of its condition: half of a condition would offer or hide a button wrongly, and the command answers anyway.
  - *`help en "…"`* is a text beside `label`, with a key beside its label's (`command.<Name>.help`). It is written for the person who runs the
    command, so the `///` comment, written for who reads the model, doesn't become it.
- **D-92 Upcasts that copy, that read another event, or that are code** (2026-12-31, on the owner's standing instruction to follow our
  recommendations; D-77 left it open; Tarol Meridian needed it). An upcast could set literals and rename
  fields. Meridian split one list of roles into three and gave the event a new name; it wrote both upcasters by hand, and nothing held the model
  to them.
  - *`x <- event.old`* reads the payload as stored, not as the steps before left it: the order of the steps then doesn't matter, and two
    fields can swap. A list the payload lacks is `[]`, as a missing list is nothing to a reader. The source goes when nobody reads it any more.
  - *`level <- High`* is checked against the enum. The text `"High"` still works: a stored value is a text, and older models have it.
  - *`upcast from Defined 1 { … }`* stands in the event that takes the place, not at the one that is gone: that one is no longer in the model.
    Its newest block reads as **version 1** of that event, not as the current one, so the block needs no change when the event
    gets its next version (the rule of D-77: a block stays as it was written). The lock records what an event read (`was`), or the next
    release could drop the block and the store would hold events nobody reads.
  - *`implemented in code`* for one block, not an expression language in the steps: taking a text apart or choosing by a value is a program,
    and C# has a debugger for it. The generated `partial` method doesn't build until it is written.
  - *Personal data copies only to personal data.* Tarol-Net opens sealed values before the upcasters, so a copy to a plain field would
    end up unsealed in state, lists and logs, out of an erasure's reach. The same holds for `rename`, and for a field that
    keeps its name and loses its mark while no step names it; neither was checked. What the lock doesn't know (a version older than the
    release's, code) isn't checked, so a field that was marked by mistake loses its mark in a block `implemented in code`.
  - *A copy's type is compared by how JSON writes it* (text, number, yes/no, record), not by name: a text may well hold an enum's member or
    a date, and only a test with a stored payload can tell.
  - *The history keeps the old name's text*: an audit row holds the alias of its day, so `messages.ts` has the new event's text under both.
  - *Not built*: renaming an aggregate or an entity (its stream type is in the store), an event that moves to another aggregate, dropping an event
    without a successor, and a check that a released block's steps stay as they were (D-77 left that open too).
- **D-93 The change log knows which item of a list an event is about** (2026-12-31, on the owner's standing instruction to follow our
  recommendations; needed by Tarol Meridian, whose facets hold a list of fields). The log compared a field with whichever field an event named
  before it. Tarol-Net's `[AuditItem]` (N-58) tells them apart.
  - *No syntax*: the events say it already, `… where f => f.key == event.key`. A list's key is the one member its events find records by. Were it a
    word, a model that forgets it would go on with a wrong "before", and nobody would see that.
  - *Not guessed where the events don't agree*: two members, or one here and another there, leave the list as it was. An `add` alone says
    nothing about a key, so notes that are only added stay as they were.
  - *`[AuditRemoved]` only for an event that says nothing but the key*: the log writes one row for a removal, and a reason in the event would be
    lost. Such an event keeps its fields, and a key used again after it is compared with the item removed.
  - *Not where an event about an item says something about the whole object too* (`LineAdded { line, qty, total }` with a `total` in the
    state). The log compares every value of a marked event with the item's last one, so the total would have a wrong "before", or no row though it
    changed. Then no event of the list is marked: were it that event alone, the others would compare with what the item was before it.
  - *Not checked*: that the member is unique in the list. Where it isn't, `item` names the group the events change together.
- **D-94 `search name, key` in a list** (2026-12-31, on the owner's standing instruction to follow our recommendations; BC-30 of Tarol-Svelte,
  needed by Tarol Atlas and Tarol Meridian). A list could be filtered by whole values only, so an app looked through its rows in the browser or set up
  global search for one box. Built on Tarol-Net's `[Contains]` (N-59).
  - *One line of the list, one parameter `q`*, not a mark on each column and not a parameter per column: a person types one text into one box, and
    the row fits when any of the columns has it.
  - *A word of its own beside `searchable`*: `searchable` puts an aggregate into the global index, with weights and rank; `search` stores
    nothing and looks into the rows a list has. §18 says which to take.
  - *The texts of the row only*. An enum or a state would be found by its name in the code, not by its label; a `User` by an id nobody types.
    Both are refused, with what to do instead.
  - *Personal data is refused*: the row keeps it sealed, so a part of it is never found.
  - *Hidden columns may be searched*: the row carries them anyway (D-91).
- **D-95 A formatted text is a type: `FormattedText`, and what it allows stands at the field that stores it** (2026-12-31, on the owner's standing
  instruction to follow our recommendations; the owner decided the same day that Tarol gets its own editor and format, Tarol-Net's
  `Tarol.RichText` and Tarol-Svelte's `@clorat/tarol-richtext`). Without it a model named the type by `extern record`, and nothing said what a
  field allows, nor that a command checks it.
  - *A builtin, like `Photo`*: the value checks its own shape in JSON, so the model needs its name and no members. A required text starts empty and
    an optional one absent, both without `Option`: the package's converter sits on the class.
  - *The rules in the parentheses where other constraints stand* (`text: FormattedText (headings 1..2, lists, max 5000)`), once, at the stored
    field. Two commands that write one field can't differ then, and the form gets the same rules through the manifest. The words are read by the check, not
    the grammar, so none of them becomes a keyword that a field can no longer be called.
  - *`(rules in code)`* for an application whose administrators define the field. The smallest thing that says it: the model names no rules it doesn't
    know, and a command that writes the field is code. A model that says nothing is refused: a text would be stored unchecked.
  - *The generated command checks against the stored text*, as only what is new is judged. So it is offered where the model finds that text: a field of the
    aggregate, or a new entity. An existing entity's text is code.
  - *What a text names is looked up by a hole* (`KnownTargets`), with a reader and no services. Whether a thing is there for this person is the
    application's knowledge. Not generated from `targets "guide"`: the word is the application's, not an aggregate's name, and rights hang on it.
  - *`mark(text)`* is a function, not a rule of the type: whether two people may overwrite each other is the application's decision, and a guard says it
    with a text of its own. `If-Match` would refuse because of any other change to the aggregate.
  - *Not chosen*: rules at the command or the event (said twice, and they drift), new keywords, targets as references to aggregates (one kind of
    target may be several aggregates, or none), a file with the rules beside the model.
  - *The rules aren't in `tarol.lock.json`*: a stored text is never refused because of them.
- **D-96 `reads Rental at rental` reads what the aggregate stores, never an input** (2027-01-01, a fault found in use, decided on the owner's
  standing instruction to follow our recommendations). `tarol check` took a stored field after `at`, and the generator made an input of it
  (`[Read] Id<Rental> Rental`): the caller could name another rental, and a guard asked about that one.
  - *Loaded from the state, not refused*: Tarol-Net has a way a person would write, `ILoads<T, TData>`, whose `Load` loads the aggregate and
    then what it names. Nothing of it reaches the input, the OpenAPI document or a form.
  - *The name decides, without a new word*: `input.x` is the caller's and a bare `x` the state's in every other expression of a command.
  - *Refused where such a change can't load it* (a second one, beside `loads` or a counted list, on a `perTenant` aggregate, with `orStart`),
    with what to write instead. Making it an input there would be the fault again. N-63 asks Tarol-Net for a declared read, which lifts this.
  - *A missing one is 422 `X.NotFound`*, as for a read at an input.
  - *In a fan-out over a list's rows such a change says its target* (`IChange<Lesson>.Target => Lesson`): without it Tarol-Net keys the change
    by its place among the rows, and a retry skipped a row once an earlier change had left the filter. Not in a fan-out over a list the event
    carries: its places never move, and it may name one aggregate twice. N-64 asks Tarol-Net to refuse the missing target.
  - *The other `at` are checked too*: no such input, one of another type and a path over a reference made an input out of nothing.
    A bare `Guid` is refused like any other type, as an `operation` does.
  - *Not chosen*: reading two into a tuple (the generated code would be the first to do so, and N-63 makes it needless); a warning for
    `reads X at input.x` where the aggregate stores an `x` (moving something to another `x` is exactly that).
- **D-97 A command with a formatted text has its own limit, and the events keep its pictures** (2027-01-01, on the owner's standing instruction
  to follow our recommendations). The host had to know both: a long text was refused with 413 until it raised the limit of every command, and
  the pictures of a saved text were deleted after a week until somebody wrote which events keep them.
  - *The limit is `3 * TextLimits.MaxBytes` for each text, and 64 KiB for the rest.* `MaxBytes` bounds what the page sends. A client that writes every letter
    beyond ASCII as `\uXXXX`, as Python's `json` does, makes at most three times as much: two bytes become six, three six, four twelve. Measured with the
    longest text in 13 scripts, and of quotes and backslashes. A client that also writes `<` or `'` as `\u00XX`, as .NET's default does, can
    still get a 413 for a text near the limit that is full of them, where one byte becomes six; so can one that indents the JSON of such a text. Six
    times as much for every text would only serve those.
  - *`max 5000` doesn't lower it*: it counts letters. 5,000 letters, each with another look than the one before it, are about 130,000 bytes.
  - *No word for the limit of any other command*: nobody needs one. The host's own number stays for them (`ChangeEndpointOptions.MaxBody`),
    and no longer counts for a command with a text.
  - *Every event whose text may show a picture keeps it*, also where the model can't tell: rules in code, an own kind with pictures in its data, a text that
    code puts into an event. Too many cost nothing; one too few deletes the pictures of a saved text. Where the rules allow no pictures, nothing is written.
  - *Not an `extern` aggregate's*: its application may keep them already, and an event that names a picture in two scopes is refused, as it was uploaded
    for one. `tarol generate` says that they are its own to keep, and the same for a command in code whose event the model doesn't know.
  - *A reaction that copies a text with pictures to another aggregate is refused by `tarol check`*: no retry can make the picture usable in the other
    scope, and nobody reads the refusal. So is one whose text may hold what the other field doesn't allow. A warning where only code knows.
  - *`images` taken away later*: nothing in the model or the lock remembers it, so `generate` says it at the moment the scope leaves the generated file.
  - *The scope is the aggregate, not the field*: two texts in one event, `apply issued <- text` and a renamed field or entity keep their pictures.
    Whoever reads the aggregate may see the pictures of each of its texts; a text for fewer people belongs in an aggregate of its own.
  - *The host calls `Add<Context>Files()`*, not the module: with it a host needs a blob store and a key store, and one without pictures has neither.
    `tarol generate` names the two calls, and with the first one Tarol-Net refuses to start without the second.
  - *The endpoints stay the application's*: who may upload and who may read hangs on its rights, and an upload comes before there is a command.
  - *`KnownTargets` still decides about pictures.* It has no services, so it can't ask the store; the commit does, for the whole text (N-65).
- **D-98 `PlanSheets` and `PlaceOnPlan` are types of the language** (2027-01-01, on the owner's standing instruction to follow our recommendations). Tarol-Net's
  `Tarol.Plans` checks a plan and a place; what it must be given is what a person forgets: the stored value, the things from the state, the files, and the events that keep them.
  - *Said once, where it is stored*, as for a formatted text (D-95): `PlanSheets? (max 12)`, `PlaceOnPlan? (on area, area.station)`, `(on this with model.drawings)`, `(rules in code)`.
    `this` is the aggregate, and `with` starts at the thing whose sheets it names.
  - *Taking off is a command of its own.* JSON clients and the OpenAPI document can't tell `null` from a member that is missing, so an optional input would take a thing off, or
    remove a whole plan, whenever a client forgets it. `tarol check` refuses it, and an event that would do the same without a word. Two commands are also two rights, two
    buttons and two names in the history. Optional only where the record of a place is made with it.
  - *The things come from the state, never from the request*, and are loaded only for a new place. One that is gone is left out (`Place.NotHere`), no 500.
  - *`kind` only where the things are of several aggregates*, and the lock notes it: a stored place without the kind would count nowhere after a second aggregate came, so that
    is a new version of the event with an upcast in code. A record is read from its stored state, which no upcast reached as long as its fields stay the same, so the field has another
    name there once the place has a kind (`[StateName]`). Tarol-Net's schema of a state now says it for every event (N-69), so the name is no longer needed. It stays for now, as it is in the states of
    0.8.0-beta.18. Another name would have each such record read from its events again, and the sweep of files wait for that. Where a place had its kind from the event's version 1, that is for nothing.
    Where the kind came with version 2 or above, N-69 has these states read again once anyway: there dropping the name costs nothing more in the release that brings N-69, and only in that one.
  - *One place, one record.* A command may change two entities, but its place goes to one of them, and is checked against that one's stored place and things.
  - *`related Pumps on plan by area`, not `… by area on plan`*: a row action may follow (`on dents: …`), and the `on` after the column would be taken for it. `plan` is no keyword, and
    always that word, whatever the field is called.
  - *A list gets `placeOf` and `placeSheet` by itself.* They follow from the place, so the lock doesn't hold them.
  - *The list names the columns of everything a place may be on*, or `tarol check` says which to add: without them a page calls "no longer on the plan" what is on another.
  - *A scope of its own for a plan's pictures* (`PlanScopeOf`), beside the one for texts: who reads a plan need not be who reads the aggregate's texts.
  - *Without `Add<Context>Files()` no plan is saved.* Its pictures would be gone a week later, and nobody would know why; a 500 that names the call is seen on the first try.
  - *The endpoints stay the application's* (D-97), and no command gets a larger request: a plan of 50 sheets with long names fits in Tarol-Net's 64 KiB.
  - *The manifest says the way, not only the fact*: the references that lead to a plan and the views that answer each, so that the default pages find what a place is on without code.
  - *A column copied over a reference that is an id itself (`area.station`) is a reference* in the manifest. As a copy it linked to the area and showed the id.
  - *Entities are rows* for `on dents: MendDent { dent <- row.id }`. Nothing else could offer a command on one before the record has a plan.
  - *One warning only*: a form for a place that nobody who may use it can read the plan for. More of them would fire for models that are meant so.
  - *Accepted*: who may place something learns which sheets and things exist, and a sheet's proportions.
  - *Not yet*: a place given when its aggregate is made (N-61), a word for one in the model's tests (L10), and the drawings for who may read the thing but not its type (L9).
- **D-99 A plan and a place are members of a record, with `(rules in code)` as the one rule** (2027-01-01, on the owner's standing instruction to follow our recommendations). An application
  whose fields are defined at run time stores the value of any of them in one record. D-98 refused that, so the record had to be an `extern` one, written in C# with its JSON and its rules.
  - *The rule is written although there is no other.* Every other plan and place of a model is checked by what is generated. Who reads the record must see that this one isn't, and who writes it must
    have thought of it. `max` and `on …` are refused: a record doesn't say what it is stored with, and a number there would promise a check that nobody makes.
  - *Nor does `Started` require one where a command starts its aggregate by its key*, a plain plan or place included: it is stored as it was sent before the command's code runs, and that code, which
    compares with what is stored, would find it there and ask nothing. A task's outcome holds none, because the model writes its command and the event that follows.
  - *A command that stores one is `implemented in code`*, as with a text whose rules are in code. As the model writes it, it would store the size that a request claims for a picture, and a place on
    anything. What is stored already may be taken on, and `null` stored.
  - *No half of the file store is generated.* Which events may hold a plan is known, and `tarol generate` names them; the scope isn't, and a `KeepFiles` with a scope the application doesn't use would
    look right and keep nothing.
  - *The manifest says nothing of them*, so the default pages offer neither. The OpenAPI document has both types, so the typed client has them too.
  - *No row holds a plan*, also inside a record: a list would load up to 64 KiB for each row. One with a place may be shown; `placeOf` and `placeSheet` exist for a place that is a field only.
  - *An `extern record` needs no rule, and one that names a plan or a place is held to the same*: its C# may check the value itself, but not ask the file store. `tarol import` still names such a
    record without its members, so that importing again doesn't refuse a model that passed; who wants the checks writes the members.
  - *Not chosen*: `List<PlanSheets>` (a record in the list says which is which). The language has no map, so none of them either.
