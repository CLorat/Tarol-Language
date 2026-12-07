# Changelog

All notable changes to `@clorat/tarol`, the Tarol language and its generators. The format follows Keep a Changelog; versions
follow SemVer and move in lockstep with Tarol-Net and Tarol-Svelte (D-37): `@clorat/tarol@X` generates code for Tarol-Net `X`.

## [Unreleased]

### Contract events between contexts (D-46)

#### Added

- `contract event Name v1 from Agg.Event { field  field <- expr }`: a versioned record other contexts react to, mapped from a
  domain event and the aggregate's state after it (Tarol-Net `[Publishes<T>]`, N-28). A receiver writes
  `reactsTo Context.Name`; the reaction is a `[Consumes]` factory, a fan-out returns several changes (N-29).
- A Contracts project (`<App>.Contracts`, a folder per context): the contract records, the values, enums and records another
  context names, and a marker class per aggregate another context names by id.
- `tarol.lock.json` records each contract version's fields; `tarol check` refuses a change to a released version or its
  removal (gap 54).

#### Changed

- Each context is a project of its own (`projects` maps a context to its folder), referencing only the Contracts project;
  D-41's shared project is gone. Two contexts in one folder are refused.
- `tarol check` refuses `event … published`, a reaction to another context's domain event, a contract field the sender
  can't fill (or reads `now`, `today`, `currentUser`, or personal data), and a shared type that would make the projects
  reference each other (extern types, records with checks or derived members, a record naming its own context's aggregate).
- Needs Tarol-Net's next preview after `0.1.0-preview.17` (N-28 to N-32).

### Contract queries and commands (D-47, D-48)

#### Added

- `contract query Name v1 (filter, …) from List { column … }`: a question another context asks, answered from one of the
  owner's lists. Generated as the query, its row and `I<Name>V1Port` in the Contracts project and an adapter in the owner
  that reads the list's store, every page, in the asker's tenant.
- `asks Context.Query(arg, …) as member` in a view: the view's factory asks the port as it is read (Tarol-Net N-32) and shows
  the rows. `tarol check` refuses `asks` in a reaction (keep a projection of contract events) and in a person's command.
- `contract command Name v1 -> Change`: a request another context sends, run as the receiver's internal change by a system
  actor. Generated as the command and `I<Name>V1Port.Send(…)` (accepted, or refused with the reason) in Contracts, the
  receiver's adapter and a `[Consumes]` factory on the change.
- `send Context.Command from Agg.Event { … }`: the sender publishes the command when its event commits, under its own prefix
  (`rentals.workshop.check-bike`).
- `Add<Context>Contracts(IServiceCollection)` registers a context's adapters; the host calls it.
- `tarol.lock.json` records each query version's parameters and columns and each command version's fields; a released
  version doesn't change.

## [0.1.0]

The first release of `@clorat/tarol` on GitHub Packages (D-37), licensed like Tarol-Net and Tarol-Svelte (AGPL-3.0-only plus
the owner's commercial licence). Its first pre-release is `0.1.0-preview.15`, the Tarol-Net and Tarol-Svelte version it
generates code for (lockstep); there are no earlier packages.

### In 0.1.0-preview.18: ThermoSphere's live monitoring, entry states, navigation groups

#### Added and fixed

- `navigation group "Assets" en "Assets" de "Anlagen"`: a group's heading is `nav.<group>` in `messages.ts` (Tarol-Svelte
  S-8); `tarol check` refuses two screens that translate one group differently.
- Another context's enum member in an expression: `Fleet.Kind.Reefer`.
- A finding's kebab-case code may contain a keyword after a `-` (`quality-event-open`).
- `tarol check` refuses a lambda parameter or `for each` element named `e` in an event's statements or a reaction's
  mappings, where the generated C# names the event `e` (it failed to build).
- `event.stream` is the id of the aggregate that raised the event, not a `Guid`: `if … then event.stream else parent` types.
- `tarol check` types every reaction's mappings, not only a fan-out's: `sensor <- event.stream` from an aggregate keyed by
  a sensor is refused (its id is derived from the key, it is not the sensor's id); carry the key on the event instead.
- `add list for each t in event.items { … }` adds one record per element; in an `update … where` mapping a bare name of the
  element's field reads the element.
- `states … X entry`: a creating command may also start in X (Tarol-Net `[Entry]`, N-26), e.g. a deviation proposed by the
  system or raised by a person. `tarol check` refuses a creation into a state that is neither initial nor `entry`.
- A command whose `skip when` reads an input that no guard or emit reads passes that input to its behaviour (the generated C#
  named an unknown variable, CS0103).
- Fan-out (N-8): `reactsTo A.E for each x in event.list [where c] [times n] [numbered i] { … }` runs the change once per
  element of a list the event carries, as an `[OnEvent]` factory that returns `IEnumerable<C>`. `tarol check` refuses a
  source that is no list, a `where` that is no condition, a `times` that is no whole number, a name the factory uses and
  `after` with `for each`.
- `tarol.lock.json` records the last release (`released`): the model is checked against it, not against the last generated
  model, so shapes generated but never released may still change. `tarol release <project> [--none]` records it (`--none`:
  nothing released yet). A lock without it counts as released as a whole, as before.
- `emits E when <condition>`: an event raised only when the condition holds, read after the events emitted before it, so a
  change can evaluate and act in one step instead of a chain of reactions with `skip when`.
- `+` joins text with text or a number (`event.name + " · " + n`); a value object joins as its value.
- A reaction passes a `reads` input in the change's member order (it was passed in the input's order and failed in C#).
- `sum(list, x => duration)` adds durations: the time a list of spans used, e.g. against a budget.
- `tarol check` refuses a state field named like one of its aggregate's events (`detected` and `event Detected`); both are
  members of the C# aggregate.
- A reaction's id of another context's aggregate is written in full: `LogisticsFlow.LogisticsFlow` is also a namespace.
- `if x != null then x else d` reads `x` as present in the then-branch: an optional value with a default.
- `filter(list, x => condition)`: the elements that hold, in order, as a list of the same element; an event can carry
  the part of a list a reaction fans out over.
- Reactions across contexts (D-40): `event X published` and `reactsTo Context.Aggregate.Event`; a mapping to the
  command's aggregate picks the aggregate a reaction changes. Several contexts can share one project (D-41).
- An upcast gives a list the version before lacked an empty list: `upcast from 1 { tags <- [] }`.
- A keyed `orStart` fills `Started`'s required fields beyond the key from the command's inputs of the same name; they were
  `default` before. `tarol check` refuses a starting command without them.
- Reactions: a command found by key gets no target id from its reaction, and an optional event field becomes the optional
  input's nullable value. Both compiled in the model and failed in C#.
- `tarol check` refuses a state field named `id`, `version` or `schema`, which Tarol-Net's stored state reserves.
- `tarol check` refuses a key field that can't be part of a stream id (a `DateTime`, `Decimal` or `Bool`).
- Generated C# for optional values: `null` as a value is `default` (an `Option`'s None, no longer `Some(null)`), a narrowed
  `Option` is unwrapped on the right of `and`, an applied value goes into a row by its own type, a creating command's read of
  its own aggregate type is named `<x>Aggregate`, and a record member in a finding's row is compared as an `Option`.
- An `emits` mapping may read the fields of an aggregate the command `reads`, as a guard may.
- `messages.ts` names a record's members (`field.<Record>.<member>`), and a command input without labels takes the labels
  of its aggregate's field of the same name.

### In 0.1.0-preview.17: lockstep

No change in the language or its generators. Cut so that `@clorat/tarol` matches Tarol-Net and tarol-svelte
`0.1.0-preview.17` (tarol-svelte fixes the change form of a view with a list, CLorat/Tarol-Svelte#83); generated code is the
same as with preview.16.

### In 0.1.0-preview.16: findings for Tarol Atlas

#### Added

* Findings (Tarol-Atlas upstream 08): a code segment may be a keyword (`link-to-retired`); two references are read through
  the copy a list of the middle aggregate holds (`l.target.system.state`); `names` reads a reference `when` compared with
  null; `x == null or …` reads `x` as present on the right (everywhere, like `x != null and …`); a bare enum member compared
  with an enum is that enum's; `days(n)` makes a duration of a whole number, and a date computed from fields
  (`a.rotatedOn + days(a.rotationDays) < today`) is a computed column of the row, read as a range.
* Model tests: `-> x` binds the stream a keyed command (`key (…) orStart`) found or started.

#### Fixed

* A reference followed from an element of a list inside `any`/`all` (`u.framework.category`) passed `tarol check` and
  generated C# that didn't compile (CS1061); it is refused now with what to write instead.
* `then finding … at <date>` generated a `DateOnly` where `FindingClock.At` takes an instant (CS1503); a date is that day's
  start.
* An enum hidden by a finding row's property of the same name (`Authentication? Authentication`) is written with its
  namespace (CS1061).
* `-> x` on a command that neither creates nor is keyed bound nothing and stopped the generator; `tarol check` refuses it.

### In 0.1.0-preview.15: the first package

#### Added

* The `tarol` command (`check`, `generate`, `import`, `--version`) as one bundled file without dependencies or install scripts.
* `tarol generate` writes the `tarol-model` skill into the project (`skills` in `tarol.json`, default `.claude/skills`;
  `false` writes none) as a generated folder, so an app's coding agents get the skill of the installed version.
* `tarol check` and `tarol generate` refuse a project whose `TarolVersion` is not the package's version.
* The language as of this release: aggregates, events, commands, guards, reads (also of optional references), unique keys
  (D-33), frozen states and `unfreezes` (D-35), `emits … from input` (D-36), views, lists with list, derived and copied
  columns and set filters (D-29, D-30, D-34), roles and row rules, rules, tests, screens; partial and extern aggregates and
  `tarol import` beside hand-written C#.
* Findings (D-39): `finding <code> <severity> about <Aggregate> x when … names …` with en/de messages, generated as a
  projection row and a `FindingRule` Tarol-Net reads at query time (`GET /findings`, FD-1 proposed); `then [no] finding … at …`
  in tests; `finding.<code>` texts and `tarolFindings` access in the UI files. Needs Tarol-Net 0.1.0-preview.15.
* Events take texts after their name (`event Started en "Rented" de "Ausgeliehen" { … }`). `messages.ts` carries the change
  history's keys for Tarol-Svelte's ChangeHistory: `event.<Aggregate>[.<Entity>].<Event>` (an event without texts gets a
  readable English name) and `field.<Owner>.<field>` for event and entity fields, and exports `fieldEnums` (D-38).
* Screens from the model for Tarol-Svelte's `ScreenApp`: `screens.ts` exports `app`; the manifest gives each screen's reads
  a route and an aggregate and each action `create` or `change`, and adds `reads` (columns, references, copies), `pickers`,
  `hints` (`multiline`) and `errorFields` (a unique key's 409 at its input). `picker` marks the list a form's reference
  picker searches; `messages.ts` also has `enum.<Aggregate>State.<State>`.
* The `tarol-model` skill as an index and reference files, checked against the grammar (every keyword named, every page's
  model checked).

#### Fixed

* `all(list, x => …)` parses (it is a keyword of `shows all`).
