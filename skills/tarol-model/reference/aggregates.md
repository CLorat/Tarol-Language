# Aggregates, events, errors

- Fields become properties of `partial class A : AggregateRoot<A>`. `field: T = value` is its start, in
  a list's row too. A required record starts with its members'; a value object without one is null.
- `aggregate A perTenant`: one per tenant; its commands and views take no id.
- `states S initial, T` becomes `AState` with `[Lifecycle]`; its edges are the commands' `transitions`.
  `T entry`: a start too. `states en "Status" S initial, …` labels the state field.
- `retention 3650 d`: deleted that long after its last event.
- `unique name ignoring case raises E released in Gone` (or `unique (a, b) …`): a taken key is 409 `E` at the commit.
  Its fields: required, single, not `pii`.
- `frozen in Retired raises E`: commands refuse those states first (409 `E`). One that may run there says
  `command X on A unfreezes` (needed to leave the state, and on `implemented in code`).
- `invariant name: condition raises E`: checked at each commit.
- `key a, b` derives the stream id from them (`IdOf`); commands find it with `on A key (input.a, input.b)`.
- `entity Damage in damages { kind: Kind  event Reported creates { … }  event Removed deletes { } }`: an entity set.
  `emits Damage.Removed at input.damage`: on that one.

## Events

Fields set the state's of the same name; `-> S` moves the state. Give each the type and `pii` of its state field.

- `apply field <- expr` sets a field of another name (reads `event.x` and the state before).
- Record lists: `add history { at <- event.at }`, `add history for each t in event.list { at <- t }`,
  `update history where n => not n.seen { seen <- true }` (a bare `seen` reads the element), `remove history where n => n.seen`.
  Inside `update`, `add inner { … }` appends to the match's list.
- Find a list's items by one member (`… where s => s.key == event.key`), in events that set no state field: the log keeps
  items apart (`[AuditItem]`). In a used app raise `AddAudit`'s `a.Version`.
- `event E version 2 { … upcast from 1 { fee <- 0  level <- High  tags <- []  a <- event.old  rename when to at } }`: a stored event changes only
  so (`event.old`: as stored; `pii` only to `pii`). Version 3 adds `upcast from 2 { … }`, keeping this one. After each new one
  the host runs `RebuildStates<A>()` before it takes requests.
- `upcast from Old 1 { … }` in E: reads `Old`, gone from the model, as E's version 1.
- `upcast from 1 implemented in code`: your `Upcast(JsonObject)`.
- `tarol.lock.json` refuses other changes since `tarol release`.

## Errors

`error E conflict en "…" de "…" [code "A.E"]`: the code is `<Aggregate or Context>.<Name>` → `AErrors.E`.

| Kind | HTTP |
|---|---|
| `conflict` | 409 |
| `forbidden` | 403 |
| `notFound` | 404 |
| `unprocessable` | 422 |
| `invalid` | 400, raised `at field` |
| `confirm` | 409 until the caller confirms (`Tarol-Confirm`) |

## Hand-written roots

- `extern aggregate X { key (child: Guid, day: Date)  behaviour Unlock(confirmed: Bool) }`: commands call it with `does`.
- `partial aggregate X { extern f: T  own: U  event … }`: the model owns `own` and its events. Same-name event fields apply
  only to owned fields; set an `extern` one with `apply`. No `unique` or `frozen` on either.

```tarol
context Rentals
aggregate Bike {
  code: String
  notes: List<Note>
  states Active initial, Retired
  unique code ignoring case raises CodeTaken released in Retired
  frozen in Retired raises BikeRetired
  event Added { code: String  -> Active }
  event Noted { text: String  add notes { text <- event.text  seen <- false } }
  event Seen { update notes where n => not n.seen { seen <- true } }
  event Retired { -> Retired }
  error CodeTaken conflict en "Taken."
  error BikeRetired conflict
}
record Note { text: String  seen: Bool }
command AddBike creates Bike { code: String  emits Added from input }
command NoteBike on Bike { text: String  emits Noted from input }
command RetireBike on Bike { transitions Active -> Retired  emits Retired }
role Mechanic { can execute AddBike, NoteBike, RetireBike  can read Bike }
```
