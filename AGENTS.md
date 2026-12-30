# AGENTS.md

Instructions for coding agents working in **Tarol-Language**: the Tarol language, version 2, and its generators for Tarol-Net
and Tarol-Svelte. `CLAUDE.md` points here.

## Build, test, check

```bash
npm install
npm test                                        # vitest: parser, checks, generators, examples = committed output
npm run typecheck
npm run tarol -- generate examples/rentals --check
eng/verify-net.sh examples/rentals [feed]       # .NET 11: build with warnings as errors, check the format, run the tests
eng/client.sh examples/rentals <Tarol-Svelte>   # OpenAPI → tarol-codegen → examples/rentals/ui/src/lib/api.ts
npm run tarol -- import <folder> [-p] <Type>… -c <Context> -o <file>   # extern declarations from C# (tools/import)
npm run pack                                    # packages/tarol: the @clorat/tarol package (test/package.test.ts runs it)
```

After a generator change, follow these steps:

1. Regenerate the examples with `npm run tarol -- generate examples/rentals`.
2. Review the diff of the generated files: it is the change's effect.
3. Run `eng/verify-net.sh` and `eng/client.sh`.
4. Commit the model, the generator and the generated files together.

## Rules

- **The model decides, the generator writes what a person would write.** Generated C# follows the Tarol-Net skills (`src/*/*/skills/tarol-*/SKILL.md` in Tarol-Net) and the `tarol-application-layout` convention. Read the skill before changing what the generator writes for a construct. Write from Tarol-Net's code, never from memory, and verify by building against it.
- **Deterministic.** The same model gives the same bytes: no timestamps, no unordered maps, nothing that depends on the machine.
- **Generated files are never edited.** Hand-written code lives in files the generator doesn't own (`*.Code.cs`, the `.csproj` files, hosts). The generator refuses to overwrite a file edited by hand.
- **No reflection and no runtime of our own.** What the frameworks lack is written down in `docs/framework-changes.md` and changed in the framework, in its own repository, following its rules. It is never worked around in generated code. An exception is allowed only for a small, documented gap, and then a framework change is filed too.
- **Prove a check works.** Every check (`tarol check`, a generated test) gets a test that it fails on a broken model or broken code.
- **Language changes.** Update `docs/language.md` and the `tarol-model` skill (its index `SKILL.md` and the one reference file in
  `skills/tarol-model/reference/` that covers the construct; a gap goes into `reference/cannot-say.md`), and add or change the
  example. `test/skill.test.ts` fails when a grammar keyword is named nowhere in the skill, a page grows past its budget (index
  6 KB, reference 4 KB) or a link breaks; `test/docs.test.ts` checks every page's complete model. A decision that is the owner's goes into `docs/decisions.md` with its date.
- **Licence.** AGPL-3.0-only plus the owner's commercial licence, like Tarol-Net and Tarol-Svelte (`LICENSE`, `NOTICE`, `CONTRIBUTING.md` with the CLA; D-37). Do not change them, add no licence headers or other legal claims.
- **Releases.** `@clorat/tarol` goes to GitHub Packages and, once set up, the public npm registry (D-80), only through `release.yml`, in lockstep with Tarol-Net's version. Never create tags or publish; the owner runs the Tag workflow. A change for users goes into `CHANGELOG.md` under `[Unreleased]`.
- **Commits** are small, with an imperative subject; the body explains why. Work on the session branch. The owner merges; only Dependabot's green minor and patch updates merge themselves (D-89).

## Where things are

| Path | Content |
|---|---|
| `packages/language/src/language/tarol.langium` | the grammar |
| `packages/language/src/ir.ts`, `build.ts`, `typing.ts` | the model the generators read; its checks; expression types |
| `packages/generator-net/src/` | C#: `emit.ts` (artifacts), `csharp.ts` (names, types, expressions), `tests.ts` |
| `packages/generator-ui/src/index.ts` | `tarol-ui.json`, `screens.ts`, `access.ts`, `messages.ts` |
| `packages/cli/src/` | `main.ts` (`check`, `generate`, the version check, the skill output), `files.ts` (the owned-files manifest) |
| `packages/tarol/`, `eng/pack.mjs`, `eng/release.mjs`, `eng/sbom.mjs`, `eng/notices.mjs` | the published package and how it is built and released |
| `.github/workflows/roll-forward.yml`, `packages/cli/src/upgrade.ts` | how products move to a new version (`docs/roll-forward.md`) |
| `examples/rentals/` | `model/`, `net/` (generated + hand-written + host + tests), `ui/` |
| `test/` | vitest |
