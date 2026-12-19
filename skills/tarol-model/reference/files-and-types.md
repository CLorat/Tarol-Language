# Files, values and types

- A file starts with `context <Name>`. One file of a context may carry its block:
  `context Rentals { tenancy perTenant  namespace "Rentals"  routePrefix "/api"  partial  term Rider "…"  setting maxRides: Int = 3 }`.
  `tenancy` is `perTenant` (default) or `global`. `///` is documentation and becomes `<summary>`. `//` is a comment.
- Keywords may be names where the position tells them apart (`version: Int`). The exceptions are the path roots `input`,
  `event`, `now`, `currentUser` and `today`.
- A type the generator writes may not be named `System`, `Tarol` or the namespace's first part.
- A name is visible as itself in its context and as `<Context>.<Name>`. One declared inside an aggregate is also visible as
  `<Aggregate>.<Name>`. When two aggregates declare the same name, write the qualified name outside them.

## Values, enums, records

| Model | C# |
|---|---|
| `value Code: String (length 1..20) en "Code" de "Code"` | `readonly partial record struct Code([Length(1, 20)] string Value)` + `Create` |
| constraints `length 1..20`, `length <= 20`, `range 1..5`, `min 0`, `max 100`, `scale 2`, `count 1..50`, `pattern "…"`, `email`, `notEmpty` | Tarol.Validations attributes, sent to the browser as `x-tarol-rules` |
| `scan "ean_13", "qr_code"` (formats optional) on a String value or command input | a form field typed or scanned |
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

## Seed

`seed` in the context block generates `<Context>Seed` and `<Context>.seed.schema.json` (D-62). The file is a list of steps,
each one command with its input as the API takes it, run as `System("Seed")`:
`{ "steps": [{ "PlaceOrder": { "lines": [{ "sku": "A-1", "quantity": 2 }], "size": "Small" }, "as": "first" }] }`.

- A reference (and a change's target) is the name of an item an earlier step made: its title (the input its creation sets the
  search title, view title or one-column unique key from) or its step's `"as"`. A title two items share names neither: use `"as"`.
- Absent optional: none; absent list: empty. Enums by name, dates `2026-11-02`, durations `1.00:00:00`.
- The first failing step stops it: `seed step 2 (PlaceOrder): size is missing`. `RunIfEmpty` runs into an empty store only, also before the host starts on a new PostgreSQL database. The class lists the commands for Tarol-Net's `SeedRunner`.

```tarol
context Shop { seed }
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
