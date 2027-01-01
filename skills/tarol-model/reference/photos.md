# Photos

`Photo` is an image the server stores (Tarol.Files: checked, hashed, encrypted with the tenant's key). The state keeps a
reference to it (`FileRef`), never the bytes. A client uploads it with the command; a detail screen shows it.

```tarol
context Rentals
aggregate Rental {
  bike: String
  photo: Photo?
  states Active initial
  event Started { bike: String  photo: Photo?  -> Active }
}
command StartRental creates Rental {
  bike: String
  photo: Photo?
  emits Started from input
}
view RentalDetails of Rental { shows all }
role Rider { can execute StartRental  can read Rental }
```

| Model | Generated |
|---|---|
| command input `photo: Photo?` (or `Photo`) | `[File(Types = [FileTypes.Jpeg, FileTypes.Png, FileTypes.WebP], MaxBytes = 10 * 1024 * 1024)] FileRef? Photo`: the change takes `multipart/form-data`, 400 `File.TooLarge`, `File.TypeNotAllowed`, `File.Empty` or `File.TypeMismatch` at the input |
| aggregate field, event member `photo: Photo?` | `FileRef?`, copied as it is (`photo <- input.photo`, `from input`) |
| a view that shows it | the view's JSON leaves it out; `RentalDetailsPhoto : IFileView<Rental, …>` at `GET /rentals/{rental}/photo`, read as the view is; `?link` gives a signed link for `<img>` |
| UI manifest | `reads.rentalDetails.photos: [{ field: "photo", request: "rentalDetailsPhoto" }]`, `access.rentalDetailsPhoto` as the view |

The project references `Tarol.Files`; the host registers `AddFiles()`, a key store, a blob store and `FileLinkOptions.Keys`
(Tarol-Net skills `tarol-files`, `tarol-file-endpoints`). Never put keys in the repository.

## Rules

- A stored photo is optional (`Photo?`): its file can be gone (an erased tenant). A command input may require one (`Photo`).
- In expressions a photo is compared with `null` only (`guard hasPhoto: photo != null raises NoPhoto`).
- An edit (`on`) keeps the stored photo when its optional photo is left out (`photo ?? Photo`, D-70); a new one replaces it.
  Remove it with `emits PhotoRemoved { photo <- null }`. Name the input as the field: the detail's edit form shows the stored
  photo by that name.
- A seed leaves an optional photo out; a command that needs one is no seed step.

## Mistakes

| Model | `tarol check` says |
|---|---|
| `photos: List<Photo>` | a photo is one file: List<Photo> is not stored yet |
| a photo in a record, an entity, a task's outcome, a rule, a setting | a photo is a field of an aggregate, a member of its event or a command's input |
| `photo: Photo` in the state or an event | a stored photo is optional (photo: Photo?) |
| `photo: Photo? pii` | a photo is encrypted with its tenant's key already; drop pii |
| a photo input of an `internal`, scheduled or reacting command | a photo is uploaded by a client; C has no HTTP entry |
| `columns …, photo`, `searchable photo`, `title photo` | a list's row holds no file / search reads text / a title is text |
| `photo == other` | a photo is compared with null only |
| a test step `{ photo <- … }` | a test can't give a file yet (leave the optional photo out) |

## Plans and places

`PlanSheets` is a plan of a few pictures, `PlaceOnPlan` where something is on one (Tarol.Plans). What each allows is said where it is stored:

```tarol
aggregate Room { plan: PlanSheets? (max 12)  event Drawn { plan: PlanSheets } }
aggregate Camera { room: Room  place: PlaceOnPlan? (on room, room.building)  event Placed { place: PlaceOnPlan? } }
command PlaceCamera on Camera { place: PlaceOnPlan  emits Placed from input }
command TakeCameraOff on Camera { emits Placed { place <- null } }
```

- The input is required; taking off is a command of its own. A list with `place` is filtered by `placeOf` and `placeSheet`.
- In a view: `related Cameras on plan by room`, `damages on plan`.
