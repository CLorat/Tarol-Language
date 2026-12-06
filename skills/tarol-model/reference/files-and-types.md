# Files, values and types

- A file starts with `context <Name>`. One file of a context may carry its block:
  `context Rentals { tenancy perTenant  namespace "Rentals"  routePrefix "/api"  partial  term Rider "…"  setting maxRides: Int = 3 }`.
  `tenancy` is `perTenant` (default) or `global`. `///` is documentation and becomes `<summary>`. `//` is a comment.
- Keywords may be names where the position tells them apart (`version: Int`). The exceptions are the path roots `input`,
  `event`, `now`, `currentUser` and `today`.
- A type the generator writes may not be named `System`, `Tarol` or the namespace's first part (it would hide them).
- A name is visible as itself in its context and as `<Context>.<Name>`. One declared inside an aggregate is also visible as
  `<Aggregate>.<Name>`. When two aggregates declare the same name, write the qualified name outside them.

## Values, enums, records

| Model | C# |
|---|---|
| `value Code: String (length 1..20) en "Code" de "Code"` | `readonly partial record struct Code([Length(1, 20)] string Value)` + `Create` |
| constraints `length 1..20`, `length <= 20`, `range 1..5`, `min 0`, `max 100`, `scale 2`, `count 1..50`, `pattern "…"`, `email`, `notEmpty` | Tarol.Validations attributes, sent to the browser as `x-tarol-rules` |
| `enum Kind: Flat en "Flat tyre", Brakes` | a C# enum written by name; texts are labels |
| `record Location { station: String  dock: Int  check dock >= 1 raises DockUnknown at dock }` | `sealed partial record Location(…) : IValidatable` |

Labels take `en`, `de`, `fr`, `it`, `es` and `nl`.

## Types

`String`, `Text`, `Int`, `Long`, `Decimal`, `Bool`, `Date`, `DateTime`, `Time`, `Duration`, `Guid`, `User` (the actor's subject),
a value, an enum, a record, an aggregate (its id, `Id<A>`), `List<T>`, and `T?` (`Option<T>`; in a row, `T?`).
`T? pii` is personal data (`[PersonalData]`); it must be optional. `pii of child` seals it with the key of the subject that `child` names.

## Beside hand-written C#

- `extern enum Mode: None, Digital`, `extern record Capture`, `extern value Reason: Text (length 1..500)`,
  `extern constant rules: CorrectionRules "CorrectionRules.Default"` name types the project has. `uses "Ns"` (context block) imports a namespace.
- `tarol import <src> Type… -c Context -o file [-p Aggregate]` writes these declarations from C# source. It reads syntax only.
- `partial` in the context block: the project is hand-written and the model owns only what it declares.

```tarol
context Shop
value Sku: String (length 1..20) en "SKU"
value Euro: Decimal (min 0, scale 2)
enum Size: Small en "Small" de "Klein", Large
record Line { sku: Sku  quantity: Int  check quantity >= 1 raises NoQuantity at quantity }
aggregate Order {
  lines: List<Line>
  size: Size
  states Open initial
  event Placed { lines: List<Line>  size: Size  -> Open }
  error NoQuantity invalid en "Order at least one."
}
command PlaceOrder creates Order { lines: List<Line>  size: Size  emits Placed from input }
role Buyer { can execute PlaceOrder  can read Order }
```
