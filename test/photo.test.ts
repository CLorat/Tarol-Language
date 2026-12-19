// `Photo` (D-69): a file the server stores, encrypted, and the state keeps a reference to (Tarol.Files' FileRef). A command's
// input is uploaded (multipart, [File]); a field of the aggregate and a member of its event are optional; a view that shows one
// gets a file view below its route, and the UI manifest names it on the view's read.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, seedCommands } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = ({ input = 'Photo?', field = 'Photo?', event = 'Photo?', extra = '', test = '', view = 'shows all' } = {}) => `context Garage { seed }
aggregate Car {
  plate: String
  /// The car as it came in.
  photo: ${field}
  states Parked initial
  event Arrived { plate: String  photo: ${event}  -> Parked }
}
command ParkCar creates Car {
  plate: String
  photo: ${input}
  emits Arrived from input
}
view CarDetails of Car {
  ${view}
}
role Attendant { can execute ParkCar  can read Car }
${extra}
${test}`;

const load = (text: string) => loadTexts([{ path: 'garage.tarol', text }]);
const errors = async (text: string) => (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
const net = async (text: string) => generateNet((await load(text)).model).get('Garage')!.files;
const ui = async (text: string) => JSON.parse(generateUi((await load(text)).model).get('tarol-ui.json')!);

describe('Photo', () => {
    it('is a FileRef: [File] on the input, FileRef? in the state and the event, copied as it is', async () => {
        expect(await errors(model())).toEqual([]);
        const files = await net(model());
        expect(files.get('Cars/ParkCar.Change.cs')).toContain(
            'public sealed partial record ParkCar(string Plate, [File(Types = [FileTypes.Jpeg, FileTypes.Png, FileTypes.WebP], MaxBytes = 10 * 1024 * 1024)] FileRef? Photo) : ICreation<Car>');
        expect(files.get('Cars/Car.Events.cs')).toContain('public sealed record Arrived(string Plate, FileRef? Photo) : Event;');
        expect(files.get('Cars/Car.Events.cs')).toContain('Photo = e.Photo;');
        expect(files.get('Cars/Car.Aggregate.cs')).toContain('public FileRef? Photo { get; private set; }');
        expect(files.get('Cars/Car.Aggregate.cs')).toContain('car.Raise(new Arrived(plate, photo));');
        expect(files.get('Garage.Usings.cs')).toContain('global using Tarol.Files;');
        expect(files.get('Garage.Json.cs')).toContain('[JsonSerializable(typeof(FileRef))]');
    });

    it('takes a required photo as a required input', async () => {
        expect(await errors(model({ input: 'Photo' }))).toEqual([]);
        expect((await net(model({ input: 'Photo' }))).get('Cars/ParkCar.Change.cs')).toContain('MaxBytes = 10 * 1024 * 1024)] FileRef Photo)');
    });

    it('leaves the photo out of the view and serves it from a file view below the view\'s route', async () => {
        const files = await net(model());
        expect(files.get('Cars/CarDetails.View.cs')).toContain('public sealed record CarDetails(Guid Id, string Plate, CarState State) : IView<Car, CarDetails>');
        expect(files.get('Cars/CarDetailsPhoto.FileView.cs')).toContain([
            '/// <summary>The car as it came in.</summary>',
            '[Endpoint("GET /cars/{car}/photo")]',
            'public sealed record CarDetailsPhoto : IFileView<Car, CarDetailsPhoto>',
            '{',
            '    public static Option<FileRef> From(Car car) => car.Photo.ToOption();',
            '}'
        ].join('\n'));
        expect([...(await net(model({ view: 'shows plate' }))).keys()].filter(f => f.includes('FileView'))).toEqual([]);
    });

    it('names the file view on the view\'s read and grants it as the view', async () => {
        const m = await ui(model());
        expect(m.reads.carDetails.photos).toEqual([{ field: 'photo', request: 'carDetailsPhoto' }]);
        expect(m.access.carDetailsPhoto).toEqual(m.access.carDetails);
        const without = await ui(model({ view: 'shows plate' }));
        expect(without.reads.carDetails).not.toHaveProperty('photos');
        expect(without.access).not.toHaveProperty('carDetailsPhoto');
    });

    it('grants a restricted view\'s file view with the view', async () => {
        const text = model().replace('can read Car }', 'can read CarDetails }').replace('view CarDetails of Car {', 'view CarDetails of Car restricted {');
        expect(await errors(text)).toEqual([]);
        const files = await net(text);
        expect(files.get('Cars/CarDetailsPhoto.FileView.cs')).toContain('[Endpoint("GET /cars/{car}/photo", Restricted = true)]');
        expect(files.get('Garage.Security.cs')).toContain('MayRead<Car, CarDetails>().MayRead<Car, CarDetailsPhoto>()');
    });

    it('leaves an optional photo out of a seed step, and a command that needs one out of the seed', async () => {
        const { model: optional } = await load(model());
        expect(seedCommands(optional.contexts[0]!).find(s => s.command.name === 'ParkCar')!.members.map(m => m.json)).toEqual(['plate']);
        const { model: required } = await load(model({ input: 'Photo' }));
        expect(seedCommands(required.contexts[0]!).map(s => s.command.name)).toEqual([]);
    });

    it('compares a photo with null only', async () => {
        expect(await errors(model({ extra: 'command Clear on Car {\n  guard hasPhoto: photo != null raises NoPhoto\n  emits Arrived { plate <- plate }\n}\nerror NoPhoto conflict en "No photo."\nrole Clerk { can execute Clear }' }))).toEqual([]);
        expect(await errors(model({ extra: 'command Clear on Car {\n  photo: Photo?\n  guard same: photo == input.photo raises NoPhoto\n  emits Arrived { plate <- plate }\n}\nerror NoPhoto conflict en "No photo."' })))
            .toContain('Clear.same: Photo? == Photo?: a photo is compared with null only');
    });

    it('refuses a required photo in the state and in an event: its file can be gone', async () => {
        expect(await errors(model({ field: 'Photo' }))).toEqual(['photo: a stored photo is optional (photo: Photo?): its file can be gone (an erased tenant)']);
        expect(await errors(model({ event: 'Photo' }))).toContain('photo: a stored photo is optional (photo: Photo?): its file can be gone (an erased tenant)');
    });

    it('refuses a photo in a list, a record, an entity, a value and a rule', async () => {
        expect(await errors(model({ input: 'List<Photo>' }))).toContain('a photo is one file: List<Photo> is not stored yet (one Photo? field per photo)');
        expect(await errors(model({ extra: 'record Shot { photo: Photo? }' }))).toEqual(['photo: a photo is a field of an aggregate, a member of its event or a command\'s input, not of record Shot']);
        expect(await errors(model().replace('states Parked initial', 'states Parked initial\n  entity Dent in dents { photo: Photo?  event Found creates { photo: Photo? } }')))
            .toContain('photo: a photo is a field of an aggregate, a member of its event or a command\'s input, not of an entity');
        expect((await load(model({ extra: 'value Picture: Photo' }))).diagnostics.filter(d => d.severity === 'error').length).toBeGreaterThan(0);
        expect(await errors(model({ extra: 'rule blank(p: Photo?) -> Bool = p == null' }))).toContain('a photo is a field of an aggregate, a member of its event or a command\'s input');
    });

    it('refuses pii on a photo', async () => {
        expect(await errors(model({ field: 'Photo? pii' }))).toContain('photo: a photo is encrypted with its tenant\'s key already; drop pii');
    });

    it('refuses a photo input of a command without an HTTP entry', async () => {
        const text = model({ extra: 'command Archive on Car internal {\n  photo: Photo?\n  emits Arrived { plate <- plate  photo <- input.photo }\n}' });
        expect(await errors(text)).toContain('Archive.photo: a photo is uploaded by a client; Archive has no HTTP entry (a reaction, a schedule or internal)');
    });

    it('refuses a photo as a list\'s column, a key, unique, searchable and a view\'s title', async () => {
        expect(await errors(model({ extra: 'list Cars of Car version 1 {\n  columns plate, photo\n}' }))).toContain('Cars: column photo is a photo; a list\'s row holds no file (its view shows it)');
        expect(await errors(model().replace('states Parked initial', 'states Parked initial\n  unique photo raises Taken\n  error Taken conflict'))).toContain('Car: unique photo: photo is optional; a key\'s fields are required');
        expect((await errors(model().replace('states Parked initial', 'states Parked initial\n  key photo'))).some(e => e.startsWith('key photo of Car is Photo'))).toBe(true);
        expect(await errors(model().replace('states Parked initial', 'states Parked initial\n  searchable photo'))).toContain('Car: searchable photo is a photo; search reads text');
        expect(await errors(model({ view: 'shows all\n  title photo' }))).toContain('CarDetails: title photo is a photo; a title is text');
    });

    it('refuses a photo in a test step: a test can\'t give a file yet', async () => {
        const test = 'test Parks {\n  when ParkCar { plate <- "B-1"  photo <- null } by ann\n  then ok\n}';
        expect(await errors(model({ test }))).toContain('Parks: ParkCar.photo is a photo; a test can\'t give a file yet (leave the optional photo out)');
        expect(await errors(model({ test: test.replace('  photo <- null', '') }))).toEqual([]);
    });

    // D-70: Tarol-Net reads an absent file part as null; an edit form sent without a new photo must not clear the stored one
    const edits = ({ retake = 'emits Retaken from input', remove = 'emits PhotoRemoved { photo <- null }', input = 'Photo?' } = {}) => `context Garage { }
aggregate Car {
  plate: String
  note: String?
  photo: Photo?
  /// A second photo, written through apply.
  damage: Photo?
  states Parked initial
  event Arrived { plate: String  photo: Photo?  -> Parked }
  event Retaken { note: String?  photo: Photo? }
  event DamageShot { shot: Photo?  apply damage <- event.shot }
  event PhotoRemoved { photo: Photo? }
}
command ParkCar creates Car { plate: String  photo: Photo?  emits Arrived from input }
command RetakeCar on Car { note: String?  photo: ${input}  ${retake} }
command ShootDamage on Car { shot: Photo?  emits DamageShot { shot <- input.shot } }
command RemoveCarPhoto on Car { ${remove} }
role Attendant { can execute ParkCar, RetakeCar, ShootDamage, RemoveCarPhoto  can read Car }`;

    it('keeps the stored photo when an edit leaves its optional photo out (D-70)', async () => {
        expect(await errors(edits())).toEqual([]);
        const car = (await net(edits())).get('Cars/Car.Aggregate.cs')!;
        expect(car).toContain('return Raise(new Retaken(note.ToOption(), photo ?? Photo));');
        // through `apply damage <- event.shot`: the field the apply writes
        expect(car).toContain('return Raise(new DamageShot(shot ?? Damage));');
        // a creation has nothing stored: copied as it is
        expect(car).toContain('car.Raise(new Arrived(plate, photo));');
    });

    it('copies a required photo of an edit as it is: it is always sent', async () => {
        expect(await errors(edits({ input: 'Photo' }))).toEqual([]);
        expect((await net(edits({ input: 'Photo' }))).get('Cars/Car.Aggregate.cs')).toContain('return Raise(new Retaken(note.ToOption(), photo));');
    });

    it('removes a photo only when the model says photo <- null', async () => {
        const car = (await net(edits())).get('Cars/Car.Aggregate.cs')!;
        expect(car).toContain('return Raise(new PhotoRemoved(null));');
        // a photo member the emits leaves unmapped is null, as before
        const other = edits({ retake: 'emits Retaken { note <- input.note }' });
        expect(await errors(other)).toEqual([]);
        expect((await net(other)).get('Cars/Car.Aggregate.cs')).toContain('return Raise(new Retaken(note.ToOption(), null));');
    });

    it('writes the same C# and manifest as before for a model without a photo', async () => {
        const plain = model({ input: 'String?', field: 'String?', event: 'String?' });
        expect(await errors(plain)).toEqual([]);
        const files = await net(plain);
        expect(files.get('Garage.Usings.cs')).not.toContain('Tarol.Files');
        expect([...files.keys()].filter(f => f.includes('FileView'))).toEqual([]);
        expect((await ui(plain)).reads.carDetails).not.toHaveProperty('photos');
    });
});
