# Rolling a product forward

A Tarol version is three releases in lockstep (D-37): Tarol-Net, Tarol-Svelte and Tarol-Language. This page says what each release
publishes, and how a product moves to a new version without editing anything by hand (D-79).

## What a release publishes

The tag `v<version>` starts `release.yml` in each repository. It runs the CI, packs once, checks the packages, then

1. pushes them to GitHub Packages;
2. creates the GitHub release with the notes and the SBOM: `tarol-net-<version>.cdx.json`, `tarol-svelte-<version>.cdx.json` or
   `tarol-language-<version>.cdx.json`.

The SBOM is CycloneDX 1.6 (JSON), written by the repository's `eng/sbom.*` from what was packed and checked against the schema.
It lists every published package with the SHA-512 of its file, and every third-party package that comes with it, with version,
hash and licence. For `@clorat/tarol` that is what esbuild bundled into `dist/tarol.js`; its `package.json` names no dependency.
Scanners read it, for example `osv-scanner scan source --lockfile tarol-net-<version>.cdx.json`.

The release comes after GitHub Packages, so **a version is complete when all three releases have their SBOM**. Versions before the first release
with an SBOM are not seen. [Tarol Lens](https://github.com/CLorat/tarol-lens) is a fourth release in lockstep, made the same way and last: a
version is complete for a project that uses `@clorat/tarol-lens` or `Tarol.Lens` once it has its SBOM too. Other projects don't wait for it.

## The public npm registry (D-80)

The job `publish-npmjs` publishes the same `.tgz` files to registry.npmjs.org after `publish`. It is a job of its own, so a refusal there
stops neither the GitHub release nor GitHub Packages, and can be re-run alone (a published version is skipped). It uses
[trusted publishing](https://docs.npmjs.com/trusted-publishers/): npm accepts GitHub's identity token, and no token is stored.

It is on since `0.8.0-beta.8`. The owner did this once:

1. An account on npmjs.com with two-factor login, and the scope `@clorat`: the user name `clorat`, or a free organization of that name.
2. The first version with a token, because npm takes a trusted publisher only for a package that exists: `0.8.0-beta.7`, uploaded from
   Tarol-Svelte (its docs/migration/release.md, SV-52).
3. For each package on npmjs.com → Settings → Trusted publisher → GitHub Actions: organization or user `CLorat`, repository
   `Tarol-Language`, workflow file `release.yml`, environment `release`. Do this shortly before a release: a new entry may lapse
   when nothing is published with it for two days.
4. This repository → Settings → Secrets and variables → Actions → Variables → **Repository variables**: `NPM_PUBLIC` = `true` (not in the
   environment `release`, where the job's `if` doesn't see it).

Deleting `NPM_PUBLIC` switches it off. Until an application changes its `.npmrc`, it goes on
installing from GitHub Packages.

**Which version an install gets.** On npmjs.org a pre-release is `latest` until the package has a stable version, and `next` after that. The first
upload made `0.8.0-beta.7` `latest`, and later betas moved only `next`. `next` stays at `0.8.0-beta.13`: a publish sets one tag, and moving
another needs the permission "Allow npm dist-tag" on each trusted publisher. On GitHub Packages a pre-release stays `next`.

**Provenance** is asked for with `--provenance`. npm should add it by itself with trusted publishing, but `0.8.0-beta.8` to `0.8.0-beta.13` have none, and
the log does not say why. With the flag a publish without it fails.

- **[verified]** npm 10.9.9 and 11.21.3 send a package whose `publishConfig` names another registry to the one in the flag.
- **[verified]** `0.8.0-beta.8`: npm accepted the package by trusted publishing, with no token.
- **[unverified]** That npm accepts the provenance: the first publish with the flag shows it. The two days in step 3 are from a web
  search, not from npm's page.

## By hand: `tarol upgrade`

```bash
npm run tarol -- upgrade .                        # to the newest complete version
npm run tarol -- upgrade . --to 0.9.0             # to this one
npm run tarol -- upgrade . --out <folder>         # also writes version and summary.md there, when it moved something
```

It changes `TarolVersion`, literal versions of `Tarol.*` packages (`*.props`, `*.targets`, `*.csproj`) and `@clorat/tarol*` in every
`package.json`. Then refresh the lockfiles, run `tarol generate .`, build, and regenerate the typed client.

- A project on a pre-release moves to the newest version of any kind; one on a release moves to a pre-release only with `--to`.
- It only goes forward, and writes nothing when anything is wrong: a version that isn't complete, or a package the project uses
  that the version no longer has.
- `summary.md` links the changes and lists the third-party packages that were added, removed or changed, from the two SBOMs.
- `GITHUB_TOKEN` is optional; it only raises GitHub's rate limit.

## Automatically: the `roll-forward` workflow

A product adds `.github/workflows/roll-forward.yml`. Pin the commit of a Tarol-Language release:

```yaml
name: Roll forward
on:
  schedule:
    - cron: '17 4 * * *'
  workflow_dispatch:
    inputs:
      to: { description: 'Version (default: the newest)', type: string }

permissions: {}

jobs:
  tarol:
    uses: CLorat/Tarol-Language/.github/workflows/roll-forward.yml@<commit> # v<version>
    permissions:
      contents: write # the branch tarol/roll-forward
      pull-requests: write
      actions: write # start ci.yml on the branch
      packages: read
    with:
      to: ${{ inputs.to }}
      regenerate: |
        npm ci --ignore-scripts
        npm run tarol -- generate .
        dotnet build net/App.Host
        cd ui
        pnpm install --frozen-lockfile --ignore-scripts
        pnpm api:generate
```

| Input | Default | |
|---|---|---|
| `regenerate` | required | Bash at the product's root, after versions and lockfiles moved; `TAROL_VERSION` is the new version |
| `to` | the newest | a version |
| `node-version` | `22` | |
| `global-json-file` | `global.json` | which .NET SDK |
| `ci-workflow` | `ci.yml` | started on the branch; needs a `workflow_dispatch` trigger |

What it does: `tarol upgrade`, the lockfiles (pnpm or npm), `regenerate`, then the pull request "Move to Tarol `<version>`" from the
branch `tarol/roll-forward`, with the summary as its text. It never merges.

- **One pull request.** A newer version replaces the content of the open one. A version whose pull request was closed is not
  proposed again. A branch with a person's commits is not overwritten: the run fails and says so.
- **`regenerate` fails** (a breaking change): the pull request is opened all the same and says so; finish it on the branch.
- **Two jobs.** Code of the packages and the product runs with a read-only token; the job that can write only applies the patch.

The product needs:

- Settings → Actions → General → *Allow GitHub Actions to create and approve pull requests*;
- a NuGet source named `github` in its `nuget.config`, without credentials: the workflow gives them by that name;
- read access to the packages, as its CI has.

## Verified (2026-12-25)

- **[verified]** The workflow's own scripts, run on a copy of Tarol-Workbook at `0.8.0-beta.3` with the real packages, a local git
  remote and a stand-in for GitHub's API, give the five files of its hand-made move to `0.8.0-beta.4` byte for byte. The same on
  Thermosphere from `0.1.0-preview.23` (npm, two apps, `regenerate` from another version of the generator). The declined version, the replaced pull request,
  the refused pull request, a person's commit and a failed `regenerate` were each run once.
- **[verified]** The three SBOMs pass the CycloneDX schema; one with a wrong hash algorithm fails it. OSV-Scanner reads all three and
  finds a vulnerable version planted in the NuGet and in the npm one.
- **[verified]** The SBOM step on GitHub's runners, in a dry run of each `release.yml`.
- **[verified]** GitHub Packages serves the bytes that were pushed: three packages of `0.8.0-beta.5` have the hash in their SBOM.
- **[unverified]** `roll-forward.yml` on GitHub's runners, until a product calls it.
