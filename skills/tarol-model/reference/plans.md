# Plans and places

`PlanSheets` is a plan: a few sheets, each a name and a picture. `PlaceOnPlan` is a spot on a sheet of something's plan (`Tarol.Plans`).

```tarol
context Site
aggregate Room {
  name: String
  plan: PlanSheets? (max 12)
  event Added { name: String }
  event Drawn { plan: PlanSheets }
}
aggregate Camera {
  name: String
  room: Room
  place: PlaceOnPlan? (on room)
  event Hung { name: String  room: Room }
  event Placed { place: PlaceOnPlan? }
}
command AddRoom creates Room { name: String  emits Added from input }
command DrawRoom on Room { plan: PlanSheets  skip when input.plan == plan  emits Drawn from input }
command HangCamera creates Camera { name: String  room: Room  reads Room at input.room  emits Hung from input }
command PlaceCamera on Camera { place: PlaceOnPlan  skip when input.place == place  emits Placed from input }
command TakeCameraOff on Camera { skip when place == null  emits Placed { place <- null } }
view RoomDetails of Room { shows name, plan  related Cameras on plan by room  title name }
list Cameras of Camera { columns name sort default, room, place  filter room }
role Fitter { can execute AddRoom, DrawRoom, HangCamera, PlaceCamera, TakeCameraOff  can read Room, Camera }
```

## Rules

- Say once, at the stored field, what it allows: `(max 12)` sheets (else 50); `(on room, room.building)`, references as a page
  offers them; `(rules in code)`, alone.
- `(on this with model.drawings)`: on the record itself, on its model's sheets. `with` also names one of two plans.
- The input is required, taking off is a command of its own. Only what makes an entity may leave it out.
- Name the input as the field. One place a command, not on a creation, no `reads` beside it.
- An entity: `entity Dent in dents { place: PlaceOnPlan? (on this with model.drawings) … }`, `emits Dent.Placed at input.dent { … }`,
  `skip when input.place == dent.place`; in the view `dents on plan`, `on dents: MendDent { dent <- row.id }`.
- `related X on plan by c` (the word is `plan`) needs a column in X for each thing a place may be on (`room`, `room.building`).
- In an expression compare it with another or `null`.
- Personal data: `place: PlaceOnPlan? (on room) pii`, `pii` last. Its event says `pii` too, the input doesn't. No list or plan shows it.
- Who may place something learns which sheets and things exist: only who reads the plan should.
- **In a record** (fields defined at run time) write `drawing: PlanSheets? (rules in code)`, `spot: PlaceOnPlan? (rules in code)`. Nothing
  checks it: a command that stores it is `implemented in code` (`PlanCheck.Check`, `PlaceCheck.Check`, a partial `IReads<…>` for the
  files), and no `orStart`'s `Started` requires it. `KeepFiles`, scope and endpoints by hand too.
- The project references `Tarol.Plans`, the web app `@clorat/tarol-components`.
- The host calls `services.Add<Context>Files()` and `.AddScopedFiles()` (else 500). By hand: the endpoints that take and give a
  picture, over `<Context>Files.PlanScopeOf(id)`, and `plans` of `ScreenApp`, calling them.

| Model | Generated |
|---|---|
| a command with a place | its things loaded from the state; 400 at the input: `Place.NotHere`, `Place.SheetGone`, `Place.OffSheet` |
| a command with a plan | 400 `Plan.PictureUnknown`, `Plan.Proportions` |
| what is stored | asked nothing: a place may outlive its sheet |
| a list with `place` | filters `placeOf`, `placeSheet` |
| UI manifest | `plans`, `places`, `entries`, `related[].plan`: the default pages place things |

## Mistakes

| Model | `tarol check` says |
|---|---|
| `place: PlaceOnPlan?` alone | say on whose plan it may be |
| `plan: PlanSheets` stored | a record is there before it has a plan; write PlanSheets? |
| `on room` at an event or input | said once, where it is stored |
| a record's without a rule | say that the application's code does |
| an optional input | a request without it would take the … off |
| `related X on plan` without a column | needs the column … |
| sorted, `title`, `unique`, `searchable` | can't be …; filter by placeOf or placeSheet |
