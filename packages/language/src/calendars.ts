// Calendars (N-45): a tenant's working days. `calendar Workshop { week Mon..Sun  zone "Europe/Vienna"  region "AT" }`
// expands into the model text a person would write for a tenant's settings:
//
//   enum Weekday                    Mon … Sun, once per context with a calendar
//   aggregate <Name>Calendar        perTenant: the tenant's week, region, own days off, the public holidays it works, and the
//                                   imported holidays of a region; everything optional, so a tenant without one counts in
//                                   the model's defaults
//   Change<Name>Calendar            PUT /settings/calendars/<name>: the week, the region, the days off and the worked holidays
//   Import<Name>CalendarHolidays    internal: the region's public holidays, which the generated job asks the host's
//                                   IHolidayProvider for each night (this year's and next year's)
//   view <Name>CalendarView         GET /settings/calendars/<name>
//
// The generator adds the calendar's C#: the model's defaults, the WorkingCalendar the tenant's settings make, the job and
// its registration (<Context>Calendars). A task counts `after n working days` in the calendar of the role that works it,
// or the one it names (`in Workshop`), reading the calendar optionally (tasks.ts).
import type { LangiumDocument } from 'langium';
import * as ast from './language/generated/ast.js';
import type { Diagnostic } from './build.js';
import type { TaskExpansion } from './tasks.js';

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const labels: Record<string, [string, string]> = {
    Mon: ['Monday', 'Montag'], Tue: ['Tuesday', 'Dienstag'], Wed: ['Wednesday', 'Mittwoch'], Thu: ['Thursday', 'Donnerstag'],
    Fri: ['Friday', 'Freitag'], Sat: ['Saturday', 'Samstag'], Sun: ['Sunday', 'Sonntag']
};

/** The aggregate a calendar writes. */
export const calendarAggregate = (name: string) => `${name}Calendar`;
const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const unquote = (s: string) => /^".*"$/.test(s) ? s.slice(1, -1) : s;
const lineOf = (n: ast.CalendarDecl) => (n.$cstNode?.range.start.line ?? 0) + 1;

/** The working days a calendar declares, Monday first; undefined when a day isn't one. */
export function weekOf(c: ast.CalendarDecl): string[] | undefined {
    const at = c.days.map(d => weekdays.indexOf(d as typeof weekdays[number]));
    if (at.some(i => i < 0)) return undefined;
    if (c.range) {
        const [from, to] = at as [number, number];
        return from <= to ? weekdays.slice(from, to + 1) : undefined;
    }
    return weekdays.filter((_, i) => at.includes(i));
}

interface Found { calendar: ast.CalendarDecl, file: string, context: string }

/** The `calendar` declarations of the parsed documents. */
export function calendarsOf(documents: LangiumDocument[], pathOf: (d: LangiumDocument) => string): Found[] {
    return documents.flatMap(doc => {
        const f = doc.parseResult.value as ast.File;
        return f.declarations.filter(ast.isCalendarDecl).map(calendar => ({ calendar, file: pathOf(doc), context: f.context }));
    });
}

const validZone = (zone: string) => { try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; } };

/** Checks each calendar and writes its expansion, and the enum Weekday once per context. */
export function expandCalendars(documents: LangiumDocument[], found: Found[]): { expansions: TaskExpansion[], errors: Diagnostic[] } {
    const files = documents.map(d => d.parseResult.value as ast.File);
    const expansions: TaskExpansion[] = [];
    const errors: Diagnostic[] = [];
    const contexts = new Set<string>();
    for (const f of found) {
        const c = f.calendar, err = (m: string) => errors.push({ severity: 'error', message: `calendar ${c.name}: ${m}`, file: f.file, line: lineOf(c) });
        const before = errors.length;
        const week = weekOf(c);
        if (!week) err(c.range ? `week ${c.days.join('..')}: name two of ${weekdays.join(', ')}, the first before the last` : `week ${c.days.join(', ')}: name days of ${weekdays.join(', ')}`);
        else if (!c.range && new Set(c.days).size !== c.days.length) err(`week names a day twice`);
        const zone = unquote(c.zone), region = unquote(c.region);
        if (!validZone(zone)) err(`zone "${zone}" is no IANA time zone (zone "Europe/Vienna")`);
        if (!/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(region)) err(`region "${region}" is no ISO 3166 code: a country ("AT") or a subdivision ("DE-BY")`);
        const decls = files.filter(x => x.context === f.context).flatMap(x => x.declarations);
        const taken = new Set(decls.flatMap(x => 'name' in x && typeof x.name === 'string' && !ast.isCalendarDecl(x) ? [x.name] : []));
        const A = calendarAggregate(c.name);
        for (const [name, kind] of [[A, 'aggregate'], [`Change${A}`, 'command'], [`Import${A}Holidays`, 'command'], [`${A}View`, 'view']])
            if (taken.has(name)) err(`${name} is declared already; the calendar writes a ${kind} of that name`);
        if (!contexts.has(f.context) && taken.has('Weekday')) err('Weekday is declared already; a calendar writes the enum Weekday');
        if (found.filter(x => x.context === f.context && x.calendar.name === c.name).length > 1) err('is declared twice');
        if (errors.length > before) continue;
        if (!contexts.has(f.context)) {
            contexts.add(f.context);
            expansions.push({ path: `${f.file}~calendar-Weekday.tarol`, file: f.file, line: lineOf(c), task: c.name, kind: 'calendar',
                text: `context ${f.context}\n\n/// A day of the week (a working calendar's week)\nenum Weekday: ${weekdays.map(d => `${d} en "${labels[d]![0]}" de "${labels[d]![1]}"`).join(', ')}\n` });
        }
        expansions.push({ path: `${f.file}~calendar-${c.name}.tarol`, file: f.file, line: lineOf(c), task: c.name, kind: 'calendar', text: calendarText(f, week!, zone, region) });
    }
    return { expansions, errors };
}

function calendarText({ calendar: c, context }: Found, week: string[], zone: string, region: string): string {
    const A = calendarAggregate(c.name), route = `/settings/calendars/${kebab(c.name)}`;
    const lines: string[] = [`context ${context}`, ''];
    const out = (s = '') => lines.push(s);
    const docs = c.docs.length > 0 ? c.docs : [`/// The tenant's working calendar ${c.name}: by default ${week.join(', ')} in ${zone}, with the public holidays of ${region}`];
    for (const d of docs) out(d);
    out(`aggregate ${A} perTenant {`);
    if (c.labels) out(`  label ${c.labels.$cstNode!.text}`);
    out('  /// the working days of the week; none: the model\'s');
    out('  week: List<Weekday>?');
    out('  /// the region whose public holidays count (ISO 3166); none: the model\'s');
    out('  region: String?');
    out('  /// the tenant\'s own days off');
    out('  daysOff: List<Date>?');
    out('  /// public holidays the tenant works');
    out('  workedHolidays: List<Date>?');
    out('  /// the region the imported holidays are of; they count while it is the calendar\'s region');
    out('  holidayRegion: String?');
    out('  /// the imported public holidays (this year\'s and next year\'s)');
    out('  holidays: List<Date>?');
    out('  event Changed { week: List<Weekday>  region: String  daysOff: List<Date>  workedHolidays: List<Date> }');
    out('  event HolidaysImported { holidayRegion: String  holidays: List<Date> }');
    out('  error NoWorkingDay invalid en "A week needs at least one working day." de "Eine Woche braucht mindestens einen Arbeitstag."');
    out('}');
    out();
    out(`/// The tenant changes its calendar ${c.name}: the working days of the week, the region whose public holidays count, its own days off and the public holidays it works`);
    out(`command Change${A} on ${A} orStart {`);
    out(`  route PUT "${route}"`);
    out('  week: List<Weekday>');
    out('  region: String');
    out('  daysOff: List<Date>');
    out('  workedHolidays: List<Date>');
    out('  guard workingDay: any(input.week) raises NoWorkingDay at week');
    out('  emits Changed from input');
    out('}');
    out();
    out(`/// The public holidays of the calendar's region, from the host's IHolidayProvider (the job Import${A}HolidaysJob, each night)`);
    out(`command Import${A}Holidays on ${A} orStart internal {`);
    out('  holidayRegion: String');
    out('  holidays: List<Date>');
    out('  emits HolidaysImported from input');
    out('}');
    out();
    out(`view ${A}View of ${A} { route GET "${route}"  shows all }`);
    return lines.join('\n') + '\n';
}

export const inCalendarExpansion = (path: string) => /~calendar-[A-Za-z0-9_]+\.tarol$/.test(path);
