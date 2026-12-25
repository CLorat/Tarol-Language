# Roles and rules

## Roles

```text
role Rider claim "rider" en "Rider" {
  can execute StartRental
  can execute ReturnBike, ReportDamage where rider == currentUser raises NotYourRental
  can read Rental where rider == currentUser
  can read RentalDetails
}
```

- A role becomes `roles.Role("rider").May<StartRental>()…` in `<Context>Security.Map`. The claim defaults to the name in kebab case.
- **The host calls `services.Add<Context>Rules()`** when any grant has a `where`: the condition's rule makes that grant, not
  the map. Without the call those commands and reads are 403 for everyone; in Development a host with an entry nobody else may
  use doesn't start ("no role and no row rule grants it").
- `can read A` grants the aggregate's views and lists. `can read <View or List>` grants one. A `restricted` view needs
  it; beside `can read A where …` it opens the view for those rows only (a generated `ViewHandler`, registered by the same call).
- `where` is a row rule. It denies with its error (`Auth.Forbidden` without one) unless a role grants without a condition, or a
  role's condition holds. It reads the aggregate's fields and `currentUser`, never the input or the clock.
- A role grants its own context's declarations. For another context's, write a role with the same claim there.
- `tarol check` refuses a command with an HTTP entry that no role may run (grant it, or make it `internal`), and a read no role
  may read.
- The model's tests run without a principal: access isn't tested there yet.

## Rules

- `rule isLong(d: Duration) -> Bool = d > 8 h { example (9 h) -> true }` → `public static bool IsLong(TimeSpan d)` in `<Context>Rules`.
- `rule price(d: Duration) -> Decimal implemented in code { example (31 min) -> 1 }` → a `static partial` hole; the build fails
  (CS8795) until you write it in a file of your own.
- Every `example` becomes a test. Guards, mappings and invariants call rules like functions.

```tarol
context Rentals
rule isLong(d: Duration) -> Bool = d > 8 h { example (9 h) -> true  example (1 h) -> false }
aggregate Rental {
  rider: User
  startedAt: DateTime
  states Active initial, Returned
  event Started { rider: User  startedAt: DateTime  -> Active }
  event Returned { -> Returned }
  error NotYours forbidden en "Not your rental."
  error TooLong conflict en "Too long."
}
command StartRental creates Rental { emits Started { rider <- currentUser  startedAt <- now } }
command ReturnBike on Rental {
  transitions Active -> Returned
  guard notTooLong: not isLong(now - startedAt) raises TooLong
  emits Returned
}
role Rider claim "rider" en "Rider" {
  can execute StartRental
  can execute ReturnBike where rider == currentUser raises NotYours
  can read Rental where rider == currentUser
}
role Desk { can execute ReturnBike  can read Rental }
```
