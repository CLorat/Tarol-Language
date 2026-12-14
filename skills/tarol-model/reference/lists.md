# Views and lists

## Views

`view RentalDetails of Rental { shows all }` (or `shows bike, state, derivedX`) → `IView<Rental, RentalDetails>`, route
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

A copy reads the one list of the referenced aggregate with that column; `system.name from Systems` names a list,
`system.name as owner` renames it. It copies stored scalar columns, never a list, a derived column or `pii`.
It may copy a copy (`source.systemName`). It is empty until the referenced row exists.

Row rules don't run on lists: when a role may read A only `where` a condition holds, every list of A is restricted, and a role
gets it only without a condition or with exactly "my rows" (`rider == currentUser` with `forCaller rider`).

When several lists show an aggregate a command references, mark the one a form's picker searches with
`picker` (`list Systems of SoftwareSystem { columns name, … picker }`); it names a row by the view's `title` if a column, else its first text column.

A rollup reads the rows of another list of the context that refer to the row, kept in step (D-50, D-59):
`count Rides by station where state == Active as activeRides sort` (`Int`), `collect Rides.tags by
station as tags` or `Rides.id` (distinct values), `max Rides.level by station as top` or `min …` (highest or lowest enum by
declaration, number, date or text; absent when none: filter, never sort). `by` is that list's column
holding this aggregate's id (or ids); a collect gathers texts, whole numbers or references, never a sort;
`where` reads that list's columns (copies too) and becomes a Bool column of its row, so both lists need `version n`.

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
list Stations of Station { columns name sort default, state, count MyRides by station where state == Active as activeRides }
list MyRides of Ride version 2 {
  columns station, station.name sort default, tags, state
  forCaller rider
  filter state, tags, stationName
}
role Rider { can execute OpenStation, RenameStation, StartRide  can read Station  can read Ride where rider == currentUser }
```
