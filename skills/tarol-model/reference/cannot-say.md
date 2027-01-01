# What the model can't say yet

Never work around a gap in generated code or the UI: write a hole (`implemented in code`) or code beside
it, and name its request in `docs/framework-changes.md` (`-`: not filed).

| Missing | Do instead, for now | Filed as |
|---|---|---|
| a rollup whose `where` follows a reference (`target.state`), over another context's list, a collect of an enum, decimal or date, a sum, a sort by a `max`/`min`, transitive over links (a tree of the row's own aggregate is `within`), or the nearest row above with a value | copy the column into the counted list, filter a `max`, or compute it in the client | N-23 (D-50, D-59), N-43 |
| a reverse question by a list of references (`any(Systems where supportBy == v)`) | a list's rollup (`count Systems by supportBy`), or a finding in code | N-23 (D-50) |
| a guard asking two lists, a list on a creating or `orStart` command, or a count with the change's own commit | one question per command (D-58); a finding reports the rest | - |
| a finding over a reference in a list's element (`u.framework.kind` in `any`) | keep the value in the element, or a finding in code | - |
| one finding about two aggregates | two codes, or `implemented in code` | N-27 |
| a form or screen over an `operation`, a file sent to one, one without sign-in | `api.operations.x(…)`; a `Photo` on a command; an endpoint | - |
| calendar months (`ends - 3 months`), a period as text (`"3m"`) | days (`days(n)`), or a finding in code | - |
| a command's permission rule in code | a `ChangeHandler`, registered with the role map | L7 |
| a row action that edits the row's values | a form of your own | L8 |
| row rules over a relation, and on lists (my team) | in the host: `IRelation`, `MayRelated`, `AddRelationScope` | `docs/roadmap.md` |
| a fan-out over rows by sets, ranges or a list column, or one creation per row (`for each x in L where c == v` compares columns) | the list in the event, or a job | N-8 (D-55) |
| `reads X at x` (stored) on a `perTenant` A, twice, or beside `loads` | `reads X at input.x`, `guard same: input.x == x` (`x?`: `x != null and …`) | N-63 (D-96) |
| `reads X` on a list of ids (`List<Vendor>`) | the ids stay unchecked | - |
| a seed step at its own time, a reference inside a record input, naming items the seed didn't create | your steps beside `<Context>Seed`; the reference as an id | N-40 (D-62) |
| search restricted by a read condition other than an owner field, of an optional field, a hand-marked `[Searchable]`'s version | `[SearchAudience]` by hand; a required derived text; `s.Version += 1` in the host | N-34, D-54 |
| several photos in one field, a photo of an entity, a PDF, a photo in a model test or a seed | one `Photo?` field per photo; tests with a `FileRef` | D-69 |
| a formatted text `pii` or `searchable`, naming things on a creation, its pictures copied | [formatted-text](formatted-text.md) | N-61, N-62, D-97 |
| a plan or place given on a creation, in a model test, a seed; own or the type's sheets; the second of two places `on plan` | another command; an HTTP test; code; your page | D-98 |
| an aggregate or entity renamed | keep its name (an event: `upcast from Old 1`) | D-92 |
| a currency | `value Euro: Decimal (min 0, scale 2)` | N-11 |
| projections over another context, sagas, notifications, external systems | code in the host | N-9, N-10, `docs/roadmap.md` |
| `then reactions` or `later` in a test whose commands ask a list, or whose reactions fan out over rows | `given` and `when` for each step | N-46 (D-66) |
| a task for a group named by a claim, several targets after a task join | `candidates <-` a `List<User>` of the case; one joined event | D-65, N-44 |
| what a person sees, in a model test (`then list` counts every row) | a test over HTTP in the host | `docs/roadmap.md` |
| per-tenant time zones (`localNow`) | `now` is UTC | `docs/roadmap.md` |
| reading another context's aggregate's fields (`reads Other.A at input.a`, then `A.field`) | a copy in your context, by its published events | - |

Not listed: tell the person, file it, invent no syntax.
