# What to use when

Take the first row that fits. Say it in the model before you write code; a hole (`implemented in code`) before code beside the model.

## Where logic goes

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

## Refusing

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

## Events and following steps

| You need | Use |
|---|---|
| all in one step | several `emits`, in order |
| one of two events | `emits E when c`, then `else emits F` |
| an extra event sometimes | `emits E when c` |
| another aggregate follows | `reactsTo A.E` (later, its own transaction) |
| at a time the event carries | `reactsTo A.E after dueAt` |
| at a time of day | `schedule` |
| a person has to act | `task` |

## `let`, `rule`, `derived`, `loads`

`let` lives in one command, is computed once before the guards, and keeps its value while the events apply. A `rule` is a function
others call. `derived` is computed at each read. `loads` is asynchronous and runs before the behaviour.

```tarol
context Texts
value Source: Text (length 1..1000)
record Parsed { body: Text?  lines: Int }
rule parse(source: Source) -> Parsed implemented in code
aggregate Page {
  draft: Source
  body: Text = ""
  lines: Int = 0
  derived empty: Bool = lines == 0
  states Draft initial, Live
  event Written { draft: Source  -> Draft }
  event WentLive { body: Text  lines: Int  -> Live }
  error Mistakes unprocessable en "The text has mistakes."
}
command WritePage creates Page { draft: Source  emits Written from input }
command Publish on Page {
  transitions Draft, Live -> Live
  let parsed = parse(draft)
  guard readable: parsed.body != null raises Mistakes
  emits WentLive { body <- parsed.body  lines <- parsed.lines }
}
role Editor { can execute WritePage, Publish  can read Page }
```
