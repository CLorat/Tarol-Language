# From Tarol-Core (version 1) to version 2

Tarol-Core was the prototype. Its model drove generated TypeScript contracts and a harness that checked AI-written code against
them. Version 2 drives deterministic generation for Tarol-Net and Tarol-Svelte, and checks the remaining holes with generated
tests. This page maps Core's constructs onto version 2.

| Core | Version 2 | Note |
|---|---|---|
| one artifact per file, significant newlines, `#ids` | several declarations per file, free whitespace, no ids | D-3 |
| `context` artifact | `context Name { … }` block plus `context Name` per file | |
| `aggregate` with `states`, `invariant`, `entity`, `valueObject` | same; `valueObject` becomes `value X: Base (constraints)`; entities have their own events | |
| `event X` as its own artifact, fields mapped in `emits X { a <- b }` | `event X { fields -> State }` inside its aggregate; `emits X { field <- expr }` in the command | events apply same-name fields (D-1) |
| `set field <- value` in a command | the event's field of that name | D-1 |
| `command … targets A` | `command X on A` / `creates A` / `on A orStart` | |
| `transitions A, B -> C` | same; also the lifecycle's edges | D-2 |
| `guard`, `precondition` | `guard name: cond raises E` (both); `implemented in code` for a hole | |
| `domainError` with `code`, `text`, `severity` | `error Name kind en "…" de "…"`; code `<Owner>.<Name>` | L-4 |
| `idempotencyKey input.requestId` | none: the protocol's `Idempotency-Key` | D-6 |
| `query returns one` / `returns list` with `projection "…"` | `view of A { shows … }` / `list of A { columns … }` (projection generated) | L-3 |
| `owned by User`, `ownerFrom currentUser` | a `User` field set from `currentUser` plus `where field == currentUser` in roles | owner-based sharing is planned |
| `role` with `can execute/read … where isOwner` | `role` with `can execute/read … where <condition> raises E` | D-9, D-10 |
| `rule f(x) -> T = formula { example … }` | same; or `implemented in code`; examples become tests | |
| `test` given/when/then (harness cases) | `test` given/when/then, run through `ChangeTest` | L-5 |
| `screen`, `component`, `flow` | `screen` with `shows` and `actions` (components and flows planned) | L-6 |
| `handler reactsTo E` with `issue C` | `reactsTo A.E { … }` inside the command it issues | fan-out planned (N-8) |
| `job` with `schedule` | `schedule "cron"` on a command (fan-out over a query planned) | |
| `saga`, `notification`, `externalSystem`, endpoints, `contract` | planned | roadmap 5–6 |
| `persona`, `story`, `epic`, `criterion`, delivery and system artifacts | not in version 2 yet | Tatalu keeps its backlog in Markdown |
| `setting` | `setting` in the context block (parsed, not generated yet); tenant settings are a `perTenant` aggregate | |
