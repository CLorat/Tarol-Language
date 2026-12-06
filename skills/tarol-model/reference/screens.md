# Screens and texts

```text
screen MyRentalsScreen {
  route "/rentals"
  title en "My rentals" de "Meine Ausleihen"
  shows MyRentals, RentalDetails
  actions StartRental, ReturnBike
  navigation group "Admin"           // or: navigation hidden
}
```

The UI generator writes to the folder `ui` in `tarol.json`:

| File | Content |
|---|---|
| `tarol-ui.json` | the manifest: screens, their reads and actions, who may open them, the access map |
| `screens.ts` | the screens; `navigation(roles)`; `actions(screen, roles)` |
| `access.ts` | `access[op][role]`: `'always'` or `'when'` (a row condition the server checks); `may(op, roles)` |
| `messages.ts` | one catalogue per language; `fieldEnums` (`<Owner>.<field>` → enum) for ChangeHistory's `enums` |

Message keys: an error's code; `screen.<Name>`; `command.<Name>`; `field.<Command or Aggregate>.<field>`;
`state.<Aggregate>.<State>`; `enum.<Enum>.<Member>`; `role.<Name>`; for the change history `event.<Aggregate>[.<Entity>].<Event>`
(the stored alias in PascalCase; no label: a readable English name) and `field.<Owner>.<field>` for event fields (the entity
of an entity event, else the aggregate). Texts come from `en "…" de "…"` on values, enum members, errors, roles, screens,
events and `label` on commands.

Operations are named as Tarol-Net names them (the C# type) and as tarol-codegen exports them (`requests.<camelCase>`).
The screens don't render themselves yet: see `cannot-say.md`.

```tarol
context Rentals
enum Kind: City en "City bike" de "Stadtrad", Cargo
aggregate Rental { kind: Kind  states Active initial  event Started { kind: Kind  -> Active } }
command StartRental creates Rental { kind: Kind  label en "Rent a bike"  emits Started from input }
view RentalDetails of Rental { shows all }
list AllRentals of Rental { columns kind, state }
role Rider en "Rider" { can execute StartRental  can read Rental }
screen RentalsScreen {
  route "/rentals"
  title en "Rentals" de "Ausleihen"
  shows AllRentals, RentalDetails
  actions StartRental
}
```
