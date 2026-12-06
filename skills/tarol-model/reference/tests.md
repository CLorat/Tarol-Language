# Tests

A `test` becomes an xUnit test in `<Context>.Tests/<Context>.Model.Tests.cs`. It runs Tarol-Net's real change pipeline on an
in-memory store, and the stored state goes through the generated JSON.

| Line | Means |
|---|---|
| `given C { f <- v } by user at 2026-01-01T10:00 -> binding` | a step that must succeed; `-> binding` names what it created |
| `when C on binding by user at …` | the step the `then` lines check; `on` defaults to the latest aggregate of that type |
| `then ok` | it succeeded |
| `then error E`, `then error A.E`, `then error "RentalState.NotAllowed"` | it answered that error or code |
| `then emits E { f <- v }` | exactly one such event, of the aggregate the step acts on |
| `then emits nothing` | it succeeded without an event (a skip) |
| `then state S [of binding]` | the aggregate's state |
| `then finding code [on binding] at 2026-01-09T10:00`, `then no finding code …` | the finding's rows, read at that time ([findings](findings.md)) |

Inputs are literals, enum members, bindings, or lists of them (`roles <- [Maker, Support]`, `tags <- []`). Times are UTC.
When two aggregates declare an error of the same name, write `then error SoftwareSystem.Retired`.
Access isn't checked: the pipeline runs without a principal.

```tarol
context Rentals
aggregate Rental {
  rider: User
  states Active initial, Returned
  frozen in Returned raises AlreadyReturned
  event Started { rider: User  -> Active }
  event Returned { -> Returned }
  error AlreadyReturned conflict en "Already returned."
}
command StartRental creates Rental { emits Started { rider <- currentUser } }
command ReturnBike on Rental { transitions Active -> Returned  emits Returned }
role Rider { can execute StartRental, ReturnBike  can read Rental }
test ReturnOnce {
  given StartRental by rita at 2026-11-02T10:00 -> ride
  given ReturnBike on ride by rita
  when ReturnBike on ride by rita
  then error AlreadyReturned
}
test Return {
  given StartRental by rita -> ride
  when ReturnBike on ride by rita at 2026-11-02T12:00
  then emits Returned { }
  then state Returned of ride
}
```
