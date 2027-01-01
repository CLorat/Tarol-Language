// `PlanSheets` and `PlaceOnPlan` (Tarol.Plans): a plan of a few sheets, and where something is on one. What a plan allows and on whose
// plan a place may be is said once, where it is stored; a command the model writes holds both to it before it raises the event.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareLock, compareUpcasts, loadTexts, lockOf, planEvents } from '@tarol/language';
import { generateNet, hostSteps } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

/** Buildings, rooms and cameras; trailers whose drawings are their model's, with damages; findings on either. */
const BUILDING = `aggregate Building { name: String  plan: PlanSheets?  event Opened { name: String }  event Drawn { plan: PlanSheets } }
command OpenBuilding creates Building { name: String  emits Opened from input }
command DrawBuilding on Building { plan: PlanSheets  emits Drawn from input }
view BuildingDetails of Building { shows all }
list Buildings of Building { columns name sort default }
`;
const ROOM = `aggregate Room { name: String  building: Building  plan: PlanSheets? (max 12)  event Added { name: String  building: Building }  event Drawn { plan: PlanSheets } }
command AddRoom creates Room { name: String  building: Building  emits Added from input }
command DrawRoom on Room { plan: PlanSheets  skip when input.plan == plan  emits Drawn from input }
view RoomDetails of Room { shows name, building, plan  related Cameras on plan by room en "Cameras"  title name }
list Rooms of Room { columns name sort default, building  filter building }
`;
const CAMERA = `aggregate Camera {
  name: String
  room: Room
  place: PlaceOnPlan? (on room, room.building)
  event Hung { name: String  room: Room }
  event Moved { room: Room }
  event Placed { place: PlaceOnPlan? }
}
command HangCamera creates Camera { name: String  room: Room  emits Hung from input }
command MoveCamera on Camera { room: Room  emits Moved from input }
command PlaceCamera on Camera { place: PlaceOnPlan  skip when input.place == place  emits Placed from input }
command TakeCameraOff on Camera { skip when place == null  emits Placed { place <- null } }
view CameraDetails of Camera { shows all  title name }
list Cameras of Camera { columns name sort default, room, room.building, place  filter room, roomBuilding }
`;
const TRAILER = `aggregate TrailerModel { name: String  drawings: PlanSheets?  event Offered { name: String }  event Drawn { drawings: PlanSheets } }
command OfferModel creates TrailerModel { name: String  emits Offered from input }
command DrawModel on TrailerModel { drawings: PlanSheets  emits Drawn from input }
view TrailerModelDetails of TrailerModel { shows all }
aggregate Trailer {
  plate: String
  model: TrailerModel
  entity Damage in damages {
    what: String
    place: PlaceOnPlan? (on this with model.drawings)
    event Reported creates { what: String  place: PlaceOnPlan? }
    event Placed { place: PlaceOnPlan? }
  }
  event Bought { plate: String  model: TrailerModel }
}
command BuyTrailer creates Trailer { plate: String  model: TrailerModel  emits Bought from input }
command ReportDamage on Trailer { what: String  place: PlaceOnPlan?  emits Damage.Reported from input }
command PlaceDamage on Trailer { damage: Guid  place: PlaceOnPlan  skip when damage.place == input.place  emits Damage.Placed at input.damage { place <- input.place } }
command TakeDamageOff on Trailer { damage: Guid  emits Damage.Placed at input.damage { place <- null } }
view TrailerDetails of Trailer { shows all  damages on plan en "Damages"  title plate }
aggregate Finding {
  what: String
  trailer: Trailer?
  room: Room?
  place: PlaceOnPlan? (on trailer with trailer.model.drawings, room)
  event Noted { what: String  trailer: Trailer?  room: Room? }
  event Placed { place: PlaceOnPlan? }
}
command NoteFinding creates Finding { what: String  trailer: Trailer?  room: Room?  emits Noted from input }
command PlaceFinding on Finding { place: PlaceOnPlan  emits Placed from input }
command TakeFindingOff on Finding { emits Placed { place <- null } }
`;
const SITES = `context Sites\n${BUILDING}${ROOM}${CAMERA}${TRAILER}role Staff { can read Building, Room, Camera, TrailerModel, Trailer }\n`;

/** Loads a model; that nobody may run its commands is beside the point here. */
async function load(text: string) {
    const r = await loadTexts([{ path: 'sites.tarol', text }]);
    return { ...r, diagnostics: r.diagnostics.filter(d => !/no role may (run it: grant|read it \(can)/.test(d.message)) };
}
const messages = async (text: string, severity = 'error') => (await load(text)).diagnostics.filter(d => d.severity === severity).map(d => d.message);
async function net(text: string) {
    const r = await load(text);
    expect(r.diagnostics.map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Sites')!;
}
/** The model with one thing said otherwise: a pair of what stands there and what stands there instead. */
function changed(...pairs: [string, string][]) {
    return pairs.reduce((text, [from, to]) => { expect(text).toContain(from); return text.replace(from, () => to); }, SITES);
}
const added = (text: string) => SITES + text;

describe('plans and places in C#', () => {
    it('are Tarol.Plans\' types, an Option where they are stored and nullable in an input and a row', async () => {
        const { files } = await net(SITES);
        expect(files.get('Rooms/Room.Aggregate.cs')).toContain('public Option<PlanSheets> Plan { get; private set; }');
        expect(files.get('Rooms/Room.Events.cs')).toContain('record Drawn(PlanSheets Plan) : Event;');
        expect(files.get('Cameras/Camera.Events.cs')).toContain('record Placed(Option<PlaceOnPlan> Place) : Event;');
        expect(files.get('Cameras/CameraDetails.View.cs')).toContain('Option<PlaceOnPlan> Place)');
        expect(files.get('Trailers/ReportDamage.Change.cs')).toContain('string What, PlaceOnPlan? Place)');
        expect(files.get('Sites.Usings.cs')).toMatch(/Tarol\.Files;\nglobal using Tarol\.Options;\n.*Persistence;\nglobal using Tarol\.Plans;\nglobal using Tarol\.Primitives;/);
        expect(files.get('Sites.Json.cs')).toContain('[JsonSerializable(typeof(PlaceOnPlan))]');
    });

    it('need the package only where the model has one', async () => {
        const plain = changed().replace(/^aggregate Building[^]*$/m, 'aggregate Building { name: String  event Opened { name: String } }\ncommand OpenBuilding creates Building { name: String  emits Opened from input }\n');
        const { files } = await net(plain);
        expect([...files.values()].join('\n')).not.toMatch(/Tarol\.(Plans|Files)/);
    });

    it('a plan is checked against the stored one and its files, and the checked one is compared and stored', async () => {
        const { files } = await net(SITES);
        expect(files.get('Rooms/Room.Aggregate.cs')).toContain('public static PlanRules PlanAllows { get; } = new() { Max = 12 };');
        expect(files.get('Buildings/Building.Aggregate.cs')).toContain('public static PlanRules PlanAllows { get; } = new();');
        expect(files.get('Rooms/Room.Aggregate.cs')).toContain(`    public Result DrawRoom(PlanSheets plan, IReadOnlyList<StoredFile> files)
    {
        var checkedPlan = PlanCheck.Check(PlanAllows, plan, Plan.ToNullable(), files);
        if (checkedPlan.Plan == Plan)
            return Result.Success();
        if (checkedPlan.Errors.ToInvalid("plan") is { } invalidPlan)
            return invalidPlan;
        return Raise(new Drawn(checkedPlan.Plan));
    }`);
        const change = files.get('Rooms/DrawRoom.Change.cs')!;
        expect(change).toContain('record DrawRoom(Id<Room> Room, PlanSheets Plan) : IReads<Room, SitesPlanFiles, IReadOnlyList<StoredFile>>, IValidatable');
        expect(change).toContain('=> reader.Usable(SitesFiles.PlanScopeOf(room.Id), PlanCheck.NewFiles(Plan, room.Plan.ToNullable()), context, cancellationToken);');
        expect(change).not.toContain('MaxBody');      // 50 sheets with every limit are well below a request's own
    });

    it('a plan\'s guards in code are given the checked plan and none of what it was checked with', async () => {
        const { files, holes } = await net(changed(['event Drawn { plan: PlanSheets } }\ncommand AddRoom', 'event Drawn { plan: PlanSheets }  error Busy conflict }\ncommand AddRoom'], ['skip when input.plan == plan', 'guard quiet implemented in code raises Busy']));
        expect(files.get('Rooms/Room.Aggregate.cs')).toContain('if (!Quiet(checkedPlan.Plan, now))');
        expect(holes.map(h => h.signature)).toContain('Room.Quiet(PlanSheets plan, DateTimeOffset now) -> bool');
    });

    it('its event keeps the pictures, by the call that also lets a plan be saved', async () => {
        const r = await load(SITES), files = generateNet(r.model).get('Sites')!.files.get('Sites.Files.cs')!;
        expect(files).toContain('public static string PlanScopeOf(Id<TrailerModel> trailerModel) => $"trailer-model/{trailerModel}/plan";');
        expect(files).toContain('services.AddTransient<SitesPlanFiles>();');
        expect(files).toContain('services.KeepFiles<Room, Room.Drawn>(static (room, e) => [new KeptFiles(PlanScopeOf(room), e.Plan.Files)]);');
        expect(files).toContain('?? throw new InvalidOperationException("A plan can\'t be saved before the host calls services.AddSitesFiles(): nothing would keep its pictures.");');
        expect(files).not.toContain('PicturesOf');
        expect(planEvents(r.model.contexts[0]!).map(x => `${x.aggregate.name}.${x.event.name}`)).toEqual(['Building.Drawn', 'Room.Drawn', 'TrailerModel.Drawn']);
        expect(hostSteps(r.model.contexts[0]!).filter(x => x.includes('AddSitesFiles'))).toEqual(['services.AddSitesFiles(), and .AddScopedFiles() on AddTarol(…), or no plan can be saved (Building, Room, TrailerModel); the pictures\' two endpoints are the application\'s (SitesFiles.PlanScopeOf)']);
    });

    it('an event with a text and a plan keeps both in one call, and an optional plan too', async () => {
        const { files } = await net(added(`aggregate Guide { title: String  text: FormattedText? (images)  plan: PlanSheets?  event Begun { title: String }  event Written { text: FormattedText?  plan: PlanSheets? } }
command BeginGuide creates Guide { title: String  emits Begun from input }
command WriteGuide on Guide { text: FormattedText?  plan: PlanSheets  emits Written from input }
`).replace('command WriteGuide on Guide { text: FormattedText?  plan: PlanSheets  emits Written from input }', 'command WriteGuide on Guide { plan: PlanSheets  emits Written { text <- text  plan <- input.plan } }'));
        expect(files.get('Sites.Files.cs')).toContain('services.KeepFiles<Guide, Guide.Written>(static (guide, e) => [new KeptFiles(ScopeOf(guide), PicturesOf(e.Text)), new KeptFiles(PlanScopeOf(guide), e.Plan.ToNullable()?.Files ?? [])]);');
    });

    it('a place is checked against the plans of its things, which are loaded only for a place that is new', async () => {
        const { files } = await net(SITES);
        expect(files.get('Cameras/Camera.Aggregate.cs')).toContain(`    public Result PlaceCamera(PlaceOnPlan place, IReadOnlyList<PlanOf> plans)
    {
        if (place == Place)
            return Result.Success();
        if (PlaceCheck.Check(place, Place.ToNullable(), [.. plans]).ToInvalid("place") is { } invalidPlace)
            return invalidPlace;
        return Raise(new Placed(place));
    }`);
        expect(files.get('Cameras/Camera.Aggregate.cs')).toContain(`        var plans = new List<PlanOf>(2);
        if ((await reader.Load(Room, operation, cancellationToken)).TryGetValue(out Room? room))
        {
            plans.Add(new PlanOf(room.Id.Value, room.Plan.ToNullable(), "Room"));
            if ((await reader.Load(room.Building, operation, cancellationToken)).TryGetValue(out Building? roomBuilding))
                plans.Add(new PlanOf(roomBuilding.Id.Value, roomBuilding.Plan.ToNullable(), "Building"));
        }

        return plans;`);
        expect(files.get('Cameras/PlaceCamera.Change.cs')).toContain('var plans = Place == existing.Place.ToNullable() ? [] : await existing.PlansOfPlace(reader, context.Operation, cancellationToken);');
    });

    it('an entity\'s place is checked against its own stored one, a new entity\'s against none', async () => {
        const { files } = await net(SITES), trailer = files.get('Trailers/Trailer.Aggregate.cs')!;
        expect(trailer).toContain('if (PlaceCheck.Check(place, damageItem.Place.ToNullable(), [.. plans]).ToInvalid("place") is { } invalidPlace)');
        expect(trailer).toContain('if (PlaceCheck.Check(place, null, [.. plans]).ToInvalid("place") is { } invalidPlace)');
        // one kind of thing: the place names none
        expect(trailer).toContain('plans.Add(new PlanOf(Id.Value, model.Drawings.ToNullable()));');
        expect(files.get('Trailers/PlaceDamage.Change.cs')).toContain(`existing.Damages.TryGet((Id<Damage>)Damage, out var item) && Place != item.Place.ToNullable()
            ? await existing.PlansOfDamagePlace(reader, context.Operation, cancellationToken)
            : [];`);
        expect(files.get('Trailers/ReportDamage.Change.cs')).toContain('var plans = Place is null ? [] : await existing.PlansOfDamagePlace(');
    });

    /** Cabinets of several rooms: a command may be on two of them. */
    const SHELVES = `aggregate Store {
  name: String
  entity Item in items {
    what: String
    room: Room
    place: PlaceOnPlan? (on room, room.building)
    event Added creates { what: String  room: Room }
    event Carried { room: Room }
    event Placed { place: PlaceOnPlan? }
    event Noted { room: Room  place: PlaceOnPlan? }
  }
  event Opened { name: String }
}
command OpenStore creates Store { name: String  emits Opened from input }
command AddItem on Store { what: String  room: Room  emits Item.Added from input }
`;

    it('of two entities in one command the place is checked against the one it goes to, whichever comes first', async () => {
        for (const [first, second] of [['one', 'two'], ['two', 'one']]) {
            const swap = `command SwapItem on Store { one: Guid  two: Guid  place: PlaceOnPlan  emits Item.Placed at input.${first} { place <- ${first === 'one' ? 'null' : 'input.place'} }  emits Item.Placed at input.${second} { place <- ${second === 'one' ? 'null' : 'input.place'} } }\n`;
            const { files } = await net(added(SHELVES + swap));
            expect(files.get('Stores/SwapItem.Change.cs')).toContain('existing.Items.TryGet((Id<Item>)Two, out var item) && Place != item.Place.ToNullable()');
            const two = /TryGet\(\(Id<Item>\)two, out var (\w+)\)/.exec(files.get('Stores/Store.Aggregate.cs')!)![1];
            expect(files.get('Stores/Store.Aggregate.cs')).toContain(`PlaceCheck.Check(place, ${two}.Place.ToNullable(), [.. plans])`);
        }
    });

    it('a new entity beside one that is taken off is checked as a new one', async () => {
        const { files } = await net(changed(['command TakeDamageOff', 'command SplitDamage on Trailer { damage: Guid  what: String  place: PlaceOnPlan  emits Damage.Reported { what <- input.what  place <- input.place }  emits Damage.Placed at input.damage { place <- null } }\ncommand TakeDamageOff']));
        expect(files.get('Trailers/SplitDamage.Change.cs')).toContain('var plans = await existing.PlansOfDamagePlace(reader,');
        expect(/public Result SplitDamage[^]*?\n {4}\}/.exec(files.get('Trailers/Trailer.Aggregate.cs')!)![0]).toContain('PlaceCheck.Check(place, null, [.. plans])');
    });

    it('what an event only carries on beside the place isn\'t a change of it', async () => {
        // whose personal data a place is stands beside it in the event, as the subject has to
        const { files } = await net(added(`aggregate Visit { guest: Room  place: PlaceOnPlan? (on guest) pii of guest  event Begun { guest: Room }  event Put { guest: Room  place: PlaceOnPlan? pii of guest } }
command BeginVisit creates Visit { guest: Room  emits Begun from input }
command PutVisit on Visit { place: PlaceOnPlan  emits Put from input { guest <- guest } }
${SHELVES}command NoteItem on Store { item: Guid  place: PlaceOnPlan  emits Item.Noted at input.item { room <- item.room  place <- input.place } }
`));
        expect(files.get('Visits/Visit.Aggregate.cs')).toContain('return Raise(new Put(Guest, place));');
        expect(files.get('Stores/Store.Aggregate.cs')).toContain('Raise(new Item.Noted(itemItem.Room, place));');
    });

    it('a place that says a kind is stored under a name of its own, so that an older state is read from the events', async () => {
        const stored = async (text: string) => /^.*public Option<PlaceOnPlan> Place .*$/m.exec((await net(text)).files.get('Cameras/Camera.Aggregate.cs')!)![0].trim();
        expect(await stored(SITES)).toBe('[StateName("place.kind")] public Option<PlaceOnPlan> Place { get; private set; }');
        expect(await stored(changed(['(on room, room.building)', '(on room)'], ['related Cameras on plan', 'related Cameras']))).toBe('public Option<PlaceOnPlan> Place { get; private set; }');
        // an entity's, which is part of its aggregate's state
        expect((await net(added(SHELVES))).files.get('Stores/Item.Entity.cs')).toContain('[StateName("place.kind")] public Option<PlaceOnPlan> Place');
    });

    it('a place that may be missing is compared with a stored one as null', async () => {
        const text = changed(['  event Bought {', '  place: PlaceOnPlan? (on this with model.drawings)\n  event Bought {'], ['place: PlaceOnPlan?  emits Damage.Reported', 'place: PlaceOnPlan?  skip when input.place == place  emits Damage.Reported']);
        expect((await net(text)).files.get('Trailers/Trailer.Aggregate.cs')).toContain('if (place == Place.ToNullable())');
    });

    it('a thing that may be absent is asked only if it is there, and one of the entity\'s own fields through the entity', async () => {
        const { files } = await net(changed(['    what: String\n    place: PlaceOnPlan? (on this with model.drawings)', '    what: String\n    room: Room?\n    place: PlaceOnPlan? (on room, this with model.drawings)'],
            ['damages on plan en "Damages"', ''], ['event Reported creates { what: String  place: PlaceOnPlan? }', 'event Reported creates { what: String  room: Room? }'], ['ReportDamage on Trailer { what: String  place: PlaceOnPlan?', 'ReportDamage on Trailer { what: String  room: Room?']));
        expect(files.get('Findings/Finding.Aggregate.cs')).toContain(`        if (Trailer.TryGetValue(out Id<Trailer> trailerId) && (await reader.Load(trailerId, operation, cancellationToken)).TryGetValue(out Trailer? trailer)
            && (await reader.Load(trailer.Model, operation, cancellationToken)).TryGetValue(out TrailerModel? trailerModel))
            plans.Add(new PlanOf(trailer.Id.Value, trailerModel.Drawings.ToNullable(), "Trailer"));`);
        expect(files.get('Trailers/Trailer.Aggregate.cs')).toContain('PlansOfDamagePlace(Damage damage, IAggregateReader reader,');
        expect(files.get('Trailers/Trailer.Aggregate.cs')).toContain('if (damage.Room.TryGetValue(out Id<Room> roomId)');
        expect(files.get('Trailers/PlaceDamage.Change.cs')).toContain('await existing.PlansOfDamagePlace(item, reader,');
    }, 20_000);

    it('where the code says what a place may be on, the code loads it and the check is the same', async () => {
        const { files, holes } = await net(changed(['(on trailer with trailer.model.drawings, room)', '(rules in code)']));
        expect(files.get('Findings/Finding.Aggregate.cs')).toContain('internal partial ValueTask<IReadOnlyList<PlanOf>> PlansOfPlace(IAggregateReader reader, Tarol.Kernel.OperationContext operation, CancellationToken cancellationToken);');
        expect(files.get('Findings/PlaceFinding.Change.cs')).toContain('await existing.PlansOfPlace(reader,');
        expect(holes.map(h => h.signature)).toContain('Finding.PlansOfPlace(IAggregateReader reader, Tarol.Kernel.OperationContext operation, CancellationToken cancellationToken) -> ValueTask<IReadOnlyList<PlanOf>>');
    });

    it('personal data is a nullable place, sealed, and checked all the same', async () => {
        const { files } = await net(changed(['place: PlaceOnPlan? (on trailer with trailer.model.drawings, room)', 'place: PlaceOnPlan? (on trailer with trailer.model.drawings, room) pii'],
            ['event Placed { place: PlaceOnPlan? }\n}\ncommand NoteFinding', 'event Placed { place: PlaceOnPlan? pii }\n}\ncommand NoteFinding']));
        expect(files.get('Findings/Finding.Aggregate.cs')).toContain('PlaceCheck.Check(place, Place, [.. plans])');
        expect(files.get('Findings/PlaceFinding.Change.cs')).toContain('Place == existing.Place ? []');
    });

    it('a thing of an aggregate written by hand is asked like any, and its host keeps its files itself', async () => {
        const text = changed(['aggregate TrailerModel { name: String  drawings: PlanSheets?  event Offered { name: String }  event Drawn { drawings: PlanSheets } }\ncommand OfferModel creates TrailerModel { name: String  emits Offered from input }\ncommand DrawModel on TrailerModel { drawings: PlanSheets  emits Drawn from input }\nview TrailerModelDetails of TrailerModel { shows all }',
            'extern aggregate TrailerModel { name: String  drawings: PlanSheets? }']);
        const r = await load(text), { files } = await net(text), steps = hostSteps(r.model.contexts[0]!);
        expect(files.get('Trailers/Trailer.Aggregate.cs')).toContain('plans.Add(new PlanOf(Id.Value, model.Drawings.ToNullable()));');
        expect(files.get('Sites.Files.cs')).not.toContain('TrailerModel');
        expect(steps.filter(x => x.includes('TrailerModel'))).toEqual(['services.KeepFiles<TrailerModel, …>(…) for each event with a plan, and .AddScopedFiles() on AddTarol(…), or its pictures are deleted after a week, also from a saved plan (TrailerModel is extern: nothing is generated for its events)']);
    });

    it('a command in code is given the input as it is, and the helper that loads the plans', async () => {
        const { files, holes } = await net(changed(['command PlaceCamera on Camera { place: PlaceOnPlan  skip when input.place == place  emits Placed from input }', 'command PlaceCamera on Camera implemented in code { place: PlaceOnPlan? }'],
            ['command DrawRoom on Room { plan: PlanSheets  skip when input.plan == plan  emits Drawn from input }', 'command DrawRoom on Room implemented in code { plan: PlanSheets }']));
        expect(holes.map(h => h.signature)).toEqual(expect.arrayContaining(['Camera.PlaceCamera(PlaceOnPlan? place, DateTimeOffset now)', 'Room.DrawRoom(PlanSheets plan, DateTimeOffset now)']));
        expect(files.get('Cameras/Camera.Aggregate.cs')).toContain('internal async ValueTask<IReadOnlyList<PlanOf>> PlansOfPlace(');
        expect(files.get('Rooms/Room.Aggregate.cs')).toContain('PlanAllows');
        expect(files.get('Sites.Files.cs')).toContain('services.KeepFiles<Room, Room.Drawn>');
    });

    it('a reaction may take a thing off', async () => {
        const { files } = await net(changed(['command TakeCameraOff', 'command Forget on Camera { reactsTo Camera.Moved { }  emits Placed { place <- null } }\ncommand TakeCameraOff']));
        expect(files.get('Cameras/Camera.Aggregate.cs')).toContain('public Result Forget()\n    {\n        return Raise(new Placed(default));');
    });

    it('a seed gives neither: a command that needs one is no step, and an optional place isn\'t in the schema', async () => {
        const { files } = await net(SITES.replace('context Sites\n', 'context Sites { seed }\n').replace(' title plate }', ' title plate }\nview GuideDetails of Building { shows name title name }'));
        const schema = JSON.parse(files.get('Sites.seed.schema.json')!);
        expect(JSON.stringify(schema)).toContain('ReportDamage');
        expect(JSON.stringify(schema)).not.toMatch(/PlaceCamera|DrawRoom|"place"/);
    });

    it('a finding asks whether something has a place', async () => {
        const { files } = await net(added('finding camera-nowhere warning about Camera r when r.place == null names r.name en "{name} is on no plan"'));
        expect([...files].find(([name]) => name.endsWith('.Finding.cs'))![1]).toContain('public bool Holds => Place is null;');
    });

    it('a field may have the name of what a plan or a text allows', async () => {
        const { files } = await net(added(`aggregate Sketch { name: String  drawingAllows: Int  textAllows: Int  drawing: PlanSheets? (max 3)  text: FormattedText? (bold)  event Begun { name: String  drawingAllows: Int  textAllows: Int }  event Drawn { drawing: PlanSheets }  event Written { text: FormattedText? } }
command BeginSketch creates Sketch { name: String  drawingAllows: Int  textAllows: Int  emits Begun from input }
command DrawSketch on Sketch { drawing: PlanSheets  emits Drawn from input }
command WriteSketch on Sketch { text: FormattedText?  emits Written from input }
`));
        const sketch = files.get('Sketches/Sketch.Aggregate.cs')!;
        for (const code of ['PlanRules DrawingAllows2 {', 'PlanCheck.Check(DrawingAllows2, ', 'TextRules TextAllows2 {', 'TextCheck.Check(TextAllows2, ']) expect(sketch).toContain(code);
    });

    it('a name of the model never hides one of Tarol.Plans or the check\'s own', async () => {
        const { files } = await net(changed(['name: String\n  room: Room\n  place', 'name: String\n  plans: String\n  room: Room\n  planOf: Int\n  place'], ['event Hung { name', 'event Hung { plans: String  planOf: Int  name'], ['command HangCamera creates Camera { name', 'command HangCamera creates Camera { plans: String  planOf: Int  name'],
            ['event Placed { place: PlaceOnPlan? }\n}\ncommand Hang', 'event Placed { place: PlaceOnPlan?  plans: String }\n}\ncommand Hang'], ['PlaceCamera on Camera { place: PlaceOnPlan', 'PlaceCamera on Camera { plans: String  place: PlaceOnPlan'], ['emits Placed { place <- null } }\nview CameraDetails', 'emits Placed { place <- null  plans <- plans } }\nview CameraDetails']));
        const camera = files.get('Cameras/Camera.Aggregate.cs')!;
        expect(camera).toContain('public Result PlaceCamera(string plans, PlaceOnPlan place, IReadOnlyList<global::Tarol.Plans.PlanOf> plans2)');
        expect(camera).toContain('[.. plans2]');
    });
});

describe('a list and a view of places', () => {
    it('a list has what a place is on and its sheet beside it, and is filtered by them', async () => {
        const r = await load(SITES), cameras = r.model.contexts[0]!.lists.find(l => l.name === 'Cameras')!;
        expect(cameras.filters).toEqual(['room', 'roomBuilding', 'placeOf', 'placeSheet']);
        const row = generateNet(r.model).get('Sites')!.files.get('Cameras/CamerasRow.Projection.cs')!;
        expect(row).toContain('public Guid? PlaceOf => Place?.Of;');
        expect(row).toContain('public Guid? PlaceSheet => Place?.Sheet.Value;');
        expect(row).toContain('Cameras(Guid? Room, Guid? RoomBuilding, Guid? PlaceOf, Guid? PlaceSheet, CamerasSort Sort');
        expect(row).toContain('When(Camera.Placed e) => this with { Place = e.Place.ToNullable() };');
    });

    it('a row says whether there is a place by a derived Bool', async () => {
        const { files } = await net(changed(['  event Hung { name', '  derived onPlan: Bool = place != null\n  event Hung { name'], ['room.building, place  filter room', 'room.building, place, onPlan  filter onPlan, room']));
        expect(files.get('Cameras/CamerasRow.Projection.cs')).toContain('public bool OnPlan => Place is not null;');
        expect(files.get('Cameras/Camera.Aggregate.cs')).toContain('public bool OnPlan => Place.IsSome;');
    });

    it('a view\'s related list and its entries stand on its plan, with the commands that put and take off', async () => {
        const c = (await load(SITES)).model.contexts[0]!, view = (name: string) => c.views.find(v => v.name === name)!;
        expect(view('RoomDetails').related[0]!.plan).toEqual({ place: 'place', on: 0, things: ['room', 'roomBuilding'], put: 'PlaceCamera', takeOff: 'TakeCameraOff' });
        expect(view('TrailerDetails').entries).toEqual([{ field: 'damages', labels: { en: 'Damages' },
            plan: { place: 'place', on: 0, things: ['id'], name: 'what', put: 'PlaceDamage', takeOff: 'TakeDamageOff', entry: 'damage' } }]);
    });

    it('a row action after a related list stays one, whatever its field is called', async () => {
        const r = await load(`context Shop
record Line { no: Int }
aggregate Order { name: String  plan: List<Line>  event Placed { name: String  plan: List<Line> } }
aggregate Item { name: String  order: Order  event Made { name: String  order: Order } }
command PlaceOrder creates Order implemented in code { name: String }
command Check on Order implemented in code { no: Int }
list Items of Item { columns name sort default, order  filter order }
view OrderDetails of Order { shows all  related Items by order  on plan: Check { no <- row.no } }
`);
        expect(r.diagnostics.filter(d => /pars|expect/i.test(d.message)).map(d => d.message)).toEqual([]);
        const view = r.model.contexts[0]!.views[0]!;
        expect([view.related[0]!.plan, view.rowActions[0]!.field]).toEqual([undefined, 'plan']);
    });
});

/** Every check: what is changed in a model that is fine, and what `tarol check` then says. */
const CHECKS: [string, string, string][] = [
    // at the stored field
    ['a place without its things', changed(['(on room, room.building)', '']), 'Camera.place: say on whose plan it may be: place: PlaceOnPlan? (on room, room.building); or (rules in code) where the application decides it'],
    ['a required place', changed(['place: PlaceOnPlan? (on room, room', 'place: PlaceOnPlan (on room, room']), 'Camera.place: a record is there before it has a place; write PlaceOnPlan?'],
    ['a required plan', changed(['plan: PlanSheets? (max 12)', 'plan: PlanSheets (max 12)']), 'Room.plan: a record is there before it has a plan; write PlanSheets?'],
    ['a path to nothing', changed(['(on room, room.building)', '(on hall)']), 'Camera.place: on hall: Camera has no reference hall'],
    ['a list', changed(['  room: Room\n  place: PlaceOnPlan? (on room, room.building)', '  room: Room\n  rooms: List<Room>\n  place: PlaceOnPlan? (on rooms)']), 'Camera.place: on rooms: rooms is a list; a place names one thing'],
    ['a path through this', changed(['(on this with model.drawings)', '(on this.model)']), 'Damage.place: on this.model: this is the Trailer itself; what it refers to starts at the field (on model)'],
    ['a thing without a plan', changed(['plan: PlanSheets? (max 12)', '']), 'Camera.place: Room has no plan; add plan: PlanSheets? to it, or say where its sheets are (on room with room.type.drawings)'],
    ['a thing with two plans', changed(['plan: PlanSheets? (max 12)', 'groundPlan: PlanSheets?  powerPlan: PlanSheets?']), 'Camera.place: Room has the plans groundPlan and powerPlan; say which (on room with room.groundPlan)'],
    ['with what is no plan', changed(['(on room, room.building)', '(on room with room.name)']), 'Camera.place: room.name is no PlanSheets'],
    ['with what starts elsewhere', changed(['(on trailer with trailer.model.drawings', '(on trailer with model.drawings']), 'Finding.place: with starts at the thing it is the plan of (on trailer with trailer.model.drawings)'],
    ['a thing twice', changed(['(on room, room.building)', '(on room, room)']), 'Camera.place: room stands there twice'],
    ['one thing with two plans of its aggregate', changed(['plan: PlanSheets? (max 12)', 'groundPlan: PlanSheets?  powerPlan: PlanSheets?'], ['  room: Room\n  place: PlaceOnPlan? (on room, room.building)', '  room: Room\n  spareRoom: Room?\n  place: PlaceOnPlan? (on room with room.groundPlan, spareRoom with spareRoom.powerPlan)']),
        'Camera.place: room and spareRoom are both a Room, so they take the same sheets: with room.groundPlan, with spareRoom.groundPlan'],
    ['things at an event', changed(['event Placed { place: PlaceOnPlan? }\n}\ncommand Hang', 'event Placed { place: PlaceOnPlan? (on room) }\n}\ncommand Hang']), 'Placed.place: on whose plan is said once, where it is stored (Camera.place); drop it here'],
    ['a rule at an input', changed(['DrawRoom on Room { plan: PlanSheets', 'DrawRoom on Room { plan: PlanSheets (max 3)']), 'DrawRoom.plan: what a plan allows is said once, where it is stored (Room.plan); drop it here'],
    ['things at another type', changed(['aggregate Camera {\n  name: String', 'aggregate Camera {\n  name: String (on room)']), 'name: on … belongs to a PlaceOnPlan'],
    ['another rule of a plan', changed(['(max 12)', '(max 12, notEmpty)']), 'Room.plan: a plan has one rule, max 1 to 50'],
    ['another rule of a place', changed(['(on room, room.building)', '(max 3)']), 'Camera.place: a place has (on …) or (rules in code)'],
    ['rules in code and another', changed(['(on room, room.building)', '(rules in code, max 3)']), 'Camera.place: rules in code stands alone: either the model says what a place may be on, or the code'],
    ['too many sheets', changed(['(max 12)', '(max 80)']), 'Room.plan: max 80: a plan has 1 to 50 sheets'],
    ['no sheets', changed(['(max 12)', '(max 0)']), 'Room.plan: max 0: a plan has 1 to 50 sheets'],
    ['personal data in a plan', changed(['plan: PlanSheets? (max 12)', 'plan: PlanSheets? (max 12) pii']), 'plan: pictures are encrypted already; personal data isn\'t offered for a plan'],
    ['a plan in an entity', changed(['    what: String\n', '    what: String\n    plan: PlanSheets?\n']), 'Damage.plan: a plan is a field of an aggregate; give Damage a place on its trailer\'s plan, or make it an aggregate'],
    ['a list of places', changed(['  room: Room\n  place', '  room: Room\n  places: List<PlaceOnPlan>\n  place']), 'List<PlaceOnPlan>: a place is a field of an aggregate or entity, a member of its event or a command\'s input'],
    ['a record with a plan', added('record Folder { plan: PlanSheets }'), 'plan: a plan is a field of an aggregate, a member of its event or a command\'s input, not of record Folder'],
    ['an operation with a place', added('operation Ask implemented in code { place: PlaceOnPlan  returns String }'), 'place: a place is a field of an aggregate or entity, a member of its event or a command\'s input, not of the operation Ask'],
    ['a rule of a place', added('rule near(p: PlaceOnPlan) -> Bool implemented in code'), 'a place is a field of an aggregate or entity, a member of its event or a command\'s input'],
    ['with what starts elsewhere, where the thing has plans of its own', changed(['plan: PlanSheets? (max 12)', 'drawing: PlanSheets?  exploded: PlanSheets?'], ['(on room, room.building)', '(on room with exploded)']), 'Camera.place: with starts at the thing it is the plan of (on room with room.exploded)'],
    ['with, where nothing has a plan', changed(['(on trailer with trailer.model.drawings, room)', '(on trailer with model.drawings)'], ['drawings: PlanSheets?  event Offered', 'event Offered']), 'Finding.place: with starts at the thing it is the plan of; Trailer has no plan, and nothing it refers to has one'],
    // in a command
    ['an optional input into a stored place', changed(['PlaceCamera on Camera { place: PlaceOnPlan', 'PlaceCamera on Camera { place: PlaceOnPlan?']), 'PlaceCamera.place is optional: a request without it, or with a misspelt name, would take the camera off. Write place: PlaceOnPlan, and a command of its own that takes it off: emits Placed { place <- null }'],
    ['an optional input into an entity\'s place', changed(['damage: Guid  place: PlaceOnPlan ', 'damage: Guid  place: PlaceOnPlan? ']), 'PlaceDamage.place is optional: a request without it, or with a misspelt name, would take the damage off. Write place: PlaceOnPlan, and a command of its own that takes it off: emits Damage.Placed at input.damage { place <- null }'],
    ['an optional input into a stored plan', changed(['DrawRoom on Room { plan: PlanSheets ', 'DrawRoom on Room { plan: PlanSheets? '], ['event Drawn { plan: PlanSheets } }\ncommand AddRoom', 'event Drawn { plan: PlanSheets? } }\ncommand AddRoom']), 'DrawRoom.plan is optional: a request without it would remove the plan and every place on it. Write plan: PlanSheets (no sheets is an empty plan)'],
    ['a plan for something new', changed(['command AddRoom creates Room { name: String', 'command AddRoom creates Room { plan: PlanSheets  name: String'], ['event Added { name', 'event Added { plan: PlanSheets?  name']), 'AddRoom.plan: a picture is uploaded for something that is there; create Room without it and give it with a command on Room'],
    ['a place for something new', changed(['command HangCamera creates Camera { name', 'command HangCamera creates Camera { place: PlaceOnPlan?  name'], ['event Hung { name', 'event Hung { place: PlaceOnPlan?  name']), 'HangCamera.place: a command that creates Camera loads nothing to check it with; create Camera without it and place it with a command on Camera'],
    ['a new entity whose place hangs on itself', changed(['    what: String\n    place: PlaceOnPlan? (on this with model.drawings)', '    what: String\n    room: Room?\n    place: PlaceOnPlan? (on room)']), 'ReportDamage.place: where it may be hangs on Damage.room, which isn\'t stored yet; place it with a command of its own'],
    ['one place for two entities', changed(['command TakeDamageOff', 'command PlaceTwo on Trailer { one: Guid  two: Guid  place: PlaceOnPlan  emits Damage.Placed at input.one { place <- input.place }  emits Damage.Placed at input.two { place <- input.place } }\ncommand TakeDamageOff']), 'PlaceTwo.place goes to the Damage at input.one and the Damage at input.two; it is checked for one of them, so give each a command of its own'],
    ['another entity\'s place for a new one', changed(['command TakeDamageOff', 'command CopyDamage on Trailer { damage: Guid  what: String  emits Damage.Reported { what <- input.what  place <- damage.place }  emits Damage.Placed at input.damage { place <- null } }\ncommand TakeDamageOff']), 'CopyDamage: Damage.Reported.place comes from an input or is null; anything else is implemented in code, which checks it'],
    ['one place for a new entity and another', changed(['command TakeDamageOff', 'command PlaceBoth on Trailer { one: Guid  what: String  place: PlaceOnPlan  emits Damage.Placed at input.one { place <- input.place }  emits Damage.Reported from input }\ncommand TakeDamageOff']), 'PlaceBoth.place goes to the Damage at input.one and a new Damage; it is checked for one of them, so give each a command of its own'],
    ['the entity\'s own room and its place at once', changed(['    place: PlaceOnPlan? (on this with model.drawings)', '    room: Room?\n    place: PlaceOnPlan? (on room)\n    event Carried { room: Room? }'], ['ReportDamage on Trailer { what: String  place: PlaceOnPlan?  emits Damage.Reported from input', 'ReportDamage on Trailer { what: String  emits Damage.Reported from input { place <- null }'],
        ['damage: Guid  place: PlaceOnPlan ', 'damage: Guid  room: Room?  place: PlaceOnPlan '], ['emits Damage.Placed at input.damage { place <- input.place }', 'emits Damage.Carried at input.damage { room <- input.room }  emits Damage.Placed at input.damage { place <- input.place }']), 'PlaceDamage sets room and place at once: the place would be checked with the room before; use two commands'],
    ['a room that the event sets by itself, and the place', changed(['event Placed { place: PlaceOnPlan? }\n}\ncommand Hang', 'event Placed { place: PlaceOnPlan?  next: Room  apply room <- event.next }\n}\ncommand Hang'], ['PlaceCamera on Camera { place: PlaceOnPlan', 'PlaceCamera on Camera { next: Room  place: PlaceOnPlan'], ['emits Placed { place <- null } }\nview CameraDetails', 'emits Placed { place <- null  next <- room } }\nview CameraDetails']), 'PlaceCamera sets room and place at once: the place would be checked with the room before; use two commands'],
    ['a required place that is pii', changed(['PlaceCamera on Camera { place: PlaceOnPlan', 'PlaceCamera on Camera { place: PlaceOnPlan pii']), 'PlaceCamera.place: that it is personal data is said where it is stored, and the input is required; drop pii here (place: PlaceOnPlan)'],
    ['an optional place that is pii', changed(['PlaceCamera on Camera { place: PlaceOnPlan', 'PlaceCamera on Camera { place: PlaceOnPlan? pii']), 'Write place: PlaceOnPlan (without pii), and a command of its own'],
    ['the room and the place at once', changed(['command PlaceCamera on Camera { place: PlaceOnPlan', 'command PlaceCamera on Camera { room: Room  place: PlaceOnPlan'], ['emits Placed from input }\ncommand TakeCameraOff', 'emits Moved from input  emits Placed from input }\ncommand TakeCameraOff']), 'PlaceCamera sets room and place at once: the place would be checked with the room before; use two commands'],
    ['the model of a trailer and a damage\'s place at once', changed(['  event Bought {', '  event Changed { model: TrailerModel }\n  event Bought {'], ['damage: Guid  place: PlaceOnPlan ', 'damage: Guid  model: TrailerModel  place: PlaceOnPlan '], ['emits Damage.Placed at input.damage { place <- input.place }', 'emits Changed from input  emits Damage.Placed at input.damage { place <- input.place }']), 'PlaceDamage sets model and place at once: the place would be checked with the model before; use two commands'],
    ['a plan and a place in one command', changed(['  event Moved { room: Room }', '  event Moved { room: Room }\n  event Both { sketch: PlanSheets  place: PlaceOnPlan? }'], ['  room: Room\n  place: PlaceOnPlan? (on', '  room: Room\n  sketch: PlanSheets?\n  place: PlaceOnPlan? (on'], ['command MoveCamera', 'command Both on Camera { place: PlaceOnPlan  sketch: PlanSheets  emits Both from input }\ncommand MoveCamera']), 'Both: takes place and sketch; one change loads one thing beside its Camera, so give each a command of its own'],
    ['a place and a question', changed(['skip when input.place == place', 'loads known: Int by "CameraLoads.Known"']), 'PlaceCamera: takes place and loads known; one change loads one thing beside its Camera, so give each a command of its own'],
    ['a value that isn\'t the input', changed(['  room: Room\n  place: PlaceOnPlan? (on', '  room: Room\n  lastPlace: PlaceOnPlan? (on room)\n  place: PlaceOnPlan? (on'], ['skip when input.place == place  emits Placed from input', 'emits Placed { place <- lastPlace }']), 'PlaceCamera: Placed.place comes from an input or is null; anything else is implemented in code, which checks it'],
    ['an input that goes nowhere', changed(['MoveCamera on Camera { room: Room', 'MoveCamera on Camera { place: PlaceOnPlan  room: Room']), 'MoveCamera.place goes into no event, so nothing stores or checks it; remove it, or map it (emits … { place <- input.place })'],
    ['an event\'s place that is stored nowhere', changed(['event Moved { room: Room }', 'event Moved { room: Room  seen: PlaceOnPlan }'], ['MoveCamera on Camera { room: Room', 'MoveCamera on Camera { seen: PlaceOnPlan  room: Room']), 'MoveCamera: Moved.seen is stored in no field of Camera, so nothing says on whose plan it may be; add seen: PlaceOnPlan? (on …) to it'],
    ['an event\'s place without a value', changed(['event Moved { room: Room }', 'event Moved { room: Room  place: PlaceOnPlan? }']), 'MoveCamera: Moved.place has no value, so it would take the camera off: say place <- place (it stays) or place <- null'],
    ['an entity\'s place without a value', changed(['emits Damage.Placed at input.damage { place <- null }', 'emits Damage.Placed at input.damage']), 'TakeDamageOff: Damage.Placed.place has no value, so it would take the damage off: say place <- damage.place (it stays) or place <- null'],
    ['an event\'s plan without a value', changed(['event Added { name: String  building: Building }', 'event Added { name: String  building: Building }  event Renamed { name: String  plan: PlanSheets? }'], ['command DrawRoom', 'command RenameRoom on Room { name: String  emits Renamed from input }\ncommand DrawRoom']), 'RenameRoom: Renamed.plan has no value, so it would remove the plan: say plan <- plan (it stays) or plan <- null'],
    ['one input into two places', changed(['  room: Room\n  place: PlaceOnPlan? (on', '  room: Room\n  lastPlace: PlaceOnPlan? (on room)\n  place: PlaceOnPlan? (on'], ['event Placed { place: PlaceOnPlan? }\n}\ncommand Hang', 'event Placed { place: PlaceOnPlan?  apply lastPlace <- event.place }\n}\ncommand Hang']), 'PlaceCamera.place is stored in lastPlace and place; give each a command of its own'],
    ['a reaction with a place', changed(['  event Moved { room: Room }', '  event Moved { room: Room }\n  event Seen { place: PlaceOnPlan }'], ['command TakeCameraOff', 'command Follow on Camera { place: PlaceOnPlan  reactsTo Camera.Seen { place <- event.place }  emits Placed from input }\ncommand TakeCameraOff']), 'Follow.place: a reaction has nobody who could correct a place that isn\'t there any more: it would fail at every attempt. Let a person place it, or implement Follow in code'],
    ['a reaction with a plan', changed(['command DrawRoom', 'command Copy on Room { plan: PlanSheets  reactsTo Building.Drawn { room <- event.stream  plan <- event.plan }  emits Drawn from input }\ncommand DrawRoom']), 'Copy.plan: a picture belongs to the Room it was uploaded for, so a reaction can\'t give it another\'s: it would fail at every attempt. Let a person give the plan, or implement Copy in code'],
    ['a plan compared with something else', changed(['skip when input.place == place', 'skip when input.place == name']), 'PlaceOnPlan == String: compare a place with a place or null'],
    ['a spot', changed(['skip when place == null', 'skip when place.x == 1']), 'place.x: a place\'s spot isn\'t read in the model'],
    ['a plan\'s sheets', changed(['skip when input.plan == plan', 'skip when input.plan.sheets == null']), 'input.plan.sheets: a plan\'s sheets aren\'t read in the model'],
    // in a list, a view and the rest
    ['a plan in a list', changed(['columns name sort default, building  filter building', 'columns name sort default, building, plan  filter building']), 'Rooms: plan is a plan; a row holds none (its view shows it)'],
    ['a sorted place', changed(['room.building, place  filter', 'room.building, place sort  filter']), 'Cameras: place can\'t be sorted; filter by placeOf or placeSheet'],
    ['a filter by a place', changed(['filter room, roomBuilding', 'filter room, roomBuilding, place']), 'Cameras: place can\'t be a filter; filter by placeOf or placeSheet'],
    ['a unique place', changed(['  event Hung', '  unique place raises Taken\n  error Taken conflict\n  event Hung']), 'Camera: place can\'t be unique; filter by placeOf or placeSheet'],
    ['a place as title', changed(['view CameraDetails of Camera { shows all  title name }', 'view CameraDetails of Camera { shows all  title place }']), 'CameraDetails: place can\'t be a title; filter by placeOf or placeSheet'],
    ['a plan as title', changed(['en "Cameras"  title name }', 'en "Cameras"  title plan }']), 'RoomDetails: plan is a plan; it can\'t be a title'],
    ['a searchable place', changed(['  event Hung', '  searchable name, place\n  event Hung']), 'Camera: place can\'t be searchable; filter by placeOf or placeSheet'],
    ['a sealed place in a list', changed(['(on room, room.building)', '(on room, room.building) pii']), 'Cameras: place is personal data and sealed; a row can\'t hold it'],
    ['a column of that name', changed(['  event Hung', '  placeOf: String?\n  event Hung'], ['room.building, place  filter', 'room.building, place, placeOf  filter']), 'Cameras: placeOf is the column that place brings; name yours otherwise'],
    ['a list on a plan without the columns', changed(['columns name sort default, room, room.building, place  filter room, roomBuilding', 'columns name sort default, room  filter room']), 'RoomDetails: Cameras on plan needs the columns place and roomBuilding (room.building): with them the page tells "on the building\'s plan" from "no longer on a plan"'],
    ['a list by no thing of the place', changed(['  room: Room\n  place', '  room: Room\n  spare: Room?\n  place'], ['room, room.building, place  filter room', 'room, spare, room.building, place  filter spare, room'], ['on plan by room', 'on plan by spare']), 'RoomDetails: a place of Camera may be on room, room.building; by names the column of one of them'],
    ['a list on the plan of something else', changed(['view TrailerModelDetails of TrailerModel { shows all }', 'view TrailerModelDetails of TrailerModel { shows all  related Findings on plan by trailerModel }\nlist Findings of Finding { columns what sort default, trailer, trailer.model, room, place  filter trailerModel }\nlist Trailers of Trailer { columns plate sort default, model }']), 'TrailerModelDetails: a place of Finding is on a Trailer, not on its model; write it in the view of Trailer'],
    ['related on something else', changed(['related Cameras on plan by room', 'related Cameras on drawing by room']), 'RoomDetails: related Cameras on drawing by room: only on plan'],
    ['entries on something else', changed(['damages on plan', 'damages on drawing']), 'TrailerDetails: damages on drawing: only on plan'],
    ['entries that aren\'t shown', changed(['shows all  damages on plan', 'shows plate, model  damages on plan']), 'TrailerDetails: damages on plan: the view doesn\'t show damages'],
    ['entries without a place', changed(['    place: PlaceOnPlan? (on this with model.drawings)\n    event Reported creates { what: String  place: PlaceOnPlan? }\n    event Placed { place: PlaceOnPlan? }\n', '    event Reported creates { what: String }\n'],
        [/command ReportDamage[^]*?(?=view TrailerDetails)/.exec(SITES)![0], '']), 'TrailerDetails: damages on plan: Damage has no place'],
    ['entries whose things are in code', changed(['(on this with model.drawings)', '(rules in code)']), 'TrailerDetails: damages on plan: Damage has a place whose things are in code; write the page by hand'],
    ['entries whose place is sealed', changed(['(on this with model.drawings)', '(on this with model.drawings) pii']), 'TrailerDetails: damages on plan: place of Damage is personal data and sealed'],
    ['a test that gives a place', added('test ACamera {\n  given PlaceCamera { place <- "here" }\n  then emits nothing\n}'), 'ACamera: PlaceCamera.place is a place; a model\'s test has no word for one, write it in a test of the host'],
];

describe('the checks', () => {
    it('a model that is fine has nothing to say', async () => {
        expect((await load(SITES)).diagnostics.map(d => d.message)).toEqual([]);
    });
    it.each(CHECKS)('%s', async (_, text, message) => {
        expect((await messages(text)).join('\n')).toContain(message);
    });

    it('a mistake at the place is said there, and not again by each view', async () => {
        expect(await messages(changed(['(on room, room.building)', '']))).toEqual([expect.stringContaining('Camera.place: say on whose plan')]);
        // the only thing, or one of them, has no plan
        for (const on of ['part', 'room, part', 'room, room.building, part'])
            expect(await messages(changed(['  room: Room\n  place: PlaceOnPlan? (on room, room.building)', `  room: Room\n  part: Part?\n  place: PlaceOnPlan? (on ${on})`]) + 'aggregate Part { name: String  event Made { name: String } }\n'))
                .toEqual([expect.stringContaining('Camera.place: Part has no plan')]);
        expect(await messages(changed(['(on this with model.drawings)', '']))).toEqual([expect.stringContaining('Damage.place: say on whose plan')]);
    });

    it('null is no value of a required input in a test, of a place as of a name', async () => {
        const said = await messages(added('test ACamera {\n  given HangCamera { name <- null  room <- null } -> camera\n  when PlaceCamera { place <- null } on camera\n  then emits nothing\n}'));
        for (const input of ['HangCamera.name', 'PlaceCamera.place']) expect(said).toContain(`ACamera: ${input} is required, so null is no value of it: the request is refused before the command runs`);
        expect((await messages(added('test ADamage {\n  given OfferModel { name <- "M" } -> model\n  given BuyTrailer { plate <- "K 1"  model <- model } -> trailer\n  when ReportDamage { what <- "Dent"  place <- null } on trailer\n  then emits Damage.Reported { what <- "Dent" }\n}'))).filter(m => m.startsWith('ADamage'))).toEqual([]);
    });

    it('a member named like its own type is no C#', async () => {
        const text = (name: string, field: string) => `context Sites\naggregate ${name} { ${field}: PlanSheets?  event Begun { }  event Drawn { ${field}: PlanSheets } }\ncommand Begin creates ${name} { emits Begun }\ncommand Draw on ${name} { ${field}: PlanSheets  emits Drawn from input }\n`;
        expect(await messages(text('Plan', 'plan'))).toContain('Plan.plan: C# takes no member with the name of its own type; rename one of them (sheets, for a plan)');
        expect(await messages(text('Plan', 'sheets'))).toEqual([]);
        expect(await messages(changed(['entity Damage in damages {\n    what: String', 'entity Damage in damages {\n    what: String\n    damage: String?']))).toContain('Trailer.Damage.damage: C# takes no member with the name of its own type; rename one of them (damageName or damageText, for example)');
    });

    it('a thing of another context', async () => {
        const r = await loadTexts([{ path: 'a.tarol', text: 'context Houses\naggregate Room { name: String  plan: PlanSheets?  event Added { name: String } }\n' },
            { path: 'b.tarol', text: 'context Sites\naggregate Camera { name: String  room: Houses.Room  place: PlaceOnPlan? (on room)  event Hung { name: String  room: Houses.Room } }\n' }]);
        expect(r.diagnostics.map(d => d.message)).toContain('Camera.place: on room: Room belongs to the context Houses; a place is on a plan of its own context');
    });

    it('a plan of something that isn\'t found by its id', async () => {
        const text = added('aggregate Yard perTenant { name: String  plan: PlanSheets?  event Started { }  event Drawn { plan: PlanSheets } }\ncommand DrawYard on Yard { plan: PlanSheets  emits Drawn from input }\n');
        expect((await messages(text)).join('\n')).toContain('DrawYard.plan: that needs a Yard found by its id; implement it in code');
    });

    it('a record of C# can\'t take the name of one of the types', async () => {
        for (const type of ['PlanSheets', 'PlaceOnPlan']) expect((await messages(added(`extern record ${type}\n`))).join('\n')).toContain(type);
    });

    it('a thing two references away needs a column on the way', async () => {
        const text = `context Sites
aggregate Site { name: String  plan: PlanSheets?  event Opened { name: String }  event Drawn { plan: PlanSheets } }
aggregate Building { name: String  site: Site  event Opened { name: String  site: Site } }
aggregate Room { name: String  building: Building  event Added { name: String  building: Building } }
aggregate Camera { name: String  room: Room  place: PlaceOnPlan? (on room.building.site)  event Hung { name: String  room: Room }  event Placed { place: PlaceOnPlan? } }
list Buildings of Building { columns name sort default, site }
list Rooms of Room { columns name sort default, building }
list Cameras of Camera { columns name sort default, room, place  filter room }
view SiteDetails of Site { shows all  related Cameras on plan by room }
`;
        expect(await messages(text)).toContain('SiteDetails: a place of Camera may be on room.building.site; by names the column of one of them');
        const two = text.replace('(on room.building.site)', '(on room, room.building.site)').replace('aggregate Room { name: String', 'aggregate Room { name: String  plan: PlanSheets?').replace('view SiteDetails of Site { shows all', 'view RoomDetails of Room { shows all');
        expect(await messages(two)).toContain('RoomDetails: Cameras on plan needs the column room.building.site: add building.site to Rooms and room.buildingSite to Cameras');
        // and with it there is nothing to say
        expect(await messages(two.replace('default, building }', 'default, building, building.site }').replace('default, room, place', 'default, room, room.buildingSite, place'))).toEqual([]);
    });

    it('a form that nobody who may use it can offer a plan is the one warning', async () => {
        const screens = `screen Trailers { shows TrailerDetails  actions PlaceDamage }\nrole Driver { can execute PlaceDamage  can read Trailer }\n`;
        expect(await messages(added(screens), 'warning')).toEqual(['PlaceDamage: no role that may run it can read a view that shows TrailerModel.drawings, so the default form can\'t offer a plan; show the field in a view, grant can read TrailerModel, or give the page yours']);
        // one role that can is enough
        expect(await messages(added(screens.replace('can read Trailer', 'can read Trailer, TrailerModel')), 'warning')).toEqual([]);
    });
});

describe('plans and places in the UI manifest', () => {
    const ui = async (text: string) => { const r = await load(text); expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]); return generateUi(r.model); };
    const json = async (text: string) => JSON.parse((await ui(text)).get('tarol-ui.json')!);
    const own = (aggregate: string, field: string, view: string) => ({ aggregate, field, at: [], views: [view] });

    it('says what a place may be on, the nearest first, and the views a page reads on the way there', async () => {
        const { places } = (await json(SITES)).plans;
        expect(places).toEqual({
            'Camera.place': [
                { aggregate: 'Room', kind: 'Room', at: [{ field: 'room', views: ['cameraDetails'] }], sheets: own('Room', 'plan', 'roomDetails') },
                { aggregate: 'Building', kind: 'Building', at: [{ field: 'room', views: ['cameraDetails'] }, { field: 'building', views: ['roomDetails'] }], sheets: own('Building', 'plan', 'buildingDetails') }
            ],
            // no view shows what a finding is about, so a page can't get there
            'Finding.place': [
                { aggregate: 'Trailer', kind: 'Trailer', at: [{ field: 'trailer', views: [] }], sheets: { aggregate: 'TrailerModel', field: 'drawings', at: [{ field: 'model', views: ['trailerDetails'] }], views: ['trailerModelDetails'] } },
                { aggregate: 'Room', kind: 'Room', at: [{ field: 'room', views: [] }], sheets: own('Room', 'plan', 'roomDetails') }
            ],
            // one aggregate, so a place says no kind
            'Trailer.damages.place': [
                { aggregate: 'Trailer', at: [], sheets: { aggregate: 'TrailerModel', field: 'drawings', at: [{ field: 'model', views: ['trailerDetails'] }], views: ['trailerModelDetails'] } }
            ]
        });
    });

    it('starts at the entity where its own field names the thing: the page has that, no view shows it alone', async () => {
        // the trailer has a room too, which a view shows: it isn't the damage's
        const { places } = (await json(changed(['  model: TrailerModel\n  entity', '  model: TrailerModel\n  room: Room?\n  entity'], ['    place: PlaceOnPlan? (on this with model.drawings)', '    room: Room?\n    place: PlaceOnPlan? (on this with model.drawings, room)'],
            ['event Reported creates { what: String ', 'event Reported creates { what: String  room: Room? '], ['{ what: String  place: PlaceOnPlan?  emits Damage.Reported', '{ what: String  room: Room?  emits Damage.Reported'],
            ['Damage.Reported from input', 'Damage.Reported from input { place <- null }']))).plans;
        expect(places['Trailer.damages.place'][1]).toEqual({ aggregate: 'Room', kind: 'Room', at: [{ field: 'room', views: [] }], sheets: own('Room', 'plan', 'roomDetails') });
    });

    it('says which place or plan an input is, and the most sheets, also without a rule', async () => {
        expect((await json(SITES)).plans.inputs).toEqual({
            drawBuilding: { plan: { aggregate: 'Building', field: 'plan', max: 50 } },
            drawModel: { drawings: { aggregate: 'TrailerModel', field: 'drawings', max: 50 } },
            drawRoom: { plan: { aggregate: 'Room', field: 'plan', max: 12 } },
            placeCamera: { place: { place: 'Camera.place' } },
            placeDamage: { place: { place: 'Trailer.damages.place', entry: 'damage' } },
            placeFinding: { place: { place: 'Finding.place' } },
            reportDamage: { place: { place: 'Trailer.damages.place' } }
        });
    });

    it('offers on the plan only what needs nothing but the entry and the spot, and does nothing else', async () => {
        const on = async (...pairs: [string, string][]) => (await json(changed(...pairs))).reads.trailerDetails.entries[0].plan;
        const take = 'command TakeDamageOff on Trailer { damage: Guid  emits Damage.Placed at input.damage { place <- null } }';
        expect(await on()).toMatchObject({ put: 'placeDamage', takeOff: 'takeDamageOff', entry: 'damage' });
        // a reason would have to be asked for
        expect(await on([take, take.replace('damage: Guid', 'damage: Guid  why: String  skip when input.why == plate')])).not.toHaveProperty('takeOff');
        // one that makes a new damage at the spot places none that is there
        const split = 'command SplitDamage on Trailer { damage: Guid  place: PlaceOnPlan  emits Damage.Reported { what <- "Split"  place <- input.place }  emits Damage.Placed at input.damage { place <- null } }\n';
        expect(await on([/command PlaceDamage.*/.exec(SITES)![0], split.trim()])).not.toHaveProperty('put');
        const other = 'command SplitDamage on Trailer { damage: Guid  place: PlaceOnPlan  emits Damage.Placed at input.damage { place <- null }  emits Damage.Reported { what <- "Split"  place <- input.place } }';
        expect(await on([/command PlaceDamage.*/.exec(SITES)![0], other])).not.toHaveProperty('put');
        expect((await json(changed(['command TakeDamageOff', `${split}command TakeDamageOff`]))).plans.inputs.splitDamage).toEqual({ place: { place: 'Trailer.damages.place' } });
    });

    it('finds the field by the event, or by the name where code writes it', async () => {
        const renamed = changed(['{ place: PlaceOnPlan  skip when input.place == place  emits Placed from input }', '{ spot: PlaceOnPlan  emits Placed { place <- input.spot } }']);
        expect((await json(renamed)).plans.inputs.placeCamera).toEqual({ spot: { place: 'Camera.place' } });
        const byHand = added('command HangCameraUp on Camera implemented in code { place: PlaceOnPlan }\ncommand HangCameraThere on Camera implemented in code { spot: PlaceOnPlan }\n');
        const { inputs } = (await json(byHand)).plans;
        expect(inputs.hangCameraUp).toEqual({ place: { place: 'Camera.place' } });
        expect(inputs).not.toHaveProperty('hangCameraThere');
    });

    it('leaves what a place may be on to the application where its code says it', async () => {
        const inCode = (await json(changed(['(on room, room.building)', '(rules in code)'], ['related Cameras on plan', 'related Cameras']))).plans;
        expect(inCode.places['Camera.place']).toBe('code');
        expect(inCode.inputs.placeCamera).toEqual({ place: { place: 'Camera.place' } });
    });

    it('says what stands on a view\'s plan, which of the things the view is, and the commands that need no more than the place', async () => {
        const { reads } = await json(SITES);
        expect(reads.roomDetails.related).toEqual([{
            request: 'cameras', column: 'room', label: 'related.RoomDetails.Cameras',
            plan: { place: 'place', on: 0, things: ['room', 'roomBuilding'], put: 'placeCamera', takeOff: 'takeCameraOff' }
        }]);
        expect(reads.trailerDetails.entries).toEqual([{
            field: 'damages', label: 'entries.TrailerDetails.damages',
            plan: { place: 'place', on: 0, things: ['id'], name: 'what', put: 'placeDamage', takeOff: 'takeDamageOff', entry: 'damage' }
        }]);
        const building = (await json(changed(['view BuildingDetails of Building { shows all }', 'view BuildingDetails of Building { shows all  related Cameras on plan by roomBuilding }']))).reads;
        expect(building.buildingDetails.related[0].plan.on).toBe(1);
        // one that asks for more isn't done by a click
        const more = (await json(changed(['command PlaceCamera on Camera { place', 'command PlaceCamera on Camera { why: String  place']))).reads;
        expect(more.roomDetails.related[0].plan).toEqual({ place: 'place', on: 0, things: ['room', 'roomBuilding'], takeOff: 'takeCameraOff' });
        // nor one that names an entity of the camera beside it
        const beside = (await json(changed(['aggregate Camera {', 'aggregate Camera {\n  entity Note in notes { text: String  event Written creates { text: String }  event Struck deletes { } }'],
            ['{ place: PlaceOnPlan  skip when input.place == place  emits Placed from input }', '{ note: Guid  place: PlaceOnPlan  emits Placed from input  emits Note.Struck at input.note }']))).reads;
        expect(beside.roomDetails.related[0].plan).not.toHaveProperty('put');
    });

    it('says which members are a place, an entity\'s too, and hides the columns a place brings', async () => {
        const { reads } = await json(SITES);
        expect([reads.cameraDetails.places, reads.cameras.places, reads.trailerDetails.places]).toEqual([{ place: 'Camera.place' }, { place: 'Camera.place' }, { 'damages.place': 'Trailer.damages.place' }]);
        expect(reads.cameras.columns).toEqual(['name', 'room', 'roomBuilding', 'place', { name: 'placeOf', hidden: true }, { name: 'placeSheet', hidden: true }]);
        expect(reads.roomDetails).not.toHaveProperty('places');
        // a view that doesn't show the place has none
        expect((await json(changed(['view CameraDetails of Camera { shows all', 'view CameraDetails of Camera { shows name, room']))).reads.cameraDetails).not.toHaveProperty('places');
    });

    it('a copied id leads to what it names, under the name it has there', async () => {
        const text = changed(['aggregate Room { name: String  building: Building', 'aggregate Room { name: String  building: Building en "House"']);
        const files = await ui(text), { reads } = JSON.parse(files.get('tarol-ui.json')!);
        expect(reads.cameras.references).toEqual({ room: 'Room', roomBuilding: 'Building' });
        expect(reads.cameras).not.toHaveProperty('copies');
        expect(files.get('messages.ts')).toContain('"field.Camera.roomBuilding": "House"');
    });

    it('calls the entities by the view\'s label, on the plan and in the table', async () => {
        const messages = (await ui(SITES)).get('messages.ts')!;
        expect(messages).toContain('"entries.TrailerDetails.damages": "Damages"');
        expect(messages).toContain('"field.Trailer.damages": "Damages"');
    });

    it('is in the app that a default screen app takes, and only there where the model has one', async () => {
        const screens = (await ui(SITES)).get('screens.ts')!;
        expect(screens).toContain('export const plans = {');
        expect(screens).toContain('hints, plans, errorFields,');
        const none = await ui('context Sites\naggregate Site { name: String  event Opened { name: String } }\ncommand OpenSite creates Site { name: String  emits Opened from input }\nrole Staff { can execute OpenSite }');
        expect(JSON.parse(none.get('tarol-ui.json')!)).not.toHaveProperty('plans');
        expect(none.get('screens.ts')).not.toContain('plans');
    });
});

describe('the lock of plans and places', () => {
    const KINDS: [string, string] = ['(on room, room.building)', '(on room)'];
    const versioned: [string, string] = ['event Placed { place: PlaceOnPlan? }\n}\ncommand Hang', 'event Placed version 2 { place: PlaceOnPlan?  upcast from 1 { } }\n}\ncommand Hang'];
    const problems = async (before: string, after: string) => compareLock(lockOf((await load(before)).model), lockOf((await load(after)).model));

    it('notes words of their own, and whether a place says the kind of what it is on', async () => {
        const lock = lockOf((await load(SITES)).model);
        expect(JSON.stringify(lock)).toContain('"kinds":true');
        expect(Object.entries(lock.events).find(([n]) => n.toLowerCase().includes('camera') && n.toLowerCase().includes('placed'))![1].fields[0]).toMatchObject({ name: 'place', kinds: true });
        expect(Object.entries(lock.events).find(([n]) => n.toLowerCase().includes('damage') && n.toLowerCase().includes('placed'))![1].fields[0]).not.toHaveProperty('kinds');
        // max and the things aren't in it: what is stored stays
        expect(await problems(SITES, changed(['(max 12)', '(max 20)']))).toEqual([]);
    });

    it('notes the kind also at the event of an entity', async () => {
        const two = changed(['(on this with model.drawings)', '(on room, this with model.drawings)'], ['    what: String\n', '    what: String\n    room: Room?\n'], ['damages on plan en "Damages"', ''],
            ['{ what: String  place: PlaceOnPlan?  emits Damage.Reported from input', '{ what: String  emits Damage.Reported from input { place <- null }'], ['event Placed { place: PlaceOnPlan? }\n  }', 'event Placed { place: PlaceOnPlan? }\n    event Carried { room: Room? }\n  }']);
        expect((await problems(SITES, two)).join('\n')).toMatch(/trailer\.damage\.placed changed \(place now says the kind/);
    });

    it('one kind of thing where there were several is a new version of the event and the list', async () => {
        const said = (await problems(SITES, changed(KINDS, ['related Cameras on plan', 'related Cameras']))).join('\n');
        expect(said).toMatch(/camera\.placed.*no longer says the kind/);
        expect(said).toMatch(/upcast from 1 implemented in code/);
        expect(said).toMatch(/Cameras/);
    });

    it('an upcast that the model writes can\'t give a stored place its kind', async () => {
        const before = lockOf((await load(changed(KINDS, ['related Cameras on plan', 'related Cameras']))).model);
        const upcast = async (block: string) => compareUpcasts(before, (await load(changed([versioned[0], versioned[1].replace('{ }', block)]))).model);
        expect(await upcast('{ }')).toEqual(['Camera.Placed: upcast from 1: place says the kind of what it is on, and what is stored says none, so it would count nowhere; write it implemented in code, which gives place its member kind (the aggregate place is on)']);
        expect(await upcast('implemented in code')).toEqual([]);
    });
});

describe('the pages about plans and places', () => {
    const read = (file: string) => readFileSync(join(import.meta.dirname, '..', file), 'utf8');
    it('name only error codes that Tarol.Plans answers: the example\'s tests over HTTP have seen each', () => {
        const seen = read('examples/rentals/net/Rentals.Tests/PlansTests.cs');
        for (const page of ['docs/language.md', 'skills/tarol-model/reference/plans.md']) {
            const codes = [...new Set([...read(page).matchAll(/`((?:Plan|Place)\.[A-Z][A-Za-z]+)`/g)].map(m => m[1]!))];
            expect(codes.length).toBeGreaterThan(3);
            expect(codes.filter(code => !seen.includes(`"${code}"`))).toEqual([]);
        }
    });
});
