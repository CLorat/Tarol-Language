# Plans and places

`PlanSheets` is a plan: a few sheets, each a name and a picture. `PlaceOnPlan` is a spot on a sheet of something's plan (Tarol-Net's
`Tarol.Plans`). Both are stored in the event.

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
view RoomDetails of Room { shows name, plan  related Cameras on plan by room en "Cameras"  title name }
list Cameras of Camera { columns name sort default, room, place  filter room }
role Fitter { can execute AddRoom, DrawRoom, HangCamera, PlaceCamera, TakeCameraOff  can read Room, Camera }
```

## Rules

- Say once, at the stored field, what it allows: `(max 12)` sheets (else 50); `(on room, room.building)`, references in the order a page
  offers them; `(rules in code)`, alone.
- `(on this with model.drawings)`: on the record itself, on another's sheets (a dent of this bike on its model's drawings). `with` also
  names one of two plans.
- The input is required, taking off is a command of its own. Only what makes an entity may leave its place out.
- Name the field's command inputs as the field. One place a command, no `reads` beside it.
- An entity: `entity Dent in dents { place: PlaceOnPlan? (on this with model.drawings) … }`, `emits Dent.Placed at input.dent { … }`,
  `skip when input.place == dent.place`; in the view `dents on plan` and `on dents: MendDent { dent <- row.id }`.
- `related X on plan by c` needs a column in X for everything a place may be on (`room`, `room.building`). `on plan`, whatever the field is
  called.
- In an expression compare it with another one or `null`.
- Personal data: `place: PlaceOnPlan? (on room) pii`, `pii` last. Its event says `pii` too, the input doesn't. No list or plan shows it.
- Who may place something learns which sheets and things exist: let only those who may see the plan.
- The project references `Tarol.Plans`, the web app `@clorat/tarol-components`.
- The host calls `services.Add<Context>Files()` and `.AddScopedFiles()`, or no plan can be saved (500). By hand: the endpoints that take and
  give a picture, with their rights, over `<Context>Files.PlanScopeOf(id)`, and `plans` of `ScreenApp`, which calls them.

| Model | Generated |
|---|---|
| a command with a place | its things loaded from the state; 400 at the input: `Place.NotHere`, `Place.SheetGone`, `Place.OffSheet` |
| a command with a plan | 400 `Plan.PictureUnknown`, `Plan.Proportions` (a sheet keeps them) |
| what is stored already | asked nothing: a place may outlive its sheet |
| a list with `place` | filters `placeOf`, `placeSheet` |
| UI manifest | `plans`, `reads.<view>.places`, `.entries`, `.related[].plan`: the default pages place things |

## Mistakes

| Model | `tarol check` says |
|---|---|
| `place: PlaceOnPlan?` alone | say on whose plan it may be |
| `plan: PlanSheets` stored | a record is there before it has a plan; write PlanSheets? |
| `on room` at an event or input | said once, where it is stored |
| an optional input | a request without it would take the … off |
| given when its aggregate is made | create it without, then a command |
| `related X on plan` without a column | needs the column … |
| sorted, `title`, `unique`, `searchable` | can't be …; filter by placeOf or placeSheet |
