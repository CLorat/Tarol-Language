# Changelog

All notable changes to `@clorat/tarol`, the Tarol language and its generators. The format follows Keep a Changelog; versions
follow SemVer and move in lockstep with Tarol-Net and Tarol-Svelte (D-37): `@clorat/tarol@X` generates code for Tarol-Net `X`.

## [0.8.0]

Tarol is in beta: used by real applications, and the language and what it generates may still change before 1.0. The first
pre-release is `0.8.0-beta.1`; each pre-release generates code for the Tarol-Net and Tarol-Svelte of its own version
(lockstep).

### In 0.8.0-beta.19: plans and places in a record

#### Added

- `PlanSheets` and `PlaceOnPlan` as members of a record, for an application whose fields are defined at run time: `drawing: PlanSheets? (rules in code)`, `spot: PlaceOnPlan? (rules in code)` (D-99). Nothing
  generated checks them: the command that stores such a record is `implemented in code`, and the pictures' scope, `KeepFiles` and the two endpoints are yours; `tarol generate` names the events. The example's
  `FactSheet.Code.cs` shows all of it. An `extern record` that stood in for one may become a record of the model: remove the C# type, keep
  the members' names, and read a stored event of yours in a test.

#### Changed

- `tarol check` refuses a plan or a place that an aggregate's `Started` requires when a command starts it by its key (`key (…) orStart`). It passed for a plan that is a field (`Started { nr: String  plan: PlanSheets }`) and a
  command `implemented in code`: the plan was stored as it was sent before that code ran, and the code then found it stored already. Leave it out of `Started`, and store the checked one in an event that follows.
- `tarol check` refuses a member named like its own record (`record Plan { plan: … }`), which passed and became C# that doesn't compile (CS0542). Rename one of them.
- Nothing generated changes for N-69, but with the Tarol-Net it belongs to, a stored state follows the versions of its events. An application that has an event in version 2 or above: see that each such version
  has its upcasters from every version that was stored, and call `RebuildStates<T>()` for these aggregates before the first requests, or their first loads are slower and the sweep of files waits. The name
  `place.kind` of a stored place with a kind stays as it is.

#### Fixed

- A command whose guard, skip or value reads only a member of an input (`input.spot.row`) became C# that doesn't compile (CS0103): the input was no parameter of the aggregate's method.
- A place or a plan that is a record's member is an `Option` wherever it is compared, also below an input or in a row.

### In 0.8.0-beta.18: plans, and where something is on one

Needs the Tarol-Net and the Tarol-Svelte of the same version (lockstep): `Tarol.Plans` is new there.

#### Added

- `PlanSheets` and `PlaceOnPlan` (Tarol.Plans; D-98): a plan of a few pictures, and where something is on one. What each allows stands at the field that stores it: `plan: PlanSheets? (max 12)`,
  `place: PlaceOnPlan? (on area, area.station)`, `(on this with model.drawings)` or `(rules in code)`. The command that writes one is checked against what is stored; a place's things are loaded from the
  state, never from the request, and 400 names the input. Taking something off is a command of its own, so a request that forgets the place can't do it. Call `services.Add<Context>Files()` and
  `.AddScopedFiles()` in the host, or no plan can be saved; the two endpoints for the pictures are yours. The project references `Tarol.Plans`.
- A list with a place is filtered by `placeOf` and `placeSheet`. `related Pumps on plan by area` and `dents on plan` in a view: Tarol-Svelte's default page shows them on the record's plan, and who may puts them there.
- The manifest has `plans`, and `places`, `entries` and `related[].plan` at a read (docs/language.md §10).
- A view offers a command on a row of an entity, named by its id: `on dents: MendDent { dent <- row.id }`.
- An event on an entity that is there already: `emits Dent.Placed at input.dent`. Guards, skips and values may read it (`dent.place`), and 404 `Dent.NotFound` when it is gone.

#### Changed

- A column copied over a reference that holds an id itself (`area.station`) is in the manifest's `references`, no longer in `copies`: its name is the station's and links to it. It showed an id that linked to
  the area. Its heading is the label of the field it copies.
- The `at` of an event on an entity must be a required `Guid` input. Any type passed the check before.
- `tarol check` refuses two things that passed and became C# that doesn't compile: a member named like its own type (`aggregate Plan { plan: … }`), and `null` for a required input in a model's test.

#### Fixed

- `emits Damage.Repaired at input.damage` passed `tarol check` and became C# that didn't compile (CS1503).
- A field with the name of the constant that says what a formatted text allows (`textAllows` beside `text`) became C# that didn't compile (CS0102).

### In 0.8.0-beta.17: formatted text, and a security fix in `reads … at`

Generate again after the update, and look at every command that says `reads X at x` without `input.`: its input for that id is gone.
Needs the Tarol-Net of the same version (lockstep).

#### Security

- `reads Rental at rental`, where `rental` is a field the aggregate stores, reads the rental the state names (D-96). `tarol check` took it,
  and the generator made it an input of the command (`[Read] Id<Rental> Rental`): whoever sent the command could name another rental, and
  a guard was asked about that one. The change now loads the aggregate and then the one it names (`ILoads<Invoice, Rental>`), and the
  input is gone from the request, the OpenAPI document and the typed client. **Until you update**, such a command trusts the caller.
  `tarol check` refuses it where a change can't load it so (a second one, beside `loads` or a guard that asks a list, on a `perTenant`
  aggregate, with `orStart`) and says what to write instead.

#### Added

- `FormattedText`: a text with headings, lists, tables, links, pictures and styles (Tarol.RichText; D-95). What it allows stands at the field that stores
  it (`text: FormattedText (headings 1..2, lists, bold, max 5000)`), or `(rules in code)` where the application defines it. A command that the model writes
  checks a new text against the stored one and answers 400 at the part; what a text names is looked up by a method you write (`KnownTargets`).
  The project references `Tarol.RichText`. The manifest has the hint `formatted`, `texts` with the rules, and `texts` at a read: Tarol-Svelte's default
  form has the editor and its detail shows the text. The web app needs `@clorat/tarol-richtext`, whose type the generated client takes. The editor supports
  current Chrome and Edge, on desktop and Android; others are not yet tested.
- `mark(text)`: a `String` that changes with a formatted text, for a guard that refuses to save over somebody else's text (D-95).
- A command with a formatted text takes a request as long as its longest text, in every script (`[Endpoint(…, MaxBody = …)]`, D-97). A host that raised
  `ChangeEndpointOptions.MaxBody` for texts takes that back.
- The pictures of a formatted text are kept by the events that store it (`<Context>.Files.cs`, D-97). Call `services.Add<Context>Files()` and
  `.AddScopedFiles()` in the host, as `tarol generate` says: without them the pictures of a saved text are deleted after a week. The endpoints to upload
  and to read them are yours, and so is `KeepFiles` for an `extern` aggregate, which `tarol generate` names too.
- `tarol check` refuses a reaction that copies a formatted text to another aggregate when it could never succeed: the text may show pictures, which belong to
  the aggregate they were uploaded for, or may hold what the other field doesn't allow (D-97).

#### Changed

- `FormattedText` is a type of the language: a model that has `extern record FormattedText` drops that line and says what its fields allow (D-95). The
  lock stays as it is. An optional text is a `FormattedText?` in C# now, no longer an `Option<FormattedText>`, so code of yours that takes one changes
  with it: `Guide.WriteText(FormattedText? text, …)`, with a null check in place of `TryGetValue` or `IsSome`.
- `tarol check` refuses a `reads … at` that names nothing a command can read: an input it doesn't have, an input or a field of another type
  (also a plain `Guid`; make it the reference), a field in a creating command, `event.x`, and a path over a reference (`at room.building`,
  `at input.room.building`), and a part of an input (`at input.place.room`). Each of them became an input of its own.

#### Fixed

- A command or guard `implemented in code` that reads two of one type: the behaviour's parameters had one name twice, and the C# didn't
  compile (CS0100). They are called by their input (`oldAggregate`, `newAggregate`), a stored one `storedRoom`,
  and get a number when an input has that name (`storedRoom2`).
- A fan-out over a list's rows (`reactsTo … for each x in L where …`) whose command loads its aggregate itself (`loads`, `key … orStart`, and
  now `reads X at x`) could skip a row without a word when it was retried: each change was keyed by its place among the rows, which moves
  when a change takes its own row out of the filter. It is keyed by its aggregate now. Two rows that name the same aggregate run it once,
  as in every other fan-out over rows. An event that is half done while you update may run its first rows again.
- A command with an input called `load` that loads its aggregate itself (`loads`, `key … orStart`) didn't compile (CS0102).

### In 0.8.0-beta.16: a search in a list, the items of a list in the history, and events that change their name

Generate again after the update, and look whether an event got `[AuditItem]`: then the change log needs its next version (below).
Needs the Tarol-Net of the same version (lockstep).

#### Added

- `isRole(input.key)`: whether a text, or a value over one, is the claim of a role of the model, in any context (D-90). A guard that
  listed the roles again to keep a tenant's own names apart from them can go. The C# holds the claims, so a role added to the model
  changes it. Refused where the answer would be stored or replayed (`derived`, `apply`, rules, rollups, findings).
- `columns name, mayCreate hidden`: the row carries the column for the app, the default list doesn't show it (D-91). The manifest has
  `{ "name": "mayCreate", "hidden": true }` in place of the name. It hides nothing from who reads the list. A Tarol-Svelte
  that doesn't know the entry yet can't take a model that uses it; without `hidden` the `columns` are what they were.
- `help en "…"` in a command: what its form says above the inputs (`command.<Name>.help` in `messages.ts`, D-91).
- `screens[].actions[]` has `states`, the states a change can be called in: those its transitions lead from, else those where the
  aggregate isn't frozen; left out when it can in any (D-91).
- An upcast copies a field of the stored payload (`mayRead <- event.changedBy`: one list into several) and gives an enum's member by its
  name (`level <- High`, refused when the enum has none). Personal data copies only to a `pii` field (D-92).
- `upcast from Defined 1 { … }` in an event reads what another event stored that is gone from the model: an event can be renamed, or give
  way to another one. `tarol.lock.json` takes a gone event only with such a block, and remembers it (`was`). A test reads the payload
  under its old name, and the change history finds the event's text under it (`event.Facet.Defined` in `messages.ts`, D-92).
- `upcast from 1 implemented in code`, for what no step can say: a `partial` class whose method you write (D-92).
- The change log knows which item of a list an event is about: where events find a list's records by one member (`update … where f =>
  f.key == event.key`), that member is `[AuditItem]` in the event, also in the one that adds the item, and an event that does nothing but
  remove it is `[AuditRemoved]` (D-93). A field was compared with whichever item came before it. Nothing changes in the model. **Count the
  log's version up** where the generated events change: `AddAudit(a => { …; a.Version = 2; })`, one more than now. **The member is no field
  of the log any more**: a page that read the item's key from an entry's `fields` finds nothing there and reads the entry's `item`. A list
  stays as it was when an event about one of its items sets a field of the aggregate too (`total` beside `line`).
- `search name, key` in a list: its query reads `?q=` and lists the rows where one of these texts contains it, in upper or lower case (D-94).
  The manifest's read has `"search": ["name", "key"]`, for a box above the list. No new `version` of the list. A list without it stays as it was.

#### Changed

- `tarol check` compares the upcasts with the fields the last release stored: a `rename` of personal data to a field that isn't `pii` is
  refused, as such a copy is, and so is a field that keeps its name in the next version and is no longer `pii`. Where the mark was a
  mistake, write that block in code (`upcast from 1 implemented in code`).

#### Fixed

- A test that reads or expects personal data in an event (`then reads { note <- "x" }`, `then emits`) compiles: such a field is `T?` in C#
  and no option.

### In 0.8.0-beta.15: right starting values

Generate again after the update. A list whose rows started with a wrong value needs its next version; `tarol generate` says which.

#### Fixed

- The generated JSON context lists the type inside every option (`Date?`, an enum, a record). One that stood only inside an option, as a
  member of a record, had no metadata: the OpenAPI document answered 500, and a command with such a value too. A JSON context in the
  host that only bridged this can go.
- Two contexts may have an aggregate of the same name and one refer to the other's: `System.Text.Json` called the metadata of both ids alike,
  and the C# didn't compile (SYSLIB1031). Another context's id is listed with a name of its own (`IdShop_Order`), and so is an enum, a
  value or a record called like an event's metadata (`OrderPlaced` beside the event `Placed` of `Order`).
- An optional derived member with the name of its enum (`derived level: Level? = if … then Low else High`), such a member of a record, and an
  initial value beside one: the C# didn't compile (CS1061, CS0236). The same goes for an optional field with an initial value, and for a list
  with such a column (CS0120) or with an optional derived column whose value is never missing (CS0411).
- The generated C# passes `dotnet format` with Tarol-Net's `.editorconfig`: a guard's `return` stands on a line of its own, and usings that
  a model doesn't need are allowed where they are generated. An application no longer has to leave the generated files out.
- `loads x: T by "F.Of"` on a command that finds its aggregate by id: it generated C# that didn't compile. `tarol check` refuses it on a
  creating command and on a `perTenant` aggregate. Guards and mappings may read the loaded value; only `let` and `does` could.
- `tarol check` refuses a filter named like a parameter every list endpoint reads itself (`sort`, `limit`, `after`, `offset`, `count`,
  `facets`): one value meant both, silently.
- A comment on a guard is a plain comment in C#: with a documentation file (`GenerateDocumentationFile`) the build failed (CS1587).
- A list's row starts with the model's `= value`, as the state does: `active: Bool = true` was `false` in the list until an event set it.
  `tarol.lock.json` records such a start (`start`). **Such a list needs its next version**, and `tarol generate` says so; a list whose
  starts are its types' own (`= false`, `= 0`, `= ""`) needs none. A finding's row likewise.
- A required record in the state, an entity or a list's row starts with its members' starting values, which may be given in the record
  (`open: Bool = true`). It was null, and the C# didn't compile (CS8618, CS8625). `tarol check` refuses one that holds an `extern record`
  or another of itself. It may be another context's record: an enum or a value object in it is that context's, also where this one has
  its own of that name (`global::Lines.Kind.Tram`; CS0117), and the JSON context names the two apart (SYSLIB1031).
- `code: Code = "A1"`, a starting value of a value object, compiles (CS0029), with rules and without (`new Colour("red")`). `tarol check`
  refuses one that breaks its `length`, `notEmpty`, `min`, `max`, `range` or `scale`.
- An enum or a value object called like something every aggregate or entity has (`Version`, `State`, `Root`) is written with its namespace
  (CS0236).
- A required record of another context that only the state holds is in the JSON context (TPRM035).
- `read` and `execute` may be names, as other keywords may: a field, an input, a column, a filter. A change with such an input implements
  the method of that name for its interface only (`Result IChange<Area>.Execute(…)`), as the property has the name.

### In 0.8.0-beta.14: a lockstep release

The same generator as `0.8.0-beta.13`. Tarol-Net `0.8.0-beta.14` fixes projections with rollups that start for the first time at the same
moment; the components of Tarol-Svelte `0.8.0-beta.14` compile without deprecation warnings on Svelte 5.63.

#### Changed

- On npmjs.org a beta is now `latest`, so `npm install` without a version gets the newest one; it got `0.8.0-beta.7` until now.
  `next` stays at `0.8.0-beta.13` there. GitHub Packages is unchanged.
- The packages on npmjs.org are published with provenance: npm shows the commit and the workflow run they were built from.

### In 0.8.0-beta.13: signing in again for a command

Needs the Tarol-Net of the same version (lockstep) for a model that says `signIn`.

#### Added

- `signIn within 5 min [with secondFactor]` in a command, or `with hwk, mfa, email` for the factors it accepts (`email`: a one-time code Tarol-Net sends): whoever runs it signed in at most that long ago, else they sign in again first
  (D-88). A model without it generates what it did.

Tarol-Svelte `0.8.0-beta.13` shows the sign-in and the code in its forms, and has a page for the technical settings of Tarol-Net `0.8.0-beta.13`.

### In 0.8.0-beta.12: a lockstep release

The same generator as `0.8.0-beta.10`. With Tarol-Svelte `0.8.0-beta.12`, `<ScreenApp windows={PageWindows} … />` lets people open any page of
a generated app in a browser window of its own; Tarol Lens `0.8.0-beta.12` starts at once on a large model. Tarol-Net `0.8.0-beta.12` is
unchanged.

### In 0.8.0-beta.11: a lockstep release

The same generator as `0.8.0-beta.10`. Tarol-Svelte `0.8.0-beta.11` can show parts of a page in browser windows of their own and has a movable
divider, for the pages an app writes itself; Tarol-Net `0.8.0-beta.11` is unchanged.

### In 0.8.0-beta.10: rolling forward with Tarol Lens

The same generator as `0.8.0-beta.9`. Tarol-Net `0.8.0-beta.10` keeps a service that does not answer from holding up a host's other
reactions, effects and timeouts, and records the application a change came through: its PostgreSQL store schema is version 9 (additive).

#### Fixed

- `tarol upgrade`, and with it the roll-forward workflow, moves `@clorat/tarol-lens` and `Tarol.Lens` with the others, once Tarol Lens is
  released at that version too. It refused a project that uses them.

### In 0.8.0-beta.9: tests that tell a scenario, tabs of screens, and the app's own pages

Needs the Tarol-Net of the same version (lockstep) for a test that runs reactions by people, or with `then waits` and `then runs`.

#### Added

- `person rita: Rider` declares somebody of the tests, and a step `by rita` runs with what their roles grant, decided by the
  generated access: `then error "Auth.Forbidden"`, or the grant's own error (D-83). Once a model declares a person, `tarol check`
  refuses a `by` that names nobody; `by system` stays unchecked.
- `then waits IssueInvoice` says a reaction is due and has not run, `then runs IssueInvoice` runs that one alone (D-84).
- `then emits Issued { amount <- 6 } -> bill` names what a reaction created, for the steps after it (D-86).
- `from OtherTest`, as a test's first line, starts it where that test of the context ended, with the names it gave (D-87).
- `navigation under ProcessesScreen` (D-81): a screen is a tab of another one's page instead of a menu entry of its own; the
  manifest's `screens[].navigation` has `under`, and the group of that screen.
- `screen MapScreen implemented in code { route … title … shows … navigation … }` (D-82): a page the app writes stands in the
  model's menu; the manifest has it with `code: true` and no reads. Both need the ScreenApp of the same version of
  Tarol-Svelte. A model that uses neither generates the same files.

`person`, `waits` and `runs` are words of the language now. They stay usable as the name of a field or column; a binding (`-> person`)
or a parameter of that name needs another.

#### Fixed

- `tarol check` refuses two tests of one name in a context, and a name given twice in a test: the generated tests didn't compile.
- `then emits Settled { paid <- true }` generates `Assert.True`; `Assert.Equal(true, …)` is an error in a project with xUnit's analyzers.
- A creation in a `when` is named although a later step of the test expects an error; only a refused one has nothing to name.

### In 0.8.0-beta.8: a lockstep release

The same generator as `0.8.0-beta.7`; Tarol-Net and Tarol-Svelte `0.8.0-beta.8` are unchanged too. It is the first release meant for
the public npm registry as well as GitHub Packages (D-80).

### In 0.8.0-beta.7: the licences of what the CLI bundles

The same generator as `0.8.0-beta.6`; Tarol-Net and Tarol-Svelte `0.8.0-beta.7` are unchanged too (lockstep).

#### Added

- Releases can go to the public npm registry as well as GitHub Packages (D-80): the same file, by trusted publishing, once the owner
  has set it up (docs/roll-forward.md).

#### Fixed

- `@clorat/tarol` ships `THIRD-PARTY-NOTICES.txt`: the licence texts and copyright notices of the packages bundled into
  `dist/tarol.js` (langium, chevrotain and others, MIT and Apache-2.0). The bundle had dropped them.

### In 0.8.0-beta.6: access and limits the generated code did not keep

Generates code for Tarol-Net and Tarol-Svelte `0.8.0-beta.6`: read the changelog of Tarol-Net before upgrading, it breaks more than
this one. To upgrade from `0.8.0-beta.5`: change the version of all three, follow the steps below and rebuild.

Four places where a model said less access or a limit and the generated code did not keep to it, and a documented command that
could run somebody else's package. Upgrade: run `tarol check` (it refuses more, below) and `tarol generate`, call
`services.Add<Context>Rules()` in every host whose model has a `where`, and replace `npx` before `tarol` in scripts and CI.
`npm run` takes a path from the folder of `package.json`, not from the current one as npx did: `npm run tarol -- check ..`
when `package.json` is in `ui/`.

#### Security

- A grant with a `where` no longer opens to every row when the host forgets `services.Add<Context>Rules()`. The generated role
  map granted the command or read, and only the forgotten row rule restricted it. Now the row rule makes that grant: without the
  call the command and the read (its views, photos, findings and search hits) are refused with 403, and in Development a host
  with an entry nobody else may use doesn't start. With the call the same callers may do the same as before, over HTTP.
  `tarol generate` prints the call as a `host:` step. What changes beside that: `ChangeRoles` alone no longer says that such a
  role may run the change, so code or a test that reads the map, or builds `AddSecurity` without `Add<Context>Rules`, sees a refusal.
- A `restricted` view named by a role that reads the aggregate only `where` a condition holds (`can read PatientCard` beside
  `can read Patient where doctor == currentUser`) gets a rule of its own, a generated `PatientCardViewRule :
  ViewHandler<PatientCard, Patient>`, and so does each photo it shows; `Add<Context>Rules` registers them. Tarol-Net 0.8.0 counts
  no success of a `Read<T>` rule on a restricted view, and in the map alone the grant opened every row's view where the call was
  forgotten. What changes: a caller who holds that role and another one that reads every row now gets such a view only for the
  rows of the role that names it (before: for every row); let the other role name the view too where that is meant. In
  `access.ts` such a view is `when`, not `always`, for the role.
- A finding `implemented in code` respects the roles' `where`, as one with a `when` does. Where a role reads the aggregate only
  `where <field> == currentUser`, the generated `IFindingScope` restricts it to that column; before, `GET /findings` listed every
  row's id and values to that role. **Its hand-written row needs the column** (`tarol generate` says so at the hole): without it
  `GET /findings` answers 500 to a restricted caller. Any other read condition is refused by `tarol check`, a `can work` of a
  task among them: keep such a finding off that aggregate.
- `tarol check` refuses a grant of another context's declaration (`can read Billing.Invoice` in a role of `Rentals`). The
  generated map used the name alone, so it granted `Rentals`' own `Invoice`, or did not compile. Write a role with the same
  `claim` in the other context.
- Constraints of a record's fields are generated (`record Contact { phone: String (length 3..20) }` → `[Length(3, 20)]`) and
  checked with the input that holds the record; before, they were accepted and dropped. Inputs that broke them are refused with
  400 now, and a reaction that carries such a record from an old event into its command is refused too: check stored values
  before you deploy, or widen the constraint. Stored events and states are read as before; values in them are not checked. The
  OpenAPI document, the typed client's rules and the seed schema carry the limits. A `pattern` on a record's field or a
  command's input needs the Tarol-Net of this release: with an earlier one the build fails (CS0103 `TarolPattern_…`).
- `tarol check` refuses a constraint on a field of an aggregate's state, an entity or an event, which nothing ever checked.
  Move it to the input, the value or the record; a task outcome's fields and `extern` declarations keep theirs.
- The documents, the skill and the release notes no longer say `npx` before `tarol`: where `@clorat/tarol` is not installed, npx
  fetches the npm package named `tarol`, which is not ours, and runs it, without a question where there is no terminal. Add the script
  once (`npm pkg set scripts.tarol=tarol`) and run `npm run tarol -- check .`; set `@clorat:registry` in `.npmrc` before the
  first install, or npm asks npmjs.org for the scope.

### In 0.8.0-beta.5: an SBOM on every release, and rolling a product forward

Generates code for Tarol-Net and Tarol-Svelte `0.8.0-beta.5`. The language and the generated code did not change. To upgrade
from `0.8.0-beta.4`: change the version of all three, then run `tarol check` and `tarol generate`.

#### Added

- `tarol upgrade <project> [--to <version>] [--out <folder>]` moves a project's Tarol versions to the newest version that all three
  repositories released, and says which third-party packages change (D-79, [docs/roll-forward.md](docs/roll-forward.md)).
- The reusable workflow `roll-forward.yml`: a product calls it on a schedule and gets a pull request with the new versions,
  lockfiles and regenerated files, tested by its own CI.
- Every GitHub release has an SBOM (CycloneDX 1.6): the package with its hash, and what is bundled into it.

### In 0.8.0-beta.4: the security release of Tarol-Net

Generates code for Tarol-Net and Tarol-Svelte `0.8.0-beta.4`, which closes five security findings of high severity in
Tarol-Net: read its changelog before upgrading. To upgrade from `0.8.0-beta.3`: change the version of all three, run
`tarol generate` and rebuild. The language and the generated code did not change.

### In 0.8.0-beta.3: lockstep with Tarol-Net and Tarol-Svelte

Generates code for Tarol-Net and Tarol-Svelte `0.8.0-beta.3`. The language and the generators are unchanged; the generated
code is the same as for `0.8.0-beta.2` apart from the Tarol version it pins. The release is for a fix in Tarol-Svelte's
outbox (CLorat/Tarol-Svelte#141, its CHANGELOG). To upgrade from `0.8.0-beta.2`: change the version of all three and run
`tarol check` and `tarol generate`.

### In 0.8.0-beta.2: the ecosystem review (upcasts of every version, a counted search index version)

Generates code for Tarol-Net and Tarol-Svelte `0.8.0-beta.2`. To upgrade from `0.8.0-beta.1`: change the version of all
three and run `tarol check` and `tarol generate`. An event of version 3 or more needs the upcast blocks of its older versions
again, `tarol.lock.json` gets `search` (commit it with `<Context>.Search.cs`), and a host that raised the search index
version by hand reads the first entry below.

#### Changed

- The search index version is counted by `tarol generate`, not raised by hand in the host (D-78, review DATA-2).
  `tarol.lock.json` gets `search`: per context what each document type is found by (members with type, weight and `exact`,
  the audience, the aggregate's entities) and a version, which goes up when a `searchable` line, a searchable member's type,
  the read condition behind `[SearchAudience]` or an entity of a searchable aggregate changes. A context that becomes
  searchable beside others starts at 2, and one whose last searchable member went keeps an `Add<Context>()` that only raises
  the version (keep the call); a context removed from the model takes its steps along (add its entry's version by hand). `<Context>.Search.cs` gets `public const int Version` and `Add<Context>()` now raises
  `SearchRegistry.Version` by `Version - 1` before it adds the aggregates, so the changed set builds a new index;
  `tarol generate --check` reports a changed set that wasn't generated as a stale lock. After upgrading, `tarol generate`
  rewrites `<Context>.Search.cs` and adds `search` at version 1 to the lock; commit both. A host that sets the version
  itself should write `s.Version += n` or set it before `Add<Context>()`: `s.Version = n` after it drops the generated steps.
  An installation whose index was built with other members before this (a version never raised by hand) still needs one
  `s.Version += 1` in the host, since the first lock entry is version 1; Tarol.Search says so in its log
  (`… built for other searchable members …: raise the version`), and doesn't stop the host (N-49).

- An event keeps the upcast of every older version (D-77): a version 3 event has `upcast from 1 { … }` and
  `upcast from 2 { … }`, and the generator writes both upcasters (`…V1ToV2`, `…V2ToV3`), which Tarol-Net's `EventCodec` runs one
  after the other. Before, only `upcast from n-1` was allowed, the older block had to be deleted, and a payload stored at
  version 1 no longer read once the event reached version 3. `tarol check` now refuses an event of version 3 or more without
  a block from each older version (`version 1 is stored too; keep how it reads as version 2 (upcast from 1 { … })`), two
  blocks from one version, and one from a version the event doesn't read. After upgrading, a model with such an event fails
  `tarol check` until the deleted blocks are written again (from the model's history; `upcast from 1 { }` if version 2 only
  gained optional fields), and `tarol generate` then adds the missing upcasters. An older block names the fields of the
  version after its own, which a later version may have renamed or dropped, so only the newest block's steps are checked
  against the event's fields; read each stored version in a model test (`when upcast … from 1`).
- `tarol check` runs the generators the project uses in memory, and `tarol generate` does before it writes a file: what a
  generator can't write is a diagnostic with the file and line of the test or command (`shop.tarol:31: error: the .NET generator
  can't write this: …`) and exit code 1, where `generate` ended in a JavaScript stack trace after a clean `check`. A model that
  passes `tarol check` is one `tarol generate` writes. A `tarol.json` or
  `tarol.lock.json` that isn't JSON, or a missing model folder, is one line that names it. Whatever else stops `tarol` is one
  line that says it is a mistake in tarol; `TAROL_TRACE=1` adds the stack.
- `tarol check` refuses what stopped the generator before: `then state` after a step that names no aggregate (a keyed step
  without `-> name`, a `perTenant` aggregate), `of` or `on` a name the test didn't bind, `then finding` without an aggregate of
  the finding, a changing step without an aggregate to change, and a `then` line before any `given` or `when`.

#### Fixed

- `==` and `!=` on two lists compare what they hold, in order: the generated C# is `Tags.SequenceEqual(tags)`, where it was
  `Tags == tags`, which asks whether the two are the same object and never held for a list bound from a request. A
  `skip when tags == input.tags` skipped nothing, so sending the same list again raised the event again; it raises none now.
  After upgrading, `tarol generate` rewrites the behaviours that compare lists. `tarol check` refuses a comparison of lists of
  different elements (`compares List<Int> with List<String>`).
- A model test of a command that `reads` the tenant's `perTenant` aggregate (no `at`) stopped the generator; the read is no
  input, and the test is written.

### In 0.8.0-beta.1: the beta, with Tarol Workbook's suggestions

Generates code for Tarol-Net and Tarol-Svelte `0.8.0-beta.1`. To upgrade from `0.1.0-preview.36`: change the version of all
three, run `tarol generate`, and give one of two entries that share a route its own. A model that uses none of the below
generates what it did, unless two of its entries share a route.

#### Added

- `else emits F { … }` right after `emits E when c { … }`: raised when `c` didn't hold, so exactly one of the two is (D-71).
- `let x = <expression>` in a command: a value computed once, before the guards, which guards, `emits … when`, mappings and
  later lets read; a guard `x.y != null` makes `x.y` present after it (D-76).
- `operation X implemented in code { route  inputs  reads  returns  raises }`: an HTTP entry that neither changes an aggregate nor
  reads stored data, such as asking an AI service or making a PDF, with its role, input checks, OpenAPI operation and typed
  client call; its code is a partial class (D-75, the skill's `reference/operations.md`). It needs the Tarol-Net and Tarol-Svelte
  of this version.
- The error kind `unavailable` (503).
- "What to use when": the skill's `reference/choosing.md` and `docs/language.md` §18.
- `tarol generate` prints `host:` lines beside the holes: `.AddReactionWorker()` for a model with `reactsTo` (D-74).
- The hole of a command `implemented in code` says that an event that moves the state needs the command's `transitions`.

#### Changed

- `tarol check` refuses two entries on one route, which the server can't tell apart: two creating commands of one aggregate have
  the same default route, so one of them needs a `route` (D-75).
- `tarol check` warns about a written `route` outside the context's `routePrefix`, which it doesn't get (D-72). No URL changes.

#### Fixed

- A member of an optional record read after a check (`last != null and last.items > 0`) is unwrapped in C#; it didn't compile.
- `transitions Published -> Published` generated a lifecycle edge that Tarol-Net refuses (TPRM018); it now generates a
  from-state check and no edge (D-73).

## [0.1.0]

The first release of `@clorat/tarol` on GitHub Packages (D-37), licensed like Tarol-Net and Tarol-Svelte (AGPL-3.0-only plus
the owner's commercial licence). Its first pre-release is `0.1.0-preview.15`, the Tarol-Net and Tarol-Svelte version it
generates code for (lockstep); there are no earlier packages. There is no `0.1.0-preview.22`: Tarol-Net's reading changes
(N-37), which guards that ask a list need, came after Tarol-Net `0.1.0-preview.22`.

### In 0.1.0-preview.36: photos on edit forms

Generates code for Tarol-Net `0.1.0-preview.36`, the same framework as `0.1.0-preview.35`, released for lockstep. A model
without an edit command that takes an optional photo generates what it did with `0.1.0-preview.35`, apart from the Tarol
version it pins.

#### Changed

- An edit keeps the stored photo it leaves out (D-70). An optional photo input of a command that changes an aggregate
  (`on`, `orStart`), copied into a member whose apply writes a stored photo field, is generated as `photo ?? Photo`.
  Tarol-Net reads an absent file part as null, and `0.1.0-preview.35` copied that null, so an edit form sent without a new
  photo cleared the stored one. Remove a photo with `photo <- null` (written `null`). A creation and a required photo copy
  as before.

#### Added

- The rentals example's `ChangeRentalNote` (the note and the photo, while the bike is out) and `RemoveRentalPhoto`, with
  hand-written tests.

### In 0.1.0-preview.35: scanning and photos

Generates code for Tarol-Net `0.1.0-preview.35`, the same framework as `0.1.0-preview.34` (which added Tarol.Files),
released for lockstep. A model without `scan` or `Photo` generates what it did with `0.1.0-preview.34`, apart from the Tarol
version it pins.

#### Added

- `scan` (D-68): `value Sku: String (…) scan "ean_13", "code_128"` makes every command input of the value typed or scanned,
  `note: String scan` one input. `tarol-ui.json` hints such an input as `scan` and lists its barcode formats in `scans`
  (`screens.ts` exports it and adds it to `app`). The generated C# doesn't change. Models without `scan` generate the same
  files as before.
- `Photo` (D-69): a stored image. A command input becomes `[File(Types = [Jpeg, Png, WebP], MaxBytes = 10 MiB)] FileRef?`
  (the change takes `multipart/form-data`), the aggregate's field and its event's member `FileRef?`; a view that shows it gets
  a file view, `<View><Field>` at `<view route>/<field>`, which `tarol-ui.json` names on the read (`photos: [{ field, request }]`)
  and grants as the view. The generated project needs `Tarol.Files` and the host `AddFiles()` with a key and a blob store. A
  seed leaves an optional photo out. `Photo` is a keyword now: a type or field named `Photo` must be renamed. Models without a
  photo generate the same files as before.

#### Changed

- The rentals example's `StartRental` takes an optional photo of the bike, so it takes `multipart/form-data` (415 for JSON);
  its host registers Tarol.Files in memory, with keys made at startup.

### In 0.1.0-preview.34: business workflows (tasks, calendars) and reaction tests

Generates code for Tarol-Net `0.1.0-preview.34`, which adds the working calendar and the holiday provider the generated
code of `working days` and `calendar` uses. A model without tasks or calendars generates what it did
with `0.1.0-preview.33`, apart from the fixes below and the Tarol version it pins.

#### Added

- Calendars: `calendar Workshop { week Mon..Sun  zone "Europe/Vienna"  region "AT" }` is a tenant's working calendar.
  Each tenant changes the week and the region and adds its own days off and the public holidays it works
  (`PUT /settings/calendars/workshop`); a nightly job imports the region's public holidays from the host's
  `IHolidayProvider` (Tarol-Net). A role names its calendar (`role Mechanic { calendar Workshop … }`), and a task it works
  counts `after 1 working days` in it, or in the one it names (`… in Office`). `addWorkingDays(now, 2, WorkshopCalendar)`
  counts in a calendar a command reads (N-45).
- `reads Settings [optional]` without `at` reads the tenant's perTenant aggregate (Tarol-Net's `[Reads<T>]`).
- Working days for a task's deputy: `deputy <- backup after 2 working days` counts Monday to Friday and keeps the time
  of day, and the expression `addWorkingDays(now, 2)` does the same anywhere. The generated code calls Tarol-Net's
  `Tarol.Kernel.WorkingCalendar` (N-45), which is new in the Tarol-Net release of this version; calendars (above) add other
  weeks and holidays.
- A group inbox for tasks: `candidates <- handlers` offers the task to a `List<User>` of the case; one of them takes it
  (`TakeWarrantyClaim`, or the name after `take by`), the others then get `WarrantyClaimTaken`. `WarrantyClaimInbox` shows
  it to every candidate (D-65).
- `forCaller` takes a `List<User>` column: the list shows the rows that list the caller, generated as Tarol-Net's
  `IListScope` (N-44 for a list of users).
- Tasks in parallel and outcomes with several targets: the tasks of one step are open together; an outcome that `emits`
  decides alone and cancels the others, one that `joins Fixed` waits for every task of the step. `emits SentToMaker when
  input.underWarranty, WrittenOff` follows with the first event whose condition holds (D-65).
- Tasks: `task RepairWork of Repair in Open { assignee <- mechanic  deputy <- workshopLead after 2 d  outcome Done by
  FinishRepair emits Fixed }` and `can work RepairWork` in a role. A task is work a person does while a case is in a state;
  it expands into a task aggregate keyed by the case, the reactions that open, escalate and cancel it, the outcome commands,
  the case's follow-ups and the caller's list `MyRepairWorks`, all checked and generated as model text (D-65, first part).
- Model tests run reactions and move the clock: `then reactions` runs the due reactions, `later 1 d` moves the clock first, so
  a timed reaction comes due; `then emits` then reads what the reactions emitted. Such a test runs on Tarol-Net's
  `ReactionTest`, and a reaction that fails fails it (D-66).
- A command may move to one of several states, chosen by its events: `transitions ManagerApproval -> Ordered, FinanceApproval`
  with `emits SentToFinance when amount > 10000 { … }` (D-67). The lifecycle gets an edge to each target. `tarol check`
  refuses an event that moves to a state the command's `transitions` don't name, which would leave the lifecycle behind
  (a model with one target that did this now gets the error).
- `tarol check` refuses what Tarol-Net would refuse at build time: a state that no command's `transitions` reach (TPRM017),
  and a timed reaction (`after f`) whose `f` is no required `DateTime` of the event (TCHG008). It warns of a reaction into an
  aggregate with `frozen` states that doesn't say `unfreezes`: when the aggregate is frozen by then, the reaction is retried
  and ends as a dead letter (workflow evaluation, gap G2).

#### Fixed

- `tarol check` names a test step's value the command has no input for and a required input the step leaves out;
  `tarol generate` stopped on them with a stack trace.
- `My<Task>s` lists of tasks could be read by nobody: the role that works the task reads it `where assignee != null and
  assignee == currentUser`, which wasn't recognised as "the caller's rows", so the list stayed restricted. Such a condition,
  `any(fs, u => u == currentUser)` and an `or` with one of them as a side now grant the `forCaller` list.
- A timed reaction (`reactsTo A.E after field`) on a change of the aggregate that raised the event compiles. The generated
  `nameof(A.E.Field)` was hidden by the change's id member, which has the aggregate's name (CS1061); it now names the type
  in full (`nameof(global::<Namespace>.A.E.Field)`). Every workflow timer has this shape (docs/pilots/workflow-evaluation.md,
  gap G1). The rentals example's overdue check is now such a reaction, so `eng/verify-net.sh` builds one.

### In 0.1.0-preview.33: lockstep with Tarol-Net and tarol-svelte

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.33`. The language and the generators are unchanged; the
generated code is the same as for `0.1.0-preview.32` apart from the Tarol version it pins.

### In 0.1.0-preview.32: check and generate in seconds

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.32`.

#### Fixed

- `tarol check` and `tarol generate` take seconds on a large model, not minutes (Tarol-Atlas's suggestion 84: 28 files,
  10 700 lines, 1 min 48 s → 1.4 s). Names resolve from a scope built once per build and kind of reference, and the checks
  find a declaration through an index, where both walked the whole model for every reference or declaration. The generated
  files are unchanged.

### In 0.1.0-preview.31: lockstep with Tarol-Net and tarol-svelte

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.31` (Tarol-Net adds sign-in with Microsoft Entra ID,
CLorat/Tarol-Net#199). The language and the generators are unchanged; the generated code is the same as for
`0.1.0-preview.30` apart from the Tarol version it pins.

### In 0.1.0-preview.30: scheduled commands that build

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.30`.

#### Fixed

- A scheduled command (`schedule "…"`) builds: its factory takes Tarol-Net's `JobOccurrence` from `Tarol.Changes`, not the
  `Tarol.Jobs.JobOccurrence` that doesn't exist (CS0234, then TCHG009). The example has a scheduled command now
  (`StartRentalSettings`), so `eng/verify-net.sh` builds one.
- `tarol check` refuses a scheduled command with inputs. Its factory makes the change from the occurrence alone, so nothing
  gave them a value and the generated C# didn't build.

### In 0.1.0-preview.29: the seed through Tarol-Net's seed runner

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.29` (Tarol-Net adds the seed runner, CLorat/Tarol-Net#192;
N-40).

#### Changed

- The generated `<Context>Seed` runs its file through Tarol-Net's seed runner (`SeedRunner`, `SeedCommand<T>`, N-40): it lists
  the context's commands and keeps `RunIfEmpty` and both `Run`s; the steps, names and refusal messages are unchanged. The example's `Rentals.Seed.cs` goes from 288 lines to 77.
- D-64 (`on`, `and … on`, `by id on`) is the owner's decision now, no longer a proposal.

### In 0.1.0-preview.28: rollups matched by a row's references, the seed on a new database, every aggregate audited

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.28` (Tarol-Net adds `TarolStore.IsEmpty`, `AuditRegistry.AddModule`,
`On`/`AndReference`/`AndOn` and rollups over rollups, CLorat/Tarol-Net#188 … #190; tarol-svelte names a figure's enum values
by their texts, CLorat/Tarol-Svelte#107), all asked by Tarol Atlas (54 … 57). The example's AccessoryLoans (version 2) and
Invoices (version 6) lists change (their projections rebuild).

#### Added

- A rollup matched by the row's own references (D-64, proposed): `max SpaceTypeNeeds.protection by spaceType on type and
  sites on site where … within parent …`, and `by id on process` for the row a reference names; it generates Tarol-Net's `On`,
  `AndReference` and `AndOn` (N-43, Tarol Atlas 55). A rollup may read another list's max, min or count, or its collected
  references (a rollup over a rollup); `tarol check` refuses a chain that comes back to its list. The example's AccessoryLoans
  (version 2) and Invoices (version 6) change: their projections rebuild.
- A copy (`system.name`) that finds its column in several lists of the aggregate reads the one marked `picker` instead of
  being refused (D-64).

#### Fixed

- The generated seed's `RunIfEmpty` asks Tarol-Net's `TarolStore.IsEmpty`, which prepares the store first: on a new
  PostgreSQL database it no longer fails with `42P01: relation "tarol.events" does not exist`, and a host needs no check of
  its own (N-40, Tarol Atlas 54).

#### Changed

- `docs/language.md` audits every aggregate of a context through Tarol-Net's `AuditRegistry.AddModule(GeneratedModule.Module)`
  instead of naming each (Tarol Atlas 57).

### In 0.1.0-preview.27: icons, model tests of lists, a seed loader, rollups within a hierarchy, figures

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.27` (Tarol-Net adds `Within`/`WithinWhere` and facet counts,
CLorat/Tarol-Net#185, #186; tarol-svelte adds ScreenApp's `icon` and `Figures`, CLorat/Tarol-Svelte#104, #105), all asked by
Tarol Atlas. The example's StationRentals and Invoices lists move to version 5 (their projections rebuild).

#### Added

- A screen may name its navigation entry's icon, `icon "server"` (D-60): a kebab-case key in the manifest's `screens[].icon`,
  which the app maps to a picture (Tarol-Svelte ScreenApp's `icon` snippet).
- Model tests of lists (D-61, proposed): `then list StationRentals row ride { openInvoices <- 1 }`, `then list Invoices row
  where rentalBike == "B-1" { amount <- 8 }` and `then list Spaces where protection >= HighSecurity count 2` project the
  list from the test's store through Tarol-Net's `ProjectionTest` and search it with the list's filters (`ColumnFilter`,
  `RangeFilter`), copies and rollups included.
- Model tests of stored events (D-61): `when upcast Rental.MarkedOverdue from 1 { }` and `then reads { fee <- 0 }` read a
  payload as an older version stored it through the module's `EventCodec`, its upcasters and the event's JSON.
- `tarol check` checks a test's values against their field or column in `then emits`, `then reads` and `then list`: a
  misspelt enum member, a literal for an enum, `null` for a required value and a literal of another type are refused.
  A model whose `then emits` names a member its enum lacks no longer passes `check`.
- A generated seed loader (D-62, asked for by Tarol Atlas; proposed, not yet confirmed by the owner): `seed` in a context's
  block generates `<Context>Seed` and `<Context>.seed.schema.json`. A seed file lists steps, each one command with its input
  as the API takes it (`{ "StartRental": { "bike": "B-1" }, "as": "ride" }`), run through the change pipeline as
  `System("Seed")`; references are written by the referenced item's title or its step's `"as"`. The first failing step stops
  the seed, naming it and the refusal. `RunIfEmpty` fills an empty store only. A context without `seed` generates the same
  code as before. The example has `seed/rentals.json`, loaded by its `SeedTests`.
- A max or min within a hierarchy (D-63, asked by Tarol Atlas, suggestion 45): `max Needs.protection by space where … within
  parent [where state == Active] as protection` also reads the rows below the row through the list's own reference `parent`, to
  any depth, entering only rows where the second condition holds, as Tarol-Net's `Within`/`WithinWhere` (queries.md §27). The example's StationRentals moves to version 5 and Invoices to version 5 (their
  projections rebuild): a ride shows the largest open invoice of its journey (`ContinueRental`).
* A screen's `figures { count List where … by filter as name en "…" }` (Tarol Atlas 47, 48): the backend's count of a list's
  rows with fixed values, per value of an enum, state, Bool or reference filter; checked like a tab, written to the manifest
  (`figures`, the link's tab when one fixes the same values) and the texts (`figure.<Screen>.<key>`), as Tarol-Net's facet
  counts (queries.md §28) and Tarol-Svelte's `Figures` read them.

#### Changed

- An empty list in `then emits { tags <- [] }` generates `Assert.Empty(…)` instead of comparing with an empty array (the
  same check; a regenerated test file changes).
- The rentals example's hand-written `UpcasterTests.cs` is gone, and its rollup, copied-column and apply tests are model tests
  now; the hand-written files keep what a model test doesn't say (sorting, set filters, the history's JSON).

#### Fixed

- A finding code longer than 32 characters (`interface-from-retired-application`) built no more: its row's projection
  `<code>-finding` passed Tarol.Queries' 40 characters (TQRY001). A projection name over 40 characters is now its first 31
  characters and a hash of the whole, the same on every machine; a name that fits is unchanged, so no projection rebuilds
  (N-39, asked by Tarol Atlas). A list whose name is that long is named the same way.
- `count(r.areas) == 0` over a list of the finding's item built no more (CS0019): the row keeps a list of text, numbers, enums
  or references as an array, whose count is now `Length` (asked by Tarol Atlas).

### In 0.1.0-preview.26: max and min rollups, a rollup's condition over a copy

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.26` (Tarol-Net adds `[Max]` and `[Min]`, CLorat/Tarol-Net#183;
D-59, asked by Tarol Atlas). The example's StationRentals and Invoices lists move to version 4 (their projections rebuild).

#### Added

- Max and min rollups (D-59, asked by Tarol Atlas): `max Needs.processProtection by space where … as protection` and `min …`
  keep the highest or lowest value of another list's column among the rows that refer to the row, as Tarol-Net's
  `[Max<TRow>]`/`[Min<TRow>]` on a nullable member. An enum compares by declaration order; numbers, dates, date-times and
  texts as their values. The column is the compared column's type made optional, filters and shows as its type (an enum as its
  label); it is not a sort yet (N-38). `tarol check` refuses a max or min over a list, a record, a `Bool`, a reference, the
  id, personal data or a rollup, and a sort on one.
- A rollup's `where` may read a copied column of the counted list (`where processInScope`, `where rentalState != Returned`),
  the other half of N-23: a copied state compares with that aggregate's states.

### In 0.1.0-preview.25: lockstep

No change in the language or its generators. Cut so that `@clorat/tarol` matches Tarol-Net and tarol-svelte
`0.1.0-preview.25` (tarol-svelte: several values per filter, a query bar and ListScreen's row rule, CLorat/Tarol-Svelte#101);
generated code is the same as with preview.24.

### In 0.1.0-preview.24: lockstep

No change in the language or its generators. Cut so that `@clorat/tarol` matches Tarol-Net and tarol-svelte
`0.1.0-preview.24` (tarol-svelte shows a list's filters as chips, CLorat/Tarol-Svelte#99); generated code is the same as
with preview.23.

### In 0.1.0-preview.23: derived titles, pickers named by the title, guards that ask a list, searchable lists of values

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.23` (ThermoSphere's gaps 50, 60 and 74; L5, L6, D-56 to D-58).

#### Added

- A derived title (ThermoSphere gap 74, L6, D-56): a view's `title` may name a derived member (`title name` with `derived
  name: String = device + " · " + channel`); `shows all` then shows it, and `shows a, b` may name derived members. The C#
  view record gets the member, read from the aggregate's computed member, so the OpenAPI schema and the typed client have it.
  `tarol check` refuses a `hidden` derived member in a view. Views without a derived title generate the same code.
- A picker named by the title (ThermoSphere gap 60, Tarol-Svelte S-19, D-57): `pickers.<Aggregate>` in `tarol-ui.json` and
  `screens.ts` is `{ list, label, labelRef? }`; `label` is the title of the aggregate's first view with one when the picker
  list has it as a column and it is a text or a reference, and `labelRef` names the aggregate a reference title refers to.
- A command's guard may ask a list: `guard g: not any(List where column == this) raises E` (D-58). The change counts the
  list's rows through Tarol-Net's reading changes (N-37) before it decides; one question per command.
- A searchable list of values (ThermoSphere gap 50, L5): `searchable` takes a list of a text value or of an enum
  (`List<PlacementReference>`), each value indexed by its text (Tarol-Net's N-35); the rentals example searches a
  rental's accessories.

#### Changed

- `pickers.<Aggregate>.label` changes for an aggregate whose view's title is a column of its picker list (the rentals
  example's `Invoice`: `rentalBike` → `rental` with `labelRef: "Rental"`); a client that ignores `labelRef` shows the
  referenced id there. `tarol check` no longer warns that such a picker list has no text column.

### In 0.1.0-preview.21: state labels, view titles, navigation order, user names, search, fan-out over a list's rows

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.21` (ThermoSphere's gaps 50 and 71 to 74; D-51 to D-55).

#### Added

- The state field's heading (ThermoSphere gap 73, D-51): `states en "Status" de "Status" Open initial, …` labels
  `field.<Aggregate>.state` in `messages.ts`; without texts it is "State" (English) and "Status" (German), in the model's
  languages. Every aggregate with states gets the key, so existing apps see new entries in `messages.ts`.
- A view's title (S-16, D-52): `title reason` in a view writes `title` into the read of `tarol-ui.json` and `screens.ts`;
  `tarol check` refuses a member the view doesn't show or one that holds several values.
- The navigation groups' order (ThermoSphere gap 72, D-53): `navigation order "Monitoring", "Reports", …`, once per model,
  sorts the generated `screens` by group (screens without a group first); `tarol check` refuses an unknown, repeated or
  missing group. `order` is a keyword now, still allowed as a name.
- User values (S-15): each read in `tarol-ui.json` and `screens.ts` lists its columns or fields of `User`, `User?` and
  `List<User>` as `users`, when it has any.
- Global search (ThermoSphere gap 50, D-54): `searchable title name, notes weight C, owner exact` in an aggregate or entity
  writes Tarol.Search's `[Searchable]`, `[SearchTitle]` and weights, `[SearchAudience]` for a role that reads only its own
  items, and `<Context>.Search.cs` with `Add<Context>(this SearchRegistry)`; the host adds `AddSearch(s => s.Add<Context>())`,
  an index and `MapTarolSearch()`. `tarol check` refuses members without text, optional ones (N-34), personal data unless
  `exact`, and other read conditions. `tarol-ui.json` and `screens.ts` get `search` (a hit's type → its aggregate).
  `searchable`, `weight` and `exact` are keywords now, still allowed as names.
- A fan-out over a list's rows (N-8's other half, D-55): `reactsTo AssetType.PolicyAdded for each a in Assets where type ==
  event.stream and state == Active { asset <- a.id  policy <- event.policy }` runs the change once per row of the list whose
  columns hold the values: a factory that takes Tarol-Net's `QueryRows` and returns `IAsyncEnumerable<C>`
  (`rows.Rows<AssetsRow>([new ColumnFilter("type", recorded.StreamId), …]).Select(…)`). The mappings read `a.id` and the
  row's columns; another context's list is `Ctx.List`. `tarol check` refuses a creation, a change that doesn't say which
  aggregate a row changes, a column the list doesn't have, one of several values, a record, a duration or personal data in
  `where`, anything but `column == value`, a value of another type, `times`, `numbered`, and an absent column in a mapping.
  **Needs Tarol-Net after 0.1.0-preview.20** (its reading reactions, unreleased): a model that uses it doesn't build against
  preview.20; a model without it generates the same code as before.

### In 0.1.0-preview.20: rollup columns, reverse questions, two related lists of one list

Generates code for Tarol-Net and tarol-svelte `0.1.0-preview.20` (Tarol Atlas's requests 09 and 10).

#### Added

- Rollup columns (D-50, N-23): `count Invoices by rental where state == Open as openInvoices` and `collect Invoices.id by
  rental as invoices` in a list's `columns` generate Tarol-Net's `[Count<InvoicesRow>]` and `[Collect<InvoicesRow>]`, the
  condition as a computed Bool column of the counted row, and the texts after `as` as `field.<Aggregate>.<name>`. The lock
  records them: adding one asks for the next version of both lists.
- Reverse questions in findings: `when r.state == Returned and not any(Invoices where rental == r)` (also `any(…)`,
  `count(…) > n`) is read through a count column of the finding's row; `tarol check` no longer refuses them.

#### Fixed

- A view that lists one list by two columns (`related Links by source …`, `related Links by target …`) kept one heading:
  both had the id `related.<View>.<List>`. Each now names its column, `related.<View>.<List>.<column>`; a view's only
  related list of a list keeps its id (D-49). `tarol check` refuses the same list by the same column twice.

### In 0.1.0-preview.19: lockstep

No change in the language or its generators. Cut so that `@clorat/tarol` matches Tarol-Net and tarol-svelte
`0.1.0-preview.19`: tarol-svelte has no `0.1.0-preview.18`, and its preview.19 has the row commands, tabs and related lists
that the generated screens of 0.1.0-preview.18 use (D-43 … D-45). Generated code is the same as with preview.18.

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
