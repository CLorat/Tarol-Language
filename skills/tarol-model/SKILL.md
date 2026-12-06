---
name: tarol-model
description: >-
  Use when writing or changing a Tarol model (.tarol files, language version 2) from which Tarol-Net and Tarol-Svelte code is
  generated: aggregates, events, commands, guards, views, lists, roles, rules, tests, screens. Covers the syntax, what each
  construct generates and the diagnostics of `tarol check`. Do not hand-edit generated files or write the C# instead of the model.
---
# Writing a Tarol model

## Rules

1. **Every file starts with `context <Name>`.** Declare values, enums, aggregates, errors, commands, views, lists, roles, rules, tests and screens below it, in any order.
2. **An event says what changed.** Its fields are applied to the state fields of the same name; `-> State` moves the state. Give each event field exactly the type of its state field, and `pii` when the state field has it.
3. **A command decides.** It runs in this order:
   1. A frozen state is refused (rule 5); then `skip when`.
   2. `transitions From -> To` checks the from-state.
   3. Each `guard name: condition raises Error` runs, in order.
   4. `emits Event { field <- expression }` gives every required event field a value; `emits Event from input { … }` copies
      the same-name inputs into the fields left unmapped.

   - `creates A` makes a new aggregate. In a creating command, read `input.x`, not state.
   - `on A` changes an existing one.
   - `on A orStart` changes the tenant's one, starting it first; `A` must be `perTenant`.
4. **Uniqueness is declared**: `unique (system, name) ignoring case raises E released in Gone`; the commit refuses a taken
   key with the conflict `E`. Never guard a name with a list read.
5. **Frozen states**: `frozen in Retired raises E` refuses every command there first; the one that may run says
   `command X on A unfreezes` (needed to transition out of it). No `guard notRetired` per command.
6. **Only events move the state.** Every `transitions … -> S` needs an emitted event with `-> S`. The lifecycle's edges are the commands' transitions.
7. **Access is declared, never coded.**
   - Write `can execute C` and `can read A` in roles.
   - Add `where <condition on the aggregate and currentUser> raises E` for row rules.
   - Every command with an HTTP entry needs a role. Otherwise make it `internal` (jobs, reactions, sagas run it).
8. **Optional values** are `T?`. Compare them only with `null`. Personal data is `pii` and must be optional; `pii of child` seals it
   with the key of the subject the field `child` beside it names.
9. **Holes.** What the model can't say is `implemented in code` (a rule, a guard, a whole command); the generator prints the signature to implement in a `*.Code.cs` file. Give every rule `example`s; they become tests.
10. **Inside a hand-written project**, write `partial` in the context block. Then:
   - use `extern enum` for an enum the project already has;
   - give a state field its starting value with `= value`;
   - set a field of another name from an event with `apply field <- event.x`;
   - add `skip when <condition>` for a command that changes nothing.
11. **Beside hand-written code**:
   - name existing types with `extern` (`extern record`, `extern value`, `extern constant`);
   - name an existing aggregate with `extern aggregate X { key (…)  behaviour M(…) }`;
   - change it with `does M(args)`;
   - to own some of its fields and events, declare `partial aggregate X { … }` beside `tarol import -p X`'s part (fields
     there are `extern`). Same-name event fields apply only to owned fields; set an `extern` one with `apply`.

   A command finds an aggregate by its key with `on X key (input.a, input.b) [orStart]` (ids, values, enums by name).
   `reads X at input.x` checks that `x` exists (`X.NotFound`); a guard may read its fields and state (`X.state != Closed`)
   unless the read is `optional` or `x: X?` (none is fine, an id must exist). `loads x: T by "Fn"` reads data in its load; `implements I` adds interfaces.
12. **Lists in the state** change in events:
    - `add list { … }`, `update list where x => … { … }`, `remove list where x => …`;
    - `add inner { … }` inside an `update` appends to the matched record's list; a list `add` doesn't set starts empty;
    - read them with `any`, `all`, `count`, `sum` (`any(list)`: it has an element), `map(list, x => x.field)`;
    - choose a value with `if c then a else b`.

    A list field may be a list column: a list of values, enums or references is an array column (`string[]`, `Kind[]`,
    `Guid[]`), a list of records stays in the row's JSON. Never a sort; `filter` on one is a set filter; changing one needs the
    list's `version n`. A `derived` member can be a column too (`map(history, n => n.text)`). A row has only its columns: an
    `apply`/`add`/… on a column, and a derived column, read the event and columns of builtin, enum or record-list type.

    A column may be copied through a reference column: `columns system, system.name` gives `systemName`, kept equal to the
    system's list row (`from Systems` if two lists have it, `as` renames). Never join lists in the UI.

    A stored event's fields change only with `version n` and `upcast from n-1 { field <- value  rename a to b }`.
    `tarol.lock.json` refuses anything else.
13. **Test the model.** Write `test` blocks. Their lines are:
   - `given C { … } by user at 2026-01-01T10:00 -> binding` (a list input: `roles <- [Maker]`)
   - `when C on binding`
   - `then emits E { … }`, `then error E`, `then state S`, `then ok`
   - `then finding code on binding at 2026-01-09`, `then no finding code at …` (a finding's rows, read on that day)

   They run through Tarol-Net's pipeline; `then emits E` names an event of the step before's aggregate.
14. **Findings report a state the domain allows but that should not stay so** (never a guard):
    `finding rental-out-long warning about Rental r when r.state != Returned and r.startedAt < now - 7 d names r.bike, r.startedAt as since`
    with an en/de message whose `{placeholders}` are the `names` (`severity if r.state == Overdue then error else warning`).
    The condition reads the item, its references through copied columns (`r.bike.state`; compare an optional reference with
    `null` first), `any`/`all`/`count` over its lists, and `today`/`now` only in date comparisons joined by `and`. Reverse
    questions (`any(Links where target == c)`) are refused until Tarol-Net 07; write the finding `implemented in code`.
    Register `AddFindings(f => f.Add(<Ctx>Findings.Rules))` and `app.MapTarolFindings()` in the host.

## Example

```tarol
context Library

value Title: String (length 1..200) en "Title" de "Titel"

aggregate Loan {
  reader: User
  title: Title
  dueAt: DateTime
  states Lent initial, Returned
  event Lent { reader: User  title: Title  dueAt: DateTime  -> Lent }
  event Returned { -> Returned }
  error TooLate conflict en "The loan is overdue; see the desk." de "Die Ausleihe ist überfällig; bitte an die Theke."
}

command LendBook creates Loan {
  title: Title
  emits Lent { reader <- currentUser  title <- input.title  dueAt <- now + 28 d }
}

command ReturnBook on Loan {
  transitions Lent -> Returned
  guard inTime: now <= dueAt + 30 d raises TooLate
  emits Returned { }
}

list MyLoans of Loan { columns title, dueAt sort default, state  forCaller reader }

role Reader { can execute LendBook  can execute ReturnBook where reader == currentUser  can read Loan where reader == currentUser }

test ReturnInTime {
  given LendBook { title <- "Dune" } by ada at 2026-03-01T10:00 -> loan
  when ReturnBook on loan by ada at 2026-03-20T10:00
  then state Returned
}
```

## Common mistakes

| Mistake | `tarol check` says |
|---|---|
| `note: Text pii` | personal data must be optional (note: Text?) |
| an event field typed differently from its state field | `Loan.Lent.dueAt is Date but the state field is DateTime` |
| `transitions Lent -> Returned` but no event `-> Returned` | `ReturnBook transitions to Returned, but none of its events moves there` |
| an event field left out of `emits` | `Lent.dueAt has no value (dueAt <- …)` |
| reading state in a creating command | `title: a creating command has no state yet; use input.title` |
| `note == "x"` on an optional field | `compare an optional value with null` |
| a command no role may run | `… has an HTTP entry but no role may run it: grant it … or make it internal` |
| a guard reading a field of `reads X … optional` | `X is read optional and may be missing; read it without optional to use its fields` |
| leaving a frozen state without `unfreezes` | `X transitions from Retired, where A is frozen; …` |
| a guard reading a field of X read at `x: X?` | `X is read at an optional input and may be absent; …` |
| an aggregate named `System` (or `Tarol`, or the namespace's first part) | `… hides the namespace System that the generated C# uses; rename it to say what it is (SoftwareSystem, for example)` |
| `then error Retired` when two aggregates declare `Retired` | `Could not resolve reference … If two aggregates declare it, name one: <Aggregate>.Retired.` |
| `unique note raises E` with `note: String?` | `unique note: note is optional; a key's fields are required` |
| a sort column that is optional or `pii` | `sort column … must be required and not personal data` |

## Generated code

`tarol generate <project>` writes the C# into `<net>/<Context>/`, the tests into `<net>/<Context>.Tests/` and the UI files. It owns
exactly the files listed in each `tarol.generated.json`. Never edit them: change the model, or implement a hole in a file of your own.
