# Search

Global search finds an aggregate, or one of its entities, by the text of its members: one search box over every aggregate a
user may read (Tarol-Net's `GET /search?q=…`, Tarol-Svelte's `SearchBox`). For a box above one list, `search` in the list is
enough ([lists.md](lists.md)). `searchable` names the members, once per
aggregate or entity:

```
searchable [title] <member> [weight A|B|C|D] [exact], …
```

Rules:

- A member is a field or a derived member with text: `String`, `Text`, a value of them, an enum, a list of these. Not a
  number, date, `Guid`, `User`, reference or record. An optional field is refused unless it is `pii` (its `Option` would be
  indexed as `Some(…)`): search a required derived text instead.
- `title` heads the hit (weight A unless given); one per aggregate or entity, a single text. An entity without a title shows
  its aggregate's. Other members weigh B unless `weight` says.
- `pii` fields are searchable only `exact` (the whole value, as a blind token), never as a title, never with a weight.
- Search runs no row rules. A role that reads the aggregate `where <User field> == currentUser` finds only its own hits (the
  generator writes `[SearchAudience]`: that field plus the roles that read every one); any other read condition is refused.
- Generates `[Searchable]` on the class, `[SearchTitle, Searchable(SearchWeight.A)]` etc. on the members, and
  `<Context>.Search.cs` with `Add<Context>(this SearchRegistry)`.
- The host adds search once for all contexts, an index and the entry:
  `tarol.AddSearch(s => s.AddLibrary()).UseInMemorySearch();` (`UseNpgsqlSearch()` in production) and
  `app.MapTarolSearch();`. No index version there: `tarol generate` counts it in `tarol.lock.json` when a `searchable`
  line changes and `Add<Context>()` applies it (the index rebuilds). Commit the lock with the generated files.
- The UI manifest's `search` maps a hit's `type` (`book`, `book.copy` for an entity) to the aggregate whose view opens it.

```tarol
context Library

value Title: String (length 1..200)
enum Format: Paperback, Hardcover

aggregate Book {
  title: Title
  authors: List<String>
  owner: User
  donor: String? pii
  searchable title title, authors weight B, donor exact
  states Shelved initial
  entity Copy in copies {
    shelfMark: String
    format: Format
    searchable title shelfMark, format weight D
    event Added creates { shelfMark: String  format: Format }
  }
  event Catalogued { title: Title  authors: List<String>  owner: User  donor: String? pii  -> Shelved }
}

command CatalogueBook creates Book {
  title: Title
  authors: List<String>
  donor: String?
  emits Catalogued from input { owner <- currentUser }
}

role Librarian claim "librarian" { can read Book }
role Volunteer claim "volunteer" { can execute CatalogueBook  can read Book where owner == currentUser }
```

A volunteer finds only the books they catalogued (`[SearchAudience] … => [Owner, "librarian"]`), a librarian every one.

Mistakes and their messages:

| Mistake | Message |
|---|---|
| `searchable owner` (a `User`; a number, date, record) | `owner: User has no text to find (String, Text, a value of them, an enum, a list of these)` |
| `searchable title format` | `a title is one text (String, Text or a value of them), not Format` |
| `searchable note` on `note: String?` | `an optional field is an Option, which Tarol.Search indexes as "Some(…)" (N-34)…` |
| `searchable donor` on a `pii` field | `personal data is searchable only as an exact value (donor exact), never as text` |
| `can read Book where state == Shelved` | `searchable, but … reads it only where …: search runs no row rules…` |
