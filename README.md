<img src="assets/tarol.svg" alt="" width="96" height="96">

# Tarol Language

The Tarol language, version 2, and its deterministic generators. You describe an event-sourced business system in `.tarol` files: its contexts, aggregates, commands, reads, access, tests and screens. From that model `tarol generate` writes the code a person would write by hand for

- [Tarol-Net](https://github.com/CLorat/Tarol-Net), the .NET 11 framework (C# that Tarol-Net's own source generators expand);
- [Tarol-Svelte](https://github.com/CLorat/Tarol-Svelte), its browser side (screens, access, texts beside the client that `tarol-codegen` generates).

What the model can't say is a **hole**: the generator declares its typed signature, and a person or an AI implements it. The model's tests then check the holes. Version 1 of the language, the prototype, is [Tarol-Core](https://github.com/CLorat/Tarol-Core); [docs/from-core.md](docs/from-core.md) says what changed.

```tarol
context Rentals

aggregate Rental {
  rider: User
  startedAt: DateTime
  states Active initial, Returned
  event Started { rider: User  startedAt: DateTime  -> Active }
  event Returned { -> Returned }
}

command StartRental creates Rental {
  emits Started { rider <- currentUser  startedAt <- now }
}

command ReturnBike on Rental {
  transitions Active -> Returned
  emits Returned { }
}

role Rider { can execute StartRental, ReturnBike  can read Rental }
```

From this the generator writes:

- the aggregate with its lifecycle, events and `On` handlers;
- the behaviour methods;
- the change records with their HTTP endpoints;
- the role map;
- the JSON context.

All of it follows the Tarol-Net skills, in `Name.Role.cs` files. The full reference is [docs/language.md](docs/language.md).

## The example

[`examples/rentals`](examples/rentals) is a bike rental. It has:

| Part | Content |
|---|---|
| model | 3 aggregates, an entity, 7 commands, a reaction, 2 views, 2 lists, 2 roles with row rules, a tenant's settings, 8 model tests, 3 screens |
| generated C# | 33 files in `net/Rentals` |
| generated tests | 13, in `net/Rentals.Tests` |
| generated UI files | 4, in `ui/src/lib/tarol` |

It is also checked against the frameworks:

- It builds against Tarol-Net with warnings as errors, and every Tarol-Net generator and analyzer runs over the generated code.
- The generated tests pass through Tarol-Net's change pipeline.
- The host serves the OpenAPI document. `tarol-codegen` turns that document into `ui/src/lib/api.ts`, and a test checks that every operation the screens and the access map name exists there.

## Install in an app

`@clorat/tarol` from GitHub Packages (D-37): the `tarol` command and the `tarol-model` skill, in lockstep with Tarol-Net
(`@clorat/tarol@X` generates code for Tarol-Net `X`, and `tarol check` refuses another `TarolVersion`).

```bash
npm config set --location=project @clorat:registry=https://npm.pkg.github.com   # .npmrc, first: else npm asks npmjs.org
npm install --save-dev --save-exact @clorat/tarol@0.8.0-beta.12
npm pkg set scripts.tarol=tarol
# paths are relative to the folder of package.json (npm runs a script there)
npm run tarol -- generate .              # also writes .claude/skills/tarol-model (tarol.json "skills")
npm run tarol -- generate . --check      # in CI
```

See [packages/tarol/README.md](packages/tarol/README.md). A product moves to a new version with `tarol upgrade`, or by itself with the
`roll-forward` workflow: [docs/roll-forward.md](docs/roll-forward.md).

## Use (this repository)

Node 22 and npm, plus .NET SDK 11 for the C# checks.

```bash
npm install
npm test                                             # parser, checks, generators: examples match their committed output
npm run tarol -- check examples/rentals              # the model's diagnostics
npm run tarol -- generate examples/rentals           # write the generated files (--check: fail if stale, for CI)
eng/verify-net.sh examples/rentals [feed]            # build the C# and run the generated tests
eng/client.sh examples/rentals ../Tarol-Svelte       # OpenAPI from the host, then tarol-codegen → ui/src/lib/api.ts
npm run tarol -- import <folder> [-p] <Type>… -c <Context> -o <file>   # extern declarations from C# (-p: partial aggregate)
npm run pack                                         # build packages/tarol (@clorat/tarol): bundle, skill, import tool
node eng/release.mjs check <version> [--dry-run]     # can it be released as <version>
```

The Tarol packages come from the owner's GitHub Packages feed. Without access to that feed, pack a Tarol-Net checkout into a folder and pass it to `eng/verify-net.sh` as `feed`:

```bash
git worktree add <dir> v0.8.0-beta.12        # the release tag the example pins (examples/rentals/net/Directory.Build.props)
dotnet pack Tarol.slnx -c Release -p:MinVerVersionOverride=0.8.0-beta.12 -o <feed>
```

Pack only a release tag under its own version: a package of another commit under that version stays in the global NuGet
folder (`~/.nuget/packages`) and is used instead of the real one. Delete `~/.nuget/packages/tarol*/<version>` after such a pack.
The example pins the Tarol-Net of this repository's version (lockstep, D-37).

## Layout

| Path | Content |
|---|---|
| `packages/language` | the grammar (Langium), the model (`ir.ts`), the checks (`build.ts`), the types of expressions (`typing.ts`) |
| `packages/generator-net` | the C# generator (`emit.ts`), C# names, types and expressions (`csharp.ts`), the tests from the model (`tests.ts`) |
| `packages/generator-ui` | screens, access and texts for Tarol-Svelte |
| `packages/cli` | `tarol check` and `tarol generate`; the generated-files manifest (`files.ts`) |
| `packages/tarol` | `@clorat/tarol`, the published package: `eng/pack.mjs` bundles the CLI and copies the skill, the import tool and the licence into it |
| `.github/workflows` | CI; Tag and Release, as in Tarol-Net and Tarol-Svelte (`eng/release.mjs`) |
| `examples/` | models with their generated and hand-written code |
| `docs/` | the language reference, the decisions, what the frameworks need, the roadmap |
| `skills/tarol-model` | the skill for agents writing a model: a small index (`SKILL.md`) and one reference file per topic |

## Documents

- [docs/language.md](docs/language.md): the reference.
- [docs/decisions.md](docs/decisions.md): the owner's decisions and the design decisions behind version 2.
- [docs/framework-changes.md](docs/framework-changes.md): what Tarol-Net and Tarol-Svelte need, found by generating against them, with status.
- [docs/roadmap.md](docs/roadmap.md): what comes next.
- [docs/from-core.md](docs/from-core.md): from the prototype to version 2.

## Licence

AGPL-3.0-only (`LICENSE`), and the owner also offers a commercial licence (`NOTICE`). Contributions need the owner's CLA
(`CONTRIBUTING.md`).
