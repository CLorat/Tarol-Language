# Expressions

Used in guards, `skip when`, invariants, `where`, rule formulas, mappings, `apply` and `derived`.

- Operators: `or`, `and`, `not`, `== != < <= > >=`, `+ -`, `* /`, `state in (A, B)`.
- `if c then a else b`; `min(a, b)`, `max(a, b)`; `days(n)`; `addWorkingDays(t, n[, OfficeCalendar])` (Mon–Fri or [a calendar](calendars.md), same time of day); rules by name (`price(d)`). `+` joins text with text or a number.
- Lists: `any(l, x => …)`, `any(l)` (has an element), `all(l, x => …)`, `count(l[, x => …])`, `sum(l, x => x.n)` (numbers or durations), `map(l, x => x.f)`,
  `filter(l, x => …)` (the elements that hold, in order).
- `isRole(input.key)`: the text, or value over one, is the claim of a role of the model, in any context (`key.Value is "admin" or …`); keeps names
  a tenant gives away apart from the model's roles. In guards, `skip when`, `let`, `emits`, row rules; refused where the answer is stored (`derived`,
  `apply`, rules, rollups, findings), on an optional and on `currentUser`.
- `mark(text)`: a `String` that changes with a [formatted text](formatted-text.md), for a guard against saving over somebody else's.
- Literals: `30`, `2.5`, `"text"`, `true`, `false`, `null`, durations `100 ms`, `5 s`, `30 min`, `2 h`, `1 d`, dates `2026-11-02`,
  date-times `2026-11-02T10:00` (UTC).

| Name | Means |
|---|---|
| `field`, `state`, `Active` | the aggregate's field, its state, a state value |
| `Kind.Flat`, `Flat`, `Fleet.Kind.Flat` | an enum member (of another context) |
| `input.x` | the command's input |
| `event.x`, `event.stream` | the event, its aggregate's id, never a `key` field's (in `apply`, statements, `reactsTo`); never name a lambda `e` there |
| `now`, `today` | the clock, read once |
| `currentUser` | the actor's subject |
| `X.field`, `X.state`, `X.Closed` | an aggregate the command `reads` |
| `a.b.c` | a path into records and `derived` members |

Typing:
- `DateTime - DateTime` is a `Duration`, `DateTime + Duration` is a `DateTime`, and `Int / Int` is a `Decimal`.
- An optional value is compared only with `null` and takes part in no arithmetic. `x != null and …` and `if x != null then x else d`
  read `x` as present after the check (a default for an optional).
- `l == m` on two lists of the same element: equal elements in the same order (`skip when tags == input.tags`).
- A `where` reads no input and no clock.

```tarol
context Shop
record Line { sku: String  quantity: Int }
aggregate Order {
  lines: List<Line>
  placedAt: DateTime
  derived total: Int = sum(lines, l => l.quantity)
  states Open initial, Sent
  event Placed { lines: List<Line>  placedAt: DateTime  -> Open }
  event Sent { -> Sent }
  error Empty conflict en "Empty."
  error TooLate conflict en "Too late."
}
command PlaceOrder creates Order { lines: List<Line>  emits Placed from input { placedAt <- now } }
command SendOrder on Order {
  transitions Open -> Sent
  guard filled: any(lines) raises Empty
  guard counted: all(lines, l => l.quantity > 0) raises Empty
  guard inTime: if count(lines) > 10 then now - placedAt < 2 d else now - placedAt < 1 d raises TooLate
  emits Sent
}
role Clerk { can execute PlaceOrder, SendOrder  can read Order }
```
