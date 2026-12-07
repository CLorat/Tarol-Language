# What the model can't say yet

Before you search for syntax, check this list. Never work around a gap in generated code or in the UI: write a hole
(`implemented in code`) or hand-written code beside the model, and name the request that will remove it. Framework requests are numbered
in `docs/framework-changes.md` (N-…); a language feature becomes a decision in `docs/decisions.md`.

| Missing | Do instead, for now | Filed as |
|---|---|---|
| a list column computed from the rows that reference a row (count of components, who needs this) | compute it in the client from the lists, or an `ISqlProjection` by hand | Tarol-Atlas upstream `tarol-net-07-rollup-columns` |
| a finding that asks about the rows referring to it ("no active link targets it") | the finding `implemented in code` | N-23 (rollup columns: in Tarol-Net, not yet generated) |
| a finding over a reference in a list's element (`u.framework.category` inside `any`) | keep the value in the element, or the finding `implemented in code` | not filed |
| one finding code about two aggregates | two codes, or `implemented in code` | N-27 |
| calendar months (`ends - 3 months`), a period written as text (`"3m"`) | days (`days(n)`), or the finding `implemented in code` | not filed |
| row rules over a relation, and on lists (my children, my team) | a hand-written `IListScope`; lists are restricted | N-6, N-16 |
| fan-out over a query's rows (a list the event carries is `for each`) | carry the list in the event, or a job | N-8 |
| `reads X` on a list of ids (`supportBy: List<Vendor>`) | the ids are stored unchecked | not filed |
| seeding data by unique key | a hand-written seeder | not filed |
| money with a currency | `value Euro: Decimal (min 0, scale 2)` | N-11 |
| sagas, notifications, external systems, search; a command that asks another context | contract events and a copy in your context; hand-written code in the host | D-46, D-47, N-9, N-10, `docs/roadmap.md` |
| a query of personal data, lists or records; a contract command of a keyed, reading or loading change | a query of ids and single values; an internal change that takes an id and inputs | D-47, D-48 |
| access in the model's tests | hand-written tests of row rules | `docs/roadmap.md` |
| per-tenant time zones (`localNow`) | `now` is UTC | `docs/roadmap.md` |
| reading another context's aggregate's fields (`reads Other.A at input.a`, then `A.field`) | in a view: `asks` its contract query; in a command: a copy kept by its contract events | D-46, D-47 |

A gap you find that isn't listed: say so to the person, and add it to the right request file instead of inventing syntax.
