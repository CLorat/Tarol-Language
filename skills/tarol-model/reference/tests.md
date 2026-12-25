# Tests

A `test` becomes an xUnit test in `<Context>.Tests/<Context>.Model.Tests.cs`: Tarol-Net's real change pipeline on an in-memory
store, with the generated JSON.

| Line | Means |
|---|---|
| `given C { f <- v } by rita at 2026-01-01T10:00 -> binding` | a step that must succeed; `-> binding` names what it created |
| `when C on binding by rita at …` | the step the `then` lines check; `on` defaults to the latest aggregate of that type |
| `then ok` | it succeeded |
| `then error E`, `then error A.E`, `then error "RentalState.NotAllowed"` | it answered that error or code |
| `from OtherTest` (first line) | starts where that test of the context ended, with its names |
| `then emits E { f <- v }` | exactly one such event, of the aggregate the step acts on |
| `then emits nothing` | it succeeded without an event (a skip) |
| `then state S [of binding]` | the aggregate's state |
| `then finding code [on binding] at 2026-01-09T10:00`, `then no finding code …` | the finding, read at that time ([findings](findings.md)) |
| `then list L row binding { col <- v }`, `then list L row where col == v { … }` | the list's row holds these values |
| `then list L [where col >= v and …] count n` | the list's filters (`==`, `>=`, `<=`, `>`, `<`) find n rows |
| `then reactions`, `later 3 d` | run the due reactions (the clock moved first); then `then emits` reads what they emitted, of any aggregate; `then emits E -> x` names what one created |
| `then waits C`, `then runs C` | the reaction `C` is due, not run; it runs alone, the others wait |
| `when upcast A.E from 1 { f <- "x" }` + `then reads { f <- v }` | a test of its own: a payload as version 1 stored it, read through all the upcasters after it |

Inputs are literals, enum members, bindings, or lists of them (`roles <- [Maker, Support]`, `tags <- []`). Times are UTC.
`tarol check` refuses a value of another type or that is no input (the aggregate changed is `on binding`), a missing required
input, a name given twice, and `then state` or `then finding` when the test bound no such aggregate (a keyed step binds only
with `-> name`). A stored payload holds literals only: an enum member as its string. A row's absent value is `null`. An error's name that two aggregates have: `then error Rental.Retired`. A reaction that fails fails the test; such a test can't ask a
list yet (N-46). Sorting isn't said in a test.

**People.** `person rita: Rider` (or several roles) beside the roles; `by rita` then runs with what they grant, as in the host:
`then error "Auth.Forbidden"`, or the grant's `raises`. Then `by` names a person or `system` (unchecked).

```tarol
context Rentals
enum Level: Low, High
aggregate Rental {
  rider: User
  level: Level
  states Active initial, Returned
  frozen in Returned raises AlreadyReturned
  event Started version 2 { rider: User  level: Level  upcast from 1 { level <- "Low" }  -> Active }
  event Returned { -> Returned }
  error AlreadyReturned conflict en "Already returned."
}
list Rides of Rental { columns rider, level, state  filter level, state }
command StartRental creates Rental { level: Level  emits Started { rider <- currentUser  level <- input.level } }
command ReturnBike on Rental { transitions Active -> Returned  emits Returned }
role Rider { can execute StartRental  can execute ReturnBike where rider == currentUser  can read Rental }
person rita: Rider
person rolf: Rider
test ReturnOnce {
  given StartRental { level <- High } by rita at 2026-11-02T10:00 -> ride
  given ReturnBike on ride by rita
  when ReturnBike on ride by rita
  then error AlreadyReturned
}
test Start {
  given StartRental { level <- Low } by rita -> ride
}
test Return {
  from Start
  when ReturnBike on ride by rolf
  then error "Auth.Forbidden"
  when ReturnBike on ride by rita at 2026-11-02T12:00
  then emits Returned { }
  then state Returned of ride
  then list Rides row ride { level <- Low  state <- Returned }
  then list Rides where state == Returned count 1
}
test StartedBeforeLevels {
  when upcast Rental.Started from 1 { rider <- "rita" }
  then reads { rider <- "rita"  level <- Low }
}
```
