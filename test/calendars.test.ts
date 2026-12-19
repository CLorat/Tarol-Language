// Calendars (N-45): a tenant's working days. A calendar expands into a perTenant settings aggregate, its commands and view;
// the generator adds its C# (defaults, the WorkingCalendar, the holiday import job); a task counts working days in the
// calendar of the role that works it. Every refusal here is triggered by a model that breaks it.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const calendars = `calendar Office { week Mon..Fri  zone "Europe/Vienna"  region "AT" }
calendar Workshop { week Mon..Sun  zone "Europe/Vienna"  region "AT" }`;

const model = (cal = calendars, review = 'deputy <- backup after 2 working days', roles = 'role Manager { calendar Office  can work ManagerReview }') => `context Purchasing
${cal}
aggregate PurchaseRequest {
  manager: User
  backup: User
  states Draft initial, ManagerApproval, Ordered
  event Created { manager: User  backup: User  -> Draft }
  event Submitted { -> ManagerApproval }
  event Approved { -> Ordered }
}
command CreateRequest creates PurchaseRequest { manager: User  backup: User  emits Created from input }
command SubmitRequest on PurchaseRequest { transitions Draft -> ManagerApproval  emits Submitted }
task ManagerReview of PurchaseRequest in ManagerApproval {
  assignee <- manager
  ${review}
  outcome Approved by ApproveRequest emits Approved
}
role Employee { can execute CreateRequest, SubmitRequest  can read PurchaseRequest }
${roles}
role Admin { can execute ChangeOfficeCalendar, ChangeWorkshopCalendar  can read OfficeCalendar, WorkshopCalendar }
`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'purchasing.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const files = (m: Awaited<ReturnType<typeof load>>['model']) => [...generateNet(m).get('Purchasing')!.files.entries()];
const file = (m: Awaited<ReturnType<typeof load>>['model'], end: string) => files(m).find(([p]) => p.endsWith(end))![1];

describe('a calendar', () => {
    it('expands into the tenant\'s settings: a perTenant aggregate, its commands, its view and the enum Weekday', async () => {
        const { errors, model: m } = await load(model());
        expect(errors).toEqual([]);
        const c = m.contexts[0]!;
        expect(c.calendars.map(x => `${x.name} ${x.aggregate} ${x.week.join(',')} ${x.zone} ${x.region}`)).toEqual([
            'Office OfficeCalendar Mon,Tue,Wed,Thu,Fri Europe/Vienna AT', 'Workshop WorkshopCalendar Mon,Tue,Wed,Thu,Fri,Sat,Sun Europe/Vienna AT']);
        const office = c.aggregates.find(a => a.name === 'OfficeCalendar')!;
        expect(office.perTenant).toBe(true);
        expect(office.fields.map(f => f.name)).toEqual(['week', 'region', 'daysOff', 'workedHolidays', 'holidayRegion', 'holidays']);
        expect(office.fields.every(f => f.type.optional)).toBe(true);
        expect(c.commands.filter(x => x.aggregate === 'OfficeCalendar').map(x => `${x.name} ${x.internal ? 'internal' : x.route?.path}`)).toEqual([
            'ChangeOfficeCalendar /settings/calendars/office', 'ImportOfficeCalendarHolidays internal']);
        expect(c.views.map(v => v.name)).toEqual(['OfficeCalendarView', 'WorkshopCalendarView']);
        expect(c.enums.filter(e => e.name === 'Weekday').map(e => e.members.map(x => x.name).join(','))).toEqual(['Mon,Tue,Wed,Thu,Fri,Sat,Sun']);
    });

    it('writes the model\'s defaults, the tenant\'s WorkingCalendar, the import job and its registration', async () => {
        const { model: m } = await load(model());
        const office = file(m, '/OfficeCalendar.Calendar.cs');
        expect(office).toContain('public static IReadOnlyList<Weekday> DefaultWeek { get; } = [Weekday.Mon, Weekday.Tue, Weekday.Wed, Weekday.Thu, Weekday.Fri];');
        expect(office).toContain('public const string DefaultRegion = "AT";');
        expect(office).toContain('Tarol.Kernel.TimeZones.Find("Europe/Vienna")');
        expect(office).toContain('holidays.Where(d => !worked.Contains(d)).Concat(DaysOff.GetValueOrDefault([]))');
        expect(office).toContain('HolidayRegion.GetValueOrDefault("") == CurrentRegion');
        expect(office).toContain('public sealed class ImportOfficeCalendarHolidaysJob(IAggregateReader reader, Tarol.Kernel.IHolidayProvider provider) : Tarol.Jobs.IJob');
        expect(office).toContain('new ImportOfficeCalendarHolidays(region, holidays)');
        expect(file(m, 'Purchasing.Calendars.cs')).toContain(
            'jobs.Add<ImportWorkshopCalendarHolidaysJob>("17 1 * * *", o => { o.Name = "ImportWorkshopCalendarHolidays"; o.TimeZone = "Europe/Vienna"; o.PerTenant = true; });');
    });

    it('takes a week as a list of days', async () => {
        const { errors, model: m } = await load(model(calendars.replace('week Mon..Sun', 'week Mon, Wed, Sat')));
        expect(errors).toEqual([]);
        expect(m.contexts[0]!.calendars[1]!.week).toEqual(['Mon', 'Wed', 'Sat']);
    });

    it.each([
        ['days of the week', 'week Mon..Fri', 'week Mon..Fry', 'calendar Office: week Mon..Fry: name two of Mon, Tue, Wed, Thu, Fri, Sat, Sun, the first before the last'],
        ['a range in order', 'week Mon..Fri', 'week Fri..Mon', 'calendar Office: week Fri..Mon: name two of Mon, Tue, Wed, Thu, Fri, Sat, Sun, the first before the last'],
        ['each day once', 'week Mon..Fri', 'week Mon, Mon', 'calendar Office: week names a day twice'],
        ['an IANA zone', '"Europe/Vienna"  region "AT" }\ncalendar Workshop', '"Europe/Wien"  region "AT" }\ncalendar Workshop', 'calendar Office: zone "Europe/Wien" is no IANA time zone (zone "Europe/Vienna")'],
        ['an ISO 3166 region', 'region "AT" }\ncalendar Workshop', 'region "Austria" }\ncalendar Workshop', 'calendar Office: region "Austria" is no ISO 3166 code: a country ("AT") or a subdivision ("DE-BY")']
    ])('refuses a calendar without %s', async (_, from, to, message) => {
        const text = model().replace(from, to);
        expect(text).not.toBe(model());
        expect((await load(text)).errors).toContain(message);
    });

    it('refuses a name the calendar writes that the context declares already', async () => {
        expect((await load(model() + 'enum Weekday: Mo, Di\n')).errors).toContain('calendar Office: Weekday is declared already; a calendar writes the enum Weekday');
        expect((await load(model() + 'view OfficeCalendarView of PurchaseRequest { shows all }\n')).errors).toContain(
            'calendar Office: OfficeCalendarView is declared already; the calendar writes a view of that name');
    });
});

describe('working days in a calendar', () => {
    it('count in the calendar of the role that works the task, read optionally: the model\'s defaults until the tenant has one', async () => {
        const { errors, model: m } = await load(model());
        expect(errors).toEqual([]);
        const open = m.contexts[0]!.commands.find(x => x.name === 'OpenManagerReview')!;
        expect(open.reads.map(r => `${r.aggregate}${r.at ? '' : ' (tenant)'}${r.optional ? ' optional' : ''}`)).toEqual(['PurchaseRequest', 'OfficeCalendar (tenant) optional']);
        expect(file(m, '/OpenManagerReview.Change.cs')).toContain('[Reads<OfficeCalendar>(Optional = true)]');
        const aggregate = file(m, '/ManagerReview.Aggregate.cs');
        expect(aggregate).toContain('public Result OpenManagerReview(PurchaseRequest purchaseRequest, OfficeCalendar? officeCalendar, DateTimeOffset now)');
        expect(aggregate).toContain('OfficeCalendar.WorkingCalendarOf(officeCalendar).AddWorkingDays(now, 2)');
    });

    it('count in the calendar the task names', async () => {
        const { errors, model: m } = await load(model(calendars, 'deputy <- backup after 2 working days in Workshop'));
        expect(errors).toEqual([]);
        expect(file(m, '/ManagerReview.Aggregate.cs')).toContain('WorkshopCalendar.WorkingCalendarOf(workshopCalendar).AddWorkingDays(now, 2)');
    });

    it('count Monday to Friday when no role of the task has a calendar', async () => {
        const { errors, model: m } = await load(model(calendars, undefined, 'role Manager { can work ManagerReview }'));
        expect(errors).toEqual([]);
        expect(file(m, '/ManagerReview.Aggregate.cs')).toContain('Tarol.Kernel.WorkingCalendar.MondayToFriday.AddWorkingDays(now, 2)');
    });

    it('refuses roles of two calendars working a task that doesn\'t name one', async () => {
        const roles = 'role Manager { calendar Office  can work ManagerReview }\nrole Mechanic { calendar Workshop  can work ManagerReview }';
        expect((await load(model(calendars, undefined, roles))).errors).toEqual([
            'task ManagerReview: after 2 working days: the roles that work it count in Office and Workshop; name the calendar (after 2 working days in Office)']);
        expect((await load(model(calendars, 'deputy <- backup after 2 working days in Office', roles))).errors).toEqual([]);
    });
});

describe('a read of the tenant\'s aggregate', () => {
    const reads = (read: string, due = 'addWorkingDays(now, 1, OfficeCalendar)') => `context Desk
calendar Office { week Mon..Fri  zone "Europe/Vienna"  region "AT" }
aggregate Ticket {
  dueAt: DateTime
  states Open initial
  event Opened { dueAt: DateTime  -> Open }
}
command OpenTicket creates Ticket { ${read}  emits Opened { dueAt <- ${due} } }
role Agent { can execute OpenTicket, ChangeOfficeCalendar  can read Ticket, OfficeCalendar }
`;

    it('needs no input for a perTenant aggregate', async () => {
        expect((await load(reads('reads OfficeCalendar optional'))).errors).toEqual([]);
    });

    it('refuses an aggregate that isn\'t perTenant without at', async () => {
        expect((await load(reads('reads Ticket', 'now'))).errors).toContain(
            'OpenTicket reads Ticket without at; only a perTenant aggregate is the tenant\'s one (reads Ticket at input.ticket)');
    });

    it.each([
        ['a calendar', 'reads OfficeCalendar optional', 'addWorkingDays(now, 1, Ticket)', 'addWorkingDays: Ticket is no calendar\'s aggregate (OfficeCalendar)'],
        ['the calendar read', '', 'addWorkingDays(now, 1, OfficeCalendar)', 'addWorkingDays: the command must read the calendar (reads OfficeCalendar optional)']
    ])('refuses addWorkingDays without %s', async (_, read, due, message) => {
        expect((await load(reads(read, due))).errors.some(e => e.includes(message))).toBe(true);
    });
});
