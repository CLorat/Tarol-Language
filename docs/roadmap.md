# Roadmap

Each step ends with a measurable result in the examples, in the same way as now:

- built against Tarol-Net;
- its tests pass;
- the client is generated.

## Done (Nov 29, 2026)

- **Language v2 and its checks.** Grammar, the model's IR, checks with file and line, and expression types.
- **The Tarol-Net generator:**
  - values and enums;
  - aggregates with lifecycle, entities, events and `On` handlers, invariants and behaviour from guards and emits;
  - holes as partial members;
  - changes and creations: endpoints, `[Read]`, reactions, schedules, `orStart`, confirmations;
  - views and lists (projections, sorts, filters, own rows);
  - the role map and row rules;
  - the JSON context, the module and global usings;
  - tests from model tests and rule examples.
- **The UI generator:** the manifest, screens with navigation, the access map, and texts per language.
- **The rentals example:**
  - 33 generated C# files build with warnings as errors;
  - its 13 generated tests pass through Tarol-Net's pipeline;
  - the host's OpenAPI document becomes the typed client through `tarol-codegen`.
- **A Tarol-Net fix the example found:** N-1.

## Done (Nov 29, 2026, second part)

- **Tarol-Net #144** carries every OpenAPI fix the generated code met: N-1, N-2, N-3, N-14.
- **The Anwesenheit pilot.**
  - Tatalu's `AttendanceSettings` is generated: all Tatalu checks pass, with one deliberate behaviour change.
  - The whole context is measured, at about 43–50 % generatable.
  - It brought `partial`, `extern enum`, defaults, `apply`, `skip when` and `projects` ([pilots/anwesenheit.md](pilots/anwesenheit.md)).

## Done (Nov 30, 2026)

- **New language features:**
  - `record`;
  - keys with load-or-start;
  - `extern` aggregates, values, records and constants;
  - `uses`, `loads`, `implements`, `does`.
- **8 of Tatalu's month changes are generated.** Hand-written code in Anwesenheit is down 15 %.
- **The evaluation of the rest** ([pilots/anwesenheit.md](pilots/anwesenheit.md), "Evaluation").

## Done (Nov 30, 2026, second part)

The evaluation's order, steps 1–3:

1. **Collection expressions, member paths and derived members:**
   - `any`, `all`, `count` and `sum`;
   - paths into records;
   - derived members;
   - record `check` lines (with Tarol-Net N-17);
   - `invalid` field errors;
   - `skip when` over collections.
2. **Lists changed by events and event versions:**
   - `add`, `update … where`, `remove … where`, and `apply` from any expression;
   - `tarol.lock.json`;
   - `version n` with an `upcast from` each older version, generated as upcasters that the module registers (with Tarol-Net N-18)
     and the codec runs one after the other.
3. **`tarol import`** (`tools/import`, Roslyn over source). Its output replaces Tatalu's hand-written declarations with byte-identical
   generated code.

## Done (Nov 30, 2026, third part)

- **Part of an aggregate (D-20 … D-22).** `partial aggregate` merges a model part with `tarol import -p`'s part. The generator writes
  `<Name>.Model.cs` with the owned fields and events. With it come:
  - `if … then … else`, `add` inside `update`, `any(list)`;
  - `pii of <subject>`;
  - `tarol import` writing record fields and `[PersonalData]`.
- **Tatalu's `AttendanceMonth`** now has its lock and its list versions from the model: `MonthLocked`, `ListGenerated`,
  `ListConfirmed` and `ListInvalidated`. `ListObjected` and the folds over blocks stay hand-written (D-22). The OpenAPI document is
  unchanged.

## Next

1. **More of `AttendanceMonth`.** The folds over blocks need their helpers (`AttendanceFold`) as rules over records, and the
   history entries need ids computed from the event (`EntryId`). Measure which of them the language can say before adding to it.
2. **Contracts across contexts (L-7):**
   - projections over another context's events, with `extern` events;
   - words for row rules over a relation (Tarol-Net has them, N-16: the host registers them).
3. **Access in the model's tests.**
4. **Reactions with fan-out, sagas, notifications** (N-8, N-9, N-10).
5. **UI: S-1 to S-5.**
6. **A language server.**
7. **What ThermoSphere's live monitoring ran into (phase 4).** Each was worked around in the model, none in generated code:
   - ~~another context's enum member can't be named in an expression~~: done, `Fleet.Kind.Reefer`;
   - ~~a kebab-case name can't contain a keyword~~: done, any word after a `-`;
   - ~~a lambda parameter named `e` shadows the generated C# event variable~~: done, `tarol check` refuses it;
   - ~~`event.stream` is typed `Guid`~~: done, the id of the aggregate that raised the event;
   - ~~`add` takes one element, and an `update … where` mapping can't read the element's own fields~~: done,
     `add … for each`, bare element names (commit "language: the small fixes ThermoSphere's live monitoring ran into");
   - ~~no conditional `emits`~~: done, `emits E when c` (commit "language: emit an event only when a condition holds");
   - ~~fan-out (N-8) is still hand-written~~: done, `reactsTo … for each` (commit "language: fan out a reaction over a list the
     event carries").
8. **What phase 5 (deviations) ran into.** ~~The lock compares with the last generated model, not the last released one~~
   (done: `released` in the lock and `tarol release`, commit "lock: compare with the last release"): a
   prototype without stored data had to rebuild it to add required event fields (ThermoSphere gap 54). Conditional emits
   are written as a chain of reactions with `skip when` (evaluate → exceeded → propose: three hops); done, `emits … when`
   makes it one change and the deviation's creation. Two more hand-written
   fan-outs (N-8, done with item 7's), and N-26 (done: `states … X entry`, commit "language: let a creation start in an entry state").
