# Calendars

A `calendar` is a tenant's working days (N-45): the model gives the defaults, each tenant changes them at run time, and a
nightly job imports the region's public holidays. A task counts `after n working days` in it.

| Line | Means |
|---|---|
| `calendar Office { week Mon..Fri  zone "Europe/Vienna"  region "AT" }` | defaults: the week (`Mon..Sun`, or `Mon, Wed, Fri`), the zone whose days count, the region (ISO 3166: `"AT"`, `"DE-BY"`) |
| `role Clerk { calendar Office  can work T }` | the tasks the role works count in Office |
| `deputy <- g after 2 working days [in Office]` | counts in the role's calendar, or the one named; none: Monday to Friday |
| `reads OfficeCalendar optional` + `addWorkingDays(now, 2, OfficeCalendar)` | the same in a command of your own |

`calendar Office` writes the perTenant aggregate `OfficeCalendar` (`week`, `region`, `daysOff`, `workedHolidays`, imported
`holidays`, all optional: a tenant without settings counts in the defaults), `ChangeOfficeCalendar` (`PUT
/settings/calendars/office`; grant it in a role), the internal `ImportOfficeCalendarHolidays`, `OfficeCalendarView`, and
once per context `enum Weekday` (`Mon` … `Sun`). Its C#: `OfficeCalendar.Working` (a Tarol.Kernel `WorkingCalendar`: the
week, the days off, the imported holidays of the current region minus the worked ones), `WorkingCalendarOf(calendar)`, and
`ImportOfficeCalendarHolidaysJob`, which asks the host's `IHolidayProvider` for this year and next. The host registers both:
`AddJobs(j => j.AddPurchasingCalendars())` and an `IHolidayProvider` (`HolidayRules`, a library, a service).

A due time is fixed when the task opens; a day off added later doesn't move it. Holidays imported for another region don't
count until the next import.

```tarol
context Purchasing
calendar Office { week Mon..Fri  zone "Europe/Vienna"  region "AT" }
aggregate Request {
  manager: User
  backup: User
  states Draft initial, Review, Ordered
  event Created { manager: User  backup: User  -> Draft }
  event Submitted { -> Review }
  event Approved { -> Ordered }
}
command CreateRequest creates Request { manager: User  backup: User  emits Created from input }
command SubmitRequest on Request { transitions Draft -> Review  emits Submitted }
task ManagerReview of Request in Review {
  assignee <- manager
  deputy <- backup after 2 working days
  outcome Approved by ApproveRequest emits Approved
}
role Employee { can execute CreateRequest, SubmitRequest  can read Request }
role Manager { calendar Office  can work ManagerReview }
role Admin { can execute ChangeOfficeCalendar  can read OfficeCalendar }
test ADayOffDoesNotCount {
  given ChangeOfficeCalendar { week <- [Mon, Tue, Wed, Thu, Fri]  region <- "AT"  daysOff <- [2026-12-21]  workedHolidays <- [] } by ada
  given CreateRequest { manager <- "max"  backup <- "bea" } by rita at 2026-12-18T10:00 -> req
  given SubmitRequest on req by rita at 2026-12-18T10:00
  then reactions
  then emits Opened { assignee <- "max"  deputy <- "bea"  dueAt <- 2026-12-23T10:00 }
}
```

`tarol check` names: a day that isn't `Mon` … `Sun`, a range out of order, a day twice, an unknown zone, a region that is no
ISO code, a name the calendar writes that the context has (`Weekday`, `OfficeCalendar…`), a task worked by roles of two
calendars that doesn't say `in`, `reads X` without `at` of an aggregate that isn't perTenant, `addWorkingDays` with a third
value that is no calendar the command reads. Several calendars each have `NoWorkingDay`: name it `OfficeCalendar.NoWorkingDay`.
