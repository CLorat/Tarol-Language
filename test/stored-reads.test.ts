// Where a command finds what it reads (D-96): an input, or a field its own aggregate stores. The stored one is loaded from the
// state and is never an input: it used to become one, so the caller could name another aggregate and a guard asked about that.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const guard = 'guard open: Room.state != Closed raises RoomClosed';

/** A lesson in a stored room; `command` holds it. */
const model = (command: string, { room = 'Room', fields = '', more = '' } = {}) => `
context School
aggregate Room {
  name: String
  states Open initial, Closed
  event Opened { name: String  -> Open }
  event Closed { -> Closed }
}
aggregate Teacher { name: String  event Hired { name: String } }
aggregate Lesson {
  title: String
  room: ${room}
  ${fields}
  states Planned initial, Held
  event Planned { title: String  room: ${room}  -> Planned }
  event Held { -> Held }
  event Noted { text: String }
  error RoomClosed conflict en "Closed."
}
command OpenRoom creates Room { name: String  emits Opened from input }
command CloseRoom on Room { transitions Open -> Closed  emits Closed }
command HireTeacher creates Teacher { name: String  emits Hired from input }
command PlanLesson creates Lesson { route POST "/lessons/plan"  title: String  room: Room  emits Planned from input }
command HoldAnyway on Lesson { transitions Planned -> Held  emits Held }
${command}
${more}
role Head {
  can execute OpenRoom, CloseRoom, HireTeacher, PlanLesson, HoldAnyway${/internal/.test(command) ? '' : `, ${/command (\w+)/.exec(command)![1]}`}
  can read Room, Teacher, Lesson
}
`;
const hold = (members: string, { head = 'command HoldLesson on Lesson', check = '' } = {}) => `${head} { ${members}  ${check}  emits Noted { text <- "x" } }`;

async function run(text: string) {
    const r = await loadTexts([{ path: 'school.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    const files = () => generateNet(r.model).get('School')!;
    return { errors, files, model: r.model };
}
async function good(text: string) {
    const r = await run(text);
    expect(r.errors).toEqual([]);
    const out = r.files();
    return { change: out.files.get('Lessons/HoldLesson.Change.cs')!, root: out.files.get('Lessons/Lesson.Aggregate.cs')!, out };
}

describe('a read at a field of the aggregate', () => {
    it('is no input of the change: the change loads the aggregate, then the one it names', async () => {
        const { change, root } = await good(model(hold('reads Room at room', { check: guard })));
        expect(change).toContain('public sealed partial record HoldLesson(Id<Lesson> Lesson) : ILoads<Lesson, Room>, IValidatable');
        expect(change).not.toContain('[Read');
        expect(change).toContain(`        var found = await reader.Load(Lesson, context.Operation, cancellationToken);
        if (!found.TryGetValue(out Lesson? existing))
            return Error.NotFound("Lesson.NotFound");
        var read = await reader.Load(existing.Room, context.Operation, cancellationToken);
        return read.TryGetValue(out Room? data) ? new Loaded<Lesson, Room>(existing, data) : Error.UnprocessableEntity("Room.NotFound", "Room");`);
        expect(change).toContain('public Result Execute(Lesson lesson, Room data, ChangeContext context) => lesson.HoldLesson(data);');
        expect(root).toContain('public Result HoldLesson(Room room)\n    {\n        if (room.State == RoomState.Closed)');
    });

    it('stays the stored one beside an input of the same name, which the client sends', async () => {
        const { change, root } = await good(model(hold('room: Room  reads Room at room', { check: 'guard open: Room.state != Closed and input.room == room raises RoomClosed' })));
        expect(change).toContain('record HoldLesson(Id<Lesson> Lesson, Id<Room> Room) : ILoads<Lesson, Room>');
        expect(change).toContain('reader.Load(existing.Room,');
        expect(root).toContain('HoldLesson(Id<Room> room, Room roomAggregate)');
        expect(root).toContain('roomAggregate.State != RoomState.Closed && room == Room');
    });

    it('reads nothing when the field is empty, so no guard may count on it', async () => {
        const text = (check: string) => model(hold('reads Room at room', { check }), { room: 'Room?' }).replace('title: String  room: Room  emits', 'title: String  room: Room?  emits');
        const { change } = await good(text(''));
        expect(change).toContain('ILoads<Lesson, Room?>');
        expect(change).toContain('if (!existing.Room.TryGetValue(out Id<Room> id))\n            return new Loaded<Lesson, Room?>(existing, null);\n        var read = await reader.Load(id,');
        expect((await run(text(guard))).errors).toEqual([
            'HoldLesson.open: Room.state: Room is read at room, which is optional and may be absent; make the field required to use its fields']);
    });

    it('reads a personal id, which is absent as null', async () => {
        const { change } = await good(model(hold('reads Room at hideout'), { fields: 'hideout: Room? pii' }));
        expect(change).toContain('if (existing.Hideout is not { } id)');
    });

    it('may be missing when it is optional', async () => {
        const { change } = await good(model(hold('reads Room at room optional')));
        expect(change).toContain('return new Loaded<Lesson, Room?>(existing, read.TryGetValue(out Room? data) ? data : null);');
        expect(change).not.toContain('Room.NotFound');
    });

    it('goes in a reaction and with a key', async () => {
        const reacting = await good(model(hold('reactsTo Lesson.Planned { }  reads Room at room', { head: 'command HoldLesson on Lesson internal', check: guard })));
        expect(reacting.change).toContain('From(Lesson.Planned e, RecordedEvent recorded) => new((Id<Lesson>)recorded.StreamId);');
        const keyed = await good(model('command HoldLesson on Lesson key (input.title) { title: String  reads Room at room  emits Noted { text <- Room.name } }').replace('  states Planned', '  key title\n  states Planned'));
        expect(keyed.change).toContain('reader.Load(Lesson.IdOf(Title),');
        expect(keyed.change).toContain('reader.Load(existing.Room,');
    });

    it('gives a hand-written behaviour its fields (does)', async () => {
        const text = `context Care { partial }
extern aggregate Child { status: Bool }
extern aggregate Visit { child: Child  behaviour Close(open: Bool, at: DateTime) }
command CloseVisit on Visit { reads Child at child  does Close(Child.status, now) }`;
        const r = await run(text);
        expect(r.errors).toEqual([]);
        const change = [...generateNet(r.model).values()][0]!.files.get('Visits/CloseVisit.Change.cs')!;
        expect(change).toContain('reader.Load(existing.Child,');
        expect(change).toContain('public Result Execute(Visit visit, Child data, ChangeContext context) => visit.Close(data.Status, context.Now);');
    });

    it('runs in a model test without a value for it', async () => {
        const { out } = await good(model(hold('reads Room at room', { check: guard }), { more: `person ada: Head
test AClosedRoom {
  given OpenRoom { name <- "a" } by ada -> r
  given PlanLesson { title <- "t"  room <- r } by ada -> l
  given CloseRoom on r by ada
  when HoldLesson on l by ada
  then error RoomClosed
}` }));
        expect(out.tests.get('School.Model.Tests.cs')).toContain('test.When(new HoldLesson(l), Actor.User("ada")');
    });

    const at = 'HoldLesson reads Room at room';
    const instead = 'take it as an input and compare it (reads Room at input.room, guard same: input.room == room raises …)';
    it.each([
        ['in a creation', hold('title: String  reads Room at room', { head: 'command HoldLesson creates Lesson' }).replace('emits Noted { text <- "x" }', 'emits Planned { title <- "t"  room <- input.other }').replace('title: String', 'title: String  other: Room'),
            `${at}: room: a creating command has no state yet; use input.room`],
        ['twice', hold('reads Room at room  reads Teacher at teacher'), 'HoldLesson reads Teacher at teacher, a field of Lesson: HoldLesson reads the Room at room already, and a change loads one thing beside its Lesson; take it as an input and compare it (reads Teacher at input.teacher, guard same: input.teacher == teacher raises …)'],
        ['beside loads', hold('loads level: String by "Levels.Of"  reads Room at room'), `${at}, a field of Lesson: HoldLesson loads level already, and a change loads one thing beside its Lesson; ${instead}`],
        ['beside a list', hold('reads Room at room', { check: 'guard none: not any(Plans where after == this) raises RoomClosed' }),
            `HoldLesson.none: any(Plans where after == this): the command reads the Room that Lesson.room names; a command reads that or asks a list, not both: ${instead}`],
        ['as its own aggregate', hold('reads Lesson at id'), 'HoldLesson reads Lesson at id: a read takes its id from an input (reads Lesson at input.lesson) or from a field of Lesson'],
        ['at a field that is no Room', hold('reads Room at title'), 'HoldLesson reads Room at title, which is String'],
        ['at another reference', hold('reads Room at teacher'), 'HoldLesson reads Room at teacher, which is Teacher'],
        ['at a name nobody has', hold('reads Room at hall'), 'HoldLesson reads Room at hall: unknown name hall'],
        ['over a reference', hold('reads Teacher at room.teacher'), 'HoldLesson reads Teacher at room.teacher: a read follows no reference; keep the id in Lesson (a field teacher, from an event that carries it) and read at teacher'],
        ['over what it reads', hold('reads Room at room  reads Teacher at Room.teacher'), 'HoldLesson reads Teacher at Room.teacher: a read follows no reference; keep the id in Lesson (a field teacher, from an event that carries it) and read at teacher'],
        ['at an event', hold('reactsTo Lesson.Planned { }  reads Room at event.room', { head: 'command HoldLesson on Lesson internal' }),
            "HoldLesson reads Room at event.room: a read takes its id from an input; map the event's value to one (reactsTo … { room <- event.room }, reads Room at input.room)"]
    ])('is refused %s', async (_, command, message) => {
        const text = model(command, { fields: 'teacher: Teacher\n  after: Lesson?', more: 'list Plans of Lesson version 1 { columns title sort default, after  filter after }' })
            .replace('title: String  room: Room  -> Planned', 'title: String  room: Room  teacher: Teacher  after: Lesson?  -> Planned')
            .replace('title: String  room: Room  emits', 'title: String  room: Room  teacher: Teacher  after: Lesson?  emits');
        expect((await run(text)).errors).toContain(message);
    });

    it('is refused on the tenant\'s one and on one the command may start, with what to write', async () => {
        const desk = (head: string, members: string) => model(hold('reads Room at room'), { more: `aggregate Desk perTenant { room: Room  event Started { }  event Moved { room: Room } }
aggregate Slot { room: Room  label: String  key room  event Started { room: Room }  event Labelled { label: String } }
${head} { ${members} }` });
        expect((await run(desk('command MoveDesk on Desk internal', 'schedule "0 2 * * *" perTenant  reads Room at room  emits Moved { room <- room }'))).errors).toContain(
            'MoveDesk reads Room at room, a field of Desk: Desk is perTenant, and a change loads more only with an aggregate found by its id or key; emit an event that carries it (room <- room) and read it in a command that reactsTo that event');
        expect((await run(desk('command LabelSlot on Slot key (input.room) orStart internal', 'room: Room  label: String  reads Room at room  emits Labelled from input'))).errors).toContain(
            'LabelSlot reads Room at room, a field of Slot: LabelSlot may start its Slot (orStart), which then has no room yet; take it as an input and compare it (reads Room at input.room, guard same: input.room == room raises …)');
    });

    it('finds its aggregate before it reads: a key reads nothing of it', async () => {
        const text = model('command HoldLesson on Lesson key (Room.name) { reads Room at room  emits Noted { text <- Room.name } }').replace('  states Planned', '  key title\n  states Planned');
        expect((await run(text)).errors).toContain('HoldLesson: key: unknown name Room.name');
    });
});

describe('a read at an input', () => {
    it.each([
        ['no input has the name', hold('reads Room at input.rom'), 'HoldLesson reads Room at input.rom: no input input.rom'],
        ['the input is another reference', hold('teacher: Teacher  reads Room at input.teacher'), 'HoldLesson reads Room at input.teacher, which is Teacher'],
        ['the input is no reference', hold('room: Guid  reads Room at input.room'), 'HoldLesson reads Room at input.room, which is Guid'],
        ['the input is a list', hold('rooms: List<Room>  reads Room at input.rooms'), 'HoldLesson reads Room at input.rooms, which is List<Room>']
    ])('is refused when %s', async (_, command, message) => expect((await run(model(command))).errors).toContain(message));
});

describe('several reads of one type in code', () => {
    const code = (members: string) => model(`command HoldLesson on Lesson implemented in code { ${members} }`);

    it('are told apart by their input and by the field that stores one', async () => {
        const { change, root } = await good(code('here: Room  there: Room  reads Room at input.here  reads Room at input.there  reads Room at room'));
        expect(root).toContain('public partial Result HoldLesson(Id<Room> here, Id<Room> there, Room hereAggregate, Room thereAggregate, Room storedRoom, DateTimeOffset now);');
        expect(change).toContain('lesson.HoldLesson(Here, There, context.Read<Room>(nameof(Here)), context.Read<Room>(nameof(There)), data, context.Now)');
    });

    it('take one that may be absent only when no other one comes from an input', async () => {
        const { change } = await good(code('there: Room?  reads Room at input.there  reads Room at room'));
        expect(change).toContain('lesson.HoldLesson(There, context.TryRead(out Room? thereAggregateRead) ? thereAggregateRead : null, data, context.Now)');
        expect((await run(code('here: Room  there: Room?  reads Room at input.here  reads Room at input.there'))).errors).toEqual([
            'HoldLesson reads Room at input.there, which may be absent, beside another Room: the code receives each of them, so each must be there; make it required']);
    });
});
