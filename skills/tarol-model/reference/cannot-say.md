# What the model can't say yet

Before you search for syntax, check this list. Never work around a gap in generated code or in the UI: write a hole
(`implemented in code`) or hand-written code beside the model, and name the request that will remove it. Framework requests are numbered
in `docs/framework-changes.md` (N-…); a language feature becomes a decision in `docs/decisions.md`.

| Missing | Do instead, for now | Filed as |
|---|---|---|
| a list column computed from the rows that reference a row (count of components, who needs this) | compute it in the client from the lists, or an `ISqlProjection` by hand | Tarol-Atlas upstream `tarol-net-07-rollup-columns` |
| a finding that asks about the rows referring to it ("no active link targets it") | the finding `implemented in code` | N-23 (rollup columns: in Tarol-Net, not yet generated) |
| a change-history component | read Tarol.Audit's list yourself | Tarol-Atlas upstream `tarol-svelte-05-change-history` |
| row rules over a relation, and on lists (my children, my team) | a hand-written `IListScope`; lists are restricted | N-6, N-16 |
| fan-out over a query's rows (a list the event carries is `for each`) | carry the list in the event, or a job | N-8 |
| `reads X` on a list of ids (`supportBy: List<Vendor>`) | the ids are stored unchecked | not filed |
| seeding data by unique key | a hand-written seeder | not filed |
| money with a currency | `value Euro: Decimal (min 0, scale 2)` | N-11 |
| projections over another context's events, sagas, notifications, external systems, search (reactions across contexts: `published`) | hand-written code in the host | N-9, N-10, `docs/roadmap.md` |
| access in the model's tests | hand-written tests of row rules | `docs/roadmap.md` |
| per-tenant time zones (`localNow`) | `now` is UTC | `docs/roadmap.md` |
| a screen's tabs with fixed filters, a detail listing the rows that refer to it | the list's own filters | S-11 |
| reading another context's aggregate's fields (`reads Other.A at input.a`, then `A.field`) | a copy of what you need in your context, kept by its published events | not filed |
| labels of a navigation group (`navigation group "Assets"` is one text for every language) | a group name that reads in both languages | S-8 |
| another context's enum member in an expression (`Other.Kind.Probe`) | carry a `Bool` from where the enum lives | `docs/roadmap.md` |
| adding several records to a list in one event (`add` takes one element) | one event per element, or a list field the event replaces | `docs/roadmap.md` |
| an `update … where` mapping that reads the element's own fields (`peak <- max(g.peak, …)`) | compute the value in the command and carry it on the event | `docs/roadmap.md` |
| a conditional `emits` | `skip when`, or two commands that react to the same event, each with its `skip when` | `docs/roadmap.md` |

A gap you find that isn't listed: say so to the person, and add it to the right request file instead of inventing syntax.
