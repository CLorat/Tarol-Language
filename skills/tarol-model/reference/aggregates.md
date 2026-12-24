# Aggregates, events, errors

- Fields become `{ get; private set; }` on `partial class A : AggregateRoot<A>`. `field: T = value` gives a starting value.
- `aggregate A perTenant`: one per tenant; its commands and views take no id.
- `states S initial, T` becomes `AState` with `[Lifecycle]`; its edges are the commands' `transitions`.
  `T entry`: a creation may also start in T (`[Entry]`). `states en "Status" S initial, …` labels the
  state field (`field.A.state`; default "State"/"Status").
- `retention 3650 d`: deleted that long after the last event.
- `unique name ignoring case raises E released in Gone` (or `unique (a, b) …`): the commit claims the key; a taken key is 409 `E`.
  Its fields are required, single, not `pii`. `E` is a conflict of this aggregate.
- `frozen in Retired raises E`: every command refuses those states first (409 `E`), before `skip when`, `transitions` and guards.
  One that may run there says `command X on A unfreezes` (required to leave the state, and on `implemented in code`).
- `invariant name: condition raises E`: checked before each commit.
- `key a, b` derives the stream id from them (`IdOf`, `Begin`); commands find it with `on A key (input.a, input.b)`.
- `entity Damage in damages { kind: Kind  event Reported creates { … }  event Removed deletes { } }`: an entity set in the root.

## Events

An event's fields set the state fields of the same name; `-> S` moves the state. Give each the type and `pii` of its state field.

- `apply field <- expr` sets a field of another name (reads `event.x` and the state before).
- Record lists: `add history { at <- event.at }`, `add history for each t in event.list { at <- t }`,
  `update history where n => not n.seen { seen <- true }` (a bare `seen` reads the element), `remove history where n => n.seen`.
  Inside `update`, `add inner { … }` appends to the matched record's list.
- `event Started en "Rented" de "Ausgeliehen" { … }`: the event's texts in the change history (`event.Rental.Started`).
- `event E version 2 { … upcast from 1 { fee <- 0  tags <- []  rename when to at } }`: a stored event changes
  only like this. Version 3 adds `upcast from 2 { … }` and keeps this one.
  `tarol.lock.json` refuses a removed event or a field changed at its version since the last `tarol release`.

## Errors

`error E conflict en "…" de "…" [code "A.E"]`: the code is `<Aggregate or Context>.<Name>` → `AErrors.E`.

| Kind | Result | HTTP |
|---|---|---|
| `conflict` | `Error.Conflict` | 409 |
| `forbidden` | `Error.Forbidden` | 403 |
| `notFound` | `Error.NotFound` | 404 |
| `unprocessable` | `Error.UnprocessableEntity` | 422 |
| `invalid` | a field error, raised `at field` | 400 |
| `confirm` | passes once the caller confirms (`Tarol-Confirm`) | 409 |

## Hand-written roots

- `extern aggregate X { key (child: Guid, day: Date)  behaviour Unlock(confirmed: Bool) }`: commands call it with `does`.
- `partial aggregate X { extern f: T  own: U  event … }`: the model owns `own` and its events. Same-name event fields apply
  only to owned fields; set an `extern` one with `apply`. No `unique` or `frozen` on either.

```tarol
context Rentals
aggregate Bike {
  code: String
  retention 3650 d
  notes: List<Note>
  states Active initial, Retired
  unique code ignoring case raises CodeTaken released in Retired
  frozen in Retired raises BikeRetired
  invariant named: code != "" raises NoCode
  event Added { code: String  -> Active }
  event Noted { text: String  add notes { text <- event.text  seen <- false } }
  event Seen { update notes where n => not n.seen { seen <- true } }
  event Retired { -> Retired }
  error CodeTaken conflict en "Taken."
  error BikeRetired conflict en "Retired."
  error NoCode conflict en "No code."
}
record Note { text: String  seen: Bool }
command AddBike creates Bike { code: String  emits Added from input }
command NoteBike on Bike { text: String  emits Noted from input }
command RetireBike on Bike { transitions Active -> Retired  emits Retired }
role Mechanic { can execute AddBike, NoteBike, RetireBike  can read Bike }
```
