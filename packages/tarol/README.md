# @clorat/tarol

The Tarol language, version 2: `tarol check` and `tarol generate` turn a model (`.tarol` files) into the code a person would
write for [Tarol-Net](https://github.com/CLorat/Tarol-Net) and [Tarol-Svelte](https://github.com/CLorat/Tarol-Svelte).

**Lockstep.** `@clorat/tarol@X` generates code for Tarol-Net `X`: install the same version as the project's `TarolVersion`.
`tarol check` refuses another.

```bash
npm config set --location=project @clorat:registry=https://npm.pkg.github.com   # .npmrc, first: else npm asks npmjs.org
npm install --save-dev --save-exact @clorat/tarol@0.8.0-beta.13
npm pkg set scripts.tarol=tarol
npm run tarol -- check .                     # the folder with tarol.json, from package.json's
npm run tarol -- generate .                  # C#, tests, UI files and the agents' skill; refuses to overwrite hand edits
npm run tarol -- generate . --check          # in CI: fails on any difference
npm run tarol -- upgrade .                   # moves TarolVersion and every @clorat/tarol* to the newest complete release
npm run tarol -- import <src> Type… -c Context -o model/imported.tarol   # needs the .NET SDK 11
```

**Run it through the script, not through npx.** Where the package isn't installed (a fresh clone, the wrong folder), npx fetches
the npm package that has the command's name, `tarol`, which is not this one, and without a terminal runs it unasked. The
script runs what is installed, or fails.

**Paths are relative to the folder of `package.json`.** npm runs a script there, wherever you call it from; npx ran in the
current folder. With `package.json` in `ui/` and `tarol.json` one folder up it is `npm run tarol -- check ..`.

Upgrading, by hand or with a scheduled workflow that opens the pull request:
[docs/roll-forward.md](https://github.com/CLorat/Tarol-Language/blob/main/docs/roll-forward.md).

`tarol.json`:

```json
{ "model": "model", "net": "net", "ui": "ui/src/lib/tarol", "skills": ".claude/skills" }
```

`skills` is where `generate` writes the `tarol-model` skill for the project's coding agents (default `.claude/skills`; `false`
writes none). It is a generated folder like the others: it matches the installed version and is replaced on upgrade.

The package has no dependencies and runs no install scripts. The language reference is
[docs/language.md](https://github.com/CLorat/Tarol-Language/blob/main/docs/language.md).

Licence: AGPL-3.0-only; a commercial licence is available from the copyright holder (`NOTICE`). The licences of the packages
bundled into `dist/tarol.js` are in `THIRD-PARTY-NOTICES.txt`.
