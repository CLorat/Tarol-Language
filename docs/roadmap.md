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
  - 37 generated C# files build with warnings as errors;
  - its 13 generated tests pass through Tarol-Net's pipeline;
  - the host's OpenAPI document becomes the typed client through `tarol-codegen`.
- **A Tarol-Net fix the example found:** N-1.

## Next

1. **A Tatalu context in the model.**
   - Re-model `Tatalu.Anwesenheit`, generate it beside the hand-written one, and diff behaviour and OpenAPI.
   - This is the measure of how much can be generated (the review estimated about 60 %).
   - Its needs come first: `key` (derived stream ids), `loadOrStart` by key, offline capture, reads of another aggregate's fields (`child.status`), and local time.
2. **N-2 and N-3 in Tarol-Net.** Complete error lists, and nullable value objects in OpenAPI.
3. **Event versions (L-8).**
   - A `tarol.lock.json` of every event's shape at the last release.
   - `tarol generate` refuses a breaking change without `version n` and an upcast, then generates `[EventType]` and the upcaster (a hole, or a field mapping).
   - Projection versions follow the same rule.
4. **Access in the model's tests.** `by rita (Rider)` runs with a principal and the generated role map and rules. A test proves a row rule denies.
5. **Contracts across contexts (L-7).**
   - `contract … publishes` generates `[Publishes]`/`[Consumes]` and the contract records.
   - Published queries generate ports.
   - A direct load across contexts becomes an error.
6. **Reactions with fan-out, sagas and notifications.** Port these from Core's language with N-8, N-9 and N-10.
7. **UI: S-1 to S-5.** The manifest in tarol-codegen, `AutoForm`/`AutoTable`, then screens scaffolded once.
8. **Editor support.** A language server from the grammar (Langium), and Core's `tarol ui` on version 2, when the language stands.
