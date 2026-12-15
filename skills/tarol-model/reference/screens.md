# Screens and texts

```text
screen MyRentalsScreen {
  route "/rentals"
  title en "My rentals" de "Meine Ausleihen"
  shows MyRentals, RentalDetails
  actions StartRental, ReturnBike
  navigation group "Admin" en "Administration" de "Verwaltung"   // or: navigation hidden
}
navigation order "Desk", "Admin"   // once per model, every group: the menu's order
```

The UI generator writes to the folder `ui` in `tarol.json`:

| File | Content |
|---|---|
| `tarol-ui.json` | the manifest: screens (reads, actions, figures), `reads`, `pickers`, `hints`, `errorFields`, the access map |
| `screens.ts` | `app`: the screens and the manifest's data; `navigation(roles)`; `actions(screen, roles)` |
| `access.ts` | `access[op][role]`: `'always'` or `'when'` (a row condition the server checks); `may(op, roles)` |
| `messages.ts` | one catalogue per language; `fieldEnums` (`<Owner>.<field>` → enum) for ChangeHistory |

Message keys: an error's code; `screen.<Name>`; `figure.<Screen>.<key>`; `nav.<group>`; `command.<Name>`; `field.<Command or Aggregate>.<field>`;
`field.<Aggregate>.state`; `state.<Aggregate>.<State>` (also `enum.<Aggregate>State.<State>`); `enum.<Enum>.<Member>`; `role.<Name>`; for the change history `event.<Aggregate>[.<Entity>].<Event>`
(the stored alias in PascalCase; no label: a readable English name) and `field.<Owner>.<field>` for event fields (the entity
of an entity event, else the aggregate). Texts: `en "…" de "…"` on values, fields, record members (`field.<Record>.<member>`), enum members, errors, roles,
screens, figures, events, `label` on commands; an input without labels takes its aggregate's field's.

`title reason` in a view: the shown member (one value, a derived one too) that heads the detail
(`reads.<view>.title`) and, as a column of the picker list, names a picker's rows (`pickers.<A>.label`, `labelRef` for a
reference). A read's `users` lists its columns or fields of `User`, shown by name.

A view offers a command on the rows of a list of records it shows:
`on placements when startConflict: ResolveStartConflict { asset <- row.asset  start choose row.start, row.tmsStart }`.
`when` names a Bool member (the rows offering it); `<-` fills an input from the row, hidden; `choose` offers the row's
values as the only choice. The command changes the view's aggregate and is in the actions of every screen that shows the view.

`tab "unlinked" Sensors where openLink = false en "Unlinked sensors"` in a screen: a tab of the list's page with fixed
filter values (a field the list `filter`s, `=` a literal or a member's name; `and` for more). `related Sensors by linkedAssets
en "Sensors"` in a view: the detail lists the rows whose reference column (filtered by the list) holds this record. One
list by two columns (`related Links by source …`, `… by target …`) gets a heading per column.

`figures { count Sites where state = Open by categories as openSites en "Open sites" }` in a screen: the backend's count of
the rows (`where` as a tab's), with `by` per value of an enum, state, Bool or reference filter.
It links to the list's tab with the same values. A screen of figures alone needs no `shows`.

Operations are named as in Tarol-Net (the C# type) and tarol-codegen (`requests.<camelCase>`).
A screen shows its first list at its route and its first view by id at `<route>/:id`. Tarol-Svelte's `ScreenApp` renders
`app` (a list, detail and form each); the app overrides what differs.

```tarol
context Rentals
enum Kind: City en "City bike" de "Stadtrad", Cargo
aggregate Rental { kind: Kind  states Active initial  event Started { kind: Kind  -> Active } }
command StartRental creates Rental { kind: Kind  label en "Rent a bike"  emits Started from input }
view RentalDetails of Rental { shows all  title kind }
list AllRentals of Rental { columns kind, state }
role Rider en "Rider" { can execute StartRental  can read Rental }
screen RentalsScreen {
  route "/rentals"
  title en "Rentals" de "Ausleihen"
  shows AllRentals, RentalDetails
  actions StartRental
  navigation group "Desk"
}
navigation order "Desk"
```
