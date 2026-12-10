# Commands

- `command C creates A { … }` → `ICreation<A>` and a static factory. In a creating command read `input.x`, not state.
- `command C on A { … }` → `IChange<A>` and a behaviour method; the aggregate's id is the first input.
- `on A orStart`: the tenant's `perTenant` A, started first. `on A key (input.a, input.b) [orStart]` finds it by key; orStart fills `Started` from same-name inputs.
- After the aggregate: `internal` (no HTTP entry), `unfreezes` (runs when frozen).
- Fields are the input's members (`IValidatable`). `label en "…"` is the UI text.
- `route POST "/rentals/{rental}/return"` (or `GET`, `PUT`, `PATCH`, `DELETE`) overrides `POST /<aggregates>[/{id}/<command-kebab>]`.

## The behaviour, in this order

1. A frozen state is refused (`frozen in … raises …`), unless the command `unfreezes`.
2. `skip when <condition>`: success without an event.
3. `transitions A, B -> C` checks the from-state (`State.NotAllowed` otherwise).
4. `guard name: condition raises E [at field]`, in order. `at field` makes an `invalid` error a field error.
5. `emits E [when c] { f <- expr }`, in order; `when`: only if c holds after the events before it. Map every required event field.
   `emits E from input { … }` fills unmapped fields from same-name inputs; braces may be dropped.

## Reading and hand-written parts

| Member | Means |
|---|---|
| `reads X at input.x` | `[Read] Id<X>`: X must exist (`X.NotFound`); guards and mappings read `X.field`, `X.state` |
| `reads X at input.x optional` | X may be missing; no field reads |
| `reads X at input.x` with `x: X?` | `[Read] Option<Id<X>>`: none reads nothing, an id must exist; fields can't be read |
| `loads role: EntryRole by "EntryRoles.Of"` | a value from a hand-written loader, passed to the behaviour |
| `guard g: not any(L where c == this [and …]) raises E` | counts L's rows whose `c` is this one, then decides (D-56). One per command; not with `creates`, `orStart`, `loads`. Tarol-Net > preview.21 |
| `does Unlock(input.confirmed, currentUser, now)` | calls an `extern`/`partial` aggregate's behaviour |
| `implements IAttendanceChange` | an interface on the change |
| `command C on A implemented in code` | `public partial Result C(…)`, in your `*.Code.cs` |
| `guard g implemented in code raises E` | `private partial bool G(…)` |
| `reactsTo A.E [after dueField] { input <- event.x }` | a reaction to an event; no HTTP entry |
| `reactsTo Ctx.A.E { a <- event.a }` | another context's published `E`; `a <- …` picks the target; the contexts share a project |
| `reactsTo A.E for each x in event.l [where c] [times n] [numbered i] { f <- x.f }` | a fan-out: one change per element (`times`: repeated), `i` counts from 1; no `after` |
| `reactsTo A.E for each x in L where c == event.v [and …] { a <- x.id }` | per row of list `L` (`Ctx.L`) holding the values; `x.id`, `x.c`; no creation |
| `schedule "0 2 * * *" zone "Europe/Berlin" [perTenant]` | a job; no HTTP entry |

Uniqueness is `unique`, never a guard over a list. A state no command may change is `frozen`, not a guard per command.

```tarol
context Rentals
aggregate Station { name: String  states Open initial  event Opened { name: String  -> Open } }
aggregate Ride {
  station: Station
  name: String
  states Active initial, Done
  event Started { station: Station  name: String  -> Active }
  event Renamed { name: String }
  event Ended { -> Done }
  error StationClosed conflict en "Closed."
  error TooLong invalid en "Too long."
}
command OpenStation creates Station { name: String  emits Opened from input }
command StartRide creates Ride {
  station: Station
  name: String
  reads Station at input.station
  guard open: Station.state == Open raises StationClosed
  emits Started from input
}
command RenameRide on Ride {
  name: String
  skip when name == input.name
  guard named: input.name != "" raises TooLong at name
  emits Renamed from input
}
command EndRide on Ride internal { transitions Active -> Done  emits Ended }
role Rider { can execute OpenStation, StartRide, RenameRide  can read Ride, Station }
```
