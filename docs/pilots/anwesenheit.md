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
code: `SetListConfirmation` now also lists `Tenant.Required`. Tatalu stays on preview.9 until the fix is released, so its snapshot
carries the two-line difference until then.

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
