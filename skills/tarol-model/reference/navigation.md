# The menu: groups, tabs, the app's own pages

```text
navigation group "Business" en "Business" de "Geschäft"   // an entry in a group; one screen gives the heading's texts
navigation under ProcessesScreen                          // a tab of that screen's page, no entry
navigation hidden                                         // no entry (a start page)
navigation order "Business", "Settings"                   // once per model, every group once
screen MapScreen implemented in code { … }                // a page the app writes
```

- **An entry is something a person looks for.** What only links two things (which space needs what), another view of the same
  thing (a diagram, a matrix) and its catalogue are tabs: `navigation under`. Aim for at most 8 entries a group.
- **`under S`**: S's page and those under it share a row of tabs, S first, each by its `title`; every route stays. The screen
  takes S's group. Who may not open S gets the first tab they may open as the entry.
- **`implemented in code`**: the model says route, title, icon and place; the app renders the page (`routes` or `screens` of
  Tarol-Svelte's `ScreenApp`). `shows` names what the page reads: who may read one of them may open it. It makes no list or
  detail, so another screen shows those views, and it takes no `actions`, `tab` or `figures`.
- Without `navigation order` the groups follow their first screens; within a group, screens stay as declared, ungrouped first.
- The manifest: `screens[].navigation` is `{ hidden, group?, under? }`; `code: true` for the app's pages.

```tarol
context Plant
aggregate Process { name: String  states Active initial  event Defined { name: String  -> Active } }
aggregate Flow { source: Process  target: Process  states Active initial  event Added { source: Process  target: Process  -> Active } }
list Processes of Process { columns name sort default }
list Flows of Flow { columns source, target, state }
role Viewer { can read Process, Flow }
navigation order "Business"
screen ProcessesScreen {
  route "/processes"
  title en "Processes" de "Prozesse"
  shows Processes
  navigation group "Business" en "Business" de "Geschäft"
}
screen FlowsScreen {
  route "/flows"
  title en "Inputs and outputs" de "Ein- und Ausgaben"
  shows Flows
  navigation under ProcessesScreen
}
screen LandscapeScreen implemented in code {
  route "/landscape"
  title en "Landscape" de "Landkarte"
  shows Processes, Flows
  navigation under ProcessesScreen
}
```

## Mistakes

| Message | Fix |
|---|---|
| `X: S is itself under T; name T, tabs have one level` | `navigation under T` |
| `X: S is hidden from the navigation, so its tabs would be too` | give S a group |
| `X: a screen under another one takes its group …` | keep only the `under` line |
| `X is implemented in code: say with shows what its page reads` | `shows` the lists it reads |
| the page says "Not found" | the app has no `routes` entry for the route |
