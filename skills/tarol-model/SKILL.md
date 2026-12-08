---
name: tarol-model
description: >-
  Use when writing or changing a Tarol model (.tarol files, language version 2) from which Tarol-Net and Tarol-Svelte code is
  generated: aggregates, events, commands, guards, views, lists, roles, rules, tests, screens. Covers the syntax, what each
  construct generates and the diagnostics of `tarol check`. Do not hand-edit generated files or write the C# instead of the model.
---
# Writing a Tarol model

Read this page, then the reference file for the construct at hand. `reference/cannot-say.md` lists what the language can't
express yet. Read it before you search for syntax or work around a gap in C# or TypeScript.

## Rules

1. Every file starts with `context <Name>`. Declarations come in any order, in any file of the context.
2. The model decides. Generated files are never edited. A gap is a hole (`implemented in code`) in a file of your own.
3. An event says what changed. Same-name fields set the state, and `-> S` moves it. Only events change state. Texts after the name
   (`event Lent en "Lent" de "Ausgeliehen" { … }`) label it in the change history (`event.Loan.Lent` in `messages.ts`).
4. A command runs in a fixed order: frozen state, `skip when`, `transitions`, guards, `emits`.
5. Access is declared in roles, never coded. Every command with an HTTP entry needs a role, or `internal`.
6. Stored events and list rows are forever. Change them only with `version n` (`tarol.lock.json` refuses anything else).
7. Test the model with `test` blocks; generate once `tarol check` is clean.

## Index

| Construct | What it says, what it generates | Reference |
|---|---|---|
| `context X { tenancy … namespace … routePrefix … partial  term …  setting … }` | context options | [files-and-types](reference/files-and-types.md) |
| `value`, `enum`, `record`, `extern …`, `uses`, `tarol import` | types, and C# types the model names | [files-and-types](reference/files-and-types.md) |
| `aggregate X [perTenant] { fields  states  event … }` | state, lifecycle, events | [aggregates](reference/aggregates.md) |
| `unique (a, b) ignoring case raises E released in S` | a key claimed in the commit | [aggregates](reference/aggregates.md) |
| `frozen in S raises E` / `command … unfreezes` | refuse S first, with exceptions | [aggregates](reference/aggregates.md) |
| `apply`, `add`/`update`/`remove` lists, `version n` + `upcast` | list changes, stored versions | [aggregates](reference/aggregates.md) |
| `key a, b`, `entity`, `invariant`, `retention`, `pii`, `extern`/`partial aggregate` | keys, entities, invariants, personal data, hand-written roots | [aggregates](reference/aggregates.md) |
| `error E conflict \| forbidden \| notFound \| unprocessable \| invalid \| confirm` | codes and HTTP status | [aggregates](reference/aggregates.md) |
| `command C creates \| on A [key (…)] [orStart] [internal] [unfreezes]` | the change and its behaviour | [commands](reference/commands.md) |
| `transitions`, `guard … raises E [at field]`, `skip when` | checks, in order | [commands](reference/commands.md) |
| `emits E [from input] { f <- expr }` | events; `from input` copies same-name inputs | [commands](reference/commands.md) |
| `reads X at input.x [optional]`, `loads`, `does`, `implements`, `implemented in code` | loaded aggregates, hand-written parts | [commands](reference/commands.md) |
| `reactsTo A.E`, `schedule "cron"` | reactions and jobs | [commands](reference/commands.md) |
| `view V of A { shows … }` | a GET by id | [lists](reference/lists.md) |
| `list L of A { columns … sort  filter  forCaller  version n }` | projection, query, copies, `count`/`collect` rollups | [lists](reference/lists.md) |
| `role R { can execute … where … raises E  can read … }` | role map, row rules | [access](reference/access.md) |
| `rule f(x: T) -> U = expr \| implemented in code { example … }` | functions and their tests | [access](reference/access.md) |
| `test T { given … when … then … }` | tests through the real pipeline | [tests](reference/tests.md) |
| `finding c about A x when …` | reported states | [findings](reference/findings.md) |
| `screen S { route  title  shows  actions  navigation }` | UI manifest and texts | [screens](reference/screens.md) |
| expressions: `any`, `all`, `count`, `sum`, `map`, `if … then … else`, `now`, `today`, `currentUser`, durations | what conditions may say | [expressions](reference/expressions.md) |
| diagnostics of `tarol check` | mistakes and their messages | [mistakes](reference/mistakes.md) |
| not expressible yet | what to do instead | [cannot-say](reference/cannot-say.md) |

## Example

```tarol
context Library

value Title: String (length 1..200) en "Title" de "Titel"

aggregate Loan {
  reader: User
  title: Title
  dueAt: DateTime
  states Lent initial, Returned
  frozen in Returned raises LoanReturned
  event Lent { reader: User  title: Title  dueAt: DateTime  -> Lent }
  event Returned { -> Returned }
  error TooLate conflict en "The loan is overdue; see the desk." de "Die Ausleihe ist überfällig; bitte an die Theke."
  error LoanReturned conflict en "The book is back."
}

command LendBook creates Loan {
  title: Title
  emits Lent from input { reader <- currentUser  dueAt <- now + 28 d }
}

command ReturnBook on Loan {
  transitions Lent -> Returned
  guard inTime: now <= dueAt + 30 d raises TooLate
  emits Returned
}

list MyLoans of Loan { columns title, dueAt sort default, state  forCaller reader }

role Reader { can execute LendBook  can execute ReturnBook where reader == currentUser  can read Loan where reader == currentUser }

test ReturnInTime {
  given LendBook { title <- "Dune" } by ada at 2026-03-01T10:00 -> loan
  when ReturnBook on loan by ada at 2026-03-20T10:00
  then state Returned
}
```

## Workflow

```bash
npx tarol check .              # in the folder with tarol.json: diagnostics only
npx tarol generate .           # C#, tests, UI files and this skill; refuses to overwrite hand edits
npx tarol generate . --check   # in CI
```

`@clorat/tarol` has the version of the project's `TarolVersion` (lockstep); `tarol check` refuses another.
