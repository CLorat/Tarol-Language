#!/usr/bin/env node
// Release steps of @clorat/tarol (D-37), the model of Tarol-Svelte's eng/release.mjs and Tarol-Net's eng/release.py:
//   node eng/release.mjs version <tag>                 print the version a tag v<x.y.z>[-pre] stands for
//   node eng/release.mjs set-version <version>         write it into package.json, packages/tarol and the example's TarolVersion
//   node eng/release.mjs check <version> [--dry-run]   fail unless the package can be released as that version
//   node eng/release.mjs notes <version> [--dry-run]   print the release notes (the CHANGELOG section, how to install)
// Lockstep: the version is the Tarol-Net version the generator writes code for. --dry-run (no tag): problems are warnings and
// the notes fall back to "## [Unreleased]".
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const registry = 'https://npm.pkg.github.com';
const versionPattern = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z.-]+))?$/;
const example = join('examples', 'rentals', 'net', 'Directory.Build.props');

export function versionOf(tag) {
    const version = tag.replace(/^refs\/tags\//, '').replace(/^v/, '');
    if (!versionPattern.test(version)) throw new Error(`not a release tag: ${tag}`);
    return version;
}

export function baseOf(version) {
    const m = versionPattern.exec(version);
    if (!m) throw new Error(`not a version: ${version}`);
    return { base: m[1], prerelease: m[2] !== undefined };
}

export function changelogSection(root, heading) {
    const text = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec(text);
    return m ? m[1].trim() : null;
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, json) => writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);

export function setVersion(root, version) {
    baseOf(version);
    for (const file of ['package.json', join('packages', 'tarol', 'package.json')]) {
        const json = readJson(join(root, file));
        json.version = version;
        writeJson(join(root, file), json);
    }
    const props = join(root, example);
    writeFileSync(props, readFileSync(props, 'utf8').replace(/<TarolVersion>[^<]*<\/TarolVersion>/, `<TarolVersion>${version}</TarolVersion>`));
}

export function problems(root, version, { dryRun = false } = {}) {
    const found = [];
    const { base } = baseOf(version);
    const pkg = readJson(join(root, 'packages', 'tarol', 'package.json'));
    if (pkg.name !== '@clorat/tarol') found.push(`packages/tarol: name ${pkg.name}, not @clorat/tarol`);
    if (pkg.version !== version) found.push(`@clorat/tarol: version ${pkg.version}, the release is ${version}`);
    if (readJson(join(root, 'package.json')).version !== version) found.push(`package.json: version is not ${version}`);
    if (pkg.license !== 'AGPL-3.0-only') found.push(`@clorat/tarol: licence ${pkg.license}`);
    if (pkg.publishConfig?.registry !== registry) found.push(`@clorat/tarol: publishConfig.registry must be ${registry}`);
    if (pkg.dependencies !== undefined) found.push('@clorat/tarol: has dependencies; the CLI is bundled');
    for (const f of ['skills', 'dist', 'tools', 'LICENSE', 'NOTICE', 'README.md'])
        if (!(pkg.files ?? []).includes(f)) found.push(`@clorat/tarol: "files" does not ship ${f}`);
    for (const f of ['dist/tarol.js', 'skills/tarol-model/SKILL.md', 'tools/import/Importer.cs', 'LICENSE', 'NOTICE', 'README.md'])
        if (!existsSync(join(root, 'packages', 'tarol', f))) found.push(`packages/tarol/${f}: missing (run npm run pack)`);
    const tarolVersion = /<TarolVersion>([^<]*)<\/TarolVersion>/.exec(readFileSync(join(root, example), 'utf8'))?.[1];
    if (tarolVersion !== version) found.push(`${example}: TarolVersion ${tarolVersion}, the release is ${version}`);
    if (!dryRun && changelogSection(root, base) === null) found.push(`CHANGELOG.md has no "## [${base}]" section`);
    return found;
}

export function notes(root, version, { dryRun = false } = {}) {
    const { base } = baseOf(version);
    const section = changelogSection(root, base) ?? (dryRun ? changelogSection(root, 'Unreleased') : null);
    if (section === null) throw new Error(`CHANGELOG.md has no "## [${base}]" section`);
    return [
        `## Tarol-Language ${version}`,
        '',
        `\`@clorat/tarol@${version}\` generates code for Tarol-Net \`${version}\` and Tarol-Svelte \`${version}\`.`,
        '',
        section,
        '',
        '### Install',
        '',
        'From GitHub Packages, which needs a token with `read:packages`:',
        '',
        '```ini',
        '# .npmrc',
        `@clorat:registry=${registry}`,
        '//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}',
        '```',
        '',
        '```bash',
        `npm install --save-dev --save-exact @clorat/tarol@${version}`,
        'npm pkg set scripts.tarol=tarol',
        'npm run tarol -- generate .',
        '```',
        '',
    ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [command, arg, ...rest] = process.argv.slice(2);
    const dryRun = rest.includes('--dry-run');
    const root = new URL('..', import.meta.url).pathname;
    try {
        if (command === 'version') console.log(versionOf(arg ?? ''));
        else if (command === 'set-version') setVersion(root, arg ?? '');
        else if (command === 'check') {
            const found = problems(root, arg ?? '', { dryRun });
            for (const p of found) console.log(`${dryRun ? '::warning::' : '::error::'}${p}`);
            console.log(`release check ${arg ?? ''}: ${found.length} problem(s)`);
            if (found.length > 0 && !dryRun) process.exit(1);
        } else if (command === 'notes') process.stdout.write(notes(root, arg ?? '', { dryRun }));
        else {
            console.error('usage: release.mjs version <tag> | set-version <v> | check <v> [--dry-run] | notes <v> [--dry-run]');
            process.exit(2);
        }
    } catch (e) {
        console.error(`::error::${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
    }
}
