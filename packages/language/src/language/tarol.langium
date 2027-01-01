// Tarol language v2: the grammar (docs/language.md).
// A file starts with its context, then holds any number of declarations. Whitespace and line breaks are not
// significant; `//` starts a comment, `///` a doc comment that the generators carry into the code.
grammar Tarol

entry File:
    docs+=DOC* 'context' context=ID body=ContextBody?
    declarations+=Declaration*;

// The one context block of a context (in any of its files): tenancy, deployment settings, glossary.
ContextBody:
    '{' (statements+=ContextStatement)* '}';

ContextStatement:
    {infer TenancyStmt} 'tenancy' mode=('perTenant' | 'global')
    // partial: the context's project is hand-written; the model owns only what it declares (no module, usings, JSON options,
    // role map), and the hand-written role map grants its entries
    | {infer PartialStmt} partial?='partial'
    // uses "Tatalu.Kinder": a namespace the generated files import (extern types of another project)
    | {infer UsesStmt} 'uses' value=STRING
    | {infer NamespaceStmt} 'namespace' value=STRING
    | {infer RoutePrefixStmt} 'routePrefix' value=STRING
    // seed: the context gets a generated seed loader (<Context>Seed) and the JSON schema of its seed file (D-62)
    | {infer SeedStmt} docs+=DOC* seed?='seed'
    | {infer SettingDecl} docs+=DOC* 'setting' name=ID ':' type=TypeRef ('=' default=Literal)?
    | {infer TermDecl} docs+=DOC* 'term' name=ID text=STRING;

Declaration:
    ValueDecl | EnumDecl | RecordDecl | AggregateDecl | CommandDecl | ViewDecl | ListDecl | RoleDecl | ErrorDecl | RuleDecl
    | ScreenDecl | TestDecl | ConstantDecl | FindingDecl | NavigationOrderDecl | TaskDecl | CalendarDecl | OperationDecl | PersonDecl;

// record Capture { at: DateTime  device: Guid }: a value of several fields (state, events, inputs, views); extern: it exists in C#
RecordDecl:
    docs+=DOC* (extern?='extern')? 'record' name=ID ('{' (fields+=Field | derived+=DerivedDecl | checks+=CheckDecl)* '}')?;

// derived minutes: Int = expression [hidden]: a computed member (hidden: not written to JSON)
DerivedDecl:
    docs+=DOC* 'derived' name=Name ':' type=TypeRef '=' value=Expression (hidden?='hidden')?;

// check condition raises Error at field: a rule across a record's fields (an input's custom Validate)
CheckDecl:
    docs+=DOC* 'check' condition=Expression 'raises' error=[ErrorDecl:QualifiedName] 'at' field=Name;

// extern constant defaultRules: CorrectionRules "CorrectionRules.Default": a value the C# code already has
ConstantDecl:
    docs+=DOC* 'extern' 'constant' name=ID ':' type=TypeRef csharp=STRING;

// Anything a type position can name.
type Typeable = ValueDecl | EnumDecl | RecordDecl | AggregateDecl | EntityDecl;

// ---- values and enums -------------------------------------------------------------------------------------

// value Title: String (length 3..80)  -> readonly partial record struct Title([Length(3, 80)] string Value)
// value Sku: String (length 8..14) scan "ean_13", "code_128": every command input of the value is a scan field (D-68)
ValueDecl:
    docs+=DOC* (extern?='extern')? 'value' name=ID ':' base=BuiltinType ('(' constraints+=Constraint (',' constraints+=Constraint)* ')')?
    scan=Scan? labels=Labels?;

// scan "ean_13", "code_128": the input is typed or scanned (a scanner's keystrokes, or the camera where the browser reads
// barcodes); the formats are the camera's, none: every format it reads. Only the UI changes: the server checks the value.
Scan:
    {infer Scan} 'scan' (formats+=STRING (',' formats+=STRING)*)?;

// enum DamageKind: Flat, Brake, Other
// extern enum Mode: A, B: an enum the project already has in C#; the model uses it, the generator doesn't write it
EnumDecl:
    docs+=DOC* (extern?='extern')? 'enum' name=ID ':' members+=EnumMember (',' members+=EnumMember)*;

EnumMember:
    name=ID labels=Labels?;

BuiltinType returns string:
    'String' | 'Text' | 'Int' | 'Long' | 'Decimal' | 'Bool' | 'Date' | 'DateTime' | 'Time' | 'Duration' | 'Guid';

Constraint:
    {infer LengthConstraint} 'length' (min=INT '..' max=INT | '<=' max=INT)
    | {infer RangeConstraint} 'range' min=NumberText '..' max=NumberText
    | {infer MinConstraint} 'min' value=NumberText
    | {infer MaxConstraint} 'max' value=NumberText
    | {infer ScaleConstraint} 'scale' digits=INT
    | {infer CountConstraint} 'count' min=INT '..' max=INT
    | {infer PatternConstraint} 'pattern' pattern=STRING
    | {infer KeywordConstraint} keyword=('email' | 'notEmpty')
    | TextRule;

// What a stored FormattedText allows (D-95): headings 1..2, lists, bold, targets "machine", max 5000; or `rules in code`. The words are
// those of Tarol.RichText's TextRules; texts.ts knows them, so that a new one is no keyword here.
TextRule:
    word=ID (code?='in' 'code' | min=INT ('..' max=INT)? | keys+=STRING (',' keys+=STRING)*)?;

NumberText returns string:
    '-'? (INT | DECIMAL);

// ---- aggregates -------------------------------------------------------------------------------------------

// aggregate Rental { fields, states, entities, events, invariants, errors }
// partial aggregate Month { … }: the root is hand-written; the model owns its fields and events not marked extern. Its
// declarations merge (one may come from tarol import -p).
AggregateDecl:
    docs+=DOC* (extern?='extern' | partial?='partial')? 'aggregate' name=ID (perTenant?='perTenant')? '{' (members+=AggregateMember)* '}';

AggregateMember:
    Field | StatesDecl | EntityDecl | EventDecl | InvariantDecl | ErrorDecl | RetentionDecl | KeyDecl | UniqueDecl | BehaviourDecl | DerivedDecl
    | FrozenDecl | SearchableDecl;

// searchable title name, reference weight A, notes weight C, owner exact: the members global search finds the aggregate (or
// an entity) by ([Searchable] on the class and the members, [SearchTitle]). title: the hit's heading (weight A unless given);
// weight A to D (default B); exact: only the whole value matches (personal data is searchable only so).
SearchableDecl:
    docs+=DOC* 'searchable' members+=SearchMember (',' members+=SearchMember)*;

SearchMember:
    (title?='title')? field=Name ('weight' weight=ID)? (exact?='exact')?;

// frozen in Retired raises SystemRetired: every command on the aggregate refuses a stream in one of these states with the
// error, before anything else, unless the command says `unfreezes` (the way out, or a change still allowed there).
FrozenDecl:
    docs+=DOC* 'frozen' 'in' states+=ID (',' states+=ID)* 'raises' error=[ErrorDecl:QualifiedName];

// behaviour Unlock(confirmed: Bool, actor: User, now: DateTime): a method an extern aggregate already has (does … calls it)
BehaviourDecl:
    'behaviour' name=ID '(' (params+=Param (',' params+=Param)*)? ')';

// states Active initial, Overdue, Returned; `entry`: a creation may also start in it (Proposed initial, Raised entry)
// states en "Status" de "Status" Open initial, …: the texts of the state field itself (field.<Aggregate>.state)
StatesDecl:
    'states' labels=Labels? states+=StateDecl (',' states+=StateDecl)*;

StateDecl:
    name=ID (initial?='initial' | entry?='entry')? labels=Labels?;

// retention 3650 d (whole days): the stream is deleted that many days after its last event ([Retention(Days)]).
RetentionDecl:
    'retention' duration=DURATION;

// key child, month: the stream id is derived from these fields (Id<T>.Derive).
// key child, month: the stream id comes from these fields (Id<T>.Derive), with a static IdOf(…) and, with an event Started
// of the same fields, a static Begin(…). On an extern aggregate: key (child: Guid, day: Date) names its own IdOf and Begin.
KeyDecl:
    'key' (fields+=Name (',' fields+=Name)* | '(' params+=Param (',' params+=Param)* ')');

// unique code raises CodeTaken: no two streams of the aggregate in a tenant hold the same value, claimed in the commit
// ([Unique]). unique (system, name) ignoring case raises NameTaken released in Decommissioned: a key of several fields,
// compared ignoring case, given up in those states.
UniqueDecl:
    docs+=DOC* 'unique' (fields+=Name | '(' fields+=Name (',' fields+=Name)* ')') (ignoreCase?='ignoring' 'case')?
    'raises' error=[ErrorDecl:QualifiedName] ('released' 'in' released+=ID (',' released+=ID)*)?;

// entity Damage in damages { … }: a child entity with its own events, held in an EntitySet.
EntityDecl:
    docs+=DOC* 'entity' name=ID 'in' collection=ID '{' (members+=EntityMember)* '}';

EntityMember:
    Field | EventDecl | InvariantDecl | DerivedDecl | SearchableDecl;

// field = name ":" type [ "pii" [ "of" subject ] ] [ label ]
// a state field may start with a value: listConfirmation: ConfirmationMode = Digital
// pii of child: sealed with the key of the subject the field `child` names ([PersonalData(Subject = …)])
// extern blocks: List<Block>: in a partial aggregate, a field the hand-written part has
Field:
    docs+=DOC* (extern?='extern')? name=Name ':' type=TypeRef ('(' (on=PlaceRule | constraints+=Constraint (',' constraints+=Constraint)*) ')')?
    ('=' initial=Literal | '=' initialName=ID)? (pii?='pii' ('of' subject=Name)?)? scan=Scan? labels=Labels?;

// place: PlaceOnPlan? (on room, room.building): on whose plans a stored place may be, nearest first. A thing is a path of references
// from the record, or `this`; `with` names its sheets where they aren't its one plan: (on trailer with trailer.model.drawings).
PlaceRule:
    'on' things+=PlanOwner (',' things+=PlanOwner)*;

PlanOwner:
    path=Path ('with' sheets=Path)?;

// type = Name [ "<" type ">" ] [ "?" ]; List<T> is the one generic type.
// FormattedText: a text with headings, lists, tables, links (Tarol.RichText, D-95); its rules stand where it is stored.
// PlanSheets, PlaceOnPlan: a plan of one or more sheets, and where something is on one (Tarol.Plans); what they allow stands where they are stored.
// Photo: an image the server stores, kept as a reference (Tarol.Files' FileRef, D-69); a command's input, or optional in state.
TypeRef:
    (builtin=BuiltinTypeOrUser | ref=[Typeable:QualifiedName] | list?='List' '<' element=TypeRef '>') (optional?='?')?;

BuiltinTypeOrUser returns string:
    BuiltinType | 'User' | 'Photo' | 'FormattedText' | 'PlanSheets' | 'PlaceOnPlan';

// event Returned { fields } -> Returned: applies its same-name fields to its target's state, then sets the state.
// In an entity, `creates` makes the event the entity's Created event and `deletes` its Deleted event.
// event Returned en "Returned" de "Zurückgegeben" { … }: the event's texts (the change history's `event.<…>` messages).
EventDecl:
    docs+=DOC* 'event' name=ID (published?='published')? (role=('creates' | 'deletes'))? ('version' version=INT)? labels=Labels? '{' (fields+=Field)*
    (statements+=EventStatement)* (upcasts+=UpcastDecl)* ('->' to=ID)? '}';

// What an event changes beyond its same-name fields, in order:
//   apply listConfirmation <- event.mode                         a field from any expression over the event and the state
//   add blocks { id <- event.block  in <- event.at }             a record appended to a list
//   update blocks where b => b.id == event.block { out <- event.at }   the matching records changed
//   update lists where l => l.version == event.version { add confirmations { … } }  a record appended to their list
//   remove blocks where b => b.cancelled                         the matching records removed
EventStatement:
    Apply | AddItem | UpdateItems | RemoveItems;

Apply:
    'apply' field=Name '<-' value=Expression;

// add slots for each t in event.trucks { truck <- t }: one element per element of a list
AddItem:
    'add' collection=Name ('for' 'each' item=ID 'in' list=Expression)? '{' (mappings+=Mapping)* '}';

UpdateItems:
    'update' collection=Name 'where' where=Lambda '{' (mappings+=Mapping | adds+=AddItem)* '}';

RemoveItems:
    'remove' collection=Name 'where' where=Lambda;

// upcast from 1 { reason <- "unknown"  rename name to title }: how a stored payload of version 1 reads as version 2; an event
// keeps one block per older version (version 3: upcast from 1 and upcast from 2), read one after the other
// upcast from Defined 1 { mayCreate <- event.changedBy  level <- High }: a stored event that is gone from the model reads as this
// one, its fields copied (event.x: as stored); upcast from 1 implemented in code: a method of one's own (D-92)
UpcastDecl:
    'upcast' 'from' (event=ID)? version=INT ('{' (steps+=UpcastStep)* '}' | code?='implemented' 'in' 'code');

UpcastStep:
    {infer UpcastSet} field=Name '<-' value=Literal
    | {infer UpcastCopy} field=Name '<-' 'event' '.' from=Name
    | {infer UpcastMember} field=Name '<-' member=ID
    | {infer UpcastEmpty} field=Name '<-' '[' ']'
    | {infer UpcastRename} 'rename' from=Name 'to' to=Name;

// invariant name: condition raises Error
InvariantDecl:
    docs+=DOC* 'invariant' name=ID ':' condition=Expression 'raises' error=[ErrorDecl:QualifiedName];

// ---- errors -----------------------------------------------------------------------------------------------

// error BikeAlreadyRented conflict { en "…" de "…" }; its code is <Aggregate or Context>.<Name> unless `code` says otherwise.
ErrorDecl:
    docs+=DOC* 'error' name=ID kind=ErrorKind ('code' code=STRING)? labels=Labels?;

ErrorKind returns string:
    'conflict' | 'forbidden' | 'notFound' | 'unprocessable' | 'confirm' | 'invalid' | 'unavailable';

// ---- commands ---------------------------------------------------------------------------------------------

// command X creates A | on A [orStart] [internal] [unfreezes] { inputs, reads, transitions, guards, emits, route, reactsTo, schedule }
CommandDecl:
    docs+=DOC* 'command' name=ID (creates?='creates' | 'on') aggregate=[AggregateDecl:QualifiedName]
    ('key' '(' key+=Expression (',' key+=Expression)* ')')? (orStart?='orStart')?
    (internal?='internal')? (unfreezes?='unfreezes')? (code?='implemented' 'in' 'code')?
    '{' (members+=CommandMember)* '}';

CommandMember:
    Field | RouteDecl | ReadDecl | TransitionsDecl | GuardDecl | SkipDecl | EmitDecl | ReactsToDecl | ScheduleDecl | LabelDecl
    | ImplementsDecl | LoadsDecl | DoesDecl | LetDecl | SignInDecl | HelpDecl;

// signIn within 5 min [with secondFactor | with hwk, email]: the person signed in at most that long ago, else they sign in again first (D-88)
SignInDecl:
    'signIn' 'within' maxAge=DURATION ('with' (secondFactor?='secondFactor' | factors+=(ID | 'email') (',' factors+=(ID | 'email'))*))?;

// implements IAttendanceChange: interfaces the hand-written code hooks into (row rules on an interface)
ImplementsDecl:
    'implements' names+=QualifiedName (',' names+=QualifiedName)*;

// loads role: EntryRole by "EntryRoles.Of": data for the decision, read in the load by a hand-written function
// (IAggregateReader, ChangeContext, CancellationToken) -> ValueTask<T>
LoadsDecl:
    'loads' name=Name ':' type=TypeRef 'by' function=STRING;

// does Unlock(input.confirmed, currentUser, now): the behaviour is an extern aggregate's method
DoesDecl:
    'does' behaviour=ID '(' (args+=Expression (',' args+=Expression)*)? ')';

// let parsed = parseDraft(draft): a value computed once, before the first guard; guards, emits … when, mappings and later lets
// read it by its name (D-76)
LetDecl:
    docs+=DOC* 'let' name=Name '=' value=Expression;

// skip when condition: the command succeeds without an event (nothing changed, a repeated request)
SkipDecl:
    docs+=DOC* 'skip' 'when' condition=Expression;

RouteDecl:
    'route' verb=('GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE') path=STRING;

// reads Child at input.child: another aggregate, read-only, for the decision ([Read] Id<Child>).
// reads Child at child: the one the command's aggregate names in its field, never an input (D-96).
// reads Settings [optional]: the tenant's perTenant aggregate, no input ([Reads<Settings>]); optional: it may not exist yet
ReadDecl:
    'reads' aggregate=[AggregateDecl:QualifiedName] ('at' path=Path)? (optional?='optional')?;

// transitions Active, Overdue -> Returned (the command's from-states, checked before its guards); with several targets
// (-> Ordered, FinanceApproval) the command's events decide which (emits … when, D-67)
TransitionsDecl:
    'transitions' from+=ID (',' from+=ID)* '->' to+=ID (',' to+=ID)*;

// guard name: condition raises Error, or: guard name implemented in code raises Error
GuardDecl:
    docs+=DOC* 'guard' name=ID (':' condition=Expression | code?='implemented' 'in' 'code') 'raises' error=[ErrorDecl:QualifiedName]
    ('at' field=Name)?;

// emits Returned { field <- expression }; for an entity's event: emits Damage.Reported { … } (creates) or
// emits Damage.Removed at input.damage (an existing entity). `from input` gives every event field without a mapping the
// input of the same name: emits Renamed from input, emits Created from input { owner <- currentUser }.
// emits Exceeded when exceeded and not proposed { … }: only when the condition holds, read after the events before it.
// else emits Answered { … }: when the condition of the emits right before it didn't hold, so one of the two always happens.
EmitDecl:
    otherwise?='else'? 'emits' event=EventPath ('at' at=Path)? ('when' when=Expression)? (fromInput?='from' 'input')? ('{' (mappings+=Mapping)* '}')?;

EventPath returns string:
    ID ('.' ID)?;

Mapping:
    field=Name '<-' value=Expression;

// reactsTo Rental.Returned { input <- expression }: a reaction to an own event ([OnEvent<T>]).
// reactsTo Assets.Asset.Created { … }: a reaction to another context's published event (L-7); both share one project.
// reactsTo Asset.Created for each c in event.fixedChildren [where c.count > 0] [times c.count] [numbered n] { … }: a
// fan-out (N-8), one change for each element of a list the event carries (an [OnEvent] factory that returns IEnumerable);
// where skips elements, times repeats one, numbered n counts the changes from 1.
ReactsToDecl:
    'reactsTo' event=QualifiedName ('after' due=Name)? forEach=ForEach? '{' (mappings+=Mapping)* '}';

ForEach:
    'for' 'each' item=ID 'in' list=Expression ('where' where=Expression)? ('times' times=Expression)? ('numbered' number=ID)?;

// schedule "0 2 * * *" zone "Europe/Berlin": a scheduled change ([Scheduled]).
ScheduleDecl:
    'schedule' cron=STRING ('zone' zone=STRING)? (perTenant?='perTenant')?;

LabelDecl:
    'label' labels=Labels;

// help en "The rights that name the role stay." : what the command's form says above its inputs (D-91; command.<Name>.help)
HelpDecl:
    'help' labels=Labels;

// ---- operations (D-75) --------------------------------------------------------------------------------------

// operation DraftChecklist implemented in code { route POST "…"; inputs; reads Run at input.run; returns DraftResult; raises
// AiUnavailable }: an HTTP entry that neither changes an aggregate nor reads stored data (calling another system, making a
// document, trying something out). Its behaviour is a hand-written partial class. emits, transitions and guard are parsed only
// to say that they belong to a command.
OperationDecl:
    docs+=DOC* 'operation' name=ID (code?='implemented' 'in' 'code')? '{' (members+=OperationMember)* '}';

OperationMember:
    Field | RouteDecl | ReadDecl | ReturnsDecl | RaisesDecl | EmitDecl | TransitionsDecl | GuardDecl;

// returns DraftResult, or a file made for the request: returns File "application/pdf" (File is no keyword)
ReturnsDecl:
    'returns' (file=ID contentType=STRING | type=TypeRef);

// raises AiUnavailable, SourceTooLong: the errors the code may answer with
RaisesDecl:
    'raises' errors+=[ErrorDecl:QualifiedName] (',' errors+=[ErrorDecl:QualifiedName])*;

// ---- reads ------------------------------------------------------------------------------------------------

// view RentalDetails of Rental { route; shows fields | all }
ViewDecl:
    docs+=DOC* 'view' name=ID 'of' aggregate=[AggregateDecl:QualifiedName] (restricted?='restricted')?
    '{' (members+=ViewMember)* '}';

ViewMember:
    RouteDecl | ShowsDecl | LabelDecl | RowActionDecl | RelatedDecl | EntriesOnPlanDecl | ViewTitleDecl;

// title reason: the member the view shows that heads its detail (S-16)
ViewTitleDecl:
    'title' field=Name;

// related Sensors by linkedAssets en "Sensors": the rows of another list whose reference column, which the list filters,
// holds this view's record (D-45); the detail shows them below its fields. `related Cameras on plan by room`: on the record's plan. `plan` is
// a name that is compared, as a model may call anything so; it stands before `by`, or a row action's `on` after the column would be taken for it.
RelatedDecl:
    'related' list=[ListDecl:QualifiedName] ('on' plan=ID)? 'by' column=Name labels=Labels?;

// damages on plan en "Damages": the view's entities, which have a place, on the record's plan
EntriesOnPlanDecl:
    entries=Name 'on' plan=ID labels=Labels?;

// on placements when startConflict: ResolveStartConflict { asset <- row.asset  start choose row.start, row.tmsStart }
// A command on each row of a list of records the view shows (D-43): `when` a Bool member of the row holds; `<-` fills an
// input from the row and hides it, `choose` offers the row's values as the only choice.
RowActionDecl:
    'on' field=Name ('when' condition=Name)? ':' command=[CommandDecl:QualifiedName] ('{' (inputs+=RowInput)* '}')?;

RowInput:
    field=Name ('<-' 'row' '.' value=Name | choose?='choose' 'row' '.' choices+=Name (',' 'row' '.' choices+=Name)*);

ShowsDecl:
    'shows' (all?='all' | fields+=Name (',' fields+=Name)*);

// list MyRentals of Rental { columns; sort; filter; search; forCaller; version }
ListDecl:
    docs+=DOC* 'list' name=ID 'of' aggregate=[AggregateDecl:QualifiedName] ('version' version=INT)?
    '{' (members+=ListMember)* '}';

ListMember:
    RouteDecl | ColumnsDecl | FilterDecl | ListSearchDecl | ForCallerDecl | LabelDecl | PickerDecl;

ColumnsDecl:
    'columns' columns+=Column (',' columns+=Column)*;

// system.name: a column copied from the referenced aggregate's list row and kept in step ([From], D-34); named systemName
// unless `as` names it, from the one list of SoftwareSystem with that column unless `from` names the list.
// count Invoices by rental where state == Open as openInvoices: a rollup (N-23, D-50), the number of rows of another list of
// the context whose reference column holds this row's id ([Count<TFrom>]); collect Invoices.id by rental as invoices: the
// distinct values of that list's column ([Collect<TFrom>]). `where` keeps the rows where a condition over its columns holds; it
// may read the list's copied columns. max Needs.processProtection by space as protection: the highest value of that list's column
// ([Max<TFrom>]), min the lowest ([Min<TFrom>]); absent when no row has one. max Needs.protection by space within parent
// [where state == Active]: also over the rows below this one through its own column parent, to any depth, entering only those
// where the condition holds (Tarol-Net's Within, WithinWhere; D-63). max SpaceTypeNeeds.protection by spaceType on type and
// sites on site: the other list's column matched against a column of this row instead of its id, and a second pair that must
// match too, a list column holding the value (Tarol-Net's On, AndReference, AndOn; D-64). The other list's column may be one of
// its rollups (a rollup over a rollup, D-64).
// mayCreate hidden: the row carries the column for the app, the default list doesn't show it (D-91)
Column:
    rollup=('count' | 'collect' | 'max' | 'min') list=[ListDecl:ID] ('.' member=Name)? 'by' by=Name ('on' on=Name)?
        ('and' andBy=Name 'on' andOn=Name)? ('where' where=Expression)?
        ('within' within=Name ('where' withinWhere=Expression)?)? 'as' alias=Name
        (sort?='sort' (descending?='descending')? (default?='default')?)? (hidden?='hidden')? labels=Labels?
    | name=Name ('.' member=Name ('as' alias=Name)? ('from' list=[ListDecl:ID])?)? (sort?='sort' (descending?='descending')? (default?='default')?)? (hidden?='hidden')?;

FilterDecl:
    'filter' fields+=Name (',' fields+=Name)*;

// search name, key: the rows where one of these texts contains what is typed (?q=, [Contains], D-94)
ListSearchDecl:
    'search' fields+=Name (',' fields+=Name)*;

// picker: the list a form's reference picker searches for the aggregate, when it has several lists.
PickerDecl:
    {infer PickerDecl} 'picker';

// forCaller rider: only the caller's rows ([FromClaim("sub")]); the column holds the actor id.
ForCallerDecl:
    'forCaller' field=Name;

// ---- access -----------------------------------------------------------------------------------------------

// role Rider { claim "rider"; can execute A, B where condition; can read Rental where condition }
// calendar Workshop: the role's working days; a task it works counts `after n working days` in that calendar
RoleDecl:
    docs+=DOC* 'role' name=ID ('claim' claim=STRING)? labels=Labels? '{' ('calendar' calendar=[CalendarDecl:QualifiedName])? (grants+=Grant)* '}';

Grant:
    'can' action=('execute' | 'read' | 'work') targets+=[Grantable:QualifiedName] (',' targets+=[Grantable:QualifiedName])*
    ('where' condition=Expression ('raises' error=[ErrorDecl:QualifiedName])?)?;

type Grantable = CommandDecl | AggregateDecl | ViewDecl | ListDecl | TaskDecl | OperationDecl;

// person rita: Rider: somebody who plays in the tests and holds these roles (D-83). A test's `by rita` runs with what the roles
// grant, as the host decides it; `by system` and a step without `by` run unchecked, as reactions do.
PersonDecl:
    docs+=DOC* 'person' name=ID ':' roles+=[RoleDecl:QualifiedName] (',' roles+=[RoleDecl:QualifiedName])*;

// ---- tasks (D-65) ------------------------------------------------------------------------------------------

// task ManagerReview of PurchaseRequest in ManagerApproval { assignee <- manager  deputy <- deputy after 3 d  outcome … }:
// candidates <- controllers take by TakeFinanceReview: a group inbox, the task waits for one of a List<User> to take it
// after 3 working days: Monday to Friday (Tarol.Kernel's WorkingCalendar, N-45), keeping the time of day
// work a person does while the case is in a state. It expands into the aggregate, commands and list a person would write
// (load.ts, tasks.ts): a task keyed by its case, opened when the case enters the state, cancelled when it leaves it.
TaskDecl:
    docs+=DOC* 'task' name=ID 'of' case=ID 'in' step=ID labels=Labels? '{'
    ('assignee' '<-' assignee=Name | 'candidates' '<-' candidates=Name ('take' 'by' take=ID)?)
    ('deputy' '<-' deputy=Name 'after' (due=DURATION | workingDays=INT 'working' 'days' ('in' calendar=[CalendarDecl:QualifiedName])?))?
    outcomes+=TaskOutcome+ '}';

// outcome SentBack { reason: Reason } by SendBackRequest emits ReviewSentBack: the task's state and event, the command the
// assignee runs, and the case's event that follows it. emits SentToFinance when amount > 10000, ReviewApproved: the first
// alternative whose condition holds, the last one otherwise. joins Ready: the case follows once every task of the step has
// ended in an outcome that joins (tasks in one step run in parallel; an outcome that emits decides alone)
TaskOutcome:
    docs+=DOC* 'outcome' name=ID ('{' fields+=Field* '}')? 'by' command=ID labels=Labels?
    ('emits' targets+=OutcomeTarget (',' targets+=OutcomeTarget)* | joins?='joins' joined=ID);

OutcomeTarget:
    event=ID ('when' condition=Expression)?;

// ---- calendars (N-45) --------------------------------------------------------------------------------------

// calendar Workshop { week Mon..Sun  zone "Europe/Vienna"  region "AT" }: a tenant's working calendar. The model gives its
// defaults; the tenant changes the week and the region, adds its own days off and the public holidays it works, and a
// nightly job imports the region's public holidays from the host's IHolidayProvider (calendars.ts).
CalendarDecl:
    docs+=DOC* 'calendar' name=ID labels=Labels? '{' 'week' days+=ID (range?='..' days+=ID | (',' days+=ID)*)
    'zone' zone=STRING 'region' region=STRING '}';

// ---- rules ------------------------------------------------------------------------------------------------

// rule ridePrice(duration: Duration) -> Decimal = expression | implemented in code { example (…) -> … }
RuleDecl:
    docs+=DOC* 'rule' name=ID '(' (params+=Param (',' params+=Param)*)? ')' '->' returns=TypeRef
    ('=' formula=Expression | code?='implemented' 'in' 'code')
    ('{' (examples+=Example)* '}')?;

Param:
    name=Name ':' type=TypeRef;

Example:
    'example' '(' (args+=Literal (',' args+=Literal)*)? ')' '->' result=Literal;

// ---- findings -------------------------------------------------------------------------------------------

// finding rental-overdue warning about Rental r
//   when r.state == Active and r.dueOn < today - 7 d
//   names r.bike, r.dueOn as due
//   en "{bike} is overdue since {due}" de "{bike} ist seit {due} überfällig"
// A state the domain allows but that should not stay so: not a guard (the change is allowed), read by the server (D-39).
// The severity may depend on the item (severity if r.rider == null then error else warning); `version` rebuilds the
// finding's row (like a list's); `implemented in code`: a FindingRule written by hand.
FindingDecl:
    docs+=DOC* 'finding' name=FindingCode (severity=Severity)? 'about' aggregate=[AggregateDecl:QualifiedName] item=ID
    ('version' version=INT)? ('severity' severityExpr=Expression)?
    (inCode?='implemented' 'in' 'code' | 'when' condition=Expression)
    ('names' names+=NamedValue (',' names+=NamedValue)*)? labels=Labels?;

// kebab-case, stable: clients key their messages by it. A segment may be any word, keywords included (link-to-retired).
FindingCode returns string:
    CodeWord ('-' (CodeWord | INT))*;

// Name and every other keyword (test/findings.test.ts checks that the grammar adds none without it)
CodeWord returns string:
    Name | 'aggregate' | 'all' | 'and' | 'can' | 'command' | 'context' | 'creates' | 'currentUser' | 'de' | 'deletes'
    | 'descending' | 'else' | 'emits' | 'en' | 'enum' | 'es' | 'event' | 'example' | 'extern' | 'false'
    | 'forCaller' | 'forbidden' | 'fr' | 'from' | 'given' | 'global' | 'guard' | 'if' | 'implemented' | 'initial' | 'input'
    | 'internal' | 'invariant' | 'it' | 'list' | 'namespace' | 'navigation' | 'nl' | 'not' | 'notEmpty' | 'notFound'
    | 'nothing' | 'now' | 'null' | 'ok' | 'or' | 'orStart' | 'partial' | 'perTenant' | 'pii' | 'raises' | 'reactsTo'
    | 'restricted' | 'retention' | 'routePrefix' | 'rule' | 'screen' | 'states' | 'tenancy' | 'then' | 'to'
    | 'today' | 'transitions' | 'true' | 'under' | 'unprocessable' | 'view' | 'when' | 'where' | 'entry' | 'published';

Severity returns string:
    'error' | 'warning' | 'info';

// r.dueOn as due: a value of the message ({due}); named by its last member unless `as` names it
NamedValue:
    value=Expression ('as' name=Name)?;

// ---- UI ---------------------------------------------------------------------------------------------------

// screen MyRentalsScreen { route "/rentals"; title en "…"; shows MyRentals; actions StartRental, ReturnBike }
// screen MapScreen implemented in code { … }: a page the app writes; the model gives its route, title, place in the menu and
// (through what it `shows`) who may open it. navigation under FleetScreen: a tab of that screen's page, no entry of its own
ScreenDecl:
    docs+=DOC* 'screen' name=ID (code?='implemented' 'in' 'code')? '{' (members+=ScreenMember)* '}';

ScreenMember:
    {infer ScreenRoute} 'route' path=STRING
    | {infer ScreenTitle} 'title' labels=Labels
    | {infer ScreenShows} 'shows' reads+=[Readable:QualifiedName] (',' reads+=[Readable:QualifiedName])*
    | {infer ScreenActions} 'actions' commands+=[CommandDecl:QualifiedName] (',' commands+=[CommandDecl:QualifiedName])*
    | {infer ScreenNavigation} 'navigation' (hidden?='hidden' | 'group' group=STRING labels=Labels? | 'under' under=[ScreenDecl:QualifiedName])
    | {infer ScreenIcon} 'icon' icon=STRING
    | {infer ScreenTab} 'tab' key=STRING list=[ListDecl:QualifiedName] 'where' conditions+=TabCondition ('and' conditions+=TabCondition)* labels=Labels
    | {infer ScreenFigures} 'figures' '{' (figures+=ScreenFigure)* '}';

// count Sites where state = Open by categories as openSites en "Open sites": a figure of a start page, the backend's count
// of the list's rows with fixed filter values (as a tab's), per value of a filter with `by` (Tarol-Net's facets)
ScreenFigure:
    'count' list=[ListDecl:QualifiedName] ('where' conditions+=TabCondition ('and' conditions+=TabCondition)*)?
    ('by' by=Name)? 'as' name=Name labels=Labels;

// tab "unlinked" Sensors where openLink = false en "Unlinked sensors": the list with fixed filter values (D-44)
TabCondition:
    field=Name '=' (literal=Literal | name=ID);

type Readable = ViewDecl | ListDecl;

// navigation order "Monitoring", "Reports", "Assets": the order of the navigation groups across the model (one per model)
NavigationOrderDecl:
    docs+=DOC* 'navigation' 'order' groups+=STRING (',' groups+=STRING)*;

// ---- tests ----------------------------------------------------------------------------------------------

// test Name { given …; when …; then … }: run through Tarol-Net's pipeline (ChangeTest) by the generated tests.
// from OtherTest: it starts where that test of the context ended, with the names it gave (D-87)
TestDecl:
    docs+=DOC* 'test' name=ID '{' ('from' from=ID)? (steps+=TestStep)* '}';

TestStep:
    {infer GivenStep} 'given' command=[CommandDecl:QualifiedName] input=TestInput? TestRun
    | {infer WhenStep} 'when' command=[CommandDecl:QualifiedName] input=TestInput? TestRun
    | {infer ThenNothing} 'then' 'emits' 'nothing'
    // then emits Issued { amount <- 6 } -> bill: names what a reaction created, for the steps after it (D-86)
    | {infer ThenEmits} 'then' 'emits' event=EventPath input=TestInput? ('->' bind=ID)?
    | {infer ThenError} 'then' 'error' (error=[ErrorDecl:QualifiedName] | code=STRING)
    | {infer ThenState} 'then' 'state' state=ID ('of' target=ID)?
    | {infer ThenOk} 'then' 'ok'
    // then reactions: the reactions due now run, and the ones their changes cause (D-66); later 3 d: the clock moves on, then they run
    | {infer ThenReactions} 'then' 'reactions'
    // then waits IssueInvoice: the reaction is due and has not run; then runs IssueInvoice: it runs alone, the others and what it
    // causes keep waiting (D-84)
    | {infer ThenWaits} 'then' 'waits' command=[CommandDecl:QualifiedName]
    | {infer ThenRuns} 'then' 'runs' command=[CommandDecl:QualifiedName]
    | {infer LaterStep} 'later' duration=DURATION
    // then finding rental-overdue on ride at 2026-11-20: the finding holds for the item (today: the step's time, or the last)
    | {infer ThenFinding} 'then' (no?='no')? 'finding' code=FindingCode ('on' target=ID)? ('at' time=(DATETIME | DATE))?
    // when upcast Rental.MarkedOverdue from 1 { }: a payload as version 1 stored it, read through the upcasters; then reads { fee <- 0 }
    | {infer WhenUpcast} 'when' 'upcast' event=UpcastEventPath 'from' version=INT input=TestInput?
    | {infer ThenReads} 'then' 'reads' input=TestInput?
    // then list Spaces row where name == "Server room" { protection <- HighSecurity }; then list Spaces where protection >= High count 2
    | {infer ThenList} 'then' 'list' list=ID (row?='row' target=ID?)? ('where' conditions+=ListCondition ('and' conditions+=ListCondition)*)?
        (input=TestInput | 'count' count=INT)?;

// Rental.MarkedOverdue, Rental.Damage.Reported: an event of an aggregate or of one of its entities
UpcastEventPath returns string:
    ID '.' ID ('.' ID)?;

// a column of the list compared with a value: name == "Server room", protection >= HighSecurity, rental == ride
ListCondition:
    column=Name op=('==' | '>=' | '<=' | '>' | '<') (literal=Literal | binding=ID);

fragment TestRun:
    ('on' target=ID)? ('by' user=ID)? ('at' time=(DATETIME | DATE))? ('->' bind=ID)?;

TestInput:
    '{' (values+=TestValue)* '}';

TestValue:
    field=Name '<-' (list?='[' (items+=TestItem (',' items+=TestItem)*)? ']' | literal=Literal | binding=ID);

// an element of a list value: [Maker, Support], [web, api], ["iso27001"]
TestItem:
    literal=Literal | binding=ID;

// ---- labels -----------------------------------------------------------------------------------------------

// en "Bike" de "Rad": one text per language (two lowercase letters).
Labels:
    texts+=Label+;

Label:
    lang=LANG text=STRING;

LANG returns string:
    'en' | 'de' | 'fr' | 'it' | 'es' | 'nl';

// ---- expressions ------------------------------------------------------------------------------------------

Expression:
    OrExpression;

OrExpression infers Expression:
    AndExpression ({infer BinaryExpression.left=current} op='or' right=AndExpression)*;

AndExpression infers Expression:
    NotExpression ({infer BinaryExpression.left=current} op='and' right=NotExpression)*;

NotExpression infers Expression:
    {infer NotExpression} 'not' operand=NotExpression | Comparison;

Comparison infers Expression:
    Additive ({infer BinaryExpression.left=current} op=('==' | '!=' | '<' | '<=' | '>' | '>=') right=Additive)?;

Additive infers Expression:
    Multiplicative ({infer BinaryExpression.left=current} op=('+' | '-') right=Multiplicative)*;

Multiplicative infers Expression:
    Primary ({infer BinaryExpression.left=current} op=('*' | '/') right=Primary)*;

Primary infers Expression:
    '(' Expression ')' | IfExpression | Call | InExpression | PathExpression | LiteralExpression;

// if event.mode == None then NotRequired else ForConfirmation
IfExpression:
    'if' condition=Expression 'then' then=Expression 'else' else=Expression;

// any(blocks, b => b.open), all(lines, l => l.quantity > 0), count(conflicts), sum(blocks, b => b.minutes); `all` is a keyword
// (shows all), so it is named here
// any(Links where target == c and state == Active): a reverse question over another aggregate's list (Tarol-Net 07)
Call:
    function=(Name | 'all') '(' (source=ID 'where' where=Expression | (args+=Argument (',' args+=Argument)*))? ')';

Argument infers Expression:
    Lambda | Expression;

Lambda:
    param=ID '=>' body=Expression;

// state in Active, Overdue
InExpression:
    'state' 'in' '(' states+=ID (',' states+=ID)* ')';

PathExpression:
    path=Path;

LiteralExpression:
    literal=Literal;

Literal:
    value=(INT | DECIMAL | DURATION | STRING | 'true' | 'false' | 'null' | DATETIME | DATE);

// input.bike, event.amountDue, now, currentUser, startedAt, state
Path returns string:
    PathHead ('.' Name)*;

PathHead returns string:
    Name | 'input' | 'event' | 'now' | 'currentUser' | 'today';

Name returns string:
    ID | 'code' | 'version' | 'key' | 'label' | 'title' | 'count' | 'min' | 'max' | 'scale' | 'length' | 'range'
    | 'pattern' | 'email' | 'zone' | 'group' | 'hidden' | 'state' | 'sort' | 'default' | 'optional' | 'claim' | 'after'
    | 'route' | 'reads' | 'filter' | 'columns' | 'actions' | 'shows' | 'schedule' | 'term' | 'setting' | 'value' | 'on' | 'skip' | 'apply' | 'frozen' | 'unfreezes' | 'row' | 'choose' | 'related' | 'tab' | 'order' | 'figures'
    | 'record' | 'uses' | 'loads' | 'does' | 'behaviour' | 'constant' | 'implements' | 'derived' | 'check' | 'invalid' | 'add' | 'update' | 'remove' | 'upcast' | 'rename' | 'at' | 'in' | 'by' | 'of' | 'role' | 'conflict' | 'confirm' | 'entity' | 'test' | 'unique' | 'released' | 'ignoring' | 'case' | 'as' | 'seed'
    | 'finding' | 'about' | 'names' | 'severity' | 'error' | 'warning' | 'info' | 'no' | 'picker' | 'for' | 'each' | 'times' | 'numbered' | 'collect' | 'searchable' | 'weight' | 'exact' | 'icon' | 'within' | 'reactions' | 'later' | 'task' | 'assignee' | 'deputy' | 'outcome' | 'work' | 'joins' | 'candidates' | 'take' | 'working' | 'days' | 'calendar' | 'week' | 'region' | 'scan' | 'let' | 'operation' | 'returns' | 'unavailable' | 'person' | 'waits' | 'runs' | 'under' | 'signIn' | 'with' | 'secondFactor' | 'read' | 'execute' | 'help' | 'search';

QualifiedName returns string:
    ID ('.' ID)*;

// ---- lexical elements -------------------------------------------------------------------------------------

hidden terminal WS: /\s+/;
terminal DOC: /\/\/\/[^\r\n]*/;
hidden terminal SL_COMMENT: /\/\/(?!\/)[^\r\n]*/;
terminal STRING: /"(\\["\\nt]|[^"\\\r\n])*"/;
terminal DATETIME: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
terminal DATE: /\d{4}-\d{2}-\d{2}/;
terminal DURATION: /\d+ ?(ms|s|min|h|d)(?![A-Za-z0-9])/;
terminal DECIMAL: /\d+\.\d+/;
terminal INT: /\d+/;
terminal ID: /[A-Za-z_][A-Za-z0-9_]*/;
