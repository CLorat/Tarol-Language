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

## Next

In the order the evaluation recommends:

1. **Collection expressions, field errors, records with derived members and validation** (evaluation 2, 3, 6).
2. **Collections in state changed by events** (evaluation 1), together with **event versions** (L-8).
3. **`tarol import`**: `extern` declarations read from a C# project.
4. **Contracts across contexts** (L-7), with projections over another context's events and row rules over a relation (evaluation 4, 5).
5. **Access in the model's tests.**
6. **Reactions with fan-out, sagas, notifications** (N-8, N-9, N-10).
7. **UI: S-1 to S-5.**
8. **A language server.**
