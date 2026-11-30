# Pilot: Tatalu's Anwesenheit context (Nov 29, 2026)

The aim is a number for "how much of a real context can be generated", and the language features a real context needs. The
measure is Tatalu's own checks: its tests, its OpenAPI snapshot and its frontend.

## What was done

The slice is `AttendanceSettings`, the tenant's attendance settings. Its 7 hand-written files (126 lines) are now generated from
`Tatalu/model/anwesenheit/*.tarol`, a 55-line model, into `backend/src/Tatalu.Anwesenheit`, beside the context's hand-written code.

- **One hand-written change gets smaller.** `GenerateAttendanceList` reads the settings through Tarol-Net's
  `[Reads<AttendanceSettings>(Optional = true)]`, so the hand-written `SettingsLoad` is gone.
- **Two list tests change their setup.** They now set the settings through the generated change (`SetListConfirmation`), instead
  of building the aggregate by hand.

The context is modelled as `partial`: the model owns only what it declares, and the rest of the project stays hand-written. This
is the adoption path for an existing application, one aggregate at a time.

## Results

| Check | Before | After |
|---|---|---|
| `dotnet build Tatalu.slnx` | 0 warnings | 0 warnings |
| Tatalu.Anwesenheit.Tests | 44 passed | 44 passed |
| Tatalu.Host.Tests | 108 passed | 108 passed, after one test change (see below) |
| OpenAPI snapshot | — | 2 error lists differ (see below) |
| frontend: `codegen:check`, vitest, svelte-check | — | passes, 628 passed, 0 errors |

**Behaviour.** One behaviour changed, and it is deliberate. The view of the settings before their first change answered 404
(Tatalu's frontend then assumed the defaults). It now answers 200 with the defaults (off, digital, one guardian): Tarol-Net's
`IStartable` view shows the started state. The frontend handles both ways (`settings.value?.recordBroughtBy ?? false`). The host
test now asserts the defaults instead of the 404.

**OpenAPI.** Against Tarol-Net `0.1.0-preview.9`, the generated changes list `AttendanceSettings.NotFound` and not
`Tenant.Required`. Both were Tarol-Net's error lists being wrong for per-tenant and load-or-start changes. Fixed in Tarol-Net
`a2926fb` (BC-31, in CLorat/Tarol-Net#144).

Against that fixed Tarol-Net, built locally as `0.1.0-preview.11`, the settings' contract is the original one, plus one correct
code: `SetListConfirmation` now also lists `Tenant.Required`. Released as `0.1.0-preview.10` (2026-11-30); Tatalu is on it, its
snapshot updated and the two missing catalogue texts added.

**Codes Tatalu's frontend didn't know.** With BC-28, also in #144, the document lists 13 more codes across Tatalu. They come from
`RequireTransitionTo` and from row rules' `Deny`:

| Code | Listed in | Text in Tatalu's catalogue |
|---|---|---|
| `Access.NotAssigned` | 6 operations | yes, written by hand: the document didn't list the code |
| `Access.AreaForbidden` | 2 | yes, written by hand |
| `Access.NotOwn` | 1 | yes, written by hand |
| `DeviceState.NotAllowed` | 1 | **no** |
| `MembershipState.NotAllowed` | 1 | **no** |

Tatalu's catalogue test will ask for the two missing texts once it moves to the fixed Tarol-Net.

## Language features the pilot needed, now in version 2

| Feature | Why |
|---|---|
| `partial` context | a model inside a hand-written project: no module, global usings, JSON options or role map of its own; each file carries its usings; the JSON entries go to `<Context>.Model.Json.cs` |
| `extern enum` | `ConfirmationMode` lives in hand-written code; the model uses it without generating it |
| field defaults (`listConfirmation: ConfirmationMode = Digital`) | the stored state starts at `Digital`, not at the enum's first member |
| `apply field <- event.x` | the event `ListConfirmationSet(Mode, BothGuardians)` sets `ListConfirmation`: a stored event's names are forever, and the state's names may differ |
| `skip when <condition>` | setting the same value again commits no event; Tatalu's code did this by hand |
| `projects` in `tarol.json` | the context `Anwesenheit` lives in the folder `Tatalu.Anwesenheit` |

The same settings pattern repeats in four more Tatalu contexts: Kommunikation `CommunicationSettings`, Dokumentation
`DocumentationSettings`, Einrichtung's settings views, and Eltern `NotificationPreferences`. They are the next cheap slices.

## The whole context, measured

All 40 files, 2,084 lines, were read.

- **Measured:** the first row. It is the only row taken from this pilot's run.
- **Estimated:** every other row, by reading **[unverified]**.

| Part | Lines | Generated when |
|---|---:|---|
| `AttendanceSettings` | 126 | **now** (this pilot) |
| Value objects (`HandoverName`, `Reason`) | 12 | now (values exist in v2) |
| The month's 14 changes: records, endpoints, loads by key | ~360, of which ~250 generated | with **key targets**: `on AttendanceMonth key (input.child, input.day) orStart`, marker interfaces (`implements IAttendanceChange`) and reads. The behaviours stay holes |
| Records and enums of the month (`AttendanceBlock`, `Handover`, `ListDay`, …) | ~200 of 328 | with **`record`** types; their helper methods (~128) stay code |
| Event records of the month | ~36 of 146 | with `record` types; the `On` folds (~110) stay code: they fold into lists by id (`AttendanceFold`) |
| JSON parts, the month's view | ~80 | with `record` types |
| Role map | ~20 of 56 | now as a role map; the list policies and their handlers (~36) are Tatalu's `IChildAccess` |
| Audit reaction | 44 | with audit marks (`audited`, Tarol.Audit) |
| Domain logic: check-in and check-out across devices, merging duplicates, conflicts, corrections, list versions, folds, row rules over `IChildAccess` | ~830 | stays code: holes the model names (`implemented in code`) |
| Projections from other contexts' events (`Projections/`, 243 lines) and the month's two rows (133) | ~364 | half with **contracts across contexts** (published events as projection sources); the folds stay code |

**Total:** about 890 of 2,084 lines (≈ 43 %) are generated once records, key targets and audit marks exist. About 180 more come
with contracts across contexts, which makes ≈ 50 %. The review's guess for a CRUD-heavier context (Kinder) was 60 %.

Anwesenheit is Tatalu's most algorithmic context: offline capture from several devices, and merging. What stays hand-written is
the merging and folding logic, which is exactly where a model can't help. The generator takes what surrounds it:

- the endpoints and loads;
- JSON, events, records and views;
- the role map;
- the contract.

## Next, in order of lines saved

1. **`record` types**, about 300 lines: records as state, event and view members (`AttendanceBlock[]`), JSON entries included.
2. **Key targets with load-or-start**, about 250 lines.
   - Syntax: `command CheckIn on AttendanceMonth key (input.child, input.day) orStart`.
   - Tarol-Net's `IStartable.Start(id, context)` doesn't get the change, so the `Started` event can't carry the key fields (child,
     year, month). This needs N-15 (a start with the change's data).
3. **Behaviour holes with existing signatures** and `implements` for marker interfaces, so the 14 changes can be generated around
   Tatalu's existing `AttendanceMonth` methods.
4. **The other settings aggregates** of Tatalu (Kommunikation, Dokumentation, Eltern), with the features that exist now.

## Step 2 (Nov 30, 2026): eight of the month's changes

The language gained `record`, keys with load-or-start, `extern` aggregates, records, values and constants, `uses`, `loads`,
`implements` and `does`.

**What moved to the model.** Eight of the month's changes are now generated from `model/anwesenheit/attendance-month.tarol`:

- `AddAttendanceBlock`, `CorrectAttendanceBlock`, `CancelAttendanceBlock`, `LockAttendanceMonth`
- `UnlockAttendanceMonth`, `ConfirmAttendanceList`, `ObjectToAttendanceList`, `ResolveAttendanceConflict`

Each one finds the month by (child, day), reads the writer's role (`EntryRoles.Of`), and calls the existing behaviour of the
hand-written `AttendanceMonth`. The hand-written change files and their JSON entries are gone.

No Tarol-Net change was needed. Its `ILoads<T>` and `ILoads<T, TData>` cover load-or-start by key, so N-15 is not needed.

| Check | Result |
|---|---|
| build | 0 warnings |
| Tatalu.Anwesenheit.Tests | 44/44 |
| Tatalu.Host.Tests | 108/108 |
| frontend | 628/628 |
| svelte-check | 0 errors |
| `codegen:check` | passes |

The contract changed only in corrections, for the four changes that need an existing month:

- they list `AttendanceMonth.NotFound`. They always answered it, but the code sat in a helper the scan didn't reach;
- they no longer declare `201 Created`, because they never start a month.

**Measured.**

| | Lines |
|---|---:|
| Hand-written before | 2,084 |
| Hand-written now | 1,768 (−316, −15 %) |
| Generated | 441 |
| Model | 186 |

The generated lines include each partial file's own usings.

## Evaluation: what could take the remaining 1,768 lines

Every remaining hand-written file was read. These are the language features (L), framework changes (F) and Tatalu changes (T)
that would absorb its code, largest first.

The line counts are estimates **[unverified]**. Each comes from reading the code that the feature would replace.

| # | Kind | Feature | Takes | ≈ lines |
|---|---|---|---|---:|
| 1 | L | **Collections in state, changed by events.** `blocks: List<AttendanceBlock> by id`, with event statements `add blocks { … }`, `update blocks[event.block] { out <- event.at }` and `append history { … }`. For a new model the same need is met by entities with their own events, which v2 has; Tatalu's stored events are the root's, so it needs the statements | the `On` folds (`AttendanceMonth.Events.cs`), `AttendanceFold`, `AttendanceHistoryEntry.Of`, and the projections' folds over the same events | 250 |
| 2 | L | **Records and enums of the month in the model, with derived members**: `derived open: Bool = out == null and not cancelled` | `AttendanceMonth.Values.cs`: 13 records and 9 enums written by hand, and members like `Open`, `Minutes`, `UnconfirmedWarning` | 200 |
| 3 | L | **Collection expressions** (`any`, `all`, `count`, `sum`, `where` over a list or entity set), **field errors** (`error OutBeforeIn invalid at input.out` → `Invalid.Field`), and `skip when` over collections (a repeated transmission: `skip when any(blocks, b => b.id == input.block)`) | the guards of `Add`, `Correct`, `Cancel`, `GenerateList`, `Confirm`, `Object`, and those around `CheckIn`/`CheckOut`; roughly half of each behaviour is such a guard | 120 |
| 4 | L | **Projections over another context's events**: extern aggregates declare their events (`extern aggregate Child { event Registered { firstName: Text? pii … } }`), and a `list … of Kinder.Child` copies their fields | the five rows in `Projections/` (children, plans, calendar, capacity, absences); the folds beyond copying stay | 150 |
| 5 | L+F | **Row rules over a relation**: an extern predicate with a service (`where assigned(child) by "IChildAccess"`), generated as a `ChangeHandler` with the service injected, and as an `IListScope` for lists | `Anwesenheit.Security.cs` (the policies), `Anwesenheit.Rules.cs`, `AttendanceMonth.Rules.cs` | 80 |
| 6 | L | **Record validation**: `check person required when kind in (Guardian, Pickup)` → Tarol.Validations' `Validate` | `HandoverInput.Check`, `Capture.Check`, `Reasoned` | 40 |
| 7 | T | **Adopt Tarol.Audit**, which Tarol-Net has (`[NotAudited]`, `[AuditTime]`), in place of Tatalu's own audit reaction | `AuditAnwesenheit.Reaction.cs` (and its kind in the other nine contexts: `AuditKinder` alone is 198 lines) | 44 |
| 8 | L | **JSON entries of every modelled type** | the rest of `AttendanceMonth.Json.cs`, `Projections.Json.cs` | 40 |

**Total:** about 920 of the 1,768 lines. What remains, about 850 lines, is the context's real algorithm:

- check-in and check-out across devices and offline;
- merging duplicates, raising and resolving conflicts;
- list versions with frozen snapshots;
- the computations behind them.

This stays code, and the model names it: holes with signatures, plus model tests that run them. With 1–8, about 59 % of the
context is generated, against 21 % today and 6 % before the pilot.

**Beyond lines**: what would make the model the place where work happens.

- **`tarol import`**, a Roslyn-based reader that writes `extern` declarations (types, keys, behaviour signatures) from a C# project.
  The 9 behaviour signatures here were copied by hand, and adopting an existing context is mostly this copying.
- **Event versions (L-8)**, before any of 1–2 change what is stored. Moving Tatalu's blocks to entities means new event shapes,
  hence upcasters.
- **The UI side.** Tatalu's frontend is 27.7k lines of screens and 4.5k lines of catalogues, against 32.8k lines of backend; the
  frontend share is larger. `messages.ts` already writes the texts. `AutoForm` and `AutoTable` (S-3), and screens scaffolded from
  the manifest (S-5), reach the screens.
- **A language server.** The grammar is Langium's, and an editor with completion and go-to-definition makes model edits as cheap as
  C# edits.

**Recommended order**:

1. 3 and 2: guards and records. They are general, and a new model needs them too.
2. 1 with event versions.
3. `tarol import`.
4. 4 and 5 with contracts across contexts.
5. 7 is a Tatalu change, and can run any time.

## Step 3 (Nov 30, 2026): part of `AttendanceMonth`

`AttendanceMonth` is a `partial aggregate` now (D-20). `tarol import -p AttendanceMonth` writes its hand-written part, and
`attendance-month.tarol` owns:

- the fields `lock` and `lists`;
- the events `MonthLocked`, `ListGenerated`, `ListConfirmed` and `ListInvalidated`, with their folds.

The generated `AttendanceMonth.Model.cs` has the folds a person wrote before, except that it reads `any(l.confirmations)` where
the C# read `l.Confirmations.Length == 0`. Because of that, `AttendanceList`'s three arrays became `IReadOnlyList<T>`; the JSON is
the same. `ListObjected` stays hand-written (D-22).

| | Before | After |
|---|---|---|
| hand-written C# in `Tatalu.Anwesenheit` | 1,768 lines | 1,736 lines |
| generated C# | 441 lines | 488 lines |
| model (incl. `imported.tarol`, now with record fields) | 311 lines | 367 lines |

All Tatalu checks pass: 786 backend tests, integration included. The OpenAPI document is unchanged.

The saving is small: most of the month is the fold over blocks. Its helpers (`AttendanceFold.CheckIn`, `Correct`, `Resolve`) and
the history ids (`EntryId` from the block, time and kind) are logic the language can't say yet. The step's value is the mechanism:
the model can now take an aggregate over one event at a time.
