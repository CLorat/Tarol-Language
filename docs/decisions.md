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
  refused with the form to write, not evaluated somewhere else. Reverse questions (`any(Links where target == c)`) are
  specified and refused until the generator writes Tarol-Net's rollup columns (merged in Tarol-Net #162; N-23); until
  then a finding is `implemented in code`, like a guard or a rule. The severity may depend on the item, never on the clock; the values of the message are printable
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
- **D-41 Contexts that react to each other share one project.** *Replaced by D-46 (Dec 7, 2026).* C# projects can't reference each other both ways, and Tarol-Net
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

### Contracts between bounded contexts (Dec 7, 2026)

- **D-46 Contexts talk only through contracts, and each context is its own project** (owner, 2026-12-07; replaces D-41).
  Each bounded context has a public interface made of contracts, and other contexts use only those. There are three kinds:

  | Contract | Owner | Sync/async | Use for |
  | --- | --- | --- | --- |
  | Event | The sender | async (outbox and inbox) | Everything that happened between contexts. This is the default |
  | Query | The context that has the data | sync | Composing screens and the API, and checks while a command runs. Never in a reaction |
  | Command | The context that does the work | sync or async | A request the receiver may refuse (rare). The caller gets accepted, or refused with a reason |

  - Domain events stay nested in their aggregate and private to their context. Their stored names don't change, so nothing
    needs pinning.
  - Contract events are separate, versioned records named `<context>.<name>`, e.g. `quality-events.quality-event-ended` v1.
    The generator maps each one from a domain event and enriches it with the sender's state, so receivers don't need copies
    just to learn context.
  - A contract query is a list or view that the owning context marks as public. It is generated as a `.Port` interface in
    Contracts, with an `.Adapter` in the owner that reads the owner's own read model. Unmarked lists stay internal.
  - A contract command is defined by the context that executes it. It maps to one of that context's changes and runs as a
    system actor.
  - A reaction that needs another context's data keeps its own projection (`Projections/` in Tarol-Net's layout), built from
    that context's contract events. It never queries.
  - Projects:
    - one `<App>.Contracts` project, with a folder per context for its events, query ports with their rows, and commands;
    - one project per context (`<App>.<Context>`), each one Tarol module, referencing only Contracts;
    - the host, which references them all.

    There are no project cycles. This follows rule 1 of Tarol-Net's `tarol-application-layout` skill.
  - Why: D-41's shared project let any context react to any other's domain events and read their types. That made a stored
    event's shape a promise to every other context, and the contexts could not be split. Contracts make the promise explicit,
    versioned and checked by the lock, and the projects make the boundary something the compiler enforces.

### Contract queries (Dec 7, 2026)

- **D-47 A contract query is a versioned question answered from one of the owner's lists, and only views ask it** (details of
  D-46 decided while building it for ThermoSphere's temperature report, gap 64; the owner may revise them).
  - Syntax: `contract query FlowQualityEvents v1 (flow) from QualityEvents { start  end  counts  state }`. The parameters are
    filters of the list, the columns are its columns. A parameter is required; the state is no parameter for now.
  - It is generated as `FlowQualityEventsV1` (the query), `FlowQualityEventsV1Row` and `IFlowQualityEventsV1Port` in the
    Contracts project, and as `FlowQualityEventsV1Adapter` in the owner, which reads the list's read store with the parameters
    as filters, every page, in the asker's tenant. `Add<Context>Contracts` registers the owner's adapters; the host calls it.
  - Values travel as the list's row stores them: an id as an id (the Contracts project's marker), a value object as its base
    value, an enum as the enum (shared into Contracts), the state as its name. A column that is personal data, a list or a record
    is refused, so a query carries no personal data and needs no copy of the owner's records in Contracts.
  - `asks QualityEvents.FlowQualityEvents(flow) as qualityEvents` in a view: the arguments are the view aggregate's fields or
    its `id`, of the parameters' types. The view gets an asynchronous factory (Tarol-Net N-32) and answers what the owner's list
    holds when it is read, with an ETag by content.
  - A command never asks: in a reaction the check says to keep a projection of the other context's contract events (D-46); in a
    person's command it says only views ask for now. Checks while a command runs (D-46's table) wait until a model needs one.
  - The lock records each version's parameters and columns; a released version doesn't change, a change is the next version
    answered beside it, as for contract events.

### Contract commands (Dec 7, 2026)

- **D-48 A contract command is an internal change of the receiver, sent in process through a port or as a message under the
  sender's prefix** (details of D-46 decided while building it; the owner may revise them).
  - Syntax in the receiver: `contract command CheckBike v1 -> RequestBikeCheck`. The change is `internal` (it runs as a system
    actor, as a reaction does) and takes an id and inputs: no key, `reads`, `loads`, schedule, hole or personal data for now.
    The fields are the target's id, named after the aggregate, and the inputs.
  - Generated: `CheckBikeV1` and `ICheckBikeV1Port.Send(command, tenant, key, ct)` returning `Result` (accepted, or refused
    with the reason) in Contracts; in the receiver a `From(CheckBikeV1)` factory on the change and `CheckBikeV1Adapter`, which
    runs it through the change pipeline as the system actor `<Context>` and runs one key once. `Add<Context>Contracts`
    registers it.
  - Async: the sender says `send Workshop.CheckBike from Rental.BikeCheckAsked { … }`, filled as a contract event is, and
    publishes it when the event commits. The message type is `<sender>.<receiver>.<command>` (`rentals.workshop.check-bike`):
    Tarol-Net trusts a message's prefix as its source and lets a system publish under its own prefix only (TMSG005), so the
    receiver consumes one message type per sending context, all as the change's one consumer (TMSG007).
  - Sync: hand-written code (a host's anti-corruption layer, a test) calls the port. A model's command doesn't send in process:
    that would be a command that asks another context (D-47).
  - Use it only for a real request the receiver may refuse. The rentals example has one (the station asks the workshop to check
    a bike that is out); ThermoSphere has none yet: what its contexts tell each other is what happened, so contract events.
  - The lock records each version's fields with the contract events (`workshop.check-bike@1`).
