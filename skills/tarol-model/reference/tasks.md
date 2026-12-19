# Tasks

A `task` is work a person does while a case is in a state (D-65). It expands into ordinary model parts, checked and
generated like your own. Orchestration between systems is `reactsTo` ([commands](commands.md)); a task is for people.

| Line | Means |
|---|---|
| `task T of A in S { … }` | while the case `A` is in `S`, its task `T` is open |
| `assignee <- f` / `deputy <- g after 3 d` | a required `User` field of the case does it; after 3 days an open task goes to `g` (`after 2 working days [in C]`: [calendars](calendars.md)) |
| `candidates <- fs` (`take by C`) | a group inbox: one of a required `List<User>` takes it (`TakeT`, else `TTaken`) |
| `outcome O { f: Type } by C emits E` | the assignee runs `C` (asking for `f`); the task ends `O`; the case emits `E` |
| `… emits E when cond, F` | the first event whose condition holds (over the case, `input.f`); the last otherwise |
| `… joins E` | the case emits `E` once every task of the step has joined |
| `can work T` (in a role) | runs the outcomes and reads the task where `assignee == currentUser`; takes and reads it as a candidate |

`T` is an aggregate keyed by the case: `Waiting initial, Open`, one state per outcome, `Cancelled`; frozen once done
(`TClosed`). Events that enter `S` open it, and reopen it next round. Outcome commands are keyed by the case:
`C { a <- request }`. The case follows while still in `S`; each event must move it out of `S`, and the outcome asks for
every required field. Events leaving `S` cancel open tasks. `MyTs` lists the caller's tasks, `TInbox` a group's (each round
starts untaken).

Tasks of one step run in parallel. An outcome that emits decides alone and cancels the others ("any one"). If one task's
outcome joins, every task of the step needs one that joins the same field-less event ("all"); the join is
`<A><S>Join`, keyed by the case.

```tarol
context Workshop
value Reason: Text (length 1..2000)
aggregate Repair {
  mechanic: User
  lead: User
  states Open initial, Repaired, Scrapped, AtMaker
  event Requested { mechanic: User  lead: User  -> Open }
  event Fixed { -> Repaired }
  event WrittenOff { reason: Reason  -> Scrapped }
  event SentToMaker { -> AtMaker }
}
command RequestRepair creates Repair { mechanic: User  lead: User  emits Requested from input }
task RepairWork of Repair in Open {
  assignee <- mechanic
  deputy <- lead after 2 d
  outcome Done by FinishRepair joins Fixed
  outcome Unfixable { reason: Reason } by ScrapBike emits WrittenOff
}
task SafetyCheck of Repair in Open {
  assignee <- lead
  outcome Passed by PassCheck joins Fixed
  outcome Failed { warranty: Bool  reason: Reason } by FailCheck emits SentToMaker when input.warranty, WrittenOff
}
role Desk { can execute RequestRepair  can read Repair }
role Mechanic { can work RepairWork, SafetyCheck }
test RepairedWhenBothAreDone {
  given RequestRepair { mechanic <- "mo"  lead <- "lea" } by desk -> repair
  then reactions
  given FinishRepair { repair <- repair } by mo
  then reactions
  then state Open of repair
  given PassCheck { repair <- repair } by lea
  then reactions
  then state Repaired of repair
}
```

Test tasks with `then reactions` and `later` ([tests](tests.md)).

`tarol check` names: a case or step that doesn't exist, a step no event enters, an assignee that isn't a required `User`,
candidates that aren't a required `List<User>`, an outcome named `Waiting`/`Open`/`Cancelled` or twice, an event that stays in the step or needs an unasked field, a
missing or misplaced `when`, `after 0 working days`, a join some task of the step never joins, two joined events, a join of one task, a name the
context has, `can work` on a non-task. An expansion's diagnostic starts `task T:` at the task's line.

Not yet: an inbox for a claim's group (N-44), reminders, several targets after a join.
