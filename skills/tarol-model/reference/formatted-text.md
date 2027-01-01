# Formatted texts

`FormattedText` is a text with headings, lists, tables, links and styles (Tarol-Net's `Tarol.RichText`), stored in the event as JSON. A plain
text stays a `Text`. Its editor is `@clorat/tarol-richtext`: current Chrome and Edge, on desktop and Android; others untested.

```tarol
context Workshop
aggregate Guide {
  title: String
  text: FormattedText (headings 1..2, lists, bold, targets "guide", max 5000)
  derived textMark: String = mark(text)
  event Added { title: String }
  event TextWritten { text: FormattedText }
  error TextChanged conflict en "Somebody has saved the text meanwhile."
}
command AddGuide creates Guide { title: String  emits Added from input }
command WriteGuide on Guide {
  text: FormattedText
  startedFrom: String
  skip when input.text == text
  guard current: input.startedFrom == mark(text) raises TextChanged
  emits TextWritten from input
}
view GuideDetails of Guide { shows title, text, textMark }
role Mechanic { can execute AddGuide, WriteGuide  can read Guide }
```

## Rules

- Say what a text allows once, at the aggregate's or entity's field, never at the event or input. Paragraphs always go; the rest only when named:
  `headings 1..3`, `lists`, `tables`, `images`, `bold`, `italic`, `webLinks`, `targets "machine"`, `paragraphStyles "note"`,
  `textStyles "term"`, `blocks "acme.check"`, `inlines "acme.field"`, `max 5000`.
- `text: FormattedText? (rules in code)`: an administrator defines the field. The command that writes it is `implemented in code` and checks
  the text itself (`TextCheck.Check` with the stored text; Tarol-Net skill `tarol-rich-text`).
- A required text starts empty, an optional one absent. `<- null` clears an optional one. A copy (`apply issued <- text`) needs no rules.
- Compare a text only with another one or with `null`. Use `mark` in a guard, or the last one to save wins.
- `targets`, `images`, `blocks`, `inlines` give a hole in `Guide.Code.cs`: `KnownTargets` answers which of the new things are there for this
  person, a picture if `Id<IFile>.TryParse` takes its id (nothing else refuses one); own kinds also `OwnTextKinds`.
- A test gives plain words (`text <- "Take it off."`), a seed the JSON.
- The project references `Tarol.RichText`, the web app `@clorat/tarol-richtext`. The host sets no request limit.
- `images`: call `services.Add<Context>Files()` and `.AddScopedFiles()`, or a saved text's pictures are deleted after a week. By hand: the
  upload and the read endpoint with their rights, over `<Context>Files.ScopeOf(id)` (Tarol-Net skill `tarol-files`). Saving a picture that isn't
  usable is 409 `File.NotUsable`. An `extern` aggregate keeps them itself.

| Model | Generated |
|---|---|
| the field's rules | `static TextRules TextAllows`; stricter ones later need no version, what is stored stays allowed |
| a command that writes it | the check against the stored text, 400 at `text.<part>` (`Text.NotAllowed`, `Text.ImageUnknown`) |
| that command's endpoint | `MaxBody` for its longest text in every script |
| the events with a text that may show pictures | `<Context>.Files.cs`: they keep them |
| UI manifest | `hints: "formatted"`, `texts.<command>.<input>` (the rules or `"code"`), `reads.<view>.texts` |

## Mistakes

| Model | `tarol check` says |
|---|---|
| a stored text without rules | say what the text allows |
| rules on an event's member or an input | said once, where it is stored |
| `List<FormattedText>`, in a record, operation, rule | is not stored / a formatted text is a field of an aggregate or entity |
| in a list, finding, key, `unique`, `searchable`, `title` | a row holds none / search reads text |
| `pii` on it | keep a `Text? pii` beside it |
| `targets` on a text given when the aggregate is made | create it without the text and write it with a command |
| changing the text of an existing entity | implement it in code |
| a reaction copies a text with `images`, or more than the other field allows | implement it in code / allow it there |
| `extern record FormattedText` | a syntax error: drop the line, the language has the type |
