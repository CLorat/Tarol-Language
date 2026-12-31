# Views and lists

## Views

`view RentalDetails of Rental { shows all }` (or `shows bike, state, derivedX`) → `IView<Rental, RentalDetails>`, route
`GET /<aggregates>/{<aggregate>}`. An entity becomes a nested item; an absent value is `Option<T>`; showing personal data makes it
`Sensitive`. `restricted` needs an explicit `can read <View>`.

## Lists

`list L of A { … }` → a projection row `LRow`, a `Sort` enum and an `IQuery` with
`[Endpoint("GET /<list-kebab>")]` (override with `route GET "…"`).

- `columns a, b sort [descending] [default], state`: a column takes the same-name event field, `state` the event's `-> S`.
- `filter a, b`: query filters; on a list column a set filter (`?tags=a&tags=b`). Not `sort`, `limit`, `after`, `offset`, `count`, `facets`.
- `forCaller rider`: only the caller's rows (`[FromClaim("sub")]`; a `List<User>`: rows listing the caller).
- `version n`: raise it when the columns change; the lock insists.
- `columns name, level hidden`: in the row and the answer, not shown by default. **No protection**: readers get the value. Not on a sort, a copy or the picker's label.
- A sort column is required, not `pii`. A value object column is its base value, a reference its `Guid`.

| Column | Row | Filter |
|---|---|---|
| a list of values, enums or references | an array column (`string[]`, `Kind[]`, `Guid[]`) | set filter |
| a list of records, decimals, dates | the row's JSON only | none |
| `derived texts: List<String> = map(history, n => n.text)` | computed column; its value is in the lock | as its type |
| `system.name` with `system` a column | `systemName`, copied from the system's list row | yes, and sort |

A copy reads the one list of the referenced aggregate with that column (`from Systems` names one, else the `picker`; `as owner` renames it):
stored scalars, not a list, derived or `pii`, or a copy (`source.systemName`); empty until the referenced row exists.

Row rules don't run on lists: a role reading A only `where` a condition holds is refused A's lists, unless the
condition is exactly "my rows" (`rider == currentUser`; `any(fs, u => u == currentUser)`).

Of several lists, `picker` marks the one a form's reference picker searches (by `title`, else the first text).

A rollup reads the rows of another list that refer to the row:
`count Rides by station where state == Active as activeRides sort` (`Int`), `collect Rides.tags by station as tags`
(distinct; never a sort), `max Rides.level by station as top` or `min …` (absent when none:
filter, never sort). `by`: that list's column holding this aggregate's id(s);
`where` reads that list's columns (copies too) and becomes a Bool column of its row, so both lists need `version n`.
`max … within parent [where …]`: also the rows below, through this list's own reference `parent`.
`by spaceType on type [and sites on site]`: matched to this row's references, not its id; `by id on process`: the row
`process` names; `by`/`.member` may be the other list's rollup, not in a loop (D-64).

```tarol
context Rentals
aggregate Station { name: String  states Open initial  event Opened { name: String  -> Open }  event Renamed { name: String } }
aggregate Ride {
  rider: User
  station: Station
  tags: List<String>
  states Active initial
  event Started { rider: User  station: Station  tags: List<String>  -> Active }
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
