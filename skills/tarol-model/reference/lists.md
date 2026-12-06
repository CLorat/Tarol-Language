# Views and lists

## Views

`view RentalDetails of Rental { shows all }` (or `shows rider, bike, state`) → `IView<Rental, RentalDetails>`, route
`GET /<aggregates>/{<aggregate>}`. An entity becomes a nested item; an absent value is `Option<T>`; showing personal data makes it
`Sensitive`. `restricted` needs an explicit `can read <View>`.

## Lists

`list L of A { … }` → a projection row `LRow` (one `When` per event that sets a column), a `Sort` enum and an `IQuery` with
`[Endpoint("GET /<list-kebab>")]` (override with `route GET "…"`).

- `columns a, b sort [descending] [default], state`: a column takes the same-name event field, `state` the event's `-> S`.
- `filter a, b`: query filters. On a list column it is a set filter (`?tags=a&tags=b`).
- `forCaller rider`: only the caller's rows (`[FromClaim("sub")]`).
- `version n`: raise it whenever the columns change; the projection rebuilds. The lock refuses a change without it.
- A sort column is required and not `pii`. A value object column is its base value; a reference is its `Guid`.

| Column | Row | Filter |
|---|---|---|
| a list of values, enums or references | an array column (`string[]`, `Kind[]`, `Guid[]`) | set filter |
| a list of records, decimals, dates | the row's JSON only | none |
| `derived texts: List<String> = map(history, n => n.text)` | computed column; its value is in the lock | as its type |
| `system.name` with `system` a column | `systemName`, copied from the system's list row and kept in step (D-34) | yes, and sort |

A copy reads the one list of the referenced aggregate with that column. `system.name from Systems` names a list, and
`system.name as owner` renames the copy. It copies stored scalar columns only, never a list, a derived column or `pii`.
It may copy a copy (`source.systemName`). It is empty until the referenced row exists.

Row rules don't run on lists: when a role may read A only `where` a condition holds, every list of A is restricted, and a role
gets it only without a condition or with exactly "my rows" (`rider == currentUser` with `forCaller rider`).

When an aggregate has several lists and a command takes a reference to it, mark the one a form's picker searches with
`picker` (`list Systems of SoftwareSystem { columns name, … picker }`); the picker names a row by its first text column.

A list never joins in the UI, and never counts or collects rows that reference this row: see `cannot-say.md`.

```tarol
context Rentals
aggregate Station { name: String  states Open initial  event Opened { name: String  -> Open }  event Renamed { name: String } }
aggregate Ride {
  rider: User
  station: Station
  tags: List<String>
  states Active initial, Done
  event Started { rider: User  station: Station  tags: List<String>  -> Active }
  event Ended { -> Done }
}
command OpenStation creates Station { name: String  emits Opened from input }
command RenameStation on Station { name: String  emits Renamed from input }
command StartRide creates Ride { station: Station  tags: List<String>  reads Station at input.station  emits Started from input { rider <- currentUser } }
view RideDetails of Ride { shows all }
list Stations of Station { columns name sort default, state }
list MyRides of Ride version 2 {
  columns station, station.name sort default, tags, state
  forCaller rider
  filter state, tags, stationName
}
role Rider { can execute OpenStation, RenameStation, StartRide  can read Station  can read Ride where rider == currentUser }
```
