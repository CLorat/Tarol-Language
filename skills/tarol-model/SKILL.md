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
   1. `transitions From -> To` checks the from-state.
   2. Each `guard name: condition raises Error` runs, in order.
   3. `emits Event { field <- expression }` gives every required event field a value.

   - `creates A` makes a new aggregate. In a creating command, read `input.x`, not state.
   - `on A` changes an existing one.
   - `on A orStart` changes the tenant's one, starting it first; `A` must be `perTenant`.
4. **Uniqueness is declared**: `unique name raises NameTaken`, `unique (system, name) ignoring case raises E released in Gone`;
   the commit refuses a taken key with `E` (a conflict of the aggregate). Never guard a name with a list read.
5. **Only events move the state.** Every `transitions … -> S` needs an emitted event with `-> S`. The lifecycle's edges are the commands' transitions.
6. **Access is declared, never coded.**
   - Write `can execute C` and `can read A` in roles.
   - Add `where <condition on the aggregate and currentUser> raises E` for row rules.
   - Every command with an HTTP entry needs a role. Otherwise make it `internal` (jobs, reactions, sagas run it).
7. **Optional values** are `T?`. Compare them only with `null`. Personal data is `pii` and must be optional; `pii of child` seals it
   with the key of the subject the field `child` beside it names.
8. **Holes.** What the model can't say is `implemented in code` (a rule, a guard, a whole command); the generator prints the signature to implement in a `*.Code.cs` file. Give every rule `example`s; they become tests.
9. **Inside a hand-written project**, write `partial` in the context block. Then:
   - use `extern enum` for an enum the project already has;
   - give a state field its starting value with `= value`;
   - set a field of another name from an event with `apply field <- event.x`;
   - add `skip when <condition>` for a command that changes nothing.
10. **Beside hand-written code**:
   - name existing types with `extern` (`extern record`, `extern value`, `extern constant`);
   - name an existing aggregate with `extern aggregate X { key (…)  behaviour M(…) }`;
   - change it with `does M(args)`;
   - to own some of its fields and events, declare `partial aggregate X { … }` beside `tarol import -p X`'s part (fields
     there are `extern`). Same-name event fields apply only to owned fields; set an `extern` one with `apply`.

   A command finds an aggregate by its key with `on X key (input.a, input.b) [orStart]`; a key may hold ids, values and
   enums (an enum by its name). `reads X at input.x` makes the pipeline check that `x` exists (`X.NotFound`); a guard may read its fields and its state
   (`guard open: X.state != Closed raises …`, `X.Closed` when the command's aggregate has a state of that name too), unless the
   read is `optional`. It reads data in its load with
   `loads x: T by "Fn"`, and adds interfaces with `implements I`.
11. **Lists in the state** change in events:
    - `add list { … }`, `update list where x => … { … }`, `remove list where x => …`;
    - `add inner { … }` inside an `update` appends to the matched record's list; a list `add` doesn't set starts empty;
    - read them with `any`, `all`, `count`, `sum` (`any(list)`: it has an element), `map(list, x => x.field)`;
    - choose a value with `if c then a else b`.

    A list field may be a list column: a list of values, enums or references is an array column (`string[]`, `Kind[]`,
    `Guid[]`), a list of records stays in the row's JSON. Never a sort; `filter` on one is refused (N-19); changing one needs the
    list's `version n`. A `derived` member can be a column too (`map(history, n => n.text)`). A row has only its columns: an
    `apply`/`add`/… on a column, and a derived column, read the event and columns of builtin, enum or record-list type.

    A stored event's fields change only with `version n` and `upcast from n-1 { field <- value  rename a to b }`.
    `tarol.lock.json` refuses anything else.
12. **Test the model.** Write `test` blocks. Their lines are:
   - `given C { … } by user at 2026-01-01T10:00 -> binding`
   - `when C on binding`
   - `then emits E { … }`, `then error E`, `then state S`, `then ok`

   They run through Tarol-Net's pipeline. `then emits E` names an event of the aggregate the step before acts on.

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
| an aggregate named `System` (or `Tarol`, or the namespace's first part) | `… hides the namespace System that the generated C# uses; rename it to say what it is (SoftwareSystem, for example)` |
| `then error Retired` when two aggregates declare `Retired` | `Could not resolve reference … If two aggregates declare it, name one: <Aggregate>.Retired.` |
| `unique note raises E` with `note: String?` | `unique note: note is optional; a key's fields are required` |
| a sort column that is optional or `pii` | `sort column … must be required and not personal data` |
| `columns name, tags sort` with `tags: List<Tag>` | `tags is a list; a list column is never a sort` |
| `filter uses` with `uses: List<FrameworkUse>` | `filter uses: uses is a List<FrameworkUse>, kept in the row's JSON only; it can't be filtered` |
| `add uses { framework <- name }` when `name` is no column | `column uses follows …, whose add uses reads name: a row has only its columns; …` |

## Generated code

`tarol generate <project>` writes the C# into `<net>/<Context>/`, the tests into `<net>/<Context>.Tests/` and the UI files. It owns
exactly the files listed in each `tarol.generated.json`. Never edit them: change the model, or implement a hole in a file of your own.
