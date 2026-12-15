# Screens and texts

```text
screen MyRentalsScreen {
  route "/rentals"
  title en "My rentals" de "Meine Ausleihen"
  shows MyRentals, RentalDetails
  actions StartRental, ReturnBike
  navigation group "Admin" en "Administration" de "Verwaltung"   // or: navigation hidden
  icon "bike"                     // kebab-case key; the app maps it to a picture (ScreenApp's `icon` snippet)
}
navigation order "Desk", "Admin"   // once per model, every group: the menu's order
```

The UI generator writes to the folder `ui` in `tarol.json`:

| File | Content |
|---|---|
| `tarol-ui.json` | the manifest: screens, their reads (route, aggregate) and actions (create or change), `reads` (columns, references), `pickers`, `hints`, `errorFields`, the access map |
| `screens.ts` | `app`: the screens and the manifest's data; `navigation(roles)`; `actions(screen, roles)` |
| `access.ts` | `access[op][role]`: `'always'` or `'when'` (a row condition the server checks); `may(op, roles)` |
| `messages.ts` | one catalogue per language; `fieldEnums` (`<Owner>.<field>` → enum) for ChangeHistory's `enums` |

Message keys: an error's code; `screen.<Name>`; `nav.<group>`; `command.<Name>`; `field.<Command or Aggregate>.<field>`;
`field.<Aggregate>.state`; `state.<Aggregate>.<State>` (also `enum.<Aggregate>State.<State>`); `enum.<Enum>.<Member>`; `role.<Name>`; for the change history `event.<Aggregate>[.<Entity>].<Event>`
(the stored alias in PascalCase; no label: a readable English name) and `field.<Owner>.<field>` for event fields (the entity
of an entity event, else the aggregate). Texts come from `en "…" de "…"` on values, fields and record members
(`field.<Record>.<member>`), enum members, errors, roles, screens, events and `label` on commands. A command input without
labels takes its aggregate's field of the same name.

`title reason` in a view: the shown member (one value, a derived one too: `shows all` then shows it) that heads the detail
(`reads.<view>.title`) and, as a column of the picker list, names a picker's rows (`pickers.<A>.label`, `labelRef` for a
reference). A read's `users` lists its columns or fields of `User`, shown by name.

A view offers a command on the rows of a list of records it shows:
`on placements when startConflict: ResolveStartConflict { asset <- row.asset  start choose row.start, row.tmsStart }`.
`when` names a Bool member (the rows that offer it); `<-` fills an input from the row and hides it; `choose` offers the row's
values as the only choice. The command changes the view's aggregate and is in the actions of every screen that shows the view.

`tab "unlinked" Sensors where openLink = false en "Unlinked sensors"` in a screen: a tab of the list's page with fixed
filter values (a field the list `filter`s, `=` a literal or a member's name; `and` for more). `related Sensors by linkedAssets
en "Sensors"` in a view: the detail lists the rows whose reference column (filtered by the list) holds this record. One
list by two columns (`related Links by source …`, `related Links by target …`) is fine: each heading names its column.

Operations are named as Tarol-Net names them (the C# type) and as tarol-codegen exports them (`requests.<camelCase>`).
A screen shows its first list at its route and its first view by id at `<route>/:id`. Tarol-Svelte's `ScreenApp` renders
`app` with a list, detail and command form per read and command; the app overrides what differs.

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
