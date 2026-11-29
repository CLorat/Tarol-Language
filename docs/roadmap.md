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

## Next

1. **`record` types and key targets** with load-or-start (N-15 in Tarol-Net). Then generate the 14 changes of Tatalu's
   `AttendanceMonth` around its existing behaviour, and measure again.
2. **Tatalu's other settings aggregates** (Kommunikation, Dokumentation, Eltern), with today's features.
3. **Event versions (L-8).**
   - A `tarol.lock.json` of every event's shape at the last release.
   - `tarol generate` refuses a breaking change without `version n` and an upcast, then generates `[EventType]` and the upcaster.
   - Projection versions follow the same rule.
4. **Access in the model's tests.** `by rita (Rider)` runs with a principal and the generated role map and rules.
5. **Contracts across contexts (L-7).**
   - `contract … publishes` generates `[Publishes]`/`[Consumes]`.
   - Published queries generate ports.
   - Projections over another context's events follow.
6. **Reactions with fan-out, sagas and notifications** (N-8, N-9, N-10).
7. **UI: S-1 to S-5.**
8. **Editor support** (a language server from the grammar).
