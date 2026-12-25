# Tarol Lens: seeing a model

A proposal with a working prototype (`docs/design/lens-prototype`). Nothing is decided; the questions for the owner are at the
end.

A Tarol model already says everything about an application: who may do what, which rules hold, what is recorded, what follows by
itself, who sees it. Today one reads that file by file. Tarol Lens shows it, like a read-only IDE whose main window is a
picture. It is for three readers: somebody who meets Tarol for the first time, a team that talks about its product with people
who don't read code, and a reviewer of a model change.

## What it shows

Each view answers one question. Everything can be clicked and leads to the same details: plain words, the model's text, the C#
it becomes, and where it is used.

| View | Question | |
|---|---|---|
| Overview | How big is it, what do its tests reach, what stands out? | [picture](screenshots/lens/overview.png) |
| Map | What does it consist of, and what causes what? | [picture](screenshots/lens/map.png) |
| Flow | What happens when somebody does this, and which value goes where? | [picture](screenshots/lens/flow.png), [dark](screenshots/lens/flow-dark.png) |
| Lifecycle | Which states are there, who moves it on, and is that tested? | [picture](screenshots/lens/lifecycle.png) |
| Trace | Where does this value come from, and who can read it in the end? | [picture](screenshots/lens/trace.png) |
| Play | What does it do? The model runs | [picture](screenshots/lens/play.png) |
| Access | Who can do and read what? | [picture](screenshots/lens/access.png) |
| Changes | What does this pull request change in the product? | [picture](screenshots/lens/changes.png) |
| Code | The text itself, with every name a link | [picture](screenshots/lens/code.png) |

Two controls work across the views: **See as** a role fades what that role has no part in, and **Find** (Ctrl K) goes to any
declaration.

![A flow with its details](screenshots/lens/flow.png)

## The ideas behind it

- **Data flows are wires.** As in Unreal's Blueprints: thick wires say what happens next, thin ones carry a value and have the
  colour of its type. Steps have the colours of event storming.
- **The model runs, in the browser, without a backend.** An interpreter reads the same IR as the generators. It plays the
  model's own `test` blocks step by step, or one's own steps: start a rental, be refused, let a day pass, see the timer act.
- **Tests light up the picture.** Because the tests run here, the lifecycle shows which moves no test takes.
- **A diff of the model, not of the text.** Two versions are compared as models: "Rental: guard `bikeIsOut` added".
- **Personal data can be followed.** The trace of a `pii` field ends at the roles that can read it.

The coverage already found something: **no test of the rentals example returns an overdue bike**. `ReturnBike` allows it
(`transitions Active, Overdue -> Returned`); taking `Overdue` out of the model leaves all 39 tests passing. **[verified]** The
example is unchanged; the missing test is a small change of its own.

![The life of a rental, with what the tests reach](screenshots/lens/lifecycle.png)

## What is real and what is missing

The prototype reads real models through `packages/language`; no picture is drawn by hand.

- **[verified]** Of 447 tests in four models, 421 pass in the interpreter, none fails, and 26 can't run because they call rules
  written in C#. The rentals example's `ridePrice` is such a rule too: it has a hand-written stand-in here, so its prices are
  the prototype's. `tools/tests.mts` counts this; `tools/broken.mts` breaks three rules and checks that tests fail.
- **[verified]** 36 views (nine of four models) open without a page error. The page is 66 KB of script (gzip) plus the model's
  data: 0.4 MB for the rentals example, 3.1 MB for Atlas (61 aggregates).
- The interpreter is a second reading of the language's meaning beside the generator. Where the two could differ, the generated
  application is right. Before Lens is a product, the same tests have to run through both and be compared.
- Data is prepared by a script; the page does not follow a file while it is edited.
- Atlas has neither changes nor C# here: its older models use an older language version.
- Large flows are read by panning. Wires in crowded maps still run close together.
- On a phone it can be read, but it is made for a laptop. Accessibility beyond keyboard panning is not checked.
- The edge routing (`src/graph`) is copied from Tarol-Atlas's `ui/src/lib/graph`. A product would share it instead.

## How it could ship

1. **`tarol lens`**: a command in `@clorat/tarol` that opens the page for the model in the current folder and follows changes.
   Small, needs no editor, and every product has it at once.
2. **A page from CI**: the same thing as static files, for the documentation and for each pull request with its changes.
3. **In the editor**: the same page as a VS Code panel beside the text, once there is a language server (roadmap).

Recommended: 1 with the views Map, Flow, Lifecycle, Play and Code first, then Changes in CI. A public playground with the
rentals example would introduce the language better than a page of text. Editing in the picture stays out: the text is the truth.

## More ideas, not built

- **Live**: the running application's events light up the same picture, with counts and refusals per rule.
- **What if**: change a rule and see which stored events or tests would go differently.
- **Story mode**: a sequence of steps saved as a link, for a training or an acceptance test.
- **Explain a refusal**: from an error in production straight to its guard and the values it saw.

## Questions for the owner

1. Who comes first: newcomers (showcase, playground), one's own teams (daily tool), or reviewers (changes in CI)?
2. Is the running model wanted? It is the strongest part, and the one that costs upkeep with every language change.
3. Does it belong in this repository as part of `@clorat/tarol`, or in one of its own?
4. Is "Tarol Lens" the name?

## Run the prototype

```bash
npm ci && npx langium generate                                  # in Tarol-Language; Tarol-Atlas and Tarol-Workbook beside it
npx tsx docs/design/lens-prototype/tools/data.mts rentals       # or workbook, atlas
cd docs/design/lens-prototype && npm ci && npx vite build && npx vite preview --port 4791
```
