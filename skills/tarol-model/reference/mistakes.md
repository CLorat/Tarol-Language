# Common mistakes and what `tarol check` says

| Mistake | Message |
|---|---|
| `note: Text pii` | personal data must be optional (note: Text?) |
| an event field typed differently from its state field | `Loan.Lent.dueAt is Date but the state field is DateTime` |
| `transitions Lent -> Returned` but no event `-> Returned` | `ReturnBook transitions to Returned, but none of its events moves there` |
| an event field left out of `emits` | `Lent.dueAt has no value (dueAt <- …)` |
| `emits E from input` where no unmapped field has an input of its name | `… from input copies nothing …; remove from input` |
| reading state in a creating command | `title: a creating command has no state yet; use input.title` |
| `note == "x"` on an optional field | `compare an optional value with null` |
| a command no role may run | `… has an HTTP entry but no role may run it: grant it … or make it internal` |
| an event moves to a state no command's `transitions` name | `A: no command's transitions lead to S (E moves there); …` |
| `transitions A -> B` with an event that moves to C | `X: E moves to C, which isn't a target of its transitions (-> B); …` |
| `after dueAt` with `dueAt: DateTime?` | `… a timed reaction waits for a required DateTime …` |
| a reaction into a frozen aggregate without `unfreezes` (warning) | `… be retried and end as a dead letter; write unfreezes and skip when state in (…)` |
| leaving a frozen state without `unfreezes` | `X transitions from Retired, where A is frozen; …` |
| `implemented in code` on a frozen aggregate without `unfreezes` | `… write unfreezes and check the state in your code` |
| `frozen … raises E` with E not a conflict | `… a frozen stream is a conflict (error E conflict)` |
| a guard reading a field of `reads X … optional` | `X is read optional and may be missing; read it without optional to use its fields` |
| a guard reading a field of X read at `x: X?` | `X is read at an optional input and may be absent; …` |
| an aggregate named `System`, `Tarol` or the namespace's first part | `… hides the namespace System …; rename it (SoftwareSystem, for example)` |
| `then error Retired` when two aggregates declare `Retired` | `Could not resolve reference … name one: <Aggregate>.Retired.` |
| `unique note raises E` with `note: String?` | `unique note: note is optional; a key's fields are required` |
| `let n = …` with a field's or input's name, or that nothing reads | `let n: n is a field of A already; …`, `… nothing reads it …` |
| `skip when` reading a `let` | `skip when reads n, which let computes after it; …` |
| a sort column that is optional or `pii` | `sort column … must be required and not personal data` |
| a list's columns or their start changed | the lock refuses it; raise the list's `version n` |
| a stored event changed or gone | the lock refuses it; `version n`, `upcast from n-1 { … }`; `upcast from Old 1 { … }` in its successor |
| an older `upcast` deleted at the next version | `version 1 is stored too; keep how it reads as version 2 (upcast from 1 { … })` |
| a guard over a list to keep a name unique | no error, but wrong under concurrency: use `unique` |
| a reference input to an aggregate with two lists, none `picker` (warning) | `X.y: A and B list Y; say which one a form's picker searches (picker in that list), …` |
| a figure `by` a text, number or date filter | `S: figure x: f is String; a figure counts by an enum, Bool or reference filter` |
| `picker` on two lists of one aggregate | `A and B of Y both say picker; keep it on the list a form searches` |
| a task's outcome event that stays in the step or needs an unasked field | `task T: outcome O emits E, which needs f: ask for it (outcome O { f: … } by …)` |
| `can work` on a command or aggregate | `can work X: X is no task (can work names a task, can execute its commands)` |

Generated files carry their hashes in `tarol.generated.json`; `tarol generate` refuses to overwrite one edited by hand.
Change the model, or write the hole in a file of your own (`*.Code.cs`).
