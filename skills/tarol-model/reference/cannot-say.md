# What the model can't say yet

Before you search for syntax, check this list. Never work around a gap in generated code or in the UI: write a hole
(`implemented in code`) or hand-written code beside the model, and name the request that will remove it. Framework requests are numbered
in `docs/framework-changes.md` (N-…); a language feature becomes a decision in `docs/decisions.md`.

| Missing | Do instead, for now | Filed as |
|---|---|---|
| a list column computed from the rows that reference a row (count of components, who needs this) | compute it in the client from the lists, or an `ISqlProjection` by hand | Tarol-Atlas upstream `tarol-net-07-rollup-columns` |
| findings: what the model allows but should not stay that way (expired, unused, retired dependency) | hand-written code over the lists | Tarol-Atlas upstream `tarol-language-06-findings` |
| screens that render themselves, command forms from the inputs | pages from Tarol-Svelte's components; `screens.ts` gives routes, reads and actions | Tarol-Atlas upstream `tarol-svelte-04-generated-screens` |
| a change-history component | read Tarol.Audit's list yourself | Tarol-Atlas upstream `tarol-svelte-05-change-history` |
| row rules over a relation, and on lists (my children, my team) | a hand-written `IListScope`; lists are restricted | N-6, N-16 |
| fan-out: one event changes every row of a query | a finding, or a job | N-8 |
| `reads X` on a list of ids (`supportBy: List<Vendor>`) | the ids are stored unchecked | not filed |
| seeding data by unique key | a hand-written seeder | not filed |
| money with a currency | `value Euro: Decimal (min 0, scale 2)` | N-11 |
| cross-context messaging, sagas, notifications, external systems, search | hand-written code in the host | N-9, N-10, `docs/roadmap.md` |
| access in the model's tests | hand-written tests of row rules | `docs/roadmap.md` |
| per-tenant time zones (`localNow`) | `now` is UTC | `docs/roadmap.md` |

A gap you find that isn't listed: say so to the person, and add it to the right request file instead of inventing syntax.
