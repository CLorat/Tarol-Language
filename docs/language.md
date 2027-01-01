# The Tarol language, version 2

Tarol describes an event-sourced business system: its contexts, aggregates, commands, reads, access and screens. A deterministic
generator turns the model into the code a person would write for [Tarol-Net](https://github.com/CLorat/Tarol-Net) and
[Tarol-Svelte](https://github.com/CLorat/Tarol-Svelte). Whatever the model can't say is a **hole**: a typed signature that the
generator declares and a person (or an AI) implements in a file of their own. The model's tests then check the holes.

This page is the reference. Every construct names what it generates. The example `examples/rentals/model` uses all of them,
and `examples/rentals/net` shows the result.

- [1. Files](#1-files)
- [2. Values and enums](#2-values-and-enums)
- [3. Aggregates](#3-aggregates)
- [4. Errors](#4-errors)
- [5. Commands](#5-commands)
- [6. Reads](#6-reads)
- [7. Access](#7-access)
- [8. Rules](#8-rules)
- [9. Tests](#9-tests)
- [10. Screens](#10-screens)
- [11. Expressions](#11-expressions)
- [12. Types](#12-types)
- [13. What the generator owns](#13-what-the-generator-owns)
- [14. Findings](#14-findings)
- [15. Search](#15-search)
- [16. Tasks](#16-tasks)
- [17. Not yet in the language](#17-not-yet-in-the-language)
- [18. What to use when](#18-what-to-use-when)

## 1. Files

```tarol
/// Riders rent a bike at a station, return it and pay for the ride.
context Rentals {
  tenancy perTenant            // perTenant (default) | global
  namespace "Rentals"          // the C# namespace; default: the context's name
  routePrefix "/api"           // prefix of the default routes; default: none
  partial                      // the project is hand-written; the model owns only what it declares
  seed                         // a generated seed loader, RentalsSeed, and its file's schema (D-62)
  term Rider "A registered person who rents bikes"
}
```

- **Context.** A file starts with `context <Name>`, then holds any number of declarations. Every file of a context names it. One of them may carry the context block shown above.
- **Layout.** The folder layout is free. The example keeps one file per aggregate with its commands and reads.
- **Whitespace and comments.** Whitespace and line breaks are not significant. `//` is a comment. `///` is documentation, which the generator carries into the code as `<summary>`.
- **Keywords as names.** Keywords may be used as names where the position tells them apart (`version: Int`, `min(a, b)`). The exceptions are the path roots `input`, `event`, `now`, `currentUser` and `today`.
- **A partial context.** `partial` is for a model inside a hand-written project, one aggregate at a time:
  - the generator writes no module, no global usings, no JSON options and no role map;
  - each file carries its usings;
  - the JSON entries go to `<Context>.Model.Json.cs`, a part of the project's own `<Context>Json` (give it `GenerationMode = JsonSourceGenerationMode.Metadata`, D-31);
  - `tarol check` doesn't ask for grants, because the hand-written role map has them.
- **A seed** (D-62). `seed` in the context block generates `<Context>Seed`, which runs a JSON file of steps through the
  context's commands as the actor `System("Seed")`, and `<Context>.seed.schema.json`, the file's JSON schema. A `///` above
  `seed` heads the loader's documentation. The file is yours; the example's is `examples/rentals/seed/rentals.json`:

  ```json
  { "$schema": "../net/Rentals/Rentals.seed.schema.json",
    "steps": [
      { "ChangeRentalSettings": { "overdueAfter": "1.00:00:00", "damageWindow": "02:00:00" } },
      { "StartRental": { "bike": "B-1" } },
      { "StartRental": { "bike": "B-2" }, "as": "commute" },
      { "ReportDamage": { "rental": "B-1", "kind": "Flat" } },
      { "TakeAccessories": { "rental": "commute", "accessories": ["Helmet", "Lock"] } } ] }
  ```

  - A step names one command and gives its input as the API takes it: the JSON member names of the command (`overdueAfter`),
    an enum member by name, a date as `2026-11-02`, a point in time as ISO 8601, a duration as `[d.]hh:mm:ss`, a record as an
    object. A command on an aggregate names its target like a reference (`"rental": "B-1"`). An absent optional input is
    none, an absent list is empty; `"$comment"` is ignored.
  - A reference to an aggregate of the context is the **name** of an item an earlier step created or changed: its title, or
    the name the step gives it with `"as"`. The title is the input the creation sets the aggregate's title member from
    (`emits … from input`, or `name <- input.name`): the search title (`searchable title name`), else the title of its first
    titled view, else a one-column unique key, when that member is a text. Names are per aggregate. A title two items share
    names neither: such an item is referred to by the name its step gives it with `"as"` (Atlas's spaces, `"HAM-2/Cold store 1"`).
    A name given with `"as"` wins over another item's title, and two steps may not give the same one. A reference to another
    context's aggregate is its id.
  - The values' rules are the pipeline's: a value its rules refuse, a guard, a unique key or a state refuses the step as it
    refuses the API. The first step that fails stops the seed with an `InvalidOperationException` naming the step, the item
    and the refusal (`seed step 4 (ReportDamage): unknown Rental B-9`); so do an unknown command or input and a missing one.
  - `RunIfEmpty(services, path, tenant, cancellationToken)` runs the file only into a store that holds no event yet;
    `Run(services, path, tenant, …)` always, in a scope of the host's services at the host's time; `Run(pipeline, context,
    stream, …)` with a pipeline and context of your own (a test's `ChangeTest.Pipeline`). `RunIfEmpty` asks Tarol-Net's
    `TarolStore.IsEmpty`, which prepares the store first, so it works before the host starts on a new PostgreSQL database
    (N-40). Every step runs at the time of the run: a seed can't run a step a day later.
  - The generated class only lists the context's commands (`Runner`, a `SeedRunner` of `SeedCommand<T>`: each command's
    members, required inputs, lists, references and title); reading the file, the names and the refusals are Tarol-Net's seed
    runner (`Tarol.Changes`, N-40).
- **Names the C# needs.** A type the generator writes (a value, an enum, a record, an aggregate, an entity, an event, a command,
  a view, a list) may not be named `System`, `Tarol` or the first part of the context's namespace: the generated code names
  those namespaces in full (`System.Text.Json…`, `Tarol.Changes…`, `Rentals.RentalsRules` in the tests), and a type of that name
  hides them. `tarol check` refuses it and asks for a name that says what it is (`SoftwareSystem` for `System`). An `extern`
  type keeps its name.
- **Name lookup.** A declaration is visible by its name in its own context and as `<Context>.<Name>` everywhere. A declaration inside an aggregate (an error, an entity) is also visible as `<Aggregate>.<Name>`. When two aggregates declare the same name (an error `SystemRetired` on the system and on the component), the plain name inside one of them, or in a command on it, is its own; anywhere else, such as a test, write `<Aggregate>.<Name>` (D-32).

## 2. Values and enums

```tarol
value BikeCode: String (length 1..20) en "Bike" de "Rad"
value Euro: Decimal (min 0, scale 2)
enum DamageKind: Flat en "Flat tyre" de "Platter", Brakes, Other
```

A constraint stands where a value comes in: on a `value`, a command's or operation's input, a task outcome's field and a record's
field. Nothing would check one on a field of an aggregate's state, an entity or an event, so `tarol check` refuses it there
(a hand-written `extern` field may say what the C# has).

A `value` becomes `readonly partial record struct BikeCode([Length(1, 20)] string Value)` in `Shared/BikeCode.Value.cs`. Tarol.Validations generates `Create`, its rules and JSON for it. The rules reach the browser as `x-tarol-rules`.

| Constraint | Tarol.Validations |
|---|---|
| `length 1..20`, `length <= 20` | `[Length(1, 20)]`, `[Length(Max = 20)]` |
| `range 1..5` | `[Range(1, 5)]` |
| `min 0`, `max 100` | `[Range(Min = 0)]`, `[Range(Max = 100)]` |
| `scale 2` | `[Scale(2)]` |
| `count 1..50` | `[Count(1, 50)]` |
| `pattern "^[0-9]{5}$"` (a string has no `\d`: write the class out) | `[Pattern(...)]` |
| `email`, `notEmpty` | `[Email]`, `[NotEmpty]` |

An `enum` becomes a C# enum written as its names (`JsonStringEnumConverter`). The texts after a member are its labels (§10).

**Scanned inputs** (D-68). `scan` after a `String` value's constraints makes every command input of that value a field that is
typed or scanned; on one command input it covers that input alone:

```tarol
value Sku: String (length 8..14, pattern "^[0-9]+$") scan "ean_13", "code_128" en "SKU"
command CountBin creates Bin { sku: Sku  note: String scan "qr_code"  emits Counted from input }
```

The strings are the barcode formats the camera looks for, named as the Barcode Detection API names them (`aztec`, `codabar`,
`code_128`, `code_39`, `code_93`, `data_matrix`, `ean_13`, `ean_8`, `itf`, `pdf417`, `qr_code`, `upc_a`, `upc_e`); without any,
every format it reads. Only the UI changes (§10, `hints` and `scans`): a scanner in keyboard mode types into the field, the camera
is offered where the browser reads barcodes, and the server checks the value as before; the C# is the same. `tarol check` refuses
a scan on a value or input that is no `String`, on a list, on a field no form asks for (state, event, record member), on an input
whose value says it already, and an unknown or repeated format. Not yet: an input of a reference found by a scanned key
(`to: Bin scan by code`), and a screen that opens the record a scan names (§16).

**Records** are values of several fields, as state, event, input and view members:

```tarol
record Location { station: String  dock: Int }
```

A record becomes `sealed partial record Location(string Station, int Dock) : IValidatable` in `Shared/<Context>.Values.cs`, with its
JSON entry. A field's constraints (`station: String (length 1..60)`) become its attributes (`[Length(1, 60)] string Station`), checked
with the input that holds the record, also in a list of them.

**Types that exist in C#.** A model beside hand-written code names these types without generating them:

```tarol
extern enum Mode: None, Digital
extern record Capture
extern value Reason: Text (length 1..500)
extern constant correctionRules: CorrectionRules "CorrectionRules.Default"
```

`uses "Tatalu.Shared"` in the context block imports their namespace into the generated files.

**`tarol import`** writes these declarations from C# source:

```bash
tarol import backend/src AttendanceMonth Child -c Anwesenheit -o model/anwesenheit/imported.tarol
```

It writes the named types and the types they reference:

- an enum with its members;
- a value object with its rules;
- a record, with its fields when each has a model type and keeps its name (`extern record Mark { subject: String  at: DateTime }`),
  so the model can read them and build one (`add … { … }`);
- `[PersonalData]` as `pii`, with `Subject = nameof(X.Child)` as `pii of child`;
- an aggregate, with:
  - its state (public properties with a setter);
  - its key (the `IdOf` overload that a `Begin` takes too);
  - its behaviours (public methods that return `Result`).

`-p AttendanceMonth` writes that aggregate as `partial aggregate`, its fields marked `extern`, for a model that owns part of it
(§3). The files tarol generated are not read: they are the model's part.

It reports what it can't write, such as a method with a delegate parameter. It reads the source as syntax only, so nothing is
compiled or run. It needs the .NET SDK 11.

`extern enum Mode: None, Digital` is an enum the project already has in C#. The model uses its members; the generator doesn't
write it.
An optional member with the name of an extern enum, or of another context's, hides it from the C# written beside it
(`mode: Mode?` and `Mode.Digital`: CS1061), and the generator doesn't know the enum's namespace: name such a member otherwise.

## 3. Aggregates

```tarol
aggregate Rental {
  retention 3650 d               // [Retention(Days = 3650)]: deleted that long after its last event
  rider: User
  bike: BikeCode
  returnedAt: DateTime?
  note: Text? pii                // [PersonalData]: sealed with the subject's key, null once erased

  states Active initial, Overdue, Returned
  unique bike ignoring case raises BikeOut released in Returned   // [Unique]: one active rental per bike

  entity Damage in damages {     // EntitySet<Damage> Damages; Damage : Entity<Rental, Damage>
    kind: DamageKind
    event Reported creates { kind: DamageKind }       // : Created
  }

  event Started { rider: User  bike: BikeCode  note: Text? pii  -> Active }
  event Returned { returnedAt: DateTime  -> Returned }

  invariant returnedHasAmount: state != Returned or amountDue != null raises InconsistentRental
  error InconsistentRental conflict en "The rental is inconsistent."
}
```

**State.** Each field becomes a property `{ get; private set; }` of `partial class Rental : AggregateRoot<Rental>`.

- `aggregate X perTenant` is the tenant's one aggregate (`[PerTenant]`). Its commands and views need no id.
- `states` becomes the enum `RentalState`, marked `[Lifecycle]` and stored in a property `State`. The first state, or the one marked `initial`, is the initial state. A state marked `entry` (`states Proposed initial, Raised entry, Confirmed`) is one more state a creating command may start in, marked `[Entry]` (Tarol-Net N-26); `tarol check` refuses a creating command whose first event moves to a state that is neither.
  Texts right after `states` label the state field itself, a list's state column and a view's state
  (`states en "Status" de "Status" Active initial, Overdue, Returned`: `field.Rental.state` in `messages.ts`, D-51). Without
  them it is "State" in English and "Status" in German, in each of those languages the model's texts use (English when they
  use none). Only one `states` line of an aggregate gives them.
- `unique field raises E` or `unique (a, b) raises E` is a key no two of the tenant's streams hold at once (`[Unique]`, D-33). The
  store claims it in the commit, so a second `StartRental` of the bike fails with `E` (409) without a guard or a list read.
  `ignoring case` compares it so; `released in S, …` gives it up in those states. Its fields are required, single values, not
  `pii`; `E` is a conflict of the same aggregate. Not on an `extern` or `partial` aggregate: write `[Unique]` there by hand.
- `frozen in Retired raises SystemRetired` (D-35): every command on the aggregate refuses a stream in those states with `E`
  (409), before its `skip when`, its `transitions` and its guards, so a frozen stream never changes by accident and a new
  command needs no guard for it. A command that may still run there says so in its header: `command ReviveSystem on
  SoftwareSystem unfreezes { transitions Retired -> Active … }`. `tarol check` refuses a command that `transitions` from a
  frozen state, or is `implemented in code`, without `unfreezes`; `unfreezes` where nothing is frozen or on a creating command;
  a state the aggregate lacks; an error that is no conflict. Not on an `extern` or `partial` aggregate.
- The `[To]` edges of the lifecycle are the union of the commands' `transitions`. No edge is written by hand, so the generated lifecycle and the commands can't disagree.

**Starting values.** A state field may start with a value: `listConfirmation: ConfirmationMode = Digital`, or `= 0`, `= "…"`. Without
one it starts as its type does: no text, 0, `false`, an enum's first member, an empty list, an absent option.

- A list's row starts the same, so the list shows `active: Bool = true` as `true` before an event sets it.
- A record that is always there (`place: Place`) starts with its members' starting values. They may be given in the record:
  `record Place { name: String  open: Bool = true }` starts as `new Place("", true)`.
- A value object that is always there holds nothing until an event sets it, in the state and in a record: its rules may refuse no
  text. A client reads `null`. As a column of its own it shows "". Give it a start, or make it optional.
- `tarol check` refuses a required record that holds an `extern record` (the model doesn't know what one starts with) or another of
  itself (it would never end): make the inner one optional. It also refuses a value that breaks its value object's `length`,
  `notEmpty`, `min`, `max`, `range` or `scale` (`1.500` has one decimal); one that breaks its `pattern` or `email` throws when the aggregate is made.

**Events say what changed.** An event is a record nested in its aggregate or entity. Its `On` handler is generated by one rule:

- it assigns every event field to the state field **of the same name**;
- with `-> State` it also sets `State`.

A field of another name is set with `apply`:

```tarol
event ListConfirmationSet { mode: ConfirmationMode  bothGuardians: Bool  apply listConfirmation <- event.mode }
```

This matters because a stored event's names are forever, while the state's names may move on.

**Lists of records in the state** are changed by statements in the event, in order:

```tarol
event Returned {
  returnedAt: DateTime
  add history { at <- event.returnedAt  text <- "returned"  seen <- false }
  -> Returned
}
event NotesSeen { at: DateTime  update history where n => not n.seen { seen <- true } }
event SeenNotesCleared { at: DateTime  remove history where n => n.seen }
```

| Statement | C# |
|---|---|
| `add` | `History = [.. History, new RentalNote(…)]` |
| `update … where` | `History = [.. History.Select(n => !n.Seen ? n with { Seen = true } : n)]` |
| `remove … where` | `History = [.. History.Where(n => !(n.Seen))]` |
| `add` inside `update` | `n with { Marks = [.. n.Marks, new Mark(…)] }`: a record appended to the matched record's list |
| `add history for each t in event.items { … }` | `History = [.. History, .. e.Items.Select(t => new RentalNote(…))]`: one record per element (not inside `update`) |

In an `update … where n => …` mapping a bare name of the element's field reads the element (`seen <- not seen` is
`n.seen`); it wins over a state field of the same name. A lambda parameter or `for each` element may not be named `e` in an
event's statements or a reaction's mappings: the generated code names the event `e` there.
| `apply` | a field from any expression over the event (`event.x`) and the state before it |

A list field of the record that `add` doesn't set starts empty (`[]`); an optional field it doesn't set is absent. Inside `update`, the
values read the matched record as it was (`l.confirmations` before this event's `add confirmations`).

**The change log knows the items of a list** (D-93). Where events find the records of a list by one member, it is the list's key, and an
event that adds, updates or removes a record by it is about that item:

```tarol
event StepAdded { step: DutyKey  text: String  add steps { step <- event.step  text <- event.text } }
event StepChanged { step: DutyKey  text: String  update steps where s => s.step == event.step { text <- event.text } }
event StepDropped { step: DutyKey  remove steps where s => s.step == event.step }
```

- The event's member becomes `[property: AuditItem] DutyKey Step`. Tarol.Audit then compares a step with itself, not with the step an
  event was about before, and each row says which one it is about (`item`; `GET …?target=…&item=kit` lists its rows). The member is no
  field of the log any more: a page that shows the item reads `item`, not the entry's `fields`.
- An event that does nothing else than remove one item by its key is `[AuditRemoved]` too: the log forgets the item, and the same key
  used again starts anew. One that says more (a reason, a state) keeps its fields in the log, and the item isn't forgotten.
- Not marked: a list whose events compare two members or none; an event about several items (`for each`) or about two; and personal data, as
  the log keeps an item as plain text.
- Not marked either: every event of a list when one that names an item sets a field of the aggregate too, by its name or with `apply total <-
  event.newTotal` (`LineAdded { line: LineKey  total: Decimal … }` with a `total` in the state). The log would compare the total with the
  one that line had last. Give the aggregate's value an event of its own, or work it out (`derived`), and the list is marked.
- An entity needs none of this: it is an object of its own in the log.
- An event names one item. Two lists of an aggregate whose keys may be equal share the values of members with the same name: make them
  entities, or put the list into the key.
- **After an update that marks events, the host counts the log's version up** (`AddAudit(a => { …; a.Version = 2; })`): the log is
  built again. Without it the marked events start from no value.

**Versions.** What is stored is forever. `tarol generate` writes `tarol.lock.json`, with:

- every event's stored alias (`rental.marked_overdue`, as Tarol-Net names it), version and fields;
- every list's columns, how a list column is stored (`text[]`, `int[]`, `bigint[]`, `uuid[]` or `json`), a derived column's value,
  and what a column starts with where the model gives it another start than its type's (`start`);
- every context's search index (`search`, §15): what each document type is found by, and the index version, which
  `tarol generate` counts up itself when that changes (D-78).

and the shapes of the last release (`released`), which an installation may have stored. `tarol release <project>` records
the model's shapes as released; `tarol release <project> --none` says nothing is released yet (a prototype without stored
data), so shapes generated since may still change. `tarol generate` keeps the release as it is. A lock without `released`
(written before releases were recorded) counts as released as a whole. Run `tarol release` before an installation stores
the model's events, e.g. with a release of the application.

It refuses a model that the last release's stored streams or read tables can't take:

| Change | At the same version | With the next version |
|---|---|---|
| an event gains an optional field | allowed (old payloads read null) | — |
| an event loses a field, or changes a type, or gains a required field | refused | allowed, with an upcast from the version before; the upcasts of the versions before that stay |
| an event is removed | refused, unless another event reads what it stored (`upcast from Defined 1 { … }`, below) | the same |
| a list's columns change, how a list column is stored (`List<Tag>` when `Tag` becomes a `Long`), a derived column's value, or what a column starts with | refused | allowed (the projection rebuilds) |

```tarol
event MarkedOverdue version 2 {
  fee: Decimal
  upcast from 1 { fee <- 0  rename when to at }
  -> Overdue
}
```

The steps of an upcast, in order:

| Step | Means |
|---|---|
| `fee <- 0` | a literal |
| `level <- High` | a member of the field's enum, stored as its name; `tarol check` refuses one the enum doesn't have |
| `tags <- []` | an empty list, for a list the version before lacked |
| `mayRead <- event.changedBy` | a copy of a field of the payload as stored, whatever the steps before did; for a list that the payload lacks, `[]` |
| `rename when to at` | another name for a field |

A copied field may be read by several steps; when the event no longer has it and no later block reads it, it is removed (D-92).
Personal data copies only to a `pii` field: Tarol-Net opens a sealed value before the upcasters run. `tarol check` says so where it
knows the stored fields: those of the last release in `tarol.lock.json`, and of a field the event still has. The same holds for a
rename, and for a field that no step names and that is no longer `pii`; a mark that goes on purpose is a block in code (below).

For a copy it also refuses a field the release didn't store, a list copied to one value, an optional value copied to a required
field, and a type that is written in another way: a text, a number, a yes/no and a record don't read as one another
(`count <- event.name`). It doesn't look at the values, so these are for a test (`when upcast`): a text copied to an enum or a
date, a decimal copied to a whole number, and a required field that the old event lacked and no step sets (it reads as its type's
default, an enum's first member).

The upcast generates an `IEventUpcaster` marked `[Upcasts<Rental>]`, which the generated module registers (Tarol-Net N-18), and
`[EventType("rental.marked_overdue", 2)]` on the event.

**What is stored beside the events follows.** An aggregate is loaded from its stored state, and with a new version of one of its events
that state is read from the events again, through the upcasts (Tarol-Net's N-69, not in 0.8.0-beta.18 yet). So with each new version
call `RebuildStates<T>()` for the aggregate before the first requests: without it the first loads are slower, and the sweep of files
deletes nothing for a tenant that has an old state. What else was built from the old value (a list, until its own next `version`, the
search, a `unique` key) is in Tarol-Net's `docs/migration/persistence.md` §46.

**Every older version keeps its upcast.** What version 1 stored is still in the store when the event reaches version 3, so the
next change adds a block and deletes none:

```tarol
event MarkedOverdue version 3 {
  fee: Decimal
  markedAt: DateTime
  upcast from 1 { fee <- 0  at <- 2026-01-01T00:00 }
  upcast from 2 { rename at to markedAt }
  -> Overdue
}
```

`upcast from n` reads version n as version n + 1, and Tarol-Net's `EventCodec` runs the generated upcasters one after the other
(`RentalMarkedOverdueV1ToV2`, then `RentalMarkedOverdueV2ToV3`) until the payload is the event's version. `tarol check` refuses
an event of version n without a block from each of 1 to n - 1 (`version 1 is stored too; keep how it reads as version 2`), two
blocks from one version, and one from a version the event doesn't read. It checks the steps of the newest block against the
event's fields. An older block writes the fields of the version after its own (`at` above), which a later version may have
renamed or dropped, so it stays as it was written when it was the newest; a model test reads it (`when upcast … from 1`,
see [tests](#tests)).

**Another event takes its place** (D-92). An event may leave the model, or get another name, when an event of the same aggregate
(or the same entity) reads what it stored:

```tarol
event Introduced {
  name: String
  mayRead: List<String>
  mayCreate: List<String>
  mayChange: List<String>
  upcast from Defined 1 { mayCreate <- event.changedBy  mayChange <- event.changedBy  mayRead <- [] }
}
```

`upcast from Defined 1` reads version 1 of `Defined` as version 2 when there is an `upcast from Defined 2` too, else as **version 1 of
`Introduced`**, which then goes on through `Introduced`'s own `upcast from 1`, `2`, …. So the block stays as it is when `Introduced`
gets its next version. It becomes `FacetDefinedV1ToIntroduced`, an `IEventUpcaster` from `("facet.defined", 1)` into
`("facet.introduced", 1)`. `tarol check` refuses an old name that is still an event, a version left out, and two events that read the
same one. The lock takes an event that is gone only with such a block, up to the version the release stored, and remembers it (`was`):
the block stays forever, as those of older versions do. The change history shows rows recorded under the old name with the text of
the event that reads it (`event.Facet.Defined` in `messages.ts`). A test reads such a payload under its old name (`when upcast Facet.Defined
from 1 { … }`).

**What no step can say is code** (D-92): `upcast from 1 implemented in code`, `upcast from Named 1 implemented in code`. The generated class is
`partial`, and its method is yours, in a file of your own; without it the project doesn't build:

```csharp
public sealed partial class DutyNamedV1ToIntroduced
{
    public partial void Upcast(JsonObject payload) { … }   // the payload, changed in place
}
```

No check looks into it, so read a stored payload in a test. Fields a block before it copied stay in the payload, as the code may
read them.

The checks hold this rule together:

- an event field must have the type of its state field;
- it must carry `pii` exactly when its state field does;
- only the root's events move its state.

State is therefore changed only in `On`, as Tarol-Net requires (TPRM013/014), and replay can't fail. A field that no event sets stays at its default.

**Keys.** `key bike, day` derives the stream id from those fields:

```csharp
public static Id<BikeDay> IdOf(BikeCode bike, DateOnly day) => Id<BikeDay>.Derive("bike-day", bike.Value, day);
```

A key part is passed to `Derive` as Tarol-Net's `IdPart` takes it: an id or a value object as its `Value`, an enum as its name
(`kind.ToString()`), so reordering an enum's members keeps every id. The same key gives the same stream on every device, offline too. With an event `Started` that carries the key fields, the
generator also writes `Begin(…)`, which starts the aggregate. A command then finds it by its key (§5). `Started`'s other required
fields come from the starting command's inputs of the same name and type (`tarol check` refuses a command without them); an
optional one is empty.

**An aggregate that exists in C#.** `extern aggregate` declares one without generating it. It names:

- the fields that expressions read;
- its key, as the parameters of its own `IdOf` and `Begin`;
- the behaviours that commands call with `does`.

```tarol
extern aggregate AttendanceMonth {
  key (child: Guid, day: Date)
  behaviour Unlock(confirmed: Bool, actor: User, time: DateTime)
}
```

**Part of an aggregate.** `partial aggregate` is an aggregate whose root is hand-written while the model owns some of its fields
and events. Its declarations merge, like C#'s partial classes, so one can come from `tarol import -p` and one from the model:

```tarol
// imported.tarol (tarol import -p AttendanceMonth …)
partial aggregate AttendanceMonth {
  extern blocks: List<AttendanceBlock>
  extern notes: List<HandoverNote>? pii of child
  key (child: Guid, day: Date)
  behaviour Confirm(version: Int, subject: String, nowValue: DateTime)
}

// attendance-month.tarol
partial aggregate AttendanceMonth {
  lists: List<AttendanceList>
  event ListInvalidated { version: Int  at: DateTime  update lists where l => l.version == event.version { status <- Invalidated } }
}
```

- The generator writes `<Name>.Model.cs`: one more part of the class with the fields not marked `extern` and the events with their `On`.
- The root's base class, its key, its behaviours, its other events and the `extern` fields stay hand-written. The hand-written
  behaviours raise the generated events, and a hand-written `On` may set a generated field.
- States, entities and invariants stay in the hand-written part. The key is named by its parameters, as for an extern aggregate.
- Commands call its behaviours with `does`.
- An event's same-name fields apply only to the fields the model owns. A hand-written field changes only through `apply`.

**Invariants** become `[Invariant] private Result Name() => condition ? Result.Success() : Error.Conflict(code)`. They run before every commit.

## 4. Errors

```tarol
error ReturnTooEarly conflict en "Too early." de "Zu früh."
error NotYourRental forbidden code "Rental.NotYours"
```

- **Where errors live.** An error belongs to its aggregate (declared inside it) or to its context (declared at the top).
- **Its code** is `<Aggregate or Context>.<Name>` (`Rental.ReturnTooEarly`) unless `code` gives one.
- **What it generates.** The codes become `public const string` in `<Owner>Errors` (`RentalErrors.ReturnTooEarly`). The texts become catalogue entries keyed by the code, which is how tarol-design looks up a server's code.

The kind chooses the Tarol.Results factory and the HTTP status:

| Kind | Factory | HTTP |
|---|---|---|
| `conflict` | `Error.Conflict(code)` | 409 |
| `forbidden` | `Error.Forbidden(code)` | 403 |
| `notFound` | `Error.NotFound(code)` | 404 |
| `unprocessable` | `Error.UnprocessableEntity(code)` | 422 |
| `confirm` | `Error.ConfirmationRequired(code, …)`; a guard that raises it passes once the caller confirmed (`Tarol-Confirm`) | 409 with `confirm` |
| `unavailable` | `Error.Unavailable(code)`: another system doesn't answer (an `operation`, D-75) | 503 |

## 5. Commands

```tarol
/// The rider docks the bike; the ride is priced.
command ReturnBike on Rental {
  route POST "/rentals/{rental}/return"      // optional; see the default routes below
  transitions Active, Overdue -> Returned
  guard notInTheSameMinute: now > startedAt + 1 min raises ReturnTooEarly
  emits Returned {
    returnedAt <- now
    amountDue <- ridePrice(now - startedAt)
  }
}

command StartRental creates Rental {
  bike: BikeCode
  note: Text?
  emits Started { rider <- currentUser  bike <- input.bike  startedAt <- now  note <- input.note }
}
```

**The kind of command:**

- `creates A` becomes `ICreation<A>`, with a static factory `A.StartRental(…)`.
- `on A` becomes `IChange<A>`, with a behaviour method `a.ReturnBike(…)`.
- `on A orStart` becomes `IChange<A>, IOrStart<A>` for a `perTenant` aggregate. It starts the aggregate on its first change: a generated `Start` raises `Started`.

**Fields** are the input, as members of the change record (`IValidatable`). The aggregate's id comes first for `on`.

**Texts:** `label en "Return the bike"` names the command (`command.<Name>` in `messages.ts`), and `help en "The ride is priced at
once."` says above its form's inputs what running it does (`command.<Name>.help`, D-91). Without `help` there is no such text.

**The behaviour** is generated in this order:

1. The from-state check of `transitions`: `RequireTransitionTo`, or an explicit check when the command allows fewer from-states than the lifecycle.
   A command may move to one of several states (D-67): `transitions ManagerApproval -> Ordered, FinanceApproval`, and its
   events choose with `emits … when` (`emits SentToFinance when amount > 10000 { … }`, `emits OrderPlaced when amount <= 10000
   { … }`). The lifecycle gets an edge to each target, and the behaviour checks the from-state (`State.NotAllowed`, naming the
   targets). `tarol check` refuses a target no event of the command moves to, and an event that moves to a state that is no
   target. That the conditions cover every case is the model's to say: when none holds, the command stays where it was.
   A step may stay in its state (`transitions Draft, Published -> Published`, publishing again; D-73): the lifecycle gets no
   edge for it, and the behaviour checks the from-states itself.
2. Each `let`, in order: a value computed once (below).
3. Each guard, in order. A failing guard returns its error.
4. The events of `emits`, in order. Each mapping gives one event field its value. A required field must be mapped.
   `emits E when <condition>` raises `E` only when the condition holds; it reads the state the events before it left (an
   event applies at once), so one change can evaluate and then act on the result:
   `emits Evaluated { … }` then `emits Exceeded when exceeded and not proposed { … }`. A creating command's first event has
   no condition, and at least one event of a command has none (`skip when` says when nothing happens).
   `else emits F { … }` right after an `emits E when <condition>` raises `F` when that condition didn't hold (D-71):
   `emits Deviated when not ok { … }` then `else emits Answered { … }`, so exactly one of the two is raised, by one
   evaluation of the condition. It has no `when` of its own, and counts as the event without a condition.

**An entity that is there already.** `emits Damage.Repaired at input.damage` raises the event on the one with that id, 404 `Damage.NotFound` when it is gone. Skips, guards and
values of the command may name it: `skip when damage.cost == null`. The input is a required `Guid`; an event that `creates` takes no `at`.

**Copying inputs.** `emits E from input { … }` gives every field of `E` that has no mapping the input of the same name
(`f <- input.f`); a written mapping wins, and the braces may be left out when nothing else is mapped: `emits Renamed from
input`. The copy is checked like a written mapping (types, required fields), and `from input` that copies nothing is refused.

**A value computed once (D-76).** `let name = <expression>` gives a value a name for the rest of the command: its guards, `emits …
when`, mappings and later lets read it. It becomes a local variable, `var parsed = TextsRules.Parse(Draft);`.

```tarol
command PublishChecklist on Checklist {
  transitions Draft, Published -> Published
  let parsed = parseDraft(draft)
  guard readable: parsed.definition != null raises DraftInvalid
  emits Published { definition <- parsed.definition  itemCount <- parsed.items }
}
```

- It is computed after the frozen state, `skip when` and the transition check, and before the first guard, wherever it is
  written in the command. `skip when` can't read it.
- It keeps its value while the command's events apply; a state field changes with each event.
- A guard that compares it, or a member of it, with `null` makes it present for the guards and events after it. A guard whose
  error is `confirm` doesn't: the user may answer yes.
- `tarol check` refuses a name the command knows already (a field, an input, a state, …), a `let` that nothing reads, the
  aggregate's entities (its events change them) and a `let` in a command `implemented in code` or with `does`.

**Value objects in mappings.** A value computed into a value-object field goes through `X.Create(…)`, and its violation is returned.

**Nothing to do.** `skip when <condition>` comes before the other checks. When it holds, the command succeeds without an event:
setting the same value again, or a repeated request.

```tarol
command SetAttendanceSettings on AttendanceSettings orStart {
  recordBroughtBy: Bool
  skip when recordBroughtBy == input.recordBroughtBy
  emits Changed { recordBroughtBy <- input.recordBroughtBy }
}
```

**Found by key.** `command CountRide on BikeDay key (input.bike, input.day) orStart { … }` finds its target by `IdOf(…)`, with
no id input.

| Form | C# | Missing target |
|---|---|---|
| without `orStart` | `IChange<T>` with `Id<T> IChange<T>.Target => T.IdOf(…)` | the pipeline answers `T.NotFound` |
| with `orStart` | `ILoads<T>` | loads it, or starts it with `Begin(…)` |

**Data from the load.** `loads role: EntryRole by "EntryRoles.Of"` reads a value for the decision with a hand-written function
`(IAggregateReader, ChangeContext, CancellationToken) -> ValueTask<T>`. The change becomes `ILoads<T, TData>`, and the behaviour
gets the value as `role`; guards, `let` and mappings read it. The command finds its aggregate by id or by `key`: `tarol check`
refuses `loads` on a creating command and on a `perTenant` aggregate.

**Interfaces.** `implements IAttendanceChange` adds an interface that hand-written code hooks into, such as row rules on an
interface.

**An existing behaviour.** `does Unlock(input.confirmed, currentUser, now)` calls an `extern aggregate`'s behaviour. The arguments
are checked against its parameters and passed as C# expects them:

| Model value | Parameter | C# |
|---|---|---|
| an id | `Guid` | `.Value` |
| a value object | its base | `.Value` |
| `Option<V>` | nullable base | `.Map(…).ToNullable()` |

The arguments can also be `Child.status`, a field of a `reads` aggregate (`context.Read<Child>().Status`), a loaded value, or an
extern constant.

**Guards on a read aggregate.** A guard, and a mapping of `emits`, may read the fields and the state of an aggregate the command
`reads` (a mapping copies the value into the event, e.g. an asset type's policies into a new asset). The behaviour then receives
it (D-25):

```tarol
command IssueInvoice creates Invoice {
  rental: Rental
  …
  reads Rental at input.rental
  guard returned: Rental.state == Returned raises RentalNotReturned
}
```

becomes `if (rentalAggregate.State != RentalState.Returned) return Error.Conflict(InvoiceErrors.RentalNotReturned);` in
`Invoice.IssueInvoice(Id<Rental> rental, Euro amount, Rental rentalAggregate, DateTimeOffset now)`. A read at an optional input
(`account: Account?`, `reads Account at input.account`) is an optional reference: the change gets `[Read] Option<Id<Account>>`,
none reads nothing, an id must exist (422 `Account.NotFound`; Tarol-Net N-21, 0.1.0-preview.14). `tarol check` refuses the
fields of an `optional` read (it may be missing) and of a read at an optional input (it may be absent), of one of two reads
of one type (it can't say which), and a bare state name that two reads have (`Team.Retired` says which).

**What the aggregate stores (D-96).** `at` says who names the aggregate that is read. `at input.rental` is the caller's choice: an input
of the command. `at rental` is a field of the command's own aggregate: the state says which one, and the command has no input for it.

```tarol
command ReduceInvoice on Invoice {
  amount: Euro
  reads Rental at rental
  guard unpaid: state == Open raises PaidAlready
  guard withinTheRide: Rental.amountDue != null and input.amount <= Rental.amountDue raises MoreThanTheRide
  emits Reduced from input
}
```

becomes `ReduceInvoice(Id<Invoice> Invoice, Euro Amount) : ILoads<Invoice, Rental>`. Its `Load` loads the invoice, then the rental of
`existing.Rental`, and answers 422 `Rental.NotFound` when that one is missing; the behaviour receives it as it does any read
(`Invoice.ReduceInvoice(Euro amount, Rental rental)`).

- A bare name is always the field. Beside an input of the same name `reads Rental at rental` still reads the stored one, and
  `input.rental` is what the caller sent.
- At an optional field (`rental: Rental?`) none reads nothing and an id must exist; with `optional` the aggregate may be missing. Both
  have no fields for a guard, and a hand-written behaviour or guard receives `Rental?`. A derived member that is a reference works as a
  field does.
- It works in a command with an HTTP entry, in an `internal` one and in a reaction, when the aggregate is found by its id or by a `key`
  without `orStart`. A change loads one thing beside its aggregate, so `tarol check` refuses a second stored read, one beside
  `loads` or a guard that asks a list, and one on a `perTenant` aggregate or with `orStart` (N-63). Reads at inputs and of the tenant's
  one (`reads Settings`) may stand beside it.
- What to write where it is refused: take the id as an input and compare it (`reads Rental at input.rental`, `guard same: input.rental ==
  rental raises …`; at an optional field `guard same: rental != null and input.rental == rental raises …`). A scheduled command has no inputs: let its event carry the id, and read it in a command that reacts to the event.
- A creating command has no state, so it reads at an input. A reaction maps the event's value to an input first. `at` follows no
  reference: for `at rental.bike` keep that id in the aggregate too, for `at input.rental.bike` take it as an input and compare it with
  the rental's. It takes no part of an input either (`at input.place.rental`).
- The OpenAPI document lists a 201 beside the 204, as for every change that loads its aggregate itself; the command never answers it (N-63).

**Guards that ask a list (D-58).** A guard may ask a reverse question about the command's aggregate, `this`: how many rows of
a list of the context refer to it. The change counts them before it decides (Tarol-Net's reading changes, N-37):

```tarol
command ClearSeenRentalNotes on Rental {
  guard settled: not any(Invoices where rental == this and state == Open) raises RentalNotSettled
  emits SeenNotesCleared { at <- now }
}
```

becomes `ClearSeenRentalNotes : IReads<Rental, QueryRows, long>` with `Read(QueryRows reader, Rental rental, …) =>
reader.Count<InvoicesRow>([new ColumnFilter("rental", rental.Id.Value), new ColumnFilter("clear_seen_rental_notes_settled_where",
true)], cancellationToken)` and `Execute(Rental rental, long data, …) => rental.ClearSeenRentalNotes(data, context.Now)`; the
behaviour takes the count as `invoicesCount` (`<list>Count`) and fails the guard with `if (invoicesCount > 0) return …`.
`any(…)` is a count above 0, `count(…)` the number (`count(Components where system == this) < 3`), and the question may stand
anywhere in the guard's condition, also inside `or`. The question names the list, the one column of it that refers to the
command's aggregate (`rental == this`) and a condition over that list's columns as a rollup's `where`; the condition becomes a
Bool column of the list's row (`ClearSeenRentalNotesSettledWhere`), so the list needs its next `version`.

- The count is read before the change and is not part of its commit: a list lags its commits (by the projection's lag), and a row
  written while the change runs is not counted. A finding reports what slipped through (`component-of-retired-system`).
- While the list's projection builds, the command answers 503 `Projection.Building`, as the list does.
- `tarol check` refuses a second question in one command's guards, a question in a creating or `orStart` command (no stream to
  ask about yet) or next to `loads`, a condition the list's row can't hold (as a rollup's), an input named like the count, and a
  test whose commands ask two lists. A question anywhere else than a guard or a finding's `when` is refused.
- **In tests** the generated test projects the asked list from its store (`ProjectionTest<InvoicesRow>.Over(test.Store)`,
  `test.WithServices(asked.Services)`) and catches it up before each step that asks it. A hand-written `ChangeTest` that runs the
  command does the same, or the pipeline refuses it (`ChangePipeline.Services`).

**Hand-written behaviour.** `command X on A implemented in code` generates the change and declares `public partial Result X(…)` on the aggregate. The behaviour is yours. The same applies to `guard g implemented in code raises E` (`private partial bool G(…)`).

**Other members:**

| Member | Generates |
|---|---|
| `reads Child at input.child [optional]` | `[Read] Id<Child> Child`: the pipeline loads it and answers `Child.NotFound` when it is missing. The behaviour receives the `Child` only when it reads its fields (a hand-written behaviour always does), as `child`, or `childAggregate` beside an input `child`; two reads of one type come by member (`context.Read<Child>(nameof(Child))`), and then `Child.<field>` is refused as ambiguous. `tarol check` refuses an `at` that is no such input, or one of another type |
| `reads Child at child [optional]` | the one the aggregate's field `child` names, never an input: `ILoads<T, Child>`, whose `Load` loads the aggregate and then the child (D-96, above) |
| `reads Settings [optional]` | `[Reads<Settings>]` (`(Optional = true)`): the tenant's perTenant aggregate, without an input; optional: the tenant may not have one yet, the behaviour gets `Settings?`. `tarol check` refuses it for an aggregate that isn't perTenant |
| `reactsTo Rental.Returned [after dueField] { input <- event.x … }` | `[OnEvent<Rental.Returned>]` factory (a reaction; `after` → `DueAt`); no HTTP entry |
| `reactsTo Assets.Asset.Created { asset <- event.asset … }` | a reaction to another context's `published` event (D-40), `[OnEvent<global::…>]`; a mapping to the command's aggregate (`asset <- …`) picks the aggregate to change; both contexts share one project (D-41) |
| `reactsTo A.E for each x in event.list [where c] [times n] [numbered i] { … }` | a fan-out (N-8): a factory that returns `IEnumerable<C>`, one change per element (below) |
| `reactsTo A.E for each x in List [where column == value and …] { … }` | a fan-out over a list's rows (N-8, D-55): a factory that reads `QueryRows` and returns `IAsyncEnumerable<C>`, one change per row (below; Tarol-Net after 0.1.0-preview.20) |
| `schedule "0 2 * * *" zone "Europe/Berlin" [perTenant]` | `[Scheduled]` factory (a job); no HTTP entry, no inputs |
| `internal` (after the aggregate) | no HTTP entry: run by jobs, reactions, sagas in process |
| `label en "…"` | the command's text in the UI catalogue |

**Default routes**, with `routePrefix` before each:

| Command | Route |
|---|---|
| creation | `POST /<aggregates>` |
| change | `POST /<aggregates>/{<aggregate>}/<command-in-kebab-case>` |
| change of a `perTenant` aggregate | `POST /<aggregates>/<command>` |

A route written with `route` is taken as it is, without `routePrefix`: write the prefix too (`route POST "/api/orders/copy"`).
`tarol check` warns about a written route of a command, view or list outside the prefix (D-72).

Idempotency is Tarol-Net's protocol (`Idempotency-Key`). A command needs no request-id field.

**Timed reactions.** `reactsTo A.E after dueAt { … }` runs the change when the event's `dueAt` is reached (Tarol-Net's
scheduled reaction, `[OnEvent<A.E>(DueAt = nameof(global::<Namespace>.A.E.DueAt))]`). `dueAt` is a required `DateTime`
field of the event: an optional state field gets it through `apply dueAt <- event.escalateAt`. The rentals example's overdue
check runs a day after the start this way. By the time a timer, or any reaction, runs, the aggregate may have moved on: a
reaction should then succeed without an event (`skip when state != Active`), since a refusal is retried and ends as a dead
letter. `tarol check` warns of a reaction into an aggregate with `frozen` states that doesn't say `unfreezes` (the frozen
check comes first, so it would refuse before its `skip when`).

**Every state is reachable.** The lifecycle's edges are the commands' `transitions`. A state that no `transitions` leads to
from an initial or entry state is refused (Tarol-Net's TPRM017 would refuse the build), also when an event of a command
without that transition moves there.

**Fan-out.** A reaction runs its change once for each element of a list the event carries:

```tarol
command CreateFixedChild creates Asset internal {
  parent: Asset
  name: AssetName
  assetType: AssetType
  reactsTo Asset.Created for each child in event.fixedChildren times child.count numbered n {
    parent <- event.stream  assetType <- child.assetType  name <- event.name + " · " + n
  }
  emits Created from input
}
command EndQualityEvent on QualityEvent internal {
  at: DateTime
  reactsTo FlowWatch.Recovered for each g in event.left where g.qualityEvent != null { qualityEvent <- g.qualityEvent  at <- event.at }
  emits Ended { end <- input.at }
}
```

- `for each x in <list>` names the element; the mappings read it (`x.member`) beside `event.…`.
- `where <condition>` skips the elements it fails; an optional it compares with `null` is present in the mappings.
- `times <whole number>` repeats the change for an element; `numbered n` counts the changes from 1 across all elements.
- The generated factory is a `foreach` that `yield return`s each change; Tarol-Net runs each through the pipeline with its
  own idempotency key. A value object input is made as it is (`new AssetName(…)`) and validated with the change.
- `tarol check` refuses a list that is no list, a `where` that is no condition, a `times` that is no whole number, a name
  the factory uses (`e`, `recorded`, `repeat`) or a field has, a mapping of another type, and `after` with `for each`.

**Fan-out over a list's rows** (D-55). When the event doesn't carry the list, a reaction reads the rows of a `list` whose
columns hold the event's values, and runs its change once per row:

```tarol
command ApplyPolicy on Asset internal {
  policy: Policy
  reactsTo AssetType.PolicyAdded for each a in Assets where type == event.stream and state == Active {
    asset <- a.id  policy <- event.policy
  }
  emits PolicyApplied from input
}
```

```csharp
[OnEvent<AssetType.PolicyAdded>]
public static IAsyncEnumerable<ApplyPolicy> From(AssetType.PolicyAdded e, RecordedEvent recorded, QueryRows rows)
    => rows.Rows<AssetsRow>([new ColumnFilter("type", recorded.StreamId), new ColumnFilter("state", AssetState.Active)]).Select(a => new ApplyPolicy((Id<Asset>)a.Id, e.Policy));
```

- `for each x in <List>` names a list of the context, or of another context as `<Context>.<List>` (a bare name another
  context alone has is read too). The row is `x`: the mappings read `x.id` and its columns (`x.<column>`) beside `event.…`.
- `where <column> == <value> [and …]` keeps the rows whose column holds the value: one `ColumnFilter` per comparison, by
  the stored column's name (`snake_case`). The value reads the event (`event.stream`, `event.x`), a literal, an enum member or
  a state of the list's aggregate. Without `where` every row of the event's tenant is read.
- Tarol-Net's `QueryRows` waits until the list's projection has handled the event, reads the event's tenant page by page,
  and runs each change with its own key (reaction, event, target): a retried event replays the rows that ran. A change that
  loads its aggregate itself (`loads`, `reads X at x`, `key … orStart`) says its target for this (`IChange<Asset>.Target => Asset`).
- The host needs the list's projection in the reaction worker's process (`AddProjections`, read models); another context's
  list needs both contexts in one project (`projects`, D-41), as a reaction to its events does.
- `tarol check` refuses: a creation (Tarol-Net's TCHG006: each change is keyed by the aggregate it changes); a change of an
  aggregate without a key that doesn't say which aggregate each row changes (`asset <- a.id`); a column the list doesn't
  have; a column that holds several values (a list), a record, a duration or personal data in `where`; a comparison that is
  not `column == value`, compares two columns or reads the row; a value of another type than its column, or personal data;
  `times`, `numbered` and `after`; a column read in a mapping that may be absent, holds several values or is personal data;
  the name `rows`; a bare list name two other contexts have.
- It needs Tarol-Net after 0.1.0-preview.20 (its N-8 reading reactions, unreleased); a model without it generates the same
  code as before.

## 6. Reads

```tarol
view RentalDetails of Rental { shows all }          // or: shows rider, bike, state, damages
list MyRentals of Rental {
  route GET "/my/rentals"
  columns bike, startedAt sort descending default, returnedAt, state
  forCaller rider            // [FromClaim("sub")]: the caller's own rows; over a List<User>, the rows that list the caller (IListScope)
  filter state
}
list Invoices of Invoice {
  columns rental, rental.bike from StationRentals sort default, amount, state   // rentalBike: copied, kept in step
  filter state, rentalBike
  search rentalBike          // ?q=: the rows where the text contains it (D-94)
}
```

**Views.** A `view` becomes `IView<Rental, RentalDetails>` with `From(Rental)`. Its route defaults to `GET /<aggregates>/{<aggregate>}`, followed by `/<view>` for every view after the first.

- `shows all` lists every field, the state and the entities. An entity becomes a nested item record. `shows a, b` may name
  a derived member (L6, D-56): the view record has it, read from the aggregate's computed member when the view is read.
  A `hidden` derived member is refused (the view would write what the aggregate keeps out of JSON).
- `title reason` names the member that heads the view's detail (Tarol-Svelte S-16, D-52): a member the view shows, holding one
  value (a field, the state or a derived member; not a list, a record or an entity set); the manifest's read has `title`.
  A derived title is shown by `shows all` too (`derived name: String = device + " · " + channel` … `view SensorDetails of
  Sensor { shows all  title name }`: the view record ends with `string Name`, D-56); with `shows a, b` it must be among them.
  Without a title the detail is headed as before (the picker list's first text column, else the screen's title).
- The title names the aggregate's rows in a reference picker too (S-19, D-57): when the picker list has the title as a
  column and it is a text or a reference, `pickers.<Aggregate>.label` is that column; a reference adds `labelRef`, the
  aggregate it refers to, whose picker names the row. Otherwise the label is the list's first text column.
- A view that shows personal data is `Sensitive = true` (an access log).
- An absent value is `Option<T>`.
- `restricted` makes `Restricted = true`, readable only through an explicit grant (`can read <View>`). A role that reads the
  aggregate only `where` a condition holds then reads the view for those rows (§7, row rules).

**Lists.** A `list` becomes three things:

- a projection row `[Projection("my-rentals", Version = n)] MyRentalsRow`, with `Empty` and one `When` per event that sets a column. A column takes its value from the event field of the same name, and the state from the event's `-> State`. A column also follows the event's `apply` on its field, and a list column its `add`, `update` and `remove`.
- a `Sort` enum.
- an `IQuery<MyRentalsRow>` with `[Endpoint("GET …")]`. Its route defaults to `GET /<list-in-kebab-case>`.

Columns in a row:

- A column is scalar: a value object is stored as its base value, a reference to another aggregate as its `Guid` (so a list filters by it), and an absent value as `null`.
- A column may be a list (D-29):

  | Field | Row member | Stored | Filter |
  |---|---|---|---|
  | `List<Tag>` (a value of `String`, `Text`, `Int`, `Long` or `Guid`), `List<String>`, `List<Int>`, `List<Long>`, `List<Guid>`, `List<User>` | `string[]`, `int[]`, `long[]`, `Guid[]` (a value object as its base value) | an array column | a set filter from the repeated key (`?tags=a&tags=b`: the array shares a value with the set; N-19) |
  | `List<Kind>` (an enum) | `Kind[]` | an array column of numbers | as above |
  | `List<Team>` (a reference) | `Guid[]` | an array column | as above |
  | `List<FrameworkUse>` (a record), or a list of `Decimal`, `Bool`, dates and times | `IReadOnlyList<T>` | the row's JSON only | none: it is returned, not filtered |

  A list column is never a sort and holds no personal data.
- A column may be **`hidden`** (D-91): `columns name, mayCreate hidden, state`. The row, the endpoint and the filters stay as they
  are; the manifest says it (`{ "name": "mayCreate", "hidden": true }` instead of the name), and the default list doesn't show the
  column. It is for what the app reads from the row, e.g. for a cell of its own. **It hides nothing from who reads the list**: the
  value is in the answer. What a person must not read is kept out of the columns, or the list is for those who may. It needs no
  `version n`. `tarol check` refuses it on a sort (nobody can sort by what isn't shown), on a copy (made to be shown with its
  reference), on the column that names the rows in a picker, and on every column of a list.
- A row is built from events, and holds only its columns. A column's `When` replays the event's statements on its field
  (`OverdueFee = e.Fee`, `[.. History, new RentalNote(e.At, "overdue", false)]`), so they may read the event, the element
  (`n => …`), enum members, constants, and the columns the row holds as the aggregate does: a builtin, an enum or a list of
  records (`apply total <- total + 1`). A value object or reference column is its base value in the row, so it can't be read
  there. A statement may not read a column the event changed before it (the row would read the old value). One statement per
  event and column, and not beside a same-name event field.
- A `derived` member can be a column (D-30): `derived noteTexts: List<String> = map(history, n => n.text)` in
  `columns …, history, noteTexts` becomes `public string[] NoteTexts => [.. History.Select(n => n.Text)];` in the row, a computed
  column Tarol.Queries stores like any other (here an array column). It reads only columns the row holds as the aggregate does,
  and is never a sort. Its value is recorded in the lock: changing it needs `version n`.
- `filter` on an array column is a set filter: the query member is a nullable array (`string[]? NoteTexts`) that Tarol-Net
  reads from the repeated key (N-19, Tarol-Net 0.1.0-preview.13). A list of records can't be filtered.
- A filter is the query parameter of its name. Every list endpoint reads `sort`, `limit`, `after`, `offset`, `count` and `facets`
  itself, so `tarol check` refuses a filter with one of these names; a column may have it.
- **`search name, key`** (D-94) lets a person find rows by a part of a text: the list gets the query parameter `q`, and lists the rows where
  one of these columns contains it, beside its filters, sort and pages. The manifest's read has `"search": ["name", "key"]`, in this
  order, and the screen a box above the list.
  - It becomes `[Contains(nameof(ComponentsRow.Name), nameof(ComponentsRow.Key))] string? Q` of the query. Upper and lower case are equal (`É` and
    `é`, not `é` and `e`), no character is a wildcard, an empty text finds every row, and more than 100 characters are 400.
  - A column searched is a text (`String`, `Text`, a value of them), also an optional, derived, copied or `hidden` one. `tarol check` refuses
    a number, an enum or a list (filter it), a reference (copy a text of it: `maker.name`, and search `makerName`), a `User` (the row holds
    the id, not the name) and personal data (the row keeps it sealed). A list with `search` can't filter by a column `q`.
  - No new `version` of the list: nothing else is stored. The database reads the tenant's rows one by one, which is fine for some ten
    thousand. For one box over several aggregates, for more rows, or for results by rank there is global search (§15). In production
    PostgreSQL must be built with ICU, as the official images are.
- A column may be **copied** from the row of the referenced aggregate's list (D-34): with `system: SoftwareSystem` among the
  columns, `system.name` is a column `systemName` that Tarol-Net keeps equal to that system's row (`[From<SystemsRow>(nameof(System),
  nameof(SystemsRow.Name))]`; a rename re-copies into every row that references it). It sorts and filters like any column, and
  it may copy a copy (a link's `source.systemName`). It reads the one list of the referenced aggregate with that column;
  `from Systems` names one where several have it (without it, the one marked `picker`, D-64), `as` names the copy. It copies a stored scalar column, never a derived one,
  a list or personal data. Until the referenced row exists the copy is empty (`""`, `null`, the default). The lock records
  where a copy comes from, so adding or changing one needs `version n`.
- A column may be a **rollup** (N-23, D-50, D-59): computed from the rows of another list of the context that refer to the
  row, kept in step by Tarol-Net in the batch that changes either row, whatever the order of their events.

  ```tarol
  list StationRentals of Rental version 4 {
    columns bike, startedAt sort default, state,
      count Invoices by rental where state == Open as openInvoices sort en "Open invoices" de "Offene Rechnungen",
      collect Invoices.id by rental as invoices en "Invoices",
      max Invoices.amount by rental where state == Open as largestOpenInvoice,
      min Invoices.state by rental as lowestInvoiceState,
      count AccessoryLoans by rental where rentalState != Returned as accessoriesOut,
      max Invoices.amount by rental where state == Open within follows where state == Returned as journeyLargestOpenInvoice
    filter openInvoices, invoices, largestOpenInvoice, lowestInvoiceState, journeyLargestOpenInvoice
  }
  list AccessoryLoans of AccessoryLoan { columns rental, accessory, tag sort default, rental.state as rentalState from StationRentals }
  ```

  | Rollup | Row member | Column |
  |---|---|---|
  | `count Invoices by rental [where …] as openInvoices` | `[Count<InvoicesRow>(nameof(InvoicesRow.Rental), Where = …)] public int OpenInvoices` | an `Int`: filters, ranges and sorts |
  | `collect Invoices.<column> by rental [where …] as …` | `[Collect<InvoicesRow>(nameof(InvoicesRow.Rental), nameof(InvoicesRow.<Column>), …)] public T[] …` | a list of the column's values (its elements, for a list column), distinct, in the store's order: a set filter, never a sort |
  | `collect Invoices.id by rental as invoices` | the same over `nameof(InvoicesRow.Id)`: `Guid[]` | a list of references to the rows (`List<Invoice>`): the UI links them |
  | `max Invoices.amount by rental [where …] as largestOpenInvoice`, `min …` | `[Max<InvoicesRow>(nameof(InvoicesRow.Rental), nameof(InvoicesRow.Amount), …)] public decimal? LargestOpenInvoice` (`[Min]`) | the highest or lowest value of the column, the column's type made optional (`Euro?`): absent when no row has a value; filters and ranges, never a sort yet (N-38) |
  | `max … by rental [where …] within follows [where state == Returned] as …` (`min`) | the same with `Within = nameof(Follows), WithinWhere = nameof(StationRentalsJourneyLargestOpenInvoiceWithin)` | also over the rows below this one through its own reference `follows`, to any depth (D-63) |

  `by` names a column of that list that holds this aggregate's id: a reference, an optional one, or a list of them (a row
  that lists the id twice counts once). A collect gathers texts, whole numbers or references (Tarol-Net's array columns), not
  an enum, a decimal, a date, personal data or a list of records; it leaves absent values out. A max or min compares an enum by its
  declaration order (`Open` before `Paid`, whatever the names), a number (`Int`, `Long`, `Decimal`), a `Date`, a `DateTime` or
  a text (ordinal), or a value object over one of them; not a list, a record, a `Bool`, a reference, the id or personal data.
  A max or min may read a max, min or count of the other list, and `by` (or `and … on`) its collected references: a rollup
  over a rollup (D-64), recomputed when the other list's rollup changes; a chain that comes back to its own list (A over B over
  A) is refused. `as` names the rollup, the texts after it label it (`field.<Aggregate>.<name>` in `messages.ts`).

  `where` is a condition over that list's own columns, read as its row holds them (a builtin, an enum, the state, a list of
  records, a derived column, or a copy: `rentalState != Returned` reads the rental's state the loan copies, and compares it
  with that aggregate's states; Tarol-Net keeps the rollup in step when the copy changes upstream). Tarol-Net filters by a Bool column of the counted row: a condition that is one
  (`where active`) is used as it is; any other becomes a computed column of that row, named `<list><Rollup>Where`
  (`stationRentalsOpenInvoicesWhere` in `InvoicesRow`). So adding or changing a rollup changes both lists' rows: the lock asks for
  the next `version` of each (it records a rollup as `count Invoices by rental where state == Open`, and the condition as a
  derived column of the counted list). The host projects both lists (`AddModules()` registers every projection); while the
  counted list rebuilds, the counting list answers 503. Not offered: sums, a sort by a max or min (N-38), a rollup over
  another context's list, transitive closures over links, the value of the nearest row above that has one (`cannot-say.md`).

  `within parent` (D-63, a max or min only) names a column of **this** list that refers to its own aggregate: the row the
  row lies inside. The value then also covers the rows that refer to every row below this one, to any depth: a space earns the
  levels of the spaces inside it. `where` after it is a condition over this list's columns that a row below must meet to be
  entered, with the rows below it (`within parent where state == Active`); the row itself always counts. It becomes a computed
  Bool column of this list's row (`<list><Rollup>Within`) unless it is a Bool column. A loop in the hierarchy ends (each row
  is read once). `tarol check` refuses it on a count or collect, a column the list doesn't have, a reference to another
  aggregate, a copied column and a rollup; the lock records it, so changing it needs the next `version`.

  `by spaceType on type` (D-64) matches the other list's column against a reference of **this** row instead of its id: a
  space earns the needs of its type. `and sites on site` adds a second pair that must match too: a reference, an optional
  one or a list of references of the other list (a copied one, or one another rollup collects) holding this row's `site`. So
  `max SpaceTypeNeeds.protection by spaceType on type and sites on site where state == Active within parent where state ==
  Active` is the highest level the active needs of the space's type at its site require, on the space and the active spaces
  inside it. `by id on process` reads the other list's own row whose id this row's `process` holds: `collect Processes.sites by
  id on process where state == Active as sites` keeps the sites of a need's process while it is active (a list can't be
  copied). `on` names a reference this list holds itself (not copied, not a rollup); every kind of rollup takes it, and
  `within` too. A write on the other side recomputes every row holding the value (a type need, every space of that type).
- A sort column must be required and not personal data.
- `version n` is the projection's version. Raise it whenever the columns change; it rebuilds.
- `picker` marks the list a form's reference picker searches for its aggregate (Tarol-Svelte `CommandForm`). An aggregate with
  one list needs none; with several, a command that takes a reference to it over HTTP (`Id<X>`, `X?`, `List<X>`) is warned
  until one says `picker`, and two lists that both say it are an error. The picker names a row by the list's first text
  column (a warning if it has none). It changes no C#. Without a picker a form asks for the id as text.

**Lists and conditional reads.** Row rules don't run on lists in Tarol-Net. So when some role may read an aggregate only `where` a condition holds, every list of that aggregate is `Restricted`. A role then gets `MayRead<A, List>()` only in two cases: it may read without condition, or its condition says exactly "my rows" (`rider == currentUser` for a list with `forCaller rider`, `any(handlers, h => h == currentUser)` for `forCaller handlers`; also as a side of an `or`, or with `rider != null and …`).

### Operations: entries that change nothing (D-75)

An `operation` is an HTTP entry that neither changes an aggregate nor reads stored data: it asks another system, makes a
document or tries something out. Its behaviour is always hand-written.

```tarol
operation DraftChecklist implemented in code {
  route POST "/api/checklist-draft"
  request: AiRequest
  source: ChecklistSource?
  returns DraftResult
  raises AiUnavailable
}

operation RunPdf implemented in code {
  route GET "/api/runs/{run}/pdf"
  run: Run
  trail: Bool = false
  reads Run at input.run
  returns File "application/pdf"
}

error AiUnavailable unavailable en "The AI service does not answer."
role Admin { can execute DraftChecklist, RunPdf }
```

- **Route.** `POST /<operation-in-kebab-case>` below the `routePrefix` unless `route` says otherwise.
- **Input.** The fields, checked as a command's are. On `GET` the fields outside the route are the query string, so they are
  single values. `= value` is what a field is when the client leaves it out: a constant of a `Bool`, a number, a text or an enum.
- **`reads X at input.x`** loads the aggregate before the code runs: 404 when it is missing, 403 unless the caller's role
  `can read X`, with its `where`. The code gets it with `context.Read<X>()`.
- **`returns`** a record, an `extern record`, a value or a list (JSON), or `File "<content type>"`, a download; without it the
  answer is 204.
- **`raises`** the errors the code may answer with. `tarol check` can't see the code: an error that isn't declared is answered
  too, and logged.
- **What it generates.** `Operations/<Name>.Operation.cs`: the input record and the partial class `<Name>Operation` with its
  entry; the grant (`May<Name>()`); the JSON types; an OpenAPI operation, from which tarol-codegen writes
  `api.operations.<name>(…)`. The hole is the other half of the class: `Run`, and a constructor that takes the services. It stands
  in the context's project, so a service only the host has is an interface there.
- **What it doesn't do.** It changes nothing by itself: to change an aggregate the code runs a command through Tarol-Net's
  `ChangePipeline`. It isn't idempotent: a repeated request runs again. No form and no screen is generated.
- **`tarol check` refuses** an operation without `implemented in code` or without a role that may execute it; `emits`,
  `transitions` or `guard` in it; a grant with `where`; personal data in an answer when it reads no aggregate; an optional answer;
  a list or record in a query string; and two entries of the context on one route, commands, views and lists included (a warning when
  they are in two contexts, which may have a host each).

## 7. Access

```tarol
role Rider claim "rider" en "Rider" {
  can execute StartRental
  can execute ReturnBike, ReportDamage where rider == currentUser raises NotYourRental
  can read Rental where rider == currentUser
}
```

- **The role map.** A role becomes `roles.Role("rider").May<StartRental>()…` in `<Context>Security.Map`. `can read Rental` becomes `May<Read<Rental>>()`, and `can read <View or List>` becomes `MayRead<A, V>()`. The claim defaults to the role's name in kebab case.
- **Row rules.** A `where` becomes a row rule `ChangeHandler<ReturnBike, Rental>`. It denies with the `raises` error (`Auth.Forbidden` without one) unless one of two things holds: the caller holds a role that grants the command without condition, or the caller holds a role whose condition holds; the second is a grant of the rule itself, not of the role map. A restricted view that such a role names (`can read RentalReceipt` beside `can read Rental where rider == currentUser`) gets a rule of its own, `RentalReceiptViewRule : ViewHandler<RentalReceipt, Rental>`, and so does each photo it shows: it grants the view to that role where that role's condition holds. A role's condition is never lent to another role: a caller with a second role that reads every rental still reads only the receipts of their own. **The host registers the rules with `services.Add<Context>Rules()`** (`tarol generate` prints the step). Without it a grant with a `where` grants nothing: the command and the read are 403 for that role, and in Development a host with an entry nobody else may use doesn't start. The same call registers the finding scopes (§14) and list scopes.
- **Its own context.** A role grants what its own context declares; `can read Billing.Invoice` in another context is refused. Write a role with the same `claim` in that context.
- **What a `where` may read.** It reads the aggregate's fields and `currentUser`. It reads no input and no clock.
- **Ungranted entries.** `tarol check` reports a command with an HTTP entry that no role may run, and a read no role may read. Tarol-Net would refuse to start such a host in Development.

### A fresh sign-in (D-88)

```text
command ReleaseVersion on Checklist {
  signIn within 5 min with secondFactor
  …
}
```

Whoever runs the command signed in at most that long ago (whole seconds, `1 s` to `1 d`), and `with secondFactor` with a second factor, one of those the
host accepts (`mfa` and `otp` by default). `with hwk, mfa` names the factors this command accepts instead: `hwk` a security key or passkey,
`swk`, `mfa`, `otp`, `sms`, `sc` a smart card, `fpt`, `face` (`amr` values, RFC 8176), or `email`: a one-time code that Tarol-Net sends to the person's address, for an
identity provider without a second factor. It is the weakest, so a command must name it, and the host sets it up (`AddSmtpMail`,
`AddSignInCodes`; Tarol-Net's skill `tarol-sign-in-codes`). The rule
belongs to the command, whatever role grants it, and is asked after the grant. It generates
`roles.FreshSignIn<ReleaseVersion>(TimeSpan.FromSeconds(300), secondFactor: true);` in `<Context>Security.Map`. A person whose sign-in is too old
gets 401 with a challenge; Tarol-Svelte's forms then show "Sign in again". `tarol check` refuses it twice on a command, and on an
`internal` one. The generated tests don't ask for it: a step `by rita` has no sign-in time. The identity provider must put `auth_time` and
`amr` into the access token (Tarol.Security's README), else the command is 403 `Auth.NoSignInTime`.

## 8. Rules

```tarol
rule isLongRide(duration: Duration) -> Bool = duration > 8 h { example (9 h) -> true }
rule ridePrice(duration: Duration) -> Decimal implemented in code { example (31 min) -> 1 }
```

- **Formula.** A rule with a formula becomes `public static bool IsLongRide(TimeSpan duration) => …` in `<Context>Rules`.
- **Code.** A rule `implemented in code` becomes `public static partial decimal RidePrice(TimeSpan duration);`, a hole. The build fails (CS8795) until someone writes it.
- **Examples.** Every `example` becomes a test of the rule (`<Context>RulesExamples`), whether the rule is a formula or code.

## 9. Tests

```tarol
test ReturnPricesTheRide {
  given StartRental { bike <- "B-1" } by rita at 2026-11-02T10:00 -> ride
  when ReturnBike on ride by rita at 2026-11-02T12:00
  then emits Returned { amountDue <- 6 }
  then state Returned of ride
}
```

A test becomes an xUnit test in `<Context>.Tests/<Context>.Model.Tests.cs`. It runs Tarol-Net's real change pipeline on an in-memory store (`ChangeTest`, or `ReactionTest` when it runs reactions), and the stored state goes through the generated JSON.

**Given and when.** `given` must succeed. `when` is checked by the `then` lines that follow it.

| Part | Meaning |
|---|---|
| `on <binding>` | the aggregate to act on; the latest created one of that type when left out |
| `by <person>` | who runs it, with what their roles grant (below); `by system`, or no `by`: nobody's access is asked |
| `at <time>` | the clock |
| `-> <binding>` | names the created aggregate |
| `{ field <- value }` | the input; a literal, an enum member, a binding, or a list of them (`roles <- [Maker, Support]`, `installedOn <- [web]`, `tags <- []`) |

**Then:**

| Line | Checks |
|---|---|
| `then ok` | the command succeeded |
| `then error <Error>` | it answered that error |
| `then error "<code>"` | it answered that code (for the framework's own codes, such as `"RentalState.NotAllowed"`) |
| `then emits <Event> { field <- value }` | exactly one such event, with these values. The event is one of the aggregate the command before acts on (two aggregates may share an event's name); `X.Event` names one of its entities' events, or the aggregate itself. `tarol check` refuses an event or field that isn't there |
| `then state <State> [of <binding>]` | the aggregate's state |
| `then waits <Command>` | the reaction is due and has not run |
| `then runs <Command>` | its due rows run, nothing else does, and each succeeds |
| `then emits <Event> { … } -> <binding>` | after the reactions ran: names what a reaction created (D-86) |
| `then finding <code> [on <binding>] [at <time>]` | the finding holds for the item (the latest created one of the finding's aggregate when `on` is left out), read with today and now at `at`, else at the last step's time (§14) |
| `then no finding <code> [on <binding>] [at <time>]` | it doesn't; without `on`, for no item at all |
| `then list <List> row <binding> { column <- value }` | the list's row of that aggregate holds these values (D-61) |
| `then list <List> row where <column> == <value> [and …] { column <- value }` | exactly one row matches the filters, and it holds these values |
| `then list <List> [where <column> <op> <value> [and …]] count <n>` | the filters find n rows; `op` is `==`, or `>=`, `<=`, `>`, `<` on a column with an order (a range) |

`tarol check` refuses a value that doesn't fit its field or column: a misspelt enum member, a literal for an enum, `null` for
a required value, a literal of another type. It also refuses a value the command has no input for (the aggregate a command
changes is named with `on <binding>`, not as a value: `given ShipParcel on parcel`) and a step that leaves out a required input.
It refuses what the generated test has no aggregate for: a step that changes an aggregate no step before it created (`on
<binding>`), `then state` after a step that names none (a keyed step without `-> name`, a step on the tenant's `perTenant`
aggregate), `of` or `on` a name the test didn't bind, `then finding` when the test bound none of the finding's aggregate, and
a `then` line before any `given` or `when`. A command that `reads` the tenant's aggregate takes no input for it, in a test too.

**Lists (D-61).** A `then list` step projects the list from the test's store with Tarol-Net's `ProjectionTest<<List>Row>`
(its copies and rollups too), catches it up with the commands before it, and searches it as the API does: `==` is a
`ColumnFilter`, the others a `RangeFilter`, and a count is the page's `Total`. A row's values are as the row holds them: a
reference is its binding, a value object its value, an absent value `null`, a list column the items (in any order for a
`collect` rollup) or `[]`; a list kept in the row's JSON is compared empty only. `tarol check` refuses an unknown list or
column, a `where` on a list column, a range on a column without an order, a row without values or without a binding or
`where`, a count with values, and a `then list` before any command. Sorting is not said in a test.

```tarol
test StationRentalsCountOpenInvoices {
  given StartRental { bike <- "B-2" } by rita at 2026-11-02T10:00 -> two
  given ReturnBike on two by rita at 2026-11-02T12:00
  given IssueInvoice { rental <- two  amount <- 6 } by staff -> first
  then list StationRentals row two { openInvoices <- 1  invoices <- [first] }
  then list StationRentals where openInvoices >= 1 count 1
  then list Invoices row where rentalBike == "B-2" { amount <- 6 }
}
```

**Stored payloads (D-61).** A test of its own reads an event as an older version stored it, through the module's upcasters
and the event's JSON, as the event store reads it:

```tarol
test OverdueStoredWithoutAFee {
  when upcast Rental.MarkedOverdue from 1 { }
  then reads { fee <- 0  at <- 2026-01-01T00:00 }
}
```

`when upcast <Aggregate>[.<Entity>].<Event> from <n> { field <- value }` (the event's name when it was stored) is the stored payload: literals and lists of them under
the field names of version n (an enum member as the string it was stored as, `kind <- "Depot"`; a field the event has lost is
fine). `then reads { field <- value }` checks the fields of the event read, as `then emits` does: an enum member by its name,
so an upcast that writes a misspelt member as a string (`protection <- "Internl"`) fails the test instead of the first read
in production. A payload of version 1 of a version 3 event runs through both upcasters, so write one such test per stored
version. The test decodes with Tarol-Net's `EventCodec` and the module's registrations. `tarol check` refuses a version
the event's upcasts don't lead from, a name in a stored payload, `then reads` without a `when upcast` before it, and other
steps in such a test.

**Reactions and the clock (D-66).** `given` and `when` run the change alone; the reactions it causes wait. `then reactions`
runs every reaction that is due, and the ones their changes cause, until none is left. `later <duration>` moves the clock
forward, then runs them the same way, so a timed reaction (`reactsTo … after field`) comes due:

```tarol
test OverdueByItselfAfterADay {
  given StartRental { bike <- "B-3" } by rita at 2026-11-02T10:00 -> ride
  then reactions
  then state Active of ride
  later 1 d
  then emits MarkedOverdue { fee <- 50 }
  then state Overdue of ride
}
```

Such a test runs on Tarol-Net's `ReactionTest` (`Tarol.Sagas`) with the assembly's `GeneratedReactions.Set` (`Drain()`,
`Later(…)`). Every reaction must answer done: one that answers an error fails the test with its reaction and reason, rather
than being retried and ending as a dead letter. After either line, `then emits` reads the events the reactions committed, of
any aggregate (`Aggregate.Event` when two have an event of that name), and `then emits nothing` says they committed none;
`then state` and `then list` read the store as it is then. `tarol check` refuses either line before any `given` or `when`,
`later` with a duration that isn't positive, `then error` after them (a failing reaction fails the test already), and a test
that runs reactions where a command asks a list or a reaction fans out over a list's rows: `ReactionTest`'s pipeline has no
services to read a list with yet (Tarol-Net N-46).

**The order of reactions (D-84).** `then waits <Command>` says a reaction is due and has not run; `then runs <Command>` runs
that one alone, and what the others and its own changes cause keeps waiting. So a test can say what somebody sees, or does,
between two reactions:

```tarol
test TheInvoiceFollowsTheReturn {
  given StartRental { bike <- "B-13" } by rita at 2026-11-02T10:00 -> ride
  given ReturnBike on ride by rita at 2026-11-02T12:00
  then waits IssueInvoice
  then list Invoices count 0
  then runs IssueInvoice
  then emits Issued { rental <- ride  amount <- 6 }
  then list Invoices where state == Open count 1
}
```

After `then runs`, `then emits` reads what that reaction committed, as after `then reactions`. A reaction whose time hasn't
come (`after field`) doesn't wait yet: move the clock with the `at` of a step, or with `later`, which also runs everything
due. It fails the test when the reaction has nothing due. `tarol check` refuses a command that reacts to no event, and one of
another context: a test runs the reactions of its own. It runs on `ReactionTest`'s `Waiting()` and `Run(…)` (Tarol-Net N-52).

**What a reaction created (D-86).** A command names what it creates on its own step (`-> ride`). What a reaction creates is
named on the event it emitted, and the steps after it act on that name:

```tarol
  then runs IssueInvoice
  then emits Issued { rental <- ride  amount <- 6 } -> bill
  given SettleInvoice on bill by staff at 2026-11-02T12:20
  then state Paid of bill
```

It is the latest of its aggregate then, as with a step that creates. `tarol check` refuses the name where no reaction ran
before it, for a `perTenant` aggregate, and when the test has given it to something else already.

**Starting where another test ended (D-87).** `from <Test>`, as the first line, runs every step of that test first, with the
names it gave:

```tarol
/// The station takes the money for the invoice the reaction wrote, and nobody pays it twice.
test TheWrittenInvoiceIsPaidOnce {
  from TheInvoiceFollowsTheReturn
  given SettleInvoice on bill by staff at 2026-11-02T12:20
  then state Paid of bill
  when SettleInvoice on bill by staff
  then error "InvoiceState.NotAllowed"
}
```

A state is told once and used by many, and there is no second kind of test data beside the tests. The generated test holds the
steps in full, so it reads and fails on its own. The other test is one of the same context, in any of its files, and may start
from a third. `tarol check` refuses a test it doesn't find, a circle, and one that reads stored payloads.

**People and access (D-83).** `person <name>: <Role>[, <Role>]` declares somebody who plays in the tests:

```tarol
/// Rents bikes.
person rita: Rider
person rolf: Rider
person staff: StationStaff

test ARiderReturnsOnlyTheirOwnBike {
  given StartRental { bike <- "B-11" } by rita at 2026-11-02T10:00 -> ride
  when ReturnBike on ride by rolf at 2026-11-02T11:00
  then error Rental.NotYourRental
  when ReturnBike on ride by staff at 2026-11-02T11:05
  then ok
}
```

A step `by` a person runs with the claims of their roles, and the generated `<Context>Security.Map` and row rules decide it as
the host does. What no role grants answers `then error "Auth.Forbidden"`; a grant's own error (`raises NotYourRental`) is that
error; a refused `given` fails the test. Their name is the user (`currentUser`, an assignee).

- A person is one in the whole model, whatever context declares them: a test of another context may name them, and there the
  roles with the same claim count. Tools that show the model use the same people (Tarol Lens signs them in side by side).
- Once the model declares a person, `by` names a declared one or `system`; `tarol check` refuses any other name, so a misspelt
  one isn't a step whose access nobody checks. A model without people keeps its tests as they were: unchecked.
- `by system`, a step without `by`, and every reaction run unchecked, as in the product.
- `tarol check` refuses a person by name twice, one called `system`, and a step `by` a person in a `partial` context or in one
  without roles.
- Nothing of a person reaches the product: they are test data, not users.
- Not said yet: what a person reads (`then list` counts every row, whoever ran the last step).

## 10. Screens

```tarol
screen MyRentalsScreen {
  route "/rentals"
  title en "My rentals" de "Meine Ausleihen"
  shows MyRentals, RentalDetails
  actions StartRental, ReturnBike, ReportDamage
  navigation group "Admin" en "Administration" de "Verwaltung"   // or: navigation hidden
  icon "bike"
}
```

`icon "bike"` names the navigation entry's picture (`screens[].icon` in the manifest). The name is a kebab-case key, not a
path or markup: the app maps it to a picture, e.g. through ScreenApp's `icon` snippet, which receives the name. A screen
without an icon has none in the manifest, so a model without icons generates the same files. `tarol check` refuses a name that
isn't kebab-case and a second `icon` line.

A navigation group's name is its key; its labels are the heading's texts (`nav.<group>` in `messages.ts`). One screen of the
group gives them; `tarol check` refuses two screens that translate one group differently.

The navigation shows its groups in the order of their first screens (contexts by name, screens as declared), the screens
without a group first. `navigation order` puts the groups in another order (D-53), once in the model, in any of its files:

```tarol
navigation order "Monitoring", "Reports", "Assets", "Configuration"
```

The generated `screens` are then sorted by it: those without a group first, then each group's in the order named, as declared
within a group. `tarol check` refuses a name no screen's group has, a name given twice, a group it leaves out, and a second
`navigation order`.

A screen may be a tab of another one's page instead of an entry of its own (D-81), and a page the app writes may stand in the
model like any other screen (D-82):

```tarol
screen ProcessesScreen {
  route "/processes"
  title en "Processes" de "Prozesse"
  shows BusinessProcesses, BusinessProcessDetails
  navigation group "Business"
}
screen ProcessFlowsScreen {
  route "/process-flows"
  title en "Inputs and outputs" de "Ein- und Ausgaben"
  shows ProcessFlows, ProcessFlowDetails
  navigation under ProcessesScreen
}
screen LandscapeScreen implemented in code {
  route "/landscape"
  title en "Landscape" de "Landkarte"
  shows BusinessProcesses, BusinessAreas
  navigation under ProcessesScreen
}
```

- `navigation under S`: the menu has one entry, `S`; its page and those under it show one row of tabs, `S` first, then the
  others as the generated `screens` list them, each named by its `title`. Each keeps its route, so an address stays valid. The
  screen takes `S`'s group (`navigation: { group, under }` in the manifest). A caller who may not open `S` sees the first of
  its tabs they may open as the entry. `tarol check` refuses a screen under itself, under a screen that is itself under another
  (one level), under a hidden one, and a second navigation line beside it.
- `implemented in code`: the app writes the page (Tarol-Svelte's `ScreenApp` renders the app's `routes` entry for its route, or
  its `screens` entry). The model says its route, title, icon and place in the menu; `shows` says what the page reads, and who may
  read one of those may open it. The manifest has it with `code: true` and no reads. `tarol check` refuses one that shows
  nothing, and `actions`, tabs and figures on it.

A view may offer a command on each row of a list of records it shows (D-43):

```tarol
view FlowDetails of LogisticsFlow {
  shows all
  on placements when startConflict: ResolveStartConflict { asset <- row.asset  start choose row.start, row.tmsStart }
}
```

The detail shows the command's button on the rows where the record's Bool member after `when` holds (on every row without
`when`). Its form starts with the aggregate's id and the view's version, as any change on a detail does; `<-` fills an input
from the row's member and hides it, `choose` offers the row's members as the input's only choice (an empty one is left out).
`tarol check` refuses a field the view doesn't show or that holds no records, a `when` that isn't a Bool member, a command that
doesn't change the view's aggregate from outside (creating or internal), an input the command lacks or a member that doesn't
fit it, and a screen that shows the view without the command among its actions; the command leaves that screen's menu.

The entities of the view's aggregate are rows too, and have their `id` beside their fields: a command names one by it
(`on dents: MendDent { dent <- row.id }`).

A screen may show a list it shows again with fixed filter values, as a tab of the list's page (D-44), and a view may list the
rows of another list that refer to its record (D-45):

```tarol
screen SensorsScreen {
  shows Sensors, SensorDetails
  tab "unlinked" Sensors where openLink = false en "Unlinked sensors" de "Nicht verknüpfte Sensoren"
}
view AssetDetails of Asset {
  shows all
  related SensorIngress.Sensors by linkedAssets en "Sensors" de "Sensoren"
}
```

A tab fixes fields the list `filter`s, each `=` a literal of its type or a member's name (an enum's, or a state); `and` fixes
more. The list's page shows "All" and its tabs; a tab's text is `tab.<Screen>.<key>`, its key kebab-case. A related list
reads the list (in any context) filtered by its column, which must refer to the view's aggregate (an id, or a list of ids,
often a `derived … = map(…)` column) and be filtered; the detail shows it below its fields, headed by
`related.<View>.<List>` (the `en "…"` after it), for the roles that may read it (`app.may`). A view may list one list by
two columns (a link's `source` and `target`): then each heading names its column, `related.<View>.<List>.<column>` (D-49);
the same list by the same column twice is refused. Several values for a field (`in`) are not offered yet.

`related Pumps on plan by area` shows those rows on the record's plan, and `dents on plan` the view's own entities (D-98; §12).
Their heading is `related.<View>.<List>` and `entries.<View>.<collection>`.

A screen may show **figures**, a start page's counts (Tarol Atlas 47): each the number of a list's rows with fixed filter
values, counted by the backend, and with `by` the rows per value of one of the list's filters (Tarol-Net's facet counts, from
`0.1.0-preview.27`):

```tarol
screen OverviewScreen {
  route "/overview"
  title en "Overview" de "Übersicht"
  figures {
    count Sites where state = Open by categories as openSites en "Open sites" de "Standorte in Betrieb"
    count Teams as teams en "Teams" de "Teams"
  }
}
```

`where` fixes fields as a tab does (`=`, `and`); `by` names a filter of the list whose column is an enum, a state, a `Bool`,
a reference or a list of references or enums (a list column counts each row once per element); a text, number or date
filter is refused, as is a `by` field the `where` fixes. `as` names the figure: its key is the name in kebab-case, its text
`figure.<Screen>.<key>`, unique per screen. A screen of figures alone needs no `shows`; who may read one of its lists may
open it. The figure links to the list's page, on the tab of the first screen showing the list whose values are the same
(`#/sites?tab=open`, Tarol Atlas 48). The manifest writes each as `{ key, label, request, query?, by?, tab? }`; Tarol-Svelte's
`Figures` reads the counts with one row each, so a figure stays right past a page of 200 rows.

The UI generator writes four files to the app's folder (`ui` in `tarol.json`):

| File | Content |
|---|---|
| `tarol-ui.json` | the manifest: screens, their reads and actions, who may open them, the reads, pickers, hints, error fields and the access map |
| `screens.ts` | the same as TypeScript; `navigation(roles)` (the screens a caller may open); `actions(screen, roles)`; `app`, everything a default screen app (Tarol-Svelte `ScreenApp`) takes |
| `access.ts` | `access[op][role]`, either `'always'` or `'when'` (a row condition the server checks); `may(op, roles)` to show or hide an action. The server still decides |
| `messages.ts` | one catalogue per language, and `fieldEnums` (the enum of each field by `<Owner>.<field>`, for tarol-components' ChangeHistory `enums`) |

The catalogue keys in `messages.ts`:

| Text | Key |
|---|---|
| error | its code |
| screen | `screen.<Name>` |
| figure | `figure.<Screen>.<key>` |
| navigation group | `nav.<group>` (the group's name) |
| command | `command.<Name>` |
| command input, aggregate field, entity field, record member | `field.<Command, Aggregate, Entity or Record>.<field>` (the field's label, else its value's; a command input without labels takes its aggregate's field of the same name) |
| entities on the view's plan (§12) | `entries.<View>.<collection>`; the same text names the collection in the change history and in a table, `field.<Aggregate>.<collection>` |
| event (the change history) | `event.<Aggregate>[.<Entity>].<Event>`: the event's labels, else its name made readable in English (`MarkedOverdue` → "Marked overdue"); the same under each older name it reads (D-92) |
| event field (the change history) | `field.<Owner>.<field>`, the owner being the entity for an entity's event, else the aggregate: the owner's field of that name, else the event field's label, else its value's |
| state field (a list's state column, a view's state) | `field.<Aggregate>.state`: the texts after `states`, else "State" / "Status" |
| state | `state.<Aggregate>.<State>` |
| enum member | `enum.<Enum>.<Member>` |
| role | `role.<Name>` |

The event keys follow the stored alias (§3), each segment in PascalCase, because tarol-components' ChangeHistory derives
them from the audit row's `event`: `rental.marked_overdue` → `event.Rental.MarkedOverdue`, an entity's
`rental.damage.reported` → `event.Rental.Damage.Reported`; a name with capitals in a row goes through the alias too
(`HTTPChecked` → `http_checked` → `event.Order.HttpChecked`). An audit row's field is the event payload's member, so an
event field gets the key of its owner's field. Give an event its texts after its name:

```tarol
event Started en "Rented" de "Ausgeliehen" { … }
event MarkedOverdue version 2 en "Marked overdue" de "Als überfällig markiert" { … }
```

Wire them into a page with tarol-svelte's `changeHistory(requests.tarolAudit, () => ids)` and
`<ChangeHistory {history} enums={fieldEnums} />`, the catalogue merged as for any other text. The host feeds the change log
with every aggregate of the context, so one added to the model later is in it from its first build:
`AddAudit(a => a.AddModule(GeneratedModule.Module))` (Tarol.Audit, Tarol-Net `0.1.0-preview.28`); an aggregate kept only
for its stored events is left out with `.Remove<Issue>()`.

What the manifest adds to the OpenAPI document, for screens built from it without screen-specific code. Each entry is what the
model knows and the document doesn't say:

| Entry | Content |
|---|---|
| `screens[].reads[]` | `aggregate`, and `route`: the screen's first list at the screen's route (`/rentals`), the first view by id below it (`/rentals/:id`), any other list or view by its name (`/systems/vendors`, `/systems/vendor-details/:id`); the view of a `perTenant` aggregate (one stream, no id) at the screen's route when the screen has no list |
| `screens[].reads[].tabs` | a list's tabs: `key`, `label` (`tab.<Screen>.<key>`) and the `query` it fixes, as the endpoint reads it (a set filter as a set) |
| `screens[].actions[]` | `aggregate`, and `kind`: `create` (a creation, or a command found by `key`: opened from the list) or `change` (needs the aggregate's id, or changes the tenant's one `perTenant` aggregate: opened on its detail); `states`: the states a change can be called in (D-91), those its `transitions` lead from, else those where the aggregate isn't `frozen` (all when it `unfreezes`); left out when that is every state, or there are none. A page offers the command only there; what a guard asks isn't in it, the command still answers with the guard's error |
| `reads` | per read: `kind`, `aggregate`; a view's `title` (the member heading its detail); `users` (the columns or view fields of `User`, `User?` or `List<User>`, in order, so the client shows the person's name, S-15; absent when there are none); a list's `columns` in order (the name, or `{ name, hidden: true }` for one the default list doesn't show, D-91); its `search`: the columns `?q=` searches, as the model names them (D-94; absent when the list has none); `references` (a column or view field of `Id<X>` or `List<X>` → `X`, also one copied over a reference, such as `area.station`; list rows carry no `x-tarol-id`); `copies` (any other copied column → the reference it follows, so the name links to the referenced detail); a view's `rowActions` (`field`, the command's `request`, `when`, `fill`: input → member, `choose`: input → members) and `related` (the list's `request`, `column`, the heading's message id; `plan` where its rows are on the record's plan); `entries`, the view's entities on its plan (§12); `places`, a column or view field with a place → its key in `plans.places` |
| `pickers` | per aggregate `{ list, label, labelRef? }`: the list a reference picker searches (`picker`, or its only list) and the column `label` that names a row: the title of the aggregate's first view with one when the list has it as a column and it is a text or a reference (S-19, D-57), else the list's first text column; when it is a reference, `labelRef` is the aggregate it refers to (`Invoice: { list: "invoices", label: "rental", labelRef: "Rental" }`), and the client names the row as that aggregate's picker names the referenced row |
| `hints` | per command input the type can't say: `multiline` for a `Text` (a long text), `scan` for an input typed or scanned (§2), `formatted` for a `FormattedText` (§12) |
| `texts` | per command and formatted input what it allows, the JSON of Tarol.RichText's `TextRules`, or `"code"` where the application knows it; only in a model that has one. A read's `texts` names the view's fields that are formatted texts (§12) |
| `scans` | per command and scanned input: `formats`, the barcode formats sorted, `[]` for every format (`countBin: { sku: { formats: ["code_128", "ean_13"] } }`); absent when the model scans nothing. `screens.ts` exports it and puts it into `app` |
| `plans` | what the model says about plans and places (§12); only in a model that has one. `places`, per stored place (`Pump.place`, `CargoBike.dents.place`) the things it may be on: `aggregate`, `kind` where a place says it, `at` (the references that lead there, each with the views that answer it) and `sheets` (the aggregate and field of the plan, the way to it and its views), or `"code"`. `inputs`, per command and input the plan it changes (`aggregate`, `field`, `max`) or the `place` it sets, with `entry`, the input that names the entity. `screens.ts` exports it and puts it into `app` |
| `errorFields` | per command: the input a coded refusal belongs to, where the problem names none: the 409 of a one-field `unique … raises E` the command sets (`startRental: { "Rental.BikeOut": "bike" }`). An `invalid` error raised `at` an input is a 400 with the field's path, which a form places itself |

`messages.ts` also has every state under `enum.<Aggregate>State.<State>`, the enum the OpenAPI document names, so a state
column reads like any enum column.

Operations are named as Tarol-Net's OpenAPI and tarol-codegen name them: the C# type, and `requests.<camelCase>`. A test checks that every name exists in the generated client.

## 11. Expressions

**Over lists and entity sets:**

| Call | Means | C# |
|---|---|---|
| `any(damages, d => d.kind == Brakes)` | some element holds | `Damages.Any(d => d.Kind == DamageKind.Brakes)` |
| `all(lines, l => l.quantity > 0)` | every element holds | `.All(…)` |
| `any(items)` | the list has an element | `.Any()` |
| `count(items)`, `count(items, x => …)` | how many | `.Count`, `.Count(…)` |
| `sum(lines, l => l.quantity)` | a number's total | `.Sum(…)` |
| `sum(uses, u => u.end - u.start)` | a duration's total | `TimeSpan.FromTicks(….Sum(u => (…).Ticks))` |
| `map(uses, u => u.major)` | each element's value, in order (`List<Major>`) | `.Select(…).ToList()`; `[.. Uses.Select(…)]` as a derived member |
| `filter(stops, s => not s.done)` | the elements that hold, in order (`List<Stop>`): the part of a list an event carries for a reaction to fan out over | `.Where(…).ToList()` |

`if x != null then x else d` reads `x` as present in the then-branch, like `x != null and …` does on the right: an optional
value with a default.

Paths go into records: `input.at.dock`, `b.open`. A record's or aggregate's `derived` members can be read like fields.

**Field errors.** `error DayInFuture invalid` is a field error. A guard raises it at an input
(`guard g: input.day <= today raises DayInFuture at day`), which becomes `Invalid.Field("day", …)` (400). A record's
`check dock >= 1 raises DockUnknown at dock` becomes the record's own `Validate`, which Tarol.Validations runs (Tarol-Net N-17).


Expressions appear in guards, invariants, `where`, rule formulas and mappings.

- **Operators:** `or`, `and`, `not`, `== != < <= > >=`, `+ -`, `* /`, and `state in (A, B)`.
- **Text:** `a + b` joins text with text or a number (`event.name + " · " + n`); a value object joins as its value.
- **Conditional:** `if c then a else b` becomes `c ? a : b`. `c` is a condition; `a` and `b` have one type (either may be optional).
- **Calls:** `min(a, b)`, `max(a, b)`, `days(n)` (n days as a duration), `addWorkingDays(t, n)` (n working days after the
  `DateTime` t, Monday to Friday, at the same time of day: Friday 10:00 + 1 is Monday 10:00; C#
  `Tarol.Kernel.WorkingCalendar.MondayToFriday.AddWorkingDays(t, n)`, Tarol-Net N-45), `addWorkingDays(t, n, OfficeCalendar)` (in
  a calendar the command reads with `reads OfficeCalendar optional`, §16), `isRole(x)`, `mark(text)`, and rules (`ridePrice(d)`).
- **The model's roles:** `isRole(input.key)` asks whether a text, or a value over one, is the claim of a role of the model, in any
  context (a claim counts in each, D-83). The claims are written out (`key.Value is "mechanic" or "rider" or "staff"`), sorted, so a
  role added to the model changes the line. It keeps a name that a tenant gives away (a role or duty of its own) apart from the
  model's (D-90). Not for an optional text before its null check, nor for `currentUser`: who may do something is said in a `role`.
  It stands where something is decided: a guard, `skip when`, `let`, `emits` (its `when` and values), a role's `where`, an invariant
  or a record's `check`. A `derived` member, an event's `apply` or list change, a rollup, a rule and a finding refuse it: their answers are
  stored or replayed, and would keep the roles of the day they were made. A rule of the model's own called `isRole` stays that rule.
- **The mark of a formatted text:** `mark(text)` is a `String` that changes with the text (C# `Text.Mark()`, a hash of what is stored; §12, D-95).
  It takes one `FormattedText`, an optional one after its null check. A rule of the model's own called `mark` stays that rule.
- **Literals:**

  | Literal | Example | C# |
  |---|---|---|
  | number | `30`, `2.5` | `30`, `2.5m` |
  | duration | `30 min`, `1 d`, `2 h`, `5 s`, `100 ms` | `TimeSpan.From…` |
  | text | `"…"` | string |
  | boolean, null | `true`, `false`, `null` | as written |
  | date | `2026-11-02` | `new DateOnly(…)` |
  | date-time | `2026-11-02T10:00` (UTC) | `new DateTimeOffset(…)` |

**Names:**

| Name | Means | In a behaviour | In a row rule |
|---|---|---|---|
| `field` | the aggregate's (or entity's) state | `Field` | `rental.Field` |
| `state` | the aggregate's state | `State` | `rental.State` |
| `Active` (a state) | a state value | `RentalState.Active` | |
| `Flat`, `DamageKind.Flat`, `Fleet.Kind.Reefer` | an enum member, also of another context | `DamageKind.Flat`, `Kind.Reefer` | |
| `input.x` | the command's input | the parameter `x` | — |
| `event.x`, `event.stream` | the reacted-to event, the id of the aggregate that raised it (an aggregate with a `key` has an id derived from it: map the key, not the stream) | `e.X`, `(Id<A>)recorded.StreamId` | — |
| `now`, `today` | the clock, read once by the pipeline | `context.Now` | — |
| `currentUser` | the actor's subject | `context.Operation.Actor.Id` | the `sub` claim |
| `this` | the command's aggregate, only in a guard's reverse question (`any(Invoices where rental == this)`, D-58) | `rental.Id.Value` in the count's filter | — |
| `Child.field`, `Child.state` | a field or the state of an aggregate the command `reads` (a guard, `does`) | `child.Field` | — |
| `Child.Closed`, `Closed` | a state value of a read aggregate; bare when neither the command's aggregate nor another read has it | `ChildState.Closed` | — |

**Typing rules:**

- Arithmetic follows the types: `DateTime - DateTime` is a `Duration`, `DateTime + Duration` is a `DateTime`, and `Int / Int` is a `Decimal`.
- Two lists are equal (`tags == input.tags`) when they hold equal elements in the same order: the generated C# is
  `Tags.SequenceEqual(tags)`, never `==`, which on two lists asks whether they are the same object. Lists of different elements
  are not compared (`compares List<Int> with List<String>`). An element that is a record holding a list of its own is still
  compared by that inner list's identity (N-48).
- An optional value can only be compared with `null` (`x != null` becomes `X.IsSome`). It takes part in no arithmetic.
- A condition is negated as a person would write it: a failing `a > b` guard becomes `if (a <= b) return …`.

## 12. Types

`String`, `Text`, `Int`, `Long`, `Decimal`, `Bool`, `Date`, `DateTime`, `Time`, `Duration`, `Guid`, `User` (the actor's subject, a string),
`Photo` (a stored image, below), `FormattedText` (a text with headings, lists and links, below), `PlanSheets` and `PlaceOnPlan` (a plan and a place on one, below), a value, an enum, an aggregate (its id, `Id<A>`), `List<T>`, and `T?`.

| Model | C# in state, events, inputs and views | C# in a projection row |
|---|---|---|
| `T?` | `Option<T>` | `T?` |
| `T? pii` | `T?` (a view: `Option<T>`) | `T?`, `[PersonalData]` |
| `T? pii of child` | `T?`, `[PersonalData(Subject = nameof(Child))]`: sealed with the key of the subject `child` names | |
| value object `V` | `V` | its base value (`string`, `decimal`) |
| `A` (aggregate) | `Id<A>` | `Guid` |
| `Photo?` | `FileRef?` (Tarol.Files); a command input `[File(…)] FileRef?` | none (refused as a column) |
| `FormattedText`, `FormattedText?` | `FormattedText` (starts as `FormattedText.Empty`), `FormattedText?` (Tarol.RichText) | none (refused as a column) |
| `PlanSheets?` | `Option<PlanSheets>` (Tarol.Plans) | none (refused as a column) |
| `PlaceOnPlan?` | `Option<PlaceOnPlan>` (Tarol.Plans) | `PlaceOnPlan?`, and two columns to filter by: `<Place>Of`, `<Place>Sheet` |
| either in a record, `(rules in code)` | the same, as the record's property | a record with a place: `Option<PlaceOnPlan>` in it; with a plan: none (refused as a column) |

**Photos** (D-69). `Photo` is an image the server stores (Tarol.Files: checked, hashed, encrypted with the tenant's key) and
the state keeps a reference to, Tarol.Files' `FileRef`, never the bytes. A command's input is uploaded by the client; the field
of the aggregate and the member of its event that keep it are optional, because the file can be gone (an erased tenant):

```tarol
aggregate Rental {
  photo: Photo?
  event Started { bike: BikeCode  photo: Photo?  -> Active }
}
command StartRental creates Rental { bike: BikeCode  photo: Photo?  emits Started { bike <- input.bike  photo <- input.photo } }
view RentalDetails of Rental { shows all }
```

- The input is `[File(Types = [FileTypes.Jpeg, FileTypes.Png, FileTypes.WebP], MaxBytes = 10 * 1024 * 1024)] FileRef?`
  (`FileRef` when required): the change takes `multipart/form-data`, Tarol-Net stores the file before the change runs and
  refuses another type, an empty file or one above 10 MiB with 400 at the input (`File.TypeNotAllowed`, `File.Empty`,
  `File.TooLarge`, `File.TypeMismatch`).
- State and events: `FileRef?`, copied as it is (`photo <- input.photo`, `emits … from input`). In expressions a photo is
  compared with `null` only.
- An edit keeps the stored photo it leaves out (D-70). Tarol-Net reads an absent file part as null. So on a command that
  changes an aggregate (`on`, `orStart`), an optional photo input copied into an event member whose apply writes a stored
  photo field (the same name, or `apply f <- event.m`) is written `photo ?? Photo`. A new photo replaces the stored one, and
  `photo <- null` removes it:

  ```tarol
  command ChangeRentalNote on Rental { note: Text?  photo: Photo?  emits NoteChanged from input }
  command RemoveRentalPhoto on Rental { emits PhotoRemoved { photo <- null } }
  ```

  A creation copies as it is (nothing is stored yet), and so does a required photo input (it is always sent). An edit form
  opened on a detail fills its inputs from the view by name. Tarol-Svelte shows the stored photo for a photo input named like
  one of the read's `photos[].field`, so name the input as the aggregate's field.
- A view that shows a photo leaves it out of its JSON and gets a file view below its route, `<View><Field>`
  (`RentalDetailsPhoto`, `GET /rentals/{rental}/photo`), authorized as the view is (a restricted view's grant covers it);
  `?link` answers a signed link an `<img>` can show. The UI manifest names it on the view's read:
  `"photos": [{ "field": "photo", "request": "rentalDetailsPhoto" }]`, and `access` grants it as the view.
- The host registers the files (`AddFiles()`, a key store, a blob store, `FileLinkOptions.Keys`; skills `tarol-files` and
  `tarol-file-endpoints`) and references `Tarol.Files`.
- `tarol check` refuses a photo in a `List<…>`, a record, an entity, a task's outcome, a value, a rule's parameter, a setting;
  a required photo in the state or an event; `pii` or an initial value on it; a photo input of a command without an HTTP entry
  (a reaction, a schedule, `internal`); a photo as a list's column, a key, `unique`, `searchable` or a view's `title`; and a
  test step that gives one (a test can't give a file yet). A seed leaves an optional photo out and a command that needs one
  out of its steps.

**Formatted texts** (D-95). `FormattedText` is a text with headings, lists, tables, links to things of the application, pictures and named
styles: a value of Tarol-Net's package `Tarol.RichText`, stored in the event as its JSON. The page edits it with
`@clorat/tarol-richtext`, which supports current Chrome and Edge, on desktop and Android; others are not yet tested.

What a text allows is said once, at the field of the aggregate or entity that stores it:

```tarol
aggregate Guide {
  title: String
  text: FormattedText (headings 1..2, lists, bold, targets "guide", max 5000)
  derived textMark: String = mark(text)
  event TextWritten { text: FormattedText }
  error TextChanged conflict en "Somebody has saved the text meanwhile."
}
command WriteGuide on Guide {
  text: FormattedText
  startedFrom: String
  guard current: input.startedFrom == mark(text) raises TextChanged
  emits TextWritten from input
}
view GuideDetails of Guide { shows title, text, textMark }
```

| Rule | Allows |
|---|---|
| `headings 1..2`, `headings 1` | headings of these levels (1 to 3) |
| `lists`, `tables`, `images`, `bold`, `italic`, `webLinks` | the thing it names |
| `targets "guide", "machine"` | links to these kinds of things |
| `paragraphStyles "note"`, `textStyles "term"` | these styles, whose look is the application's |
| `blocks "acme.check"`, `inlines "acme.field"` | parts and marks of the application's own kinds |
| `max 5000` | that many characters |
| `rules in code` | the application says, for one where an administrator defines the field; stands alone |

What isn't named isn't allowed, and paragraphs always are. The names are the application's: lowercase letters, digits and hyphens, for own
kinds after the owner's name and a dot.

- **What the C# does.** The rules are a constant of the aggregate (`TextAllows`). A command that the model writes compares the new text with the
  stored one after its guards and before the event (`TextCheck.Check`), and answers 400 with the part at fault (`text.<part>`,
  `Text.NotAllowed`). What stood there already stays allowed, so stricter rules never lock a text.
- **What a text names** (`targets`, `images`, own kinds) is looked up only when it is new. That is a hole of the aggregate,
  `KnownTargets(text, targets, reader, …)`, which answers which of them are there for this person; own kinds have a second one, `OwnTextKinds`.
  What it leaves out is refused with 400 at its part (`Text.TargetUnknown`, `Text.ImageUnknown`).
- **The size of a request** (D-97). A command with a text takes what its longest text needs in every script, also from a client that writes
  each letter beyond ASCII as `\uXXXX` (`[Endpoint(…, MaxBody = 3 * TextLimits.MaxBytes + 64 * 1024)]`, another three for a second text). One
  that escapes ASCII too, as .NET's `System.Text.Json` does with `'` and `<`, still fits unless a text near the limit is full of them: then 413.
  Every other command keeps the 64 KiB of Tarol-Net. The host sets nothing.
- **Pictures** (D-97). They are uploaded while the text is written, and what no event names is deleted after a week (Tarol.Files' files with a
  scope). `<Context>.Files.cs` says which events keep them: every one whose text may show a picture, also by a copy, by an own kind or by
  rules in code. Call `services.Add<Context>Files()` and `.AddScopedFiles()` in the host, or **the pictures of a saved text are deleted too**;
  `tarol generate` names both calls. The scope is the aggregate (`<Context>Files.ScopeOf(id)`), so a picture can be used in each of its texts
  and is seen by whoever reads the aggregate. Written by hand: the two endpoints, one to upload and one to read, with their rights
  (`RepairGuidePictures.cs` in the example), and `KnownTargets`, which answers that a picture is there when its id has the form of one
  (`Id<IFile>.TryParse`): an id of another form names no file, so nothing after it refuses it, and the text would show a picture that never loads.
  Saving a text with a picture that isn't usable (somebody else's upload, another aggregate's, gone) is refused with 409 `File.NotUsable`. A kept
  picture stays when the text no longer shows it, as older versions do; deleting it is the application's (`IScopedFileStore.Delete`).
- **Pictures that nothing generated keeps** (D-97). An `extern` aggregate's events are the application's, and so is their scope; the same goes for a
  command in code whose event the model doesn't know. `tarol generate` says for which aggregate to write `KeepFiles` by hand. When you take
  `images` away again, the saved texts still show their pictures, but the generated scope goes: `generate` says it once, with the scope to keep in a file
  of your own.
- **A reaction that copies a text** to another aggregate has nobody who could write it anew, so `tarol check` refuses one that would fail at every
  attempt: the text may show pictures, which belong to the aggregate they were uploaded for, or it may hold what the other field doesn't allow. Where
  only code knows whether it shows pictures, it warns. Write such a command in code, and leave the pictures out.
- **`rules in code`**: a command that writes the field is `implemented in code` and calls `TextCheck` with the rules it reads. A command in
  code always does; for a field with rules in the model it finds them as the constant.
- **Two people at once.** `mark(text)` changes with the text. A view shows it, the form sends back the one it started from, and a guard compares.
  Without it the last one to save wins.
- **A copy** (`apply issued <- text`) needs no rules: what it copies was checked. `<- null` clears an optional text.
- In expressions a text is compared with another one (`skip when input.text == text`) or with `null`.
- **A model test** gives a text as its words, one plain paragraph (`text <- "Take the wheel off."`); a seed gives the JSON (`{ "v": 1, "parts": […] }`).
- **The UI manifest** has the hint `formatted`, the rules under `texts` and a view's texts under its read (§10). The default form
  has the editor and the detail shows the text; the application gives `ScreenApp` what only it knows: `richtext` (the search for what a text
  may name, the names, the pictures), `rules` where the model says `code`, and `inputs` for an input such as `startedFrom`, which the
  manifest doesn't fill yet (S-30). The generated client takes its type from `@clorat/tarol-richtext`, so the application needs that package.
- **The lock** holds the type. The rules may change in any release, as they only judge what is new.
- **The project** references `Tarol.RichText`.
- **`tarol check` refuses** a text in a `List<…>`, a record, an operation, a task's outcome, a rule or a `derived`; `pii` or an initial value on it; one
  as a list's column or filter, a key, `unique`, `searchable`, a view's `title` or in a finding; a stored one without rules; rules on an event's member or
  an input; an input that is stored nowhere, or in two fields with different rules. It asks for code where the model can't find what to compare
  or look up: a text of an entity that is there already, a `<-` from anything but an input or a stored text, and a text that may name things on a creation, with
  `loads`, beside a guard that asks a list, or on an aggregate found by a key or its tenant.
- A model that declared the type itself drops its `extern record FormattedText`: the name is the language's now.

**Plans and places** (D-98). `PlanSheets` is a plan of a few sheets, each with a name and a picture; `PlaceOnPlan` is a spot on a sheet of something's
plan. Both are types of Tarol-Net's package `Tarol.Plans`, stored in the event. What each allows is said once, at the field that stores it:

```tarol
aggregate Station {
  plan: PlanSheets? (max 12)
  event Drawn { plan: PlanSheets }
}
aggregate Pump {
  area: Area
  place: PlaceOnPlan? (on area, area.station)
  event Placed { place: PlaceOnPlan? }
}
command DrawStation on Station { plan: PlanSheets  skip when input.plan == plan  emits Drawn from input }
command PlacePump on Pump { place: PlaceOnPlan  skip when input.place == place  emits Placed from input }
command TakePumpOff on Pump { skip when place == null  emits Placed { place <- null } }

view StationDetails of Station { shows name, plan  related Pumps on plan by areaStation }
list Pumps of Pump { columns name sort default, area, area.station, place }
```

| Rule | Says |
|---|---|
| `(max 12)` | that many sheets; without it 50, which is also the most |
| `(on area, area.station)` | what the place may be on: references from the record, in the order a page offers them |
| `(on this with model.drawings)` | on the record itself, whose sheets are another's: a dent of this bike, on the drawings of its model. `with` also names one of two plans |
| `(rules in code)` | the application decides; stands alone |

- **On whose plan.** A place names a thing (`of`), a sheet and a spot, never the sheet alone: two bikes of one model share the drawing, not the dent. Where a place may be on
  things of several aggregates, it says of which (`kind`), and the server requires it.
- **What the C# does.** A command that puts something on a plan loads the things of a new place from the state (`PlansOfPlace`), never from the request, and refuses
  another one's with 400 at the input: `Place.NotHere`, `Place.SheetGone`, `Place.OffSheet`. A new picture in a plan must be one that was uploaded for it
  (`Plan.PictureUnknown`), and a sheet that stays keeps its proportions (`Plan.Proportions`), or every place on it would stand elsewhere. The size that a request claims for
  a picture is never stored: the store's is. What is stored already is asked nothing, so a place may stay when its sheet goes, and a command that changes something else isn't held up.
- **Taking something off is a command of its own.** The input of a stored place or plan is required, because a request that forgets an optional one would take the thing off, or
  remove a whole plan. Only what makes an entity may leave its place out (`NoteDent`). An empty plan has no sheets.
- **Who may place something** learns whether a sheet and a thing exist and a sheet's proportions, also without the right to read them. Let only those place who may see the plan.
- **A list** with a place has the filters `placeOf` and `placeSheet`, which the model doesn't name. Nothing sorts by a place.
- **In a view**, `related Pumps on plan by areaStation` shows the rows on the record's plan, and `dents on plan` its entities. The list needs the columns of everything the place may be on
  (`area`, `area.station`), so that the page can tell "on another plan" from "no longer on the plan"; `tarol check` names a missing one. An entity is named by its first text.
  The `put` and `takeOff` commands are found from the model: those that take nothing but the place, and the entity's id. Of two places that may be on the same thing (an assembly with a
  drawing and an exploded view), the page's plan shows the first one of the model; the model can't name the other yet.
- **In an expression** a place or a plan is compared with another one or `null`. `skip when input.place == dent.place` reads the entity that the command's event is raised `at` (§5).
- **The pictures** have a scope of their own per aggregate, `<Context>Files.PlanScopeOf(id)`, apart from its texts'. Call `services.Add<Context>Files()` and `.AddScopedFiles()` in the host: without
  them no plan can be saved (500, and the log says why). By hand: the endpoint that uploads one and the one that reads it, with their rights (`PlanPictures.cs` in the example), and what they are
  called from, `plans` of `ScreenApp` (`plan-pictures.ts`).
- **The UI manifest** (§10) has `plans`, and `places`, `entries` and `related[].plan` at a read. Tarol-Svelte's default pages place things by it: `PlaceOnPlan` and `PlanSheets` of the client are
  `@clorat/tarol-components`'s.
- **The lock** holds the type and whether a place says a `kind`. A released place without a kind can't get a second aggregate in `on …`
  unless the event gets a new version whose upcast, in code, gives the place its member `kind`, and the list a new version; `max` and the rest of `on …` may change in any release.
  A record's stored state is then read from its events again by itself, as for every new version of an event (§3). A place with a kind also has another name in it,
  `[StateName("place.kind")]`, from when the versions didn't count; the name stays (D-98).
- **Personal data**: `place: PlaceOnPlan? (on home) pii` (after `on …`) is sealed like any other value, so no list or plan shows it. Its event says `pii` too, the command's input doesn't: that one is required.
  With `pii of guest` the event carries the guest on beside it: `emits Put from input { guest <- guest }`. An `extern` aggregate keeps its pictures itself (`KeepFiles`).
- **The project** references `Tarol.Plans`.
- **In a record** (D-99), for an application whose fields are defined at run time: what such a value allows is in the field's definition, so the model can't say it, and `(rules in code)` is the
  one rule there. The record stands wherever one may: in an event, a state, an entity, a command, an operation, a list, another record.

  ```tarol
  record Entry { key: String  note: String?  drawing: PlanSheets? (rules in code)  spot: PlaceOnPlan? (rules in code) }
  aggregate FactSheet { station: Station  entries: List<Entry>  event Noted { entries: List<Entry> } }
  command WriteFactSheet on FactSheet implemented in code { entries: List<Entry> (count 0..40) }
  ```

  Nothing generated checks it, and that is the application's to do, as the example's `FactSheet.Code.cs` does it: `PlanCheck.Check` with the new pictures the store knows, `PlaceCheck.Check` with the plans
  the place may be on, the checked plan stored in place of the one that was sent, an error's path that leads to the value (`entries[1].spot`). The command reads the store with a partial of its own
  (`IReads<FactSheet, RentalsPlanFiles, …>`; the reader `<Context>PlanFiles` is generated only beside a plan that is a field). Also its own: the pictures' scope, `KeepFiles` for each event that may hold
  such a plan (`tarol generate` names them; without it the pictures of a saved plan are gone after a week) and the two endpoints. The UI manifest says nothing of either, the OpenAPI document has both types.
  A command that stores such a record is therefore `implemented in code`, unless it only takes on what is stored or puts `null` there. Where such a command starts its
  aggregate (`key (…) orStart`), `Started` requires none: it would be stored as it was sent before the code runs, which then finds it stored already. A task's outcome holds none either, as the model writes what it
  stores. A list shows no record with a plan (one with a place is fine), a seed leaves both out, and the whole command stays within 64 KiB. Personal data is the member that holds the record, not the place in it.
- **An `extern record`** may name both without a rule, and its commands, columns and findings are held to the same: its C# can't ask the file store. Named without its members (as `tarol import` writes one
  with a plan or a place), nothing is known of them, and they are the C#'s own matter.
- **The lock doesn't see a record's members**, only its name. A record that is stored already may get an optional plan or place (what was stored has none), never a required one; read a stored event in a test.
- **`tarol check` refuses** a plan or a place in a `List<…>`, an operation, a rule (as a member of a record each may hold one), and a task's outcome, also in a record; a plan in an entity, a list or a finding; a sort, key, `unique`, `searchable` or `title` by one;
  what a place is on that has no plan, has two without `with`, or belongs to another context; the rules on an event or input; an optional input that would remove what is stored; a plan or
  a place given when its aggregate is made, also by the `Started` of a key (`orStart`); a command that sets the room and the place on it at once, sets two places, gives two entities one place, or loads something beside it (`reads`, `loads`, a guard that asks a list); and one in a model test.

## 13. What the generator owns

`tarol generate <project>` reads `tarol.json`:

```json
{ "model": "model", "net": "net", "ui": "ui/src/lib/tarol", "skills": ".claude/skills", "projects": { "Anwesenheit": "Tatalu.Anwesenheit" } }
```

`projects` names a context's project folder below `net` when it isn't the context's name.

It writes four things:

- `<net>/<Context>/`, the context's project;
- `<net>/<Context>.Tests/`, with the model's tests and the rules' examples;
- the UI files;
- `<skills>/tarol-model/`, the skill for the project's coding agents, of the installed version (`skills` defaults to
  `.claude/skills`; `false` writes none).

**What it can't write.** `tarol check` runs the generators the project uses (`net`, `ui`) in memory, and `tarol generate`
does before it writes a file. What a generator refuses is a diagnostic like the checks' own, with the file and line of the
test or command where it is known, and the exit code 1: `shop.tarol:31: error: the .NET generator can't write this: …`. So a
model that passes `tarol check` is one `tarol generate` writes. A mistake in tarol itself is said in one line as such;
`TAROL_TRACE=1` adds the stack for a report. What the project has wrong beside the model (a `tarol.json` or `tarol.lock.json`
that isn't JSON, no model folder) is one line that names the file, and the exit code 1.

**Lockstep** (D-37). `tarol X` writes code for Tarol-Net `X`. When `<net>/Directory.Build.props` (or `Directory.Packages.props`)
sets `TarolVersion`, `tarol check` and `tarol generate` refuse any other version. `tarol --version` prints it.

**Which files it owns.** Every folder it writes carries `tarol.generated.json`, the files it owns with their hashes. The generator:

- never touches another file;
- refuses to overwrite a file edited by hand, and moves nothing that is in the way (`--force` overrides both);
- removes the files it no longer generates;
- with `--check`, writes nothing and fails on any difference (for CI).

It also prints each hole with its signature, and `host:` lines for what the host must add: `.AddReactionWorker()` when the
model has `reactsTo` (D-74), and `Add<Context>Files()` when a text may show pictures or the model has a plan, or `KeepFiles` where that is yours to write (§12). `AddTarol(GeneratedModule.Module)`
registers the reactions, so each commit writes their outbox rows; without the worker in one process the rows stay there and nothing
says so.

**Files of your own.** The project files (`.csproj`), the host and the holes (`*.Code.cs`) are yours. The generator never writes them.

The output is deterministic: the same model gives the same bytes. The C# is the code the Tarol-Net skills describe, in the
layout of `tarol-application-layout`:

- one folder per aggregate, and `Operations` for the operations;
- files named `Name.Role.cs`;
- the context's `Module`, `Json`, `Security`, `Rules` and `Usings` files at the root, and its `Findings` and `Search` when it has any,
  and its `Seed` with `<Context>.seed.schema.json` when it says `seed`.

## 14. Findings

A finding is a state the domain allows but that should not stay so: a component of a retired system, a certificate that
expires within 30 days. It is no guard: the change is allowed, and the finding reports the state afterwards (D-39).

```tarol
/// A bike out for more than a week: the station calls the rider.
finding rental-out-long about Rental r
  severity if r.state == Overdue then error else warning
  when r.state != Returned and r.startedAt < now - 7 d
  names r.bike, r.startedAt as since
  en "Bike {bike} has been out since {since}." de "Rad {bike} ist seit {since} unterwegs."
```

| Part | Meaning |
|---|---|
| `<code>` | kebab-case, stable: a client keys its message by it, and `GET /findings?code=` filters by it. One finding per code in the model. A segment may be a keyword (`link-to-retired`, `rental-not-charged`) |
| `error`, `warning`, `info` | the severity after the code, or `severity if … then … else …` over the item (no clock) |
| `about <Aggregate> <item>` | the aggregate and the name its expressions read it by: `r.bike`, `r.state` |
| `version <n>` | the version of the finding's row (as a list's): a change of what the row stores needs the next one (`tarol.lock.json`) |
| `when <condition>` | the condition; or `implemented in code`, a `FindingRule` written by hand (a hole, `<Context>Findings.<Name>`) |
| `names <value> [as <name>], …` | the message's values, `{name}` in its text; named by their last member unless `as` names them |
| `en "…" de "…"` | the message; every `{placeholder}` must be a value of `names` |

**What a condition reads.** The item's fields, derived members and state; the fields and state of an item it refers to
(`c.system.state`), read through a column copied from a list of the referenced aggregate (D-34: one list must have that
column, `tarol check` says which to add); `any`, `all` and `count` over its lists; `today` and `now`. A bare state name is
the item's (`Active`), or, compared with another aggregate's state, that aggregate's (`c.system.state == Retired`); say
`SoftwareSystem.Retired` where both have it; a bare enum member compared with an enum is that enum's (`l.account.kind ==
Service`, though another enum has a `Service` too). A reference that may be absent is compared with null first:
`c.host != null and c.host.state == Retired`, or `l.authentication == null or l.authentication != ServiceAccount` (the right
side of `or` reads what its left side compared `== null` as present). `names` reads the item where the finding holds, so a
value through a reference `when` compared with null needs no check of its own (`names l.account.name`).

Two references (`l.target.system.state`) are read through the copy a list of the first one's aggregate already holds
(`list Components of Component { columns system, system.state }`); `tarol check` names the column to add. A reference in an
element of a list (`any(c.frameworks, u => u.framework.category == DatabaseEngine)`) is refused: the row copies only what the
item's own references hold, one value each. Keep the value in the element (copy it when the element is added), or write the
finding `implemented in code`.

**Where `today` stands.** The server evaluates findings when they are read, with today as a parameter (FD-1), so a finding
that depends on the date is right every day without a job. `today` (a `Date`) and `now` (a `DateTime`) stand only in a
comparison with a field of the item, joined to the rest by `and`: `r.due < today - 7 d`, `today <= c.expires`,
`c.expires <= today + 30 d`. Inside `any` or `all` over a list of records the comparison of one required date with them is
read as the list's earliest or latest date: `any(c.frameworks, u => u.endOfSupport < today)`. A date the item's fields give
is a computed column of the row, compared with today as a range: `a.rotatedOn + days(a.rotationDays) < today` (`days(n)`
turns a whole number into a duration of n days; the null checks of `when` before it keep the column empty where a value is
absent). Anything else (today inside `or`, `not`, `if` or a calculation) is refused with the form to write.

**Reverse questions** ask about the rows of a list that point at the item (D-50):

```tarol
finding rental-not-invoiced warning about Rental r
  when r.state == Returned and not any(Invoices where rental == r)
  names r.bike
  en "Bike {bike} was returned, but its rental has no invoice."
```

`any(<List> where <column> == <item> and …)` names a list of the context, the one column of it that refers to the item (a
reference, not a list of them), and a condition over that list's columns as a rollup's `where` (it may not read the item). The
finding's row counts those rows (`count Invoices by rental`, a column `invoicesCount`, `[Count<InvoicesRow>]`), and the rule
reads the count as a range: `any(…)` at least 1, `not any(…)` at most 0, `count(…) > 2` (any comparison with a whole number)
above 2. A reverse question stands in `when` on its own, joined to the rest by `and`, never inside `or`, `if` or a value, and
never in `severity` or `names`; anywhere else in the model it is refused (a list says it with a rollup column), except in a
command's guard, where `this` names the command's aggregate and the change counts the rows before it decides (D-58, §5). Its condition
becomes a Bool column of the counted list's row (`rentalNotInvoicedFindingInvoicesCountWhere`), so that list needs its next
`version`.

**What it generates** (`<Aggregate>/<Name>.Finding.cs`): a projection row with the columns the finding reads (`[From<TRow>]`
for copies) and the condition without the clock as a computed `bool Holds`, and a `FindingRule` whose comparisons with today
are range filters. The row's projection is named `<code>-finding`; Tarol.Queries takes at most 40 characters (its table
`rm_<name>_v<n>` stays within PostgreSQL's 63, N-39), so a longer name is its first 31 characters and a hash of the whole
(`active-rental-without-any-acces-14fc54ed`): a code may be as long as it needs. `count(r.accessories)` of a list the row keeps
as an array (text, numbers, enums, references) is its `Length`; a list of records stays a list (`Count`). `<Context>.Findings.cs` lists the rules (`AddFindings(f => f.Add(<Context>Findings.Rules))`) and, where a
role reads the aggregate only `where <field> == currentUser`, an `IFindingScope` over that owner column (registered by
`Add<Context>Rules`); another kind of read condition is refused. Both hold for a finding `implemented in code` too: its
hand-written row needs that column, or `GET /findings` fails for a caller the scope restricts. The host serves them with `app.MapTarolFindings()` (`GET
/findings`); a caller without `Read<Aggregate>` sees none of its findings. The client gets `findings.ts` and the entries of
`tarol-ui.json` (codes, severities, message ids, values) and the messages as `finding.<code>` in `messages.ts`.

**Checks.** An unknown aggregate or field; a condition that is no condition; a code declared twice, or not kebab-case; a value
of `names` a message can't print (an id, a list, a record, a `User`, a `Guid`: name what a reader knows it by), or personal
data; a placeholder without a value; a reference that may be absent followed without a null check; a reference in an element
of a list; two references without a list's copy, or three; `today` where the server can't read it; `days` of no whole number
or of one that may be absent; a reverse question the server can't read as a range (inside `or`, without or with two columns
that refer to the item, by a list of references, a condition that reads the item); a role's read condition that is no owner column.

**In tests**, `then finding <code> on <binding> at <time>` reads the finding with that time's today; a date alone is the start
of that day (UTC). `-> <binding>` names what a creating step made, or the stream a keyed command (`key (…) orStart`) found or
started; on another command it is refused.

## 15. Search

Global search finds an aggregate, or one of its entities, by the text of its members: one search box over every aggregate a
user may read (Tarol-Net's `Tarol.Search`, `GET /search?q=…`; Tarol-Svelte's `SearchBox`). `searchable` names those members,
once per aggregate or entity (D-54):

```tarol
aggregate Rental {
  bike: BikeCode
  note: Text? pii
  derived noteTexts: List<String> = map(history, n => n.text)
  searchable title bike, noteTexts weight C, note exact
  entity Damage in damages {
    kind: DamageKind
    description: Description? pii
    searchable kind weight C, description exact
    …
  }
}
```

| Part | Meaning |
|---|---|
| `title <member>` | the hit's heading (`[SearchTitle]`), weight A unless the member says otherwise; one per aggregate or entity. An entity without one is headed by its aggregate's title |
| `<member> weight A` … `D` | how much the member counts in the rank (`[Searchable(SearchWeight.C)]`); B without a weight (`[Searchable]`) |
| `<member> exact` | only the whole value matches, as a blind token (`[Searchable(Exact = true)]`): the one way personal data is searchable |

The members are fields or derived members of the aggregate or entity. `tarol check` refuses:

- a member without text: only `String`, `Text`, a value of them, an enum (its member's name) and a list of these
  (`List<String>`, `List<PlacementReference>`, each value indexed by its text; Tarol-Net 0.1.0-preview.22, N-35) have one; a
  number, a date, a `Guid`, a `User`, a reference or a record has none;
- a title that is no single text (an enum, a list), two titles, a member twice, a weight other than A to D;
- an optional field that isn't personal data: the state holds it as `Option<T>`, which Tarol.Search would index as
  `Some(…)` (N-34). Make it required, or search a required derived text instead;
- personal data without `exact`, as a title, an `exact` list, `exact` with a weight;
- `searchable` on an extern aggregate, or naming a hand-written (`extern`) field of a partial one: mark the class by hand.

**Who sees a hit.** Search runs no row rules. A user sees the hits of every aggregate whose `Read` a role grants them. When a
role reads the aggregate only `where <field> == currentUser` (a required `User` field), as for findings, the generator writes the
documents' audience: that field and the claims of the roles that read every one:

```csharp
[SearchAudience] public IReadOnlyList<string> SearchAudience => [Rider, "staff"];
```

Any other read condition is refused: the search would show every hit to every reader.

**What it generates.** The attributes on the members, `[Searchable]` on the aggregate's class, and `<Context>.Search.cs`:

```csharp
public static class RentalsSearch
{
    public const int Version = 1;

    public static SearchRegistry AddRentals(this SearchRegistry search)
    {
        search.Version += Version - 1;
        return search.Add<Rental>();
    }
}
```

The host registers search once for all its contexts (Tarol-Net refuses a second `AddSearch`), picks the index and maps the
entry:

```csharp
tarol.AddSearch(s => s.AddRentals()).UseInMemorySearch();    // UseNpgsqlSearch() (Tarol.Search.Npgsql) in production
app.MapTarolSearch();                                         // GET /search?q=…
```

**The index version** (D-78). Tarol.Search stores its documents per index version and refuses a version that was built for
other searchable members, so a change of them needs the next version. The model has no number for it: `tarol.lock.json`
records what each document type is found by (the members with their types, weights and `exact`, who finds a hit, and the
aggregate's entities, which Tarol.Search's fingerprint names whether they are searchable or not) and the context's version,
and `tarol generate` writes the next one when that differs from the lock file, now or at its last release. `Add<Context>()` raises the registry's `Version` by the context's steps past 1, so several contexts add up and the
host writes no number; the new index builds beside the old one. `tarol generate --check` says `tarol.lock.json: stale` for a
changed `searchable` line that wasn't generated. Commit the lock file with the generated files.

- A host has one index for all its contexts, so a context that becomes searchable beside others the lock already counts
  starts at version 2: the index gets its types.
- A context that is no longer searchable keeps its entry, so its count never starts again, and it keeps
  `<Context>.Search.cs` with an `Add<Context>()` that only raises the version; keep the call in the host (and the project's
  reference to Tarol.Search), or the host's version falls back to one that was built with the context's types.
- Not counted: a whole context taken out of the model, or out of a host's `AddSearch`. Its steps go with it; add the
  version of its entry in the lock file by hand (`s.Version += n`).
- The host sets `s.Version` itself only for what the lock can't see: an aggregate it marks `[Searchable]` by hand, or an
  index built before this version of `tarol` with other members (its first entry is version 1 whatever the database holds).
  Set it before or after `Add<Context>()`, as `s.Version += 1`, never `s.Version = n` after it: that would drop the context's steps.
- A version that is still built for other members is refused by Tarol.Search's index when the search host prepares it
  (`… was built for other searchable members …: raise the version`). The host logs this and retries; it doesn't stop, and search
  answers from the older index meanwhile (N-49).

**In the UI manifest**, `search` in `tarol-ui.json` and `screens.ts` maps each document type a hit carries (`type`: the
aggregate's stream type, `<stream type>.<entity>` for an entity) to the aggregate whose page opens it:
`{ "rental": "Rental", "rental.damage": "Rental" }`. The hit's `aggregate` is that aggregate's id; the page is the route of
its view in `screens`, as for a reference or a finding.

## 16. Tasks

Work a person does while a case is in a state (D-65): who does it, who takes over after a due time, and what may come out of
it. The example's workshop:

```tarol
task RepairWork of Repair in Open {
  assignee <- mechanic
  deputy <- workshopLead after 2 d
  outcome Done by FinishRepair joins Fixed
  outcome Unfixable { reason: Description } by ScrapBike emits WrittenOff
}

task SafetyCheck of Repair in Open {
  assignee <- workshopLead
  outcome Passed by PassSafetyCheck joins Fixed
  outcome Failed { underWarranty: Bool  reason: Description } by FailSafetyCheck emits SentToMaker when input.underWarranty, WrittenOff
}

role Mechanic claim "mechanic" { can work RepairWork, SafetyCheck }
```

| Part | Meaning |
|---|---|
| `task <Task> of <Case> in <State>` | while the case is in the state, its task is open |
| `assignee <- <field>` | a required `User` field of the case does the work |
| `deputy <- <field> after <duration>` | after the duration an open task goes to that field's user; `after 3 working days` counts Monday to Friday (`dueAt <- addWorkingDays(now, 3)`, §11) |
| `candidates <- <field> [take by <Command>]` | instead of an assignee, a group inbox: a required `List<User>` field of the case; one of them takes the task (`Take<Task>`) and then runs the outcomes |
| `outcome <Outcome> [{ <inputs> }] by <Command> emits <Event>` | the assignee runs the command; the task ends in the outcome's state, and the case follows with its event, which moves it out of the state |
| `… emits <Event> when <condition>, <Event>` | several targets: the first event whose condition holds, the last one when none does. A condition reads the case's fields and the outcome's inputs (`input.underWarranty`) |
| `… joins <Event>` | the outcome counts toward the step's join: the case follows with the event once every task of the step has joined |
| `can work <Task>` | in a role: the outcome commands and reading the task, where `assignee == currentUser` (the error `NotYour<Task>`); with candidates also `Take<Task>` and reading the task where `any(candidates, c => c == currentUser)` |

**What it writes.** A task is model text a person would write, parsed, checked and generated with the rest of the model;
nothing new in Tarol-Net. The workflow evaluation's style (b) proved the shape (docs/pilots/workflow-evaluation.md), keyed by
the case so that each step is a keyed reaction and a model test runs it with `then reactions` (§9):

| Part | Written as |
|---|---|
| the task | `aggregate <Task>` with `key <case>`, `<case>: <Case>`, `assignee: User?` (and `deputy: User?`, `dueAt: DateTime?`); states `Waiting initial, Open`, one per outcome and `Cancelled`, frozen once done (`<Task>Closed`); events `Started`, `Opened`, `Escalated`, one per outcome (the case and the outcome's inputs), `Cancelled` |
| opening | `Open<Task>` (`Open<Task>On<Event>` when several events enter the state): `key (input.<case>) orStart internal unfreezes`, reacting to each case event that moves to the state, reading the case for the assignee; it reopens a task of an earlier round |
| escalation | `Escalate<Task>`: `reactsTo <Task>.Opened after dueAt`, skipped unless the task is open with that due time, so a timer of an earlier round does nothing |
| outcomes | the outcome's command, `key (input.<case>)`: `transitions Open -> <Outcome>`, `emits <Outcome> from input` |
| the case follows | `On<Task><Outcome>`: reacts to the outcome with its inputs, skipped unless the case is still in the state (`unfreezes` when the case has frozen states), emits the outcome's event from the inputs of the same name. With several targets, one command per event (`On<Task><Outcome><Event>`), each also skipped unless its condition is the first that holds: `skip when (state != Open) or (c1) or not (c2)` |
| leaving | `Cancel<Task>` (`Cancel<Task>On<Event>` when several): reacts to each event of a case command whose `transitions` start in the state and move elsewhere, and to each event a sibling task's outcome emits, and cancels an open task. Without such an event the task has no `Cancelled` |
| the join | with an outcome that joins: `aggregate <Case><State>Join`, keyed by the case, with a `Bool` per task (`repairWorkDone`); `Reset<Case><State>Join` clears them when the case enters the state; `Join<Task><Outcome>` sets the task's and, when every one is set, raises `AllJoined` (`emits AllJoined when repairWorkDone and safetyCheckDone`); `On<Case><State>Join` makes the case follow with the joined event |
| the inbox | `list My<Task>s of <Task> { columns <case> sort default, assignee, dueAt, state  forCaller assignee  filter state }` |
| a group inbox | with `candidates`: the task also stores `candidates: List<User>` (`Opened` sets them and clears `assignee` each round); `Take<Task>` (`key (input.<case>)`, `skip when assignee != null and assignee == currentUser`, guards `open` and `free`, the error `<Task>Taken`) emits `Taken { assignee <- currentUser }`; `list <Task>Inbox of <Task> { … forCaller candidates }` |

**Tasks in parallel.** The tasks of one case in one state are open together. An outcome that emits decides for the step
alone: the case moves, and the other tasks are cancelled ("any one of them"). An outcome that joins waits for the others ("all
of them"): when one task of the state has an outcome that joins, every task of the state needs one, and they all join the same
event, which carries no required field (each task's inputs stay with its outcome). A task may have both: the safety check above
joins when it passes and decides alone when it fails.

**Working days in a calendar.** `after 2 working days` counts in a calendar when the task names one (`after 2 working days
in Workshop`) or the roles that work it do (`role Mechanic { calendar Workshop  can work RepairWork }`); roles of two
calendars working one task need the `in`. Without either it counts Monday to Friday. A calendar is the tenant's (N-45):

```tarol
/// The workshop works every day.
calendar Workshop { week Mon..Sun  zone "Europe/Vienna"  region "AT" }
```

| Part | Meaning |
|---|---|
| `week Mon..Fri` or `week Mon, Wed, Fri` | the model's working days (`Mon` … `Sun`) |
| `zone "Europe/Vienna"` | the zone whose calendar days count; a due time keeps the local time of day |
| `region "AT"` | the model's region (ISO 3166: a country `"AT"` or a subdivision `"DE-BY"`), whose public holidays count |

| Part | Written as |
|---|---|
| the settings | `aggregate <Name>Calendar perTenant` with `week: List<Weekday>?`, `region: String?`, `daysOff: List<Date>?`, `workedHolidays: List<Date>?`, `holidayRegion: String?`, `holidays: List<Date>?`; events `Changed`, `HolidaysImported`; the error `NoWorkingDay`. All optional: a tenant without settings counts in the model's week, without holidays |
| changing them | `Change<Name>Calendar on … orStart`, `PUT /settings/calendars/<name>`: the week (at least one day), the region, the tenant's days off and the public holidays it works. A role must be granted it |
| importing holidays | `Import<Name>CalendarHolidays` (internal), run by the generated `Import<Name>CalendarHolidaysJob`: per tenant each night at 01:17 in the zone, it asks the host's `IHolidayProvider` (Tarol.Kernel) for the region's holidays of this year and next and records them. The host adds `AddJobs(j => j.Add<Context>Calendars())` and registers a provider (`HolidayRules` from its own rules, a library or a service) |
| reading them | `view <Name>CalendarView`, `GET /settings/calendars/<name>`; `enum Weekday` once per context |
| counting | `<Name>Calendar.Working`: a Tarol.Kernel `WorkingCalendar` of the tenant's week, its days off and the imported holidays of its current region but the worked ones; `WorkingCalendarOf(calendar)` falls back to the model's. A task's opening `reads <Name>Calendar optional` and writes `dueAt <- addWorkingDays(now, 2, <Name>Calendar)`; a command of your own may do the same |

The provider is asked in the job, never while a task opens: the holidays are events of the calendar, so a due time is
reproducible, testable (`given Import…Holidays { holidayRegion <- "AT"  holidays <- [2026-12-24] }`) and still computed
when the provider is down. A due time is fixed when the task opens, and a later calendar change doesn't move it (owner, 2026-12-19). Holidays imported for another region don't count until
the next import. `tarol check` refuses a day that isn't `Mon` … `Sun`, a range out of order, a day named twice, an unknown
zone, a region that is no ISO code, a name the calendar writes that the context declares, and a task worked by roles of
two calendars that doesn't name one.

**A group inbox.** With `candidates <- controllers` the task is offered to every user in the case's list: they all find it in
`<Task>Inbox`, one takes it, and from then on it is that user's like an assigned task (`My<Task>s`, the outcomes). Taking a
task someone else holds is `<Task>Taken`; taking it again changes nothing. A new round starts untaken. The rentals example's
`WarrantyClaim` is offered to a warranty case's handlers.

A case event that leaves the state while no task was opened starts the task's stream in `Waiting`; no list shows it.
The outcome commands are found by the case: `FinishRepair { repair <- repair }`.

`tarol check` refuses a case that is no aggregate of the context (or is extern or partial), a state the case doesn't have or
no event moves to, an assignee or deputy that is no required `User` field of the case, candidates that are no required
`List<User>` field, an outcome named `Waiting`, `Open` or
`Cancelled` or named twice, an outcome event that doesn't move the case out of the state or needs a required field the
outcome doesn't ask for, several targets where an event but the last has no condition, the last has one, or an event comes
twice, a join that a task of the state never joins, joins of two events, a joined event with a required field, a join of a
single task, a name the task writes that the context declares already, and `can work` on anything but a task or
with a `where`. The rest of the checks run on the expansion; their diagnostics begin with `task <Task>:` and point at the
task.

Not yet: several targets after a join, an inbox for a group the caller belongs to by a claim (N-44), reminders (N-10), an overdue
finding and a list of every open task.

## 17. Not yet in the language

Planned, in the order of `docs/roadmap.md`:

- cross-context contracts beyond reactions (projections over another context's events, contracts projects; reactions are D-40, D-41);
- sagas beyond tasks (§16) and reactions;
- notifications and effects;
- external systems;
- event versions with upcasts checked against the last released model;
- what a person may read, in the model's tests (a list or view as somebody sees it; commands are said, §9);
- reading another aggregate's fields in expressions (`child.status`);
- per-tenant time zones (`localNow`).
- more than one photo in a field (`List<Photo>`), a photo of an entity, documents other than photos (PDF), and a photo in a
  model test (D-69);
- a formatted text (D-95) as personal data, its words in the search, its rules for a text of an entity that is there already, and what a text
  names looked up on a creation or with services: each is refused with what to do instead (§12);
- a place or a plan given when its aggregate is made, the thing and the place on it changed at once, several places in one command, own sheets or else those of the type, the spot itself in
  an expression, and a plan or a place in a model test or a seed (D-98, §12); the two endpoints of a plan's pictures; what a plan or a place in a record allows, and which events keep its
  pictures (D-99);
- a reference input found by a scanned key (`to: Bin scan by code`), and a screen that opens the record a scan names (D-68).

## 18. What to use when

Take the first row that fits. What the model can say belongs in the model; what it can't is a typed hole (`implemented in code`),
which the model still names; code beside the model comes last. The skill has the same tables for agents
(`skills/tarol-model/reference/choosing.md`; `test/skill.test.ts` keeps the two alike).

### Where logic goes

| You need | Use | Not |
|---|---|---|
| something stored changes | `command` with an `event` | code that writes state |
| read one, read many | `view`, `list` | an endpoint by hand |
| find a row of a list by part of a text | `search name, key` in the `list` | the rows looked through in the browser |
| one search box over several aggregates, or by rank | `searchable` | `search` in each list |
| a calculation, also in several places | `rule` (pure: no clock, services or loads) | the formula repeated |
| a rule the model can't express (a parser, a price table) | `rule … implemented in code`, with `example`s | the whole command in code |
| one value for several guards or event fields of a command | `let x = …` in the command | the call repeated, or the command in code |
| the same value wherever the state is read | `derived` on the aggregate or record | `let` |
| a value from storage or a service, before a decision | `reads X` for an aggregate; `loads x: T by "F.Of"` for the rest | a service call in a rule |
| behaviour no `emits` can say (events per element of a parsed text) | `command … implemented in code` | code beside the model |
| an entry that changes nothing and isn't a stored read (try a text, ask an AI, make a PDF) | `operation … implemented in code` | an endpoint by hand, a command without a change |

### Refusing

| You need | Use |
|---|---|
| a value is wrong by itself (length, pattern, range) | constraints of a `value` |
| no two aggregates may share a value | `unique`, never a guard over a list |
| refuse in one state, for every command | `frozen in S raises E` |
| only from some states | `transitions A -> B` |
| any other condition of this command | `guard` |
| ask the user first | a guard that raises a `confirm` error |
| nothing to do, but no mistake | `skip when` |
| holds after every change | `invariant` |
| who may do it | `role … can execute … where`, never a guard on `currentUser` |
| worth reporting, not refusing | `finding` |

### Events and following steps

| You need | Use |
|---|---|
| all in one step | several `emits`, in order |
| one of two events | `emits E when c`, then `else emits F` |
| an extra event sometimes | `emits E when c` |
| another aggregate follows | `reactsTo A.E` (later, its own transaction) |
| at a time the event carries | `reactsTo A.E after dueAt` |
| at a time of day | `schedule` |
| a person has to act | `task` |

### `let`, `rule`, `derived`, `loads`

`let` lives in one command, is computed once before the guards, and keeps its value while the events apply. A `rule` is a function
others call. `derived` is computed at each read. `loads` is asynchronous and runs before the behaviour.
