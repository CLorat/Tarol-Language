# Changelog

All notable changes to `@clorat/tarol`, the Tarol language and its generators. The format follows Keep a Changelog; versions
follow SemVer and move in lockstep with Tarol-Net and Tarol-Svelte (D-37): `@clorat/tarol@X` generates code for Tarol-Net `X`.

## [Unreleased]

## [0.1.0]

The first release of `@clorat/tarol` on GitHub Packages (D-37), licensed like Tarol-Net and Tarol-Svelte (AGPL-3.0-only plus
the owner's commercial licence). Its first pre-release is `0.1.0-preview.15`, the Tarol-Net and Tarol-Svelte version it
generates code for (lockstep); there are no earlier packages.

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
