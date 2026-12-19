# Evaluation: business workflows in the Tarol language (Dec 19, 2026)

The question: can language version 2 say a business workflow today? A case (a purchase request, an onboarding, a damage
claim) goes through steps. People in roles work on tasks. The case moves on when a task is completed, approved, rejected or
overdue.

**Short answer.** Yes, with workarounds, and in both modelling styles. All eight needs could be modelled except outgoing
calls and notifications (needs 5 and 7 in part). Two example models check clean, generate, build against Tarol-Net
0.1.0-preview.33 with warnings as errors, and pass their tests (8 and 7). The build needs one fix: a one-line generator bug
breaks every timed reaction (`after`) on a change of the aggregate that raised the event, which is exactly the shape a
workflow timer takes (gap G1). The framework is mostly ready. Tarol-Net decided that a saga is an aggregate whose steps are
reactions, with no saga runtime (Tarol-Net `docs/migration/sagas.md` §11, S-4). Both styles below are such sagas. What
is missing is mostly in the language and the generator: checks that let broken models through, tests that can't run
reactions or move the clock, branching, and a lot of boilerplate per step.

Labels follow AGENTS.md: **[verified]** I ran it (check, generate, build, tests). **[verified by reading]** I read it in the
code or docs named. **[unverified]** is neither.

## How it was done

- I read the `tarol-model` skill and all its reference pages, `docs/language.md` (§5 commands, §10 texts and change history,
  §14 findings, §16), `docs/roadmap.md`, `docs/framework-changes.md` and `reference/cannot-say.md`. On the Tarol-Net side I
  read `docs/migration/sagas.md` (§0, §2, §7, §11).
- I wrote two models in a scratch folder, outside `examples/rentals`. Each folder holds the `.tarol` files, the hand-written
  `.csproj` files copied from the rentals example, and nothing else.
  - **(a) `Purchasing`:** one `PurchaseRequest` aggregate whose states are the steps.
  - **(b) `Tasks`:** a case aggregate plus one `ApprovalTask` aggregate per step, joined by `reactsTo`. It also holds an
    `Onboarding` aggregate for need 4.
- I ran `npm run tarol -- check`, then `generate`, then `eng/verify-net.sh <folder>` against the GitHub Packages feed
  (`TarolVersion` 0.1.0-preview.33, as in the rentals example).
- To see past the build error of G1, I patched `packages/generator-net/src/emit.ts:874` in the working tree only, built, then
  reverted it. Nothing in the grammar, the generators or the docs is changed by this evaluation.
- To show the tests can fail, I broke one expectation in each model on purpose. Both runs then failed the broken test
  (`ATimerOfAnEarlierRoundDoesNothing`, `OnboardingIsReadyWhenEveryAreaIsDone`). I reverted both. **[verified]**

| Run | Style (a) | Style (b) |
|---|---|---|
| `tarol check` | no errors (1 picker warning) **[verified]** | no errors (1 picker warning) **[verified]** |
| `tarol generate` | 44 C# files + tests + UI **[verified]** | 67 C# files + tests + UI **[verified]** |
| `eng/verify-net.sh`, generator as on `main` | build fails: CS1061 in `EscalateApproval.Change.cs` (G1) **[verified]** | build fails: CS1061 in `EscalateTask.Change.cs` (G1) **[verified]** |
| `eng/verify-net.sh`, G1 patched locally | build OK, **8/8 tests pass** **[verified]** | build OK, **7/7 tests pass** **[verified]** |

## The eight needs

| # | Need | Verdict | Construct | Evidence |
|---|---|---|---|---|
| 1 | Steps, allowed transitions, loops (rework) | **supported**; a decision branch needs a workaround | `states`, `transitions A, B -> C`, `frozen in … raises`; branch: an intermediate state plus one `internal` reaction per branch with `skip when` | (a) `RequestRework` goes from `ManagerApproval, FinanceApproval` back to `Draft`; test `ReworkLoopsBackToDraft` passes **[verified]**. Choosing the target in one command is refused at build time: see the diagnostics, item A2 **[verified]** |
| 2 | Task for a role or a person; only they may complete it | **supported** | role grants; row rule `where assignee == currentUser raises NotYourTask` (an optional field needs `approver != null and …`) | generated `ApproveTaskRule : ChangeHandler<…>` builds **[verified]**. That it denies at runtime is **[verified by reading]** only: model tests run without a principal (`reference/tests.md`: "Access isn't checked") |
| 3 | Assignee decided from case data (manager, cost-centre owner, > 10k → CFO) | **supported with a workaround** | a directory aggregate (`Staff`, `CostCentre`) read with `reads X at input.x`; its fields mapped into the event (`approver <- Staff.manager`); amount routing as in need 1 | tests `SmallRequestIsOrdered`, `LargeRequestGoesToFinance` (a) and `LargeRequestRunsThroughTwoTasks` (b) pass **[verified]**. A hand-written lookup (`loads`) can't feed a mapping (item A3) **[verified]**. "My team" relations: N-16 is open **[verified by reading]** |
| 4 | Parallel steps that must all finish; "any one of" | **supported with a workaround** for a fixed set of branches; **not expressible** for a dynamic set | one `Bool` per branch plus `emits AllDone when itDone and hrDone`; one command per branch, because a row rule can't read the input (`reference/access.md`); "any one of": row rule `where any(signers, s => s == currentUser)` | tests `OnboardingIsReadyWhenEveryAreaIsDone` and `AnAreaIsFinishedOnce` pass; the `any(…)` row rule generates `onboarding.Signers.Any(s => s == actor)` and builds **[verified]**. A group inbox is refused: `SignOffInbox: forCaller signers must be a User field` **[verified]**. Record literals can't be test inputs, so a dynamic set can't be tested (item A5) **[verified]** |
| 5 | Deadlines, reminders, escalation | **escalation: supported with a workaround, once G1 is fixed**; reminders: **not expressible**; working days: **not expressible** | `reactsTo X.Assigned after escalateAt` (Tarol-Net `[OnEvent(DueAt=…)]`, a scheduled reaction); stale timers do nothing through `unfreezes` + `skip when` (a round counter in (a)); a `finding … warning` lists overdue tasks as a to-do | tests `EscalatesAfterThreeDays`, `ATimerOfAnEarlierRoundDoesNothing`, `ATimerOfAWithdrawnRequestDoesNothing` (a), `EscalationGoesToTheDeputy` (with `then finding task-overdue`) and `ADoneTaskIgnoresItsTimer` (b) pass **[verified]**. The tests run the timed command directly: no model test can move the clock or run the reaction (G3) **[verified]**. Notifications: `cannot-say.md` ("notifications … N-9, N-10"); N-10 Web Push is open **[verified by reading]**. Working days: the language counts durations in days and has no calendar (`reference/expressions.md`; calendar months are in `cannot-say.md`) **[verified by reading]** |
| 6 | "My tasks" across all cases; case history | **supported**; style (a) needs an explicit grant | `list … forCaller assignee`; history: event texts (`event X en "…"`) shown by Tarol.Audit's change log and tarol-svelte's `ChangeHistory` (`docs/language.md` §10); or an `add history { … }` list in the case | (b) `then list MyTasks row mt { … requestTitle <- "Server" }` passes, with a column copied from the case **[verified]**. (a): without `can read MyApprovals` the role gets **no list at all, and nothing warns** (item A4) **[verified]**. That the change log has who and when per event is **[verified by reading]** (`docs/language.md` §10; Tarol-Net `docs/migration/audit.md`) |
| 7 | Automatic steps; waiting for an external system | automatic steps: **supported**; the system calls in: **supported**; the case calls out: **not expressible** | `command … internal { reactsTo A.E { … } }`; the inbound call is a command granted to a machine role (`role PurchasingSystem claim "purchasing-system"`) | reactions generate `[OnEvent<…>]` factories that build **[verified]**. That they run in order is **[verified by reading]**: Tarol-Net's reaction worker (sagas.md §0); model tests don't run them (G3). Outgoing calls: `cannot-say.md` ("external systems … hand-written code in the host"); Tarol-Net S-2: "reactions may do **changes only** … outgoing effects are step 11" **[verified by reading]** |
| 8 | Cancel / compensate (withdraw closes open tasks) | **supported**; every reaction into the case needs a guard against races | (a): `WithdrawRequest` moves the case, and the task goes with the state. (b): a fan-out over a list's rows: `reactsTo PurchaseRequest.Withdrawn for each t in OpenTasks where request == event.stream and state == Open { approvalTask <- t.id }`. A compensation is a forward change (Tarol-Net S-4) | test `WithdrawingCancelsTheOpenTask` passes, and the generated `QueryRows` fan-out builds **[verified]**. A task approved while the case is being withdrawn reaches a frozen case: 409 `Closed`, which the worker retries and then dead-letters after 10 attempts (Tarol-Net S-7, S-13) **[verified by reading]**. `unfreezes` + `skip when` avoids this (G2) |

## Diagnostics of the parts that didn't work

These are the attempts that failed before the models reached their final form. Each was reproduced **[verified]**.

**A1. Grammar slips (my mistakes; the messages are fine).**
- Event statements come after the fields and before `-> S`: `Expecting token of type '}' but found add`.
- `[]` isn't a value in a mapping (`areas <- []`): `Expecting: one of these possible Token sequences …`.
- `max` is a keyword and can't be a test user (`by max`).
- An event can't share its field's name in PascalCase: `Onboarding.itDone has the name of its event ItDone; name the field
  after the state it holds`.

**A2. Branching in one command.**
- *Every `emits` conditional*, `emits ManagerApproved when amount <= 10000 … emits SentToFinance when amount > 10000`, is refused:
  > `ApproveAsManager: every emits has a condition; say when nothing happens with skip when, and emit one event without when`
- *One unconditional event and one conditional event into another state* passes `tarol check`, but the build fails:
  > `PurchaseRequestState.Lifecycle.cs(12,47): error TPRM017: State 'FinanceApproval' of 'PurchaseRequestState' cannot be reached from its entry states 'Draft'`

  The lifecycle's edges come only from `transitions` (generated `[To(…)]`). A state that an event reaches but no command's
  `transitions` names is unreachable, and `tarol check` doesn't say so.
- *The same check gap in style (b)*: a cancel command with `skip when` but no `transitions` fails TPRM017 on `Cancelled`.
- *Final form*: `ApproveAsManager` moves to `Approved`. `SendToFinance` and `PlaceOrder` are two `internal` reactions to
  `ManagerApproved`, each with `skip when` on the amount.

**A3. The assignee from a hand-written lookup.**
- `loads manager: User by "Org.ManagerOf"` followed by `emits ManagerAssigned { approver <- manager … }` is refused:
  > `AssignManager: ManagerAssigned.approver: unknown name manager`
- A loaded value reaches only `does` on an extern aggregate (`test/extern.test.ts`). **[verified by reading]**
- *Final form*: a `Staff` aggregate in the model, read with `reads Staff at input.staff`.

**A4. Inbox and findings in style (a).**
- *A finding scoped to the approver* is refused:
  > `finding approval-overdue: Employee may read PurchaseRequest only where (approver != null) and (approver == currentUser); findings are restricted by an owner column (where <field> == currentUser), so say it that way or keep the finding off PurchaseRequest`

  The owner column must be a required `User` (`build.ts:1654`), and an approver who is only sometimes assigned is optional.
- *A sort on an optional due date*: `MyApprovals: sort column dueAt must be required and not personal data`.
- *A list that silently isn't granted*: with `can read PurchaseRequest where requester == currentUser or (approver != null and
  approver == currentUser)`, the generated role map holds `May<Read<PurchaseRequest>>()` and no `MayRead` for any list. The
  employee can't open "my approvals", and neither `tarol check` nor `generate` says so. Adding `can read MyApprovals,
  MyRequests` grants them. This is safe because both lists are `forCaller`.

**A5. Testing a dynamic set of parallel tasks.**
- `areas <- [{ area <- It  done <- false }, …]` in a test: `Expecting token of type ']' but found {`. Test inputs are literals,
  enum members, bindings or lists of them (`reference/tests.md`).
- *Final form*: one `Bool` per branch.

**A6. Timers (`after`).**
- *An optional due field*: `after dueAt`, with `dueAt: DateTime?`, passes `tarol check` but fails the build:
  > `error TCHG008: [OnEvent<ManagerAssigned>(DueAt = "DueAt")] on 'EscalateApproval.From': ManagerAssigned has no DateTimeOffset property 'DueAt'`
- *Every `after` on a change of the aggregate that raised the event* fails to compile (G1):
  > `EscalateApproval.Change.cs(7,78): error CS1061: 'Id<PurchaseRequest>' does not contain a definition for 'ManagerAssigned'`

  The generator writes `[OnEvent<PurchaseRequest.ManagerAssigned>(DueAt = nameof(PurchaseRequest.ManagerAssigned.EscalateAt))]`
  inside `record EscalateApproval(Id<PurchaseRequest> PurchaseRequest, …)`. In `nameof`, the record's own member
  `PurchaseRequest` hides the type of the same name. The rentals example has no `after`. The only test with `after`
  (`test/fan-out.test.ts:84`) checks that it is refused next to `for each`, so nothing built it.
- *A stale timer on a frozen case*: in a closed state the frozen check comes first (`reference/commands.md`, step 1), so the
  timer answered 409 `Closed`. A reaction that fails this way is retried and then dead-lettered. *Final form*: `internal
  unfreezes` with `skip when state != Open`; the test `ADoneTaskIgnoresItsTimer` then expects `emits nothing`.

## The two styles compared

| | (a) the steps are the case's states | (b) a task aggregate per step |
|---|---|---|
| Size (purchase part with the directory, non-blank lines) | 191 lines, 16 commands, 16 events | 162 lines, 18 commands, 15 events (with the cost centre) |
| Several open tasks per case (need 4), several assignees | no: one `approver` field | yes: one task each |
| "My tasks" (need 6) | `forCaller approver` on an optional field, plus an explicit `can read` (A4) | `forCaller assignee`, granted by the read rule itself |
| Overdue to-do (finding) | refused for the approver (A4) | works (`task-overdue`, tested) |
| Stale timers | need a `round` counter (the same state comes back after rework) | the task's own state is enough (a new task per round) |
| Consistency | one stream, so every step is one commit | eventual: task → case reactions; races with withdrawal need `unfreezes`/`skip when`, or the reaction dead-letters |
| Branching | intermediate state + one reaction per branch | the same, plus `skip when input.kind != …` because three reactions share `ApprovalTask.Approved` |
| History | `add history { … }` in the case, plus the change log | the change log over the case and its tasks (several targets) |
| Matches Tarol-Net's saga model (S-4) | yes: the case is the saga | yes: the case is the saga, the tasks are aggregates it starts |

**Recommendation.**
- Use **(b)** as soon as there are inboxes, parallel tasks or reassignment: the task is the thing people work on, and the
  framework's lists, findings and row rules are made for aggregates with a required owner.
- Use **(a)** for a short linear approval with one approver at a time.
- A future `task`/`workflow` construct (G5) should generate (b).

## Gaps, by importance

### G1. A timer on a change of the same aggregate doesn't compile (generator bug)

- **Effect:** blocks need 5 in both styles.
- **Cause:** `emit.ts:874` writes `nameof(${eventType}.${pascal(r.due)})`, which a member named like the aggregate hides
  (A6). For `on A` that member always exists, because the id input is `camel(A)`.
- **Proposal (generator change):** write the property name as a string, or qualify the type with `global::<namespace>`.
  Tarol-Net's `DueAt` is a string, and its analyzer TCHG008 checks the name already. I tried the string form,
  `` `(DueAt = "${pascal(r.due)}")` ``, locally: both models build and pass **[verified]**.
- **Test:** the rentals example has no `after`, so nothing builds one. Add a timed reaction to the example (a reaction of
  an aggregate to its own event, `after` a required `DateTime` field), so that `eng/verify-net.sh` builds it.
- **Framework:** none.

### G2. `tarol check` passes models that fail the build or dead-letter (check changes)

Add three checks:

1. **An unreachable state.** Refuse a state that an event moves to (`-> S`) but no command's `transitions` reaches. Today
   it is TPRM017 at build time (A2).
2. **A timer on a field that isn't a required date-time.** Refuse `after f` unless `f` is a required `DateTime` field of the
   event. Today it is TCHG008 at build time (A6).
3. **A reaction into a frozen aggregate** (warning). An `internal` command with `reactsTo` on an aggregate with `frozen in …`,
   without `unfreezes`, answers a conflict when the case closed meanwhile. The worker retries it 10 times and then buries
   it (Tarol-Net S-7, S-13). Suggest `unfreezes` + `skip when`, which is the saga rule "stale messages return Success"
   (sagas.md §11, S-4 consequences).

### G3. Model tests can't run reactions or move the clock (language + generator)

- **Effect:** every workflow test has to call the `internal` steps by hand with the right inputs. So no test proves that
  `Submitted` really starts `AssignManager`, or that the timer fires after three days. The generated tests use `ChangeTest`
  **[verified]**.
- **Framework:** none. Tarol-Net has `ReactionTest` with `At`, `Given`, `When`, `Drain()` and `Advance(span)` (sagas.md §7)
  **[verified by reading]**.
- **Sketch (new test lines):**

```text
test EscalatesAfterThreeDays {
  given SubmitRequest on req by rita at 2026-12-01T09:00
  then reactions                  // ReactionTest.Drain(): AssignManager ran
  then state ManagerApproval of req
  after 3 d                       // ReactionTest.Advance(3 d) + Drain(): EscalateApproval ran
  then emits Escalated { approver <- "dora" }
}
```

  A test with such a line would be generated on `ReactionTest`, and the others stay on `ChangeTest`. Record literals as
  test inputs (A5) belong in the same change.

### G4. Branching: one command can't choose its target state (language + generator)

- **Today:** an intermediate state plus one reaction per branch. That is two extra commands, an extra state and an extra
  reaction hop for "amount > 10 000 → finance" (A2).
- **Framework:** none. `[Lifecycle]` takes several `[To(…)]` targets; the generated file already has
  `[To(Draft, Ordered, Rejected, Withdrawn)] FinanceApproval` **[verified]**.
- **Sketch:**

```text
command ApproveAsManager on PurchaseRequest {
  transitions ManagerApproval -> Ordered, FinanceApproval      // several targets: an edge to each
  emits ManagerApproved { … }                                  // no state change
  emits SentToFinance when amount > 10000 { … }                // -> FinanceApproval
  emits OrderPlaced when amount <= 10000 { … }                 // -> Ordered
}
```

- **New check:** each target is reached by at least one `emits`, and every path ends in one of the targets.

### G5. A workflow costs much boilerplate per step (language: a `task` construct; generator)

- **Today:** in (b) each approval step is a task aggregate (5 states, 6 events), three commands for the people, one timer,
  one cancel fan-out, one opening reaction and three case reactions. The rules that make it correct are easy to miss:
  stale timers, round counters, `unfreezes`, and `skip when input.kind`.
- **Proposal:** a construct that **generates style (b)**. It needs nothing new from the framework: it is sugar over
  aggregates, reactions, scheduled reactions and fan-outs, exactly Tarol-Net's decided saga model (S-4).
- **Sketch** (syntax to be decided, not implemented):

```text
/// A reusable kind of task: who, until when, what may come out of it.
task Approval {
  assignee: User
  deputy: User
  due 3 d escalate to deputy              // after + unfreezes + skip when, generated
  outcome approve
  outcome sendBack { reason: Reason }
  outcome reject
}

aggregate PurchaseRequest {
  …
  states Draft initial, ManagerApproval, FinanceApproval, Ordered, Received, Rejected, Withdrawn
  step ManagerApproval opens Approval {   // entering the state opens the task
    reads Staff at staff
    assignee <- Staff.manager  deputy <- Staff.deputy
    on approve when amount > 10000 -> FinanceApproval
    on approve -> Ordered
    on sendBack -> Draft
    on reject -> Rejected
  }
  step FinanceApproval opens Approval {
    reads CostCentre at costCentre
    assignee <- CostCentre.controller  deputy <- CostCentre.owner
    on approve -> Ordered
    on sendBack -> Draft
    on reject -> Rejected
  }
  // leaving a step's state (withdraw, rework, reject) cancels its open tasks: generated fan-out
}
role Employee { can work Approval where assignee == currentUser }   // the task's outcomes, its list, its finding
```

- **What it would generate:**
  - the task aggregate `PurchaseRequestApproval` with its lifecycle, events and frozen states;
  - one command per outcome, guarded by the row rule;
  - the timer, and the case's reactions per outcome (with G4's branching);
  - the cancel fan-out over a generated `OpenPurchaseRequestApprovals` list, and a `My<Task>s` list `forCaller assignee`;
  - an overdue finding.
- **Parallel and "any one of":** `step Onboarding opens all (ItSetup, HrSetup, Desk)` (wait for all) and
  `opens any (…)` (the first outcome wins and cancels the others). The join counts open tasks as a rollup of the task list
  (`count … by request where state == Open`, D-50). One caution: rollups lag their commits (D-58), so the join must react
  to each task's completion event and recount in the case. That works with the case's own record of open branches (the
  onboarding model's flags), not with the rollup.
- **Where it goes:**
  - `docs/decisions.md` (a D-number for the construct);
  - `docs/language.md` (a new section);
  - a reference page in the skill;
  - an example.

### G6. Access to inboxes is fragile (generator + check)

- **Silent missing lists (A4):** a role with a read rule that isn't exactly "my rows" silently gets no list. The generator
  should grant a `forCaller c` list to a role whose read condition has `c == currentUser` as one side of an `or`, since the
  list holds only the caller's rows anyway. At least, `tarol check` should warn that the role reads the aggregate but no
  list of it.
- **Optional owner column:** findings and `forCaller` take only a required owner, so a case-level assignee that is
  sometimes absent can't scope them. Style (b) avoids this. Allowing an optional owner column (absent = nobody's row) would
  be a small generator change. Tarol-Net's `IFindingScope` filters by a column, so whether a null column needs a framework
  change is **[unverified]**.

### G7. Group tasks and "my team" (framework + language)

- **Group inbox:** a task offered to several people (`candidates: List<User>`, the first one takes it) can be guarded with
  `any(candidates, c => c == currentUser)` **[verified]**. It can't be listed: `forCaller` refuses a list column.
- **Proposed N-44 (Tarol-Net):** `[FromClaim("sub")]` on an array column's member binds a contains filter (the caller is
  one of the values), reusing the set filter of N-19. The same holds for an `IFindingScope` over an array owner column. The
  language then allows `forCaller candidates` on a `List<User>`.
- **"Requests of my team", "the cost centres I own" as a row rule:** this is N-16 / N-6 (row rules over a relation, as an
  `IListScope`), open. The directory aggregate works around it for assignment (need 3), not for visibility.

### G8. A hand-written lookup can't decide the assignee (language + generator)

- **Today:** `loads x: T by "…"` feeds only `does` (A3). When the organisation lives outside the model (an HR system, the
  identity provider), the model needs a directory aggregate kept in step by hand.
- **Proposal:** let guards and mappings read the loaded value (`approver <- manager`). The behaviour already receives it.
- **Framework:** none (`ILoads<T, TData>` exists, `test/extern.test.ts`).

### G9. Notifications, outgoing calls, calendars (framework first)

- **Reminders and "you have a new task":** N-10 is done only for pushing findings (unreleased branch). Web Push and a duty
  roster are open **[verified by reading]**. The overdue finding plus the findings push covers "the inbox updates". It
  doesn't cover a mail to the assignee.
- **Calling out to an ERP and waiting for its answer with a timeout:** Tarol-Net's step 11 (outgoing effects, S-2). The
  language construct would follow it (`roadmap.md` item 4, `language.md` §16 "notifications and effects", "external
  systems").
- **Working days, holidays and per-tenant time zones for due dates:** `localNow` is on the roadmap. A business calendar is
  not filed anywhere.
- **Proposed N-45:** a business calendar (`IBusinessCalendar.AddWorkingDays(from, n, tenant)`), which the language could
  write as `due 3 workdays`.

### G10. Smaller items

- **The `N-9` row is out of date.** In `docs/framework-changes.md`, N-9 still says "Sagas as a library construct (steps,
  deadlines, compensation) | planned". Tarol-Net decided against a library construct (S-4: no saga runtime) and shipped
  reactions, scheduled reactions and dead letters (`Tarol.Sagas`, sagas.md §16–§18). The row should say so, and point the
  remaining work at the language (G3–G5). Not changed here, as asked.
- **A self-transition can't say "only in this state":** `transitions Draft -> Draft` is refused (`EditRequest transitions to
  Draft, but none of its events moves there`). An edit in place needs `guard draft: state == Draft raises …`. That is fine,
  but worth a line in `reference/commands.md`.
- **The picker warning** on the directory references (`StaffList has no text column`) is correct. A real directory would
  carry a name.

## Does it fit N-9 (sagas)?

Yes. Tarol-Net's saga model is "a saga is an aggregate whose steps are reactions; timeouts are scheduled reactions;
compensations are forward changes; stale messages return Success" (sagas.md §0, §11). That is exactly what both models
are. The language already says each piece: `reactsTo`, `after`, `for each … in List where …`, `skip when`, `unfreezes`.

The framework needs nothing for needs 1–8 except G7's group inbox (N-44) and G9 (notifications, effects, calendars). The
rest is the language and the generator:
- G1 (a bug);
- G2 (checks);
- G3 (tests that run reactions);
- G4 (branching);
- G5 (a `task` construct that writes style (b) for you);
- G6 and G8 (access and lookups).

**Suggested order:**
1. G1 and G2: small, and they make today's workflows build.
2. G3: without it no workflow is tested end to end.
3. G4.
4. G5, as a decision with the owner.
5. The framework items in Tarol-Net's order.

## The example models

These are the final texts: they check clean, generate and pass their tests once G1 is fixed, as described above
**[verified]**. Each folder also holds `tarol.json` (`{ "model": "model", "net": "net", "ui": "ui", "skills": false }`), and
`net/` holds `Directory.Build.props`, `global.json`, `nuget.config` and two `.csproj` files copied from
`examples/rentals/net`, with `Rentals` renamed (the test project without the seed item).

### Style (a): `Purchasing`, the steps are states

<details><summary>model/purchasing.tarol</summary>

```tarol
context Purchasing

value Title: String (length 1..200) en "Title"
value Euro: Decimal (min 0, scale 2) en "Amount"
value Reason: Text (length 1..2000) en "Reason"

/// A history entry: who did what, when (need 6, inside the case).
record Step { at: DateTime  by: User  what: String }

/// The organisation's directory: who reports to whom, who stands in (need 3 reads it).
aggregate Staff {
  user: User
  manager: User
  deputy: User
  states Active initial
  event Registered { user: User  manager: User  deputy: User  -> Active }
  event Changed { manager: User  deputy: User }
}
command RegisterStaff creates Staff { user: User  manager: User  deputy: User  emits Registered from input }
command ChangeStaff on Staff { manager: User  deputy: User  emits Changed from input }
list StaffList of Staff { columns user, manager, deputy }

/// Style (a): the steps of the case are the states of one aggregate.
aggregate PurchaseRequest {
  requester: User
  staff: Staff
  title: Title
  amount: Euro
  /// who works on the case's current task; absent while no person is assigned (Draft, FinanceApproval, Ordered)
  approver: User?
  /// when the current task is overdue
  dueAt: DateTime?
  /// counts the submissions, so that a timer of an earlier round does nothing
  round: Int = 0
  history: List<Step>
  states en "Step" Draft initial, Submitted, ManagerApproval, Approved, FinanceApproval, Ordered, Received, Rejected, Withdrawn
  frozen in Received, Rejected, Withdrawn raises Closed

  event Created en "Created" { requester: User  staff: Staff  title: Title  amount: Euro  at: DateTime
    add history { at <- event.at  by <- event.requester  what <- "created" }  -> Draft }
  event Edited { title: Title  amount: Euro }
  event Submitted en "Submitted" { staff: Staff  round: Int  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "submitted" }  -> Submitted }
  event ManagerAssigned en "Sent to the manager" { approver: User?  round: Int  staff: Staff  escalateAt: DateTime
    apply dueAt <- event.escalateAt  -> ManagerApproval }
  event Escalated en "Escalated" { approver: User?  dueAt: DateTime?  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "escalated" } }
  event ManagerApproved en "Approved by the manager" { approver: User?  dueAt: DateTime?  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "approved by the manager" }  -> Approved }
  event SentToFinance en "Sent to finance" { at: DateTime  -> FinanceApproval }
  event OrderPlaced en "Order placed" { at: DateTime  -> Ordered }
  event FinanceApproved en "Approved by finance" { at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "approved by finance" }  -> Ordered }
  event ReworkRequested en "Sent back for rework" { approver: User?  dueAt: DateTime?  reason: Reason  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "sent back: " + event.reason }  -> Draft }
  event Rejected en "Rejected" { approver: User?  dueAt: DateTime?  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "rejected" }  -> Rejected }
  event OrderConfirmed en "Order confirmed" { orderNumber: String?  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "order confirmed" } }
  event Received en "Received" { at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "received" }  -> Received }
  event Withdrawn en "Withdrawn" { approver: User?  dueAt: DateTime?  at: DateTime  by: User
    add history { at <- event.at  by <- event.by  what <- "withdrawn" }  -> Withdrawn }

  orderNumber: String?
  error Closed conflict en "The request is closed."
  error NotYours forbidden en "Not your request."
  error NotYourTask forbidden en "This task is assigned to someone else."
  error NotYou forbidden en "That is not your entry in the directory."
  error NotInDraft conflict en "Only a draft can be edited."
  error NotOrdered conflict en "The request isn't ordered."
}

command CreateRequest creates PurchaseRequest {
  staff: Staff
  title: Title
  amount: Euro
  reads Staff at input.staff
  guard me: Staff.user == currentUser raises NotYou
  emits Created from input { requester <- currentUser  at <- now }
}

command EditRequest on PurchaseRequest {
  title: Title
  amount: Euro
  guard draft: state == Draft raises NotInDraft
  emits Edited from input
}

command SubmitRequest on PurchaseRequest {
  transitions Draft -> Submitted
  emits Submitted { staff <- staff  round <- round + 1  at <- now  by <- currentUser }
}

/// Need 3 and 7: an automatic step. The approver is read from the requester's directory entry when the request arrives.
command AssignManager on PurchaseRequest internal {
  staff: Staff
  reactsTo PurchaseRequest.Submitted { purchaseRequest <- event.stream  staff <- event.staff }
  reads Staff at input.staff
  transitions Submitted -> ManagerApproval
  emits ManagerAssigned { approver <- Staff.manager  escalateAt <- now + 3 d  round <- round  staff <- input.staff }
}

/// Need 2: only the assigned approver; need 3: above 10 000 the request goes on to finance.
command ApproveAsManager on PurchaseRequest {
  transitions ManagerApproval -> Approved
  emits ManagerApproved { approver <- null  dueAt <- null  at <- now  by <- currentUser }
}

/// Need 3 and 7: automatic routing after the manager's approval (one reaction per branch, as `emits … when` can't choose
/// the target state).
command SendToFinance on PurchaseRequest internal {
  reactsTo PurchaseRequest.ManagerApproved { purchaseRequest <- event.stream }
  skip when amount <= 10000
  transitions Approved -> FinanceApproval
  emits SentToFinance { at <- now }
}
command PlaceOrder on PurchaseRequest internal {
  reactsTo PurchaseRequest.ManagerApproved { purchaseRequest <- event.stream }
  skip when amount > 10000
  transitions Approved -> Ordered
  emits OrderPlaced { at <- now }
}

command ApproveAsFinance on PurchaseRequest {
  transitions FinanceApproval -> Ordered
  emits FinanceApproved { at <- now  by <- currentUser }
}

/// Need 1: a loop back to Draft.
command RequestRework on PurchaseRequest {
  reason: Reason
  transitions ManagerApproval, FinanceApproval -> Draft
  emits ReworkRequested from input { approver <- null  dueAt <- null  at <- now  by <- currentUser }
}

command RejectRequest on PurchaseRequest {
  transitions ManagerApproval, FinanceApproval -> Rejected
  emits Rejected { approver <- null  dueAt <- null  at <- now  by <- currentUser }
}

/// Need 5: three days after the assignment the task goes to the approver's deputy, unless it moved on meanwhile.
command EscalateApproval on PurchaseRequest internal unfreezes {
  round: Int
  staff: Staff
  reactsTo PurchaseRequest.ManagerAssigned after escalateAt { purchaseRequest <- event.stream  round <- event.round  staff <- event.staff }
  reads Staff at input.staff
  skip when state != ManagerApproval or round != input.round
  emits Escalated { approver <- Staff.deputy  dueAt <- now + 3 d  at <- now  by <- currentUser }
}

/// Need 7: the purchasing system confirms the order (an external system calling in, as a role of its own).
command ConfirmOrder on PurchaseRequest {
  orderNumber: String
  guard ordered: state == Ordered raises NotOrdered
  emits OrderConfirmed from input { at <- now  by <- currentUser }
}

command ConfirmReceipt on PurchaseRequest {
  transitions Ordered -> Received
  emits Received { at <- now  by <- currentUser }
}

/// Need 8: the requester withdraws; the open task goes with the state.
command WithdrawRequest on PurchaseRequest {
  transitions Draft, Submitted, ManagerApproval, FinanceApproval -> Withdrawn
  emits Withdrawn { approver <- null  dueAt <- null  at <- now  by <- currentUser }
}

view RequestDetails of PurchaseRequest { shows all  title title }

/// Need 6: "my approvals" across all cases.
list MyApprovals of PurchaseRequest {
  columns title sort default, amount, dueAt, state
  forCaller approver
}

list MyRequests of PurchaseRequest {
  columns title, amount sort, state
  forCaller requester
  filter state
}

/// The finance inbox: a task assigned to a role, not a person.
list AllRequests of PurchaseRequest {
  columns requester, title, amount sort, dueAt, state
  filter state
}

role Employee claim "employee" {
  can execute CreateRequest
  can execute EditRequest, SubmitRequest, WithdrawRequest, ConfirmReceipt where requester == currentUser raises NotYours
  can execute ApproveAsManager, RequestRework, RejectRequest where approver != null and approver == currentUser raises NotYourTask
  can read PurchaseRequest where requester == currentUser or (approver != null and approver == currentUser)
  // without these two the role gets no list of PurchaseRequest (its read rule isn't exactly "my rows"); both lists are forCaller
  can read MyApprovals, MyRequests
}
role Finance claim "finance" {
  can execute ApproveAsFinance, RequestRework, RejectRequest
  can read PurchaseRequest
}
role Admin claim "admin" { can execute RegisterStaff, ChangeStaff  can read Staff }
role PurchasingSystem claim "purchasing-system" { can execute ConfirmOrder  can read PurchaseRequest }

screen Requests {
  route "/requests"
  title en "Purchase requests"
  shows MyRequests, RequestDetails
  actions CreateRequest, EditRequest, SubmitRequest, WithdrawRequest, ConfirmReceipt
}
screen Approvals {
  route "/approvals"
  title en "My approvals"
  shows MyApprovals, RequestDetails
  actions ApproveAsManager, RequestRework, RejectRequest
}
```

</details>

<details><summary>model/tests.tarol</summary>

```tarol
context Purchasing

test SmallRequestIsOrdered {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Laptop"  amount <- 1500 } by rita -> req
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  then state ManagerApproval of req
  then list MyApprovals row req { title <- "Laptop"  state <- ManagerApproval }
  given ApproveAsManager on req by mia
  given SendToFinance on req by system
  when PlaceOrder on req by system
  then state Ordered of req
}

test LargeRequestGoesToFinance {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Server"  amount <- 25000 } by rita -> req
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  given ApproveAsManager on req by mia
  given PlaceOrder on req by system
  when SendToFinance on req by system
  then emits SentToFinance { }
  then state FinanceApproval of req
}

test ReworkLoopsBackToDraft {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Server"  amount <- 25000 } by rita -> req
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  given ApproveAsManager on req by mia
  given SendToFinance on req by system
  when RequestRework { reason <- "Get a second quote" } on req by fin
  then state Draft of req
}

test EscalatesAfterThreeDays {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Laptop"  amount <- 1500 } by rita -> req
  given SubmitRequest on req by rita at 2026-12-01T09:00
  given AssignManager { staff <- rita } on req by system at 2026-12-01T09:00
  when EscalateApproval { staff <- rita  round <- 1 } on req by system at 2026-12-04T09:00
  then emits Escalated { approver <- "dora" }
}

test ATimerOfAnEarlierRoundDoesNothing {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Laptop"  amount <- 1500 } by rita -> req
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  given RequestRework { reason <- "Which model?" } on req by mia
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  when EscalateApproval { staff <- rita  round <- 1 } on req by system
  then emits nothing
}

test WithdrawnRequestLeavesTheInbox {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Laptop"  amount <- 1500 } by rita -> req
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  when WithdrawRequest on req by rita
  then state Withdrawn of req
  then list MyApprovals where state == ManagerApproval count 0
}

test AClosedRequestRefusesWork {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Laptop"  amount <- 1500 } by rita -> req
  given WithdrawRequest on req by rita
  when SubmitRequest on req by rita
  then error Closed
}

test ATimerOfAWithdrawnRequestDoesNothing {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given CreateRequest { staff <- rita  title <- "Laptop"  amount <- 1500 } by rita -> req
  given SubmitRequest on req by rita
  given AssignManager { staff <- rita } on req by system
  given WithdrawRequest on req by rita
  when EscalateApproval { staff <- rita  round <- 1 } on req by system
  then emits nothing
}
```

</details>

### Style (b): `Tasks`, a task aggregate per step (and the onboarding for need 4)

<details><summary>model/tasks.tarol</summary>

```tarol
context Tasks

value Title: String (length 1..200) en "Title"
value Euro: Decimal (min 0, scale 2) en "Amount"
value Reason: Text (length 1..2000) en "Reason"
enum TaskKind: Manager en "Manager approval", Finance en "Finance approval"

aggregate Staff {
  user: User
  manager: User
  deputy: User
  states Active initial
  event Registered { user: User  manager: User  deputy: User  -> Active }
}
aggregate CostCentre {
  code: String
  owner: User
  controller: User
  states Active initial
  event Opened { code: String  owner: User  controller: User  -> Active }
}
command RegisterStaff creates Staff { user: User  manager: User  deputy: User  emits Registered from input }
command OpenCostCentre creates CostCentre { code: String  owner: User  controller: User  emits Opened from input }
list StaffList of Staff { columns user, manager, deputy }
list CostCentres of CostCentre { columns code sort default, owner, controller }

/// Style (b): the case knows its step; each step's work is a task of its own.
aggregate PurchaseRequest {
  requester: User
  staff: Staff
  costCentre: CostCentre
  title: Title
  amount: Euro
  states Draft initial, ManagerApproval, FinanceApproval, Ordered, Received, Rejected, Withdrawn
  frozen in Received, Rejected, Withdrawn raises Closed
  event Created { requester: User  staff: Staff  costCentre: CostCentre  title: Title  amount: Euro  -> Draft }
  event Submitted { staff: Staff  -> ManagerApproval }
  event SentToFinance { costCentre: CostCentre  -> FinanceApproval }
  event Ordered { -> Ordered }
  event ReturnedToDraft { reason: Reason  -> Draft }
  event Rejected { -> Rejected }
  event Received { -> Received }
  event Withdrawn { -> Withdrawn }
  error Closed conflict en "The request is closed."
  error NotYours forbidden en "Not your request."
  error NotYou forbidden en "That is not your entry in the directory."
}

aggregate ApprovalTask {
  request: PurchaseRequest
  kind: TaskKind
  assignee: User
  deputy: User
  dueAt: DateTime
  states Open initial, Approved, SentBack, Rejected, Cancelled
  frozen in Approved, SentBack, Rejected, Cancelled raises TaskClosed
  event Opened en "Task opened" { request: PurchaseRequest  kind: TaskKind  assignee: User  deputy: User  dueAt: DateTime  -> Open }
  event Escalated en "Escalated" { assignee: User  dueAt: DateTime }
  event Approved en "Approved" { request: PurchaseRequest  kind: TaskKind  by: User  -> Approved }
  event SentBack en "Sent back" { request: PurchaseRequest  reason: Reason  -> SentBack }
  event Rejected en "Rejected" { request: PurchaseRequest  -> Rejected }
  event Cancelled en "Cancelled" { -> Cancelled }
  error TaskClosed conflict en "The task is done."
  error NotYourTask forbidden en "This task is assigned to someone else."
}

command CreateRequest creates PurchaseRequest {
  staff: Staff
  costCentre: CostCentre
  title: Title
  amount: Euro
  reads Staff at input.staff
  guard me: Staff.user == currentUser raises NotYou
  emits Created from input { requester <- currentUser }
}
command SubmitRequest on PurchaseRequest { transitions Draft -> ManagerApproval  emits Submitted { staff <- staff } }
command WithdrawRequest on PurchaseRequest { transitions Draft, ManagerApproval, FinanceApproval -> Withdrawn  emits Withdrawn }
command ConfirmReceipt on PurchaseRequest { transitions Ordered -> Received  emits Received }

/// The case opens the manager's task (need 2, 3: the assignee from the directory).
command OpenManagerTask creates ApprovalTask internal {
  request: PurchaseRequest
  staff: Staff
  reactsTo PurchaseRequest.Submitted { request <- event.stream  staff <- event.staff }
  reads Staff at input.staff
  emits Opened { request <- input.request  kind <- Manager  assignee <- Staff.manager  deputy <- Staff.deputy  dueAt <- now + 3 d }
}
/// Above 10 000 the cost centre's controller approves too (need 3).
command OpenFinanceTask creates ApprovalTask internal {
  request: PurchaseRequest
  costCentre: CostCentre
  reactsTo PurchaseRequest.SentToFinance { request <- event.stream  costCentre <- event.costCentre }
  reads CostCentre at input.costCentre
  emits Opened { request <- input.request  kind <- Finance  assignee <- CostCentre.controller  deputy <- CostCentre.owner  dueAt <- now + 3 d }
}

command ApproveTask on ApprovalTask { transitions Open -> Approved  emits Approved { request <- request  kind <- kind  by <- currentUser } }
command SendBackTask on ApprovalTask { reason: Reason  transitions Open -> SentBack  emits SentBack from input { request <- request } }
command RejectTask on ApprovalTask { transitions Open -> Rejected  emits Rejected { request <- request } }

/// Need 5: the deputy takes over an open task after three days.
command EscalateTask on ApprovalTask internal unfreezes {
  reactsTo ApprovalTask.Opened after dueAt { approvalTask <- event.stream }
  skip when state != Open
  emits Escalated { assignee <- deputy  dueAt <- now + 3 d }
}

/// The case follows its tasks (need 1, 3, 7).
command RecordManagerApproval on PurchaseRequest internal {
  kind: TaskKind
  reactsTo ApprovalTask.Approved { purchaseRequest <- event.request  kind <- event.kind }
  skip when input.kind != Manager or amount > 10000
  transitions ManagerApproval -> Ordered
  emits Ordered
}
command ForwardToFinance on PurchaseRequest internal {
  kind: TaskKind
  reactsTo ApprovalTask.Approved { purchaseRequest <- event.request  kind <- event.kind }
  skip when input.kind != Manager or amount <= 10000
  transitions ManagerApproval -> FinanceApproval
  emits SentToFinance { costCentre <- costCentre }
}
command RecordFinanceApproval on PurchaseRequest internal {
  kind: TaskKind
  reactsTo ApprovalTask.Approved { purchaseRequest <- event.request  kind <- event.kind }
  skip when input.kind != Finance
  transitions FinanceApproval -> Ordered
  emits Ordered
}
command ReturnToDraft on PurchaseRequest internal {
  reason: Reason
  reactsTo ApprovalTask.SentBack { purchaseRequest <- event.request  reason <- event.reason }
  transitions ManagerApproval, FinanceApproval -> Draft
  emits ReturnedToDraft from input
}
command RecordRejection on PurchaseRequest internal {
  reactsTo ApprovalTask.Rejected { purchaseRequest <- event.request }
  transitions ManagerApproval, FinanceApproval -> Rejected
  emits Rejected
}

/// Need 8: withdrawing the case cancels its open tasks (a fan-out over a list's rows).
command CancelTask on ApprovalTask internal unfreezes {
  reactsTo PurchaseRequest.Withdrawn for each t in OpenTasks where request == event.stream and state == Open { approvalTask <- t.id }
  skip when state != Open
  transitions Open -> Cancelled
  emits Cancelled
}

view TaskDetails of ApprovalTask { shows all }
view RequestDetails of PurchaseRequest { shows all  title title  related OpenTasks by request en "Tasks" }

/// Need 6: my tasks, across all cases.
list MyTasks of ApprovalTask {
  columns request, request.title from Requests, kind, dueAt sort default, state
  forCaller assignee
  filter state, kind
}
list OpenTasks of ApprovalTask { columns request, kind, assignee, dueAt sort default, state  filter state, request }
list Requests of PurchaseRequest { columns title sort default, amount, state  filter state }
list MyRequests of PurchaseRequest { columns title sort default, amount, state  forCaller requester }

role Employee claim "employee" {
  can execute CreateRequest
  can execute SubmitRequest, WithdrawRequest, ConfirmReceipt where requester == currentUser raises NotYours
  can execute ApproveTask, SendBackTask, RejectTask where assignee == currentUser raises NotYourTask
  can read ApprovalTask where assignee == currentUser
  can read PurchaseRequest where requester == currentUser
}
role Admin claim "admin" { can execute RegisterStaff, OpenCostCentre  can read Staff, CostCentre, PurchaseRequest, ApprovalTask }

/// Need 5 as a to-do: an open task past its due time.
finding task-overdue warning about ApprovalTask t
  when t.state == Open and t.dueAt < now
  names t.kind
  en "A {kind} task is overdue."

// ---- Need 4: parallel tasks that must all finish, and "any one of" ----
aggregate Onboarding {
  newcomer: String
  itDone: Bool = false
  hrDone: Bool = false
  signers: List<User>
  signedBy: User?
  states Running initial, Ready, SignedOff
  event Started { newcomer: String  signers: List<User>  -> Running }
  event ItFinished { itDone: Bool }
  event HrFinished { hrDone: Bool }
  event AllDone { -> Ready }
  event SignedOff { signedBy: User?  -> SignedOff }
  error AreaClosed conflict en "That area is done."
}
command StartOnboarding creates Onboarding { newcomer: String  signers: List<User>  emits Started from input }
/// One command per branch, so that each desk is granted only its own (a row rule can't read the input). The last branch
/// to finish moves the case on (the join).
command FinishIt on Onboarding {
  transitions Running -> Ready
  guard open: not itDone raises AreaClosed
  emits ItFinished { itDone <- true }
  emits AllDone when itDone and hrDone
}
command FinishHr on Onboarding {
  transitions Running -> Ready
  guard open: not hrDone raises AreaClosed
  emits HrFinished { hrDone <- true }
  emits AllDone when itDone and hrDone
}
/// "Any one of" the signers.
command SignOff on Onboarding { transitions Ready -> SignedOff  emits SignedOff { signedBy <- currentUser } }
role ItDesk claim "it-desk" { can execute FinishIt  can read Onboarding }
role HrDesk claim "hr-desk" { can execute StartOnboarding, FinishHr  can read Onboarding }
role Signer claim "signer" { can execute SignOff where any(signers, s => s == currentUser)  can read Onboarding }
```

</details>

<details><summary>model/tests.tarol</summary>

```tarol
context Tasks

test LargeRequestRunsThroughTwoTasks {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given OpenCostCentre { code <- "CC-1"  owner <- "olga"  controller <- "carl" } by admin -> cc
  given CreateRequest { staff <- rita  costCentre <- cc  title <- "Server"  amount <- 25000 } by rita -> req
  given SubmitRequest on req by rita
  given OpenManagerTask { request <- req  staff <- rita } by system -> mt
  then list MyTasks row mt { kind <- Manager  state <- Open  requestTitle <- "Server" }
  given ApproveTask on mt by mia
  given RecordManagerApproval { kind <- Manager } on req by system
  then state ManagerApproval of req
  given ForwardToFinance { kind <- Manager } on req by system
  then state FinanceApproval of req
  given OpenFinanceTask { request <- req  costCentre <- cc } by system -> ft
  given ApproveTask on ft by carl
  when RecordFinanceApproval { kind <- Finance } on req by system
  then state Ordered of req
}

test SendBackReturnsTheCaseToDraft {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given OpenCostCentre { code <- "CC-1"  owner <- "olga"  controller <- "carl" } by admin -> cc
  given CreateRequest { staff <- rita  costCentre <- cc  title <- "Laptop"  amount <- 900 } by rita -> req
  given SubmitRequest on req by rita
  given OpenManagerTask { request <- req  staff <- rita } by system -> mt
  given SendBackTask { reason <- "Which model?" } on mt by mia
  when ReturnToDraft { reason <- "Which model?" } on req by system
  then state Draft of req
}

test EscalationGoesToTheDeputy {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given OpenCostCentre { code <- "CC-1"  owner <- "olga"  controller <- "carl" } by admin -> cc
  given CreateRequest { staff <- rita  costCentre <- cc  title <- "Laptop"  amount <- 900 } by rita -> req
  given SubmitRequest on req by rita
  given OpenManagerTask { request <- req  staff <- rita } by system at 2026-12-01T09:00 -> mt
  then finding task-overdue on mt at 2026-12-04T09:01
  when EscalateTask on mt by system at 2026-12-04T09:00
  then emits Escalated { assignee <- "dora" }
}

test ADoneTaskIgnoresItsTimer {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given OpenCostCentre { code <- "CC-1"  owner <- "olga"  controller <- "carl" } by admin -> cc
  given CreateRequest { staff <- rita  costCentre <- cc  title <- "Laptop"  amount <- 900 } by rita -> req
  given SubmitRequest on req by rita
  given OpenManagerTask { request <- req  staff <- rita } by system -> mt
  given ApproveTask on mt by mia
  when EscalateTask on mt by system
  then emits nothing
}

test WithdrawingCancelsTheOpenTask {
  given RegisterStaff { user <- "rita"  manager <- "mia"  deputy <- "dora" } by admin -> rita
  given OpenCostCentre { code <- "CC-1"  owner <- "olga"  controller <- "carl" } by admin -> cc
  given CreateRequest { staff <- rita  costCentre <- cc  title <- "Laptop"  amount <- 900 } by rita -> req
  given SubmitRequest on req by rita
  given OpenManagerTask { request <- req  staff <- rita } by system -> mt
  given WithdrawRequest on req by rita
  when CancelTask on mt by system
  then state Cancelled of mt
  then list MyTasks where state == Open count 0
}

test OnboardingIsReadyWhenEveryAreaIsDone {
  given StartOnboarding { newcomer <- "Nina"  signers <- ["sam", "sue"] } by hana -> ob
  given FinishIt on ob by ivan
  then state Running of ob
  when FinishHr on ob by hana
  then state Ready of ob
}

test AnAreaIsFinishedOnce {
  given StartOnboarding { newcomer <- "Nina"  signers <- ["sam", "sue"] } by hana -> ob
  given FinishIt on ob by ivan
  when FinishIt on ob by ivan
  then error AreaClosed
}
```

</details>
