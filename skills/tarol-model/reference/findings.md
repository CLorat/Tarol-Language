# Findings

A finding is a state the domain allows but that should not stay so: a loan overdue, a component of a retired system. It is
**no guard** (the change is allowed); the server reports it afterwards, at `GET /findings`, to callers who may read the
aggregate (and only their own rows under a `where` read rule).

```
finding <code> [error | warning | info] about <Aggregate> <item> [version n]
  [severity if <condition> then error else warning]
  when <condition> | implemented in code
  [names <expr> [as name], …]
  en "… {name} …" de "… {name} …"
```

Rules:

- The code is kebab-case and unique across the model (keywords allowed: `link-to-retired`), of any length; clients key their
  texts by it (`finding.<code>` in `messages.ts`).
- The condition is `Boolean` and reads through the item: `l.dueAt`, `l.state`, `any(l.reminders, r => r.sent)`, `count(l.tags) == 0`, and the
  aggregates it refers to (`c.system.state`, copied into the finding's row like a list's copied column). An optional
  reference is compared with `null` first: `c.host != null and …`, or `x == null or x != Api`. `names` may then read it.
- Two references (`l.target.system.state`) need a list of the middle aggregate with that copy (`columns system, system.state`).
  A reference in a list's element (`u.framework.category` inside `any`) is refused: keep the value in the element.
- A date from fields compares with today too: `a.rotatedOn + days(a.rotationDays) < today` (a computed column).
- `today` and `now` appear only in comparisons with a date, joined by `and` (`l.dueAt < now - 7 d`); the server reads them as
  a range, so a finding changes with the day without a job or a write. The severity may not read them.
- Every `{placeholder}` of a message has a `names` value; a value is a printable scalar (text, number, date, enum, id), never
  `pii`. `names l.title` is `{title}`; `as` renames.
- A reverse question asks about the rows of a list that refer to the item: `not any(Links where target == c and state ==
  Active)`, `any(…)`, `count(…) > 1`. One `<column> == c` ties them; the rest reads that list's columns. It stands on its own,
  joined by `and`: the finding's row counts them (a rollup, D-50) and the server reads a range.
- Changing the condition or the names changes the finding's row: `tarol.lock.json` asks for `version n+1`.
- `implemented in code` with a `where <field> == currentUser` read rule: your row needs that field as a column.
- The host registers `AddFindings(f => f.Add(<Context>Findings.Rules))` and `app.MapTarolFindings()`.

Test it at a fixed time: `then finding <code> [on binding] at <time>`, `then no finding <code> [on binding] at <time>` (a
date alone is that day's start). A keyed command binds its stream: `given AddLink { … } -> link`.

```tarol
context Library

aggregate Loan {
  title: String
  dueAt: DateTime
  states Lent initial, Reminded, Returned
  event Lent { title: String  dueAt: DateTime  -> Lent }
  event Reminded { -> Reminded }
  event Returned { -> Returned }
}

command LendBook creates Loan {
  title: String
  emits Lent from input { dueAt <- now + 28 d }
}
command RemindReader on Loan { transitions Lent -> Reminded  emits Reminded }
command ReturnBook on Loan { transitions Lent, Reminded -> Returned  emits Returned }

role Reader { can execute LendBook, ReturnBook  can read Loan }
role Desk { can execute RemindReader  can read Loan }

/// A book not back on time: a warning, an error once the reader was reminded.
finding loan-overdue about Loan l
  severity if l.state == Reminded then error else warning
  when l.state != Returned and l.dueAt < now
  names l.title, l.dueAt as due
  en "{title} was due on {due}." de "{title} war am {due} fällig."

test OverdueUntilReturned {
  given LendBook { title <- "Dune" } by ada at 2026-03-01T10:00 -> loan
  then no finding loan-overdue on loan at 2026-03-29T10:00
  then finding loan-overdue on loan at 2026-03-29T10:01
  given ReturnBook on loan by ada at 2026-04-02T10:00
  then no finding loan-overdue on loan at 2026-05-01T00:00
}
```
