# Tasks

A `task` is work a person does while a case is in a state (D-65): who does it, a deputy after a due time, and its outcomes.
It expands into ordinary model parts, checked and generated like your own. Write orchestration between systems as
`reactsTo` ([commands](commands.md)); a task is for people.

| Line | Means |
|---|---|
| `task T of A in S { … }` | while the case `A` is in `S`, its task `T` is open |
| `assignee <- f` | a required `User` field of the case does it |
| `deputy <- g after 3 d` | after 3 days an open task goes to `g` |
| `outcome O { f: Type } by C emits E` | the assignee runs `C` (asking for `f`); the task ends `O`; the case emits its event `E` |
| `can work T` (in a role) | may run the outcomes and read the task, where `assignee == currentUser` |

`T` becomes an aggregate keyed by the case (`key <case>`): states `Waiting initial, Open`, one per outcome, `Cancelled`,
frozen once done (`TClosed`, `NotYourT`). The case's events that enter `S` open it (`OpenT`, reading the case); a new round
reopens the same task. An outcome command is keyed by the case: `C { a <- request }`. `OnTO` makes the case follow with `E`
while it is still in `S`; `E` must move it out of `S`, and the outcome asks for every required field of `E`. The case events
that leave `S` (`transitions S -> …`) cancel an open task (`CancelT`); a timer of an earlier round is ignored. The list
`MyTs` shows the caller's tasks.

```tarol
context Workshop
value Reason: Text (length 1..2000)
aggregate Repair {
  bike: String
  mechanic: User
  lead: User
  states Open initial, Repaired, Scrapped, Withdrawn
  event Requested { bike: String  mechanic: User  lead: User  -> Open }
  event Fixed { -> Repaired }
  event WrittenOff { reason: Reason  -> Scrapped }
  event Withdrawn { -> Withdrawn }
}
command RequestRepair creates Repair { bike: String  mechanic: User  lead: User  emits Requested from input }
command WithdrawRepair on Repair { transitions Open -> Withdrawn  emits Withdrawn }
task RepairWork of Repair in Open {
  assignee <- mechanic
  deputy <- lead after 2 d
  outcome Done by FinishRepair emits Fixed
  outcome Unfixable { reason: Reason } by ScrapBike emits WrittenOff
}
role Desk { can execute RequestRepair, WithdrawRepair  can read Repair }
role Mechanic { can work RepairWork }
test LeadTakesOver {
  given RequestRepair { bike <- "B-5"  mechanic <- "mo"  lead <- "lea" } by desk at 2026-11-02T10:00 -> repair
  then reactions
  later 2 d
  then emits Escalated { assignee <- "lea" }
  given ScrapBike { repair <- repair  reason <- "Frame cracked" } by lea
  then reactions
  then state Scrapped of repair
}
```

Test a task with `then reactions` and `later` ([tests](tests.md)): `given`/`when` run one change, the reactions open,
escalate and follow.

Mistakes `tarol check` names: a case that isn't an aggregate of the context; a step that isn't its state or that no event
enters; an assignee that isn't a required `User` field; an outcome named `Waiting`, `Open` or `Cancelled`, or twice; an
outcome event that doesn't leave the step or needs a field the outcome doesn't ask for; a name the task writes that the
context has already; `can work` on something that isn't a task, or with `where`. A diagnostic of the expansion starts with
`task T:` at the task's line.

Not yet: tasks in parallel (`opens all`, `opens any`), a group inbox (N-44), reminders, working days (N-45), an outcome that
moves the case to one of several states.
