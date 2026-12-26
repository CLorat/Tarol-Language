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
- Test it: `person rita: Rider`, and a step `by rita` ([tests](tests.md)).

## A fresh sign-in

`signIn within 5 min` in a command (a release, a payout): whoever runs it signed in at most that long ago, else the form offers to sign in
again (401 `Auth.SignInAgain`). `signIn within 5 min with secondFactor` also wants a second factor (`Auth.SecondFactor`): the ones the host
accepts (`mfa`, `otp`). `with hwk, mfa` names them for this command (`hwk`: a security key or passkey; `email`: a code
Tarol sends, the weakest; the host sets up mail). It grants nothing; write the
role too. Not on `internal`. It becomes `roles.FreshSignIn<C>(…)`. The identity provider must put `auth_time` and `amr` into the access token.
A test's `by rita` isn't asked for it.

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
