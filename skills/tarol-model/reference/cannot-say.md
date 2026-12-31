# What the model can't say yet

Never work around a gap in generated code or in the UI: write a hole
(`implemented in code`) or code beside the model, and name the request
(`docs/framework-changes.md`).

| Missing | Do instead, for now | Filed as |
|---|---|---|
| a rollup whose `where` follows a reference (`target.state`), over another context's list, a collect of an enum, decimal or date, a sum, a sort by a `max`/`min`, transitive over links (a tree of the row's own aggregate is `within`), or the nearest row above with a value | copy the column into the counted list, filter a `max` instead of sorting it, or compute it in the client | N-23 (D-50, D-59), N-43 |
| a reverse question by a list of references (`any(Systems where supportBy == v)`) | a list's rollup (`count Systems by supportBy`), or the finding `implemented in code` | N-23 (D-50) |
| a guard asking two lists, a list on a creating or `orStart` command, or a count that sees the change's own commit (the list lags) | one question per command (D-58); a finding reports the rest | not filed |
| a finding over a reference in a list's element (`u.framework.category` inside `any`) | keep the value in the element, or the finding `implemented in code` | not filed |
| one finding code about two aggregates | two codes, or `implemented in code` | N-27 |
| a form or screen over an `operation`, a file sent to one | call `api.operations.x(…)`; a `Photo` on a command | not filed |
| calendar months (`ends - 3 months`), a period written as text (`"3m"`) | days (`days(n)`), or the finding `implemented in code` | not filed |
| a command's permission rule in code | a `ChangeHandler`, registered in one call with the role map | L7 |
| a row action that edits the row's values | a form of your own | L8 |
| row rules over a relation, and on lists (my children, my team) | a hand-written `IListScope`; lists are restricted | N-6, N-16 |
| a fan-out over rows by sets, ranges or a list column, or one creation per row (`for each x in L where c == v` compares columns) | carry the list in the event, or a job | N-8 (D-55) |
| `reads X` on a list of ids (`List<Vendor>`) | the ids stay unchecked | not filed |
| a seed step at a time of its own (a day later), a reference inside a record input, naming items the seed didn't create | hand-written steps beside `<Context>Seed`; the reference as an id | N-40 (D-62) |
| search restricted by another read condition than an owner field, search of an optional field, the index version of a hand-marked `[Searchable]` class | `[SearchAudience]` by hand; a required derived text; `s.Version += 1` in the host | N-34, D-54 |
| several photos in one field, a photo of an entity, a PDF, a photo in a model test or a seed | one `Photo?` field per photo on the aggregate; tests with a `FileRef` | D-69 |
| a formatted text as `pii` or `searchable`, naming things on a creation | [formatted-text](formatted-text.md) | D-93, N-59, N-60 |
| an aggregate or entity renamed | keep its name (an event: `upcast from Old 1`) | D-92 |
| money with a currency | `value Euro: Decimal (min 0, scale 2)` | N-11 |
| projections over another context's events, sagas, notifications, external systems (reactions across contexts: `published`) | hand-written code in the host | N-9, N-10, `docs/roadmap.md` |
| `then reactions` or `later` in a test whose commands ask a list, or whose reactions fan out over rows | test the steps with `given` and `when` | N-46 (D-66) |
| a task for a group named by a claim, several targets after a task join | `candidates <-` a `List<User>` of the case; one joined event | D-65, N-44, N-45 |
| what a person sees in the model's tests (`then list` counts every row) | a test over HTTP in the host | `docs/roadmap.md` |
| per-tenant time zones (`localNow`) | `now` is UTC | `docs/roadmap.md` |
| reading another context's aggregate's fields (`reads Other.A at input.a`, then `A.field`) | a copy in your context, kept by its published events | not filed |

A gap you find that isn't listed: say so to the person, and add it to the right request file instead of inventing syntax.
