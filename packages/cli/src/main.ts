#!/usr/bin/env node
// tarol: check a model and generate Tarol-Net and Tarol-Svelte code from it.
//   tarol check <project>
//   tarol generate <project> [--check] [--force]
//   tarol upgrade <project> [--to <version>] [--out <folder>]
//   tarol --version
// <project> holds tarol.json: { "model": "model", "net": "net", "ui": "ui/src/lib/tarol", "skills": ".claude/skills",
// "projects": { "<Context>": "<folder>" } } (paths relative to it).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineOf, compareLock, compareUpcasts, loadFolder, lockFileOf, lockOf, type Diagnostic, type LockFile } from '@tarol/language';
import { hostSteps, shareProject, type NetOutput } from '@tarol/generator-net';
import { generate, trace } from './generate.js';
import { scopesGone, writeGenerated } from './files.js';
import { gitHubReleases, upgrade, UpgradeProblem } from './upgrade.js';

/**
 * `projects`: a context's project folder below `net` when it isn't the context's name (Tatalu: Anwesenheit → Tatalu.Anwesenheit).
 * `skills`: where the `tarol-model` skill is written for the project's agents (default `.claude/skills`; `false`: not at all).
 */
interface Config { model?: string, net?: string, ui?: string, skills?: string | false, projects?: Record<string, string> }

// The package (`@clorat/tarol`) bundles this file into dist/tarol.js and sets the version; run from the repository, the version
// is the root package.json's. Both lay the skill and the import tool out beside it: <root>/skills, <root>/tools/import.
declare const TAROL_VERSION: string | undefined;
const here = dirname(fileURLToPath(import.meta.url));
const root = [join(here, '..'), join(here, '..', '..', '..')].find(r => existsSync(join(r, 'skills', 'tarol-model', 'SKILL.md')))
    ?? join(here, '..');
const resource = (path: string) => join(root, path);
const version: string = typeof TAROL_VERSION === 'string' ? TAROL_VERSION
    : JSON.parse(readFileSync(resource('package.json'), 'utf8')).version;

/** The skill's files, as `generate` writes them (path → text). */
function skillFiles(): Map<string, string> {
    const root = resource(join('skills', 'tarol-model'));
    const files = new Map<string, string>();
    const walk = (dir: string, prefix: string) => {
        for (const name of readdirSync(dir).sort()) {
            const full = join(dir, name);
            if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
            else if (name.endsWith('.md')) files.set(`${prefix}${name}`, readFileSync(full, 'utf8'));
        }
    };
    walk(root, '');
    return files;
}

/**
 * Lockstep (D-37): this generator writes code for the Tarol-Net of its own version. The project's `TarolVersion` (in
 * <net>/Directory.Build.props or Directory.Packages.props) must be that version, or the generated code may not compile.
 */
function versionProblem(project: string, config: Config): string | undefined {
    if (config.net === undefined) return undefined;
    for (const file of ['Directory.Build.props', 'Directory.Packages.props']) {
        const path = join(project, config.net, file);
        if (!existsSync(path)) continue;
        const found = /<TarolVersion>([^<]+)<\/TarolVersion>/.exec(readFileSync(path, 'utf8'))?.[1]?.trim();
        if (found === undefined) continue;
        if (found !== version) return `${join(config.net, file)}: TarolVersion is ${found}, but tarol ${version} generates code for Tarol-Net ${version}; use the same version of both (install @clorat/tarol@${found}, or set TarolVersion to ${version})`;
        return undefined;
    }
    return undefined;
}

// a diagnostic without a place (what a generator can't write and no declaration names) has no file
const print = (d: Diagnostic) => console.error(`${d.file ? `${d.file}:${d.line}: ` : ''}${d.severity}: ${d.message}`);
/** TAROL_TRACE=1: the stack of what stopped tarol, for a report; without it one line says what. */
const traced = (e: unknown) => { if (process.env['TAROL_TRACE']) console.error(trace(e)); };

/** What the project itself has wrong (a file that isn't JSON, a folder that isn't there): said in one line, as the project's. */
class ProjectProblem extends Error {}
/** A JSON file of the project; one that doesn't parse is the project's problem, not a mistake in tarol. */
function readJson<T>(path: string, name: string): T {
    try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch (e) { throw new ProjectProblem(`${name}: not valid JSON (${e instanceof Error ? e.message : String(e)})`); }
}

async function main(args: string[]): Promise<number> {
    const [command, project = '.', ...rest] = args;
    if (command === '--version' || command === 'version') { console.log(version); return 0; }
    if (command === 'import') return importTypes(project, rest);
    if (command === 'upgrade') return upgradeProject(project, rest);
    if (command !== 'check' && command !== 'generate' && command !== 'release') {
        console.error('usage: tarol check <project> | tarol generate <project> [--check] [--force] | tarol release <project> [--none] | tarol upgrade <project> [--to <version>] [--out <folder>] | tarol --version | tarol import <folder> [-p] <Type>… [-c <Context>] [-o <file>]');
        return 2;
    }
    const configPath = join(project, 'tarol.json');
    const config: Config = existsSync(configPath) ? readJson(configPath, 'tarol.json') : {};
    const mismatch = versionProblem(project, config);
    if (mismatch) { console.error(mismatch); return 1; }
    const modelPath = join(project, config.model ?? 'model');
    if (!existsSync(modelPath) || !statSync(modelPath).isDirectory()) throw new ProjectProblem(`${modelPath}: no folder with the model (tarol.json's "model", or model)`);
    const loaded = await loadFolder(modelPath);
    loaded.diagnostics.forEach(print);
    const errors = loaded.diagnostics.filter(d => d.severity === 'error').length;
    if (errors > 0) { console.error(`${errors} error(s)`); return 1; }
    // L-8: what is stored is forever; the model is checked against the last release in tarol.lock.json before anything is
    // written (gap 54: a shape generated but never released was stored nowhere, so it may still change)
    const lockPath = join(project, 'tarol.lock.json');
    const locked: LockFile | undefined = existsSync(lockPath) ? readJson(lockPath, 'tarol.lock.json') : undefined;
    // D-78: the search index versions count on from the lock file, so a changed searchable set is the next version
    const lock = lockOf(loaded.model, locked);
    // release --none says no installation stores anything: there is nothing to keep compatible with
    const baseline = command === 'release' && rest.includes('--none') ? undefined : baselineOf(locked);
    const breaking = baseline ? [...compareLock(baseline, lock), ...compareUpcasts(baseline, loaded.model)] : [];
    for (const b of breaking) console.error(`tarol.lock.json: ${b}`);
    if (breaking.length > 0) { console.error(`${breaking.length} change(s) to stored shapes`); return 1; }
    if (command === 'release') {
        // the shapes an installation may store from now on; --none: nothing is released yet (no installation stores data)
        const none = rest.includes('--none');
        writeFileSync(lockPath, JSON.stringify(lockFileOf(lock, locked, none ? null : lock), null, 2) + '\n');
        console.log(none ? 'tarol.lock.json: nothing released; generated shapes may change until tarol release' : 'tarol.lock.json: released the model\'s shapes');
        return 0;
    }
    // what a generator can't write is an error of the model like any other: check says it, and generate writes nothing of it
    const generated = generate(loaded.model, { net: config.net !== undefined, ui: config.ui !== undefined }, traced,
        Object.fromEntries(Object.entries(lock.search ?? {}).map(([context, s]) => [context, s.version])));
    generated.diagnostics.forEach(print);
    if (generated.diagnostics.length > 0) { console.error(`${generated.diagnostics.length} error(s)`); return 1; }
    if (command === 'check') { console.log(`${loaded.files.length} files, ${loaded.model.contexts.length} context(s), no errors`); return 0; }
    const check = rest.includes('--check'), force = rest.includes('--force');
    const lockText = JSON.stringify(lockFileOf(lock, locked), null, 2) + '\n';
    if (check && (!existsSync(lockPath) || readFileSync(lockPath, 'utf8') !== lockText)) { console.error('tarol.lock.json: stale (run tarol generate)'); return 1; }
    if (!check && (!existsSync(lockPath) || readFileSync(lockPath, 'utf8') !== lockText)) writeFileSync(lockPath, lockText);
    let problems = 0;
    if (generated.net) {
        // contexts mapped to the same folder share one project (L-7): one module, each context below a folder of its name
        const byFolder = new Map<string, [string, NetOutput][]>();
        for (const [context, out] of generated.net) {
            const folder = config.projects?.[context] ?? context;
            byFolder.set(folder, [...(byFolder.get(folder) ?? []), [context, out]]);
        }
        for (const [folder, group] of byFolder) {
            const context = group.length === 1 ? group[0]![0] : folder.split('/').at(-1)!;
            const out = group.length === 1 ? group[0]![1] : shareProject(context, group, group.map(([c]) => loaded.model.contexts.find(x => x.name === c)!.namespace));
            const pictures = group.map(([name]) => `${group.length === 1 ? '' : `${name}/`}${name}.Files.cs`).map(path => {
                const file = join(project, config.net!, folder, path);
                return { path, before: existsSync(file) ? readFileSync(file, 'utf8') : undefined };
            });
            const r = writeGenerated(join(project, config.net!, folder), out.files, { check, force });
            report(`net/${context}`, r);
            if (!check) for (const { path, before } of pictures) for (const step of scopesGone(path, before, out.files.get(path))) console.log(`  host: ${step}`);
            problems += r.problems.length;
            if (out.tests.size > 0) {
                const t = writeGenerated(join(project, config.net!, `${folder}.Tests`), out.tests, { check, force });
                report(`net/${context}.Tests`, t);
                problems += t.problems.length;
            }
            for (const h of out.holes) console.log(`  hole: ${h.signature}  (${h.why}; ${h.file})`);
            for (const [name] of group) for (const step of hostSteps(loaded.model.contexts.find(c => c.name === name)!)) console.log(`  host: ${step}`);
        }
    }
    if (config.ui !== undefined && generated.ui) {
        const r = writeGenerated(join(project, config.ui), generated.ui, { check, force });
        report('ui', r);
        problems += r.problems.length;
    }
    if (config.skills !== false) {
        const r = writeGenerated(join(project, config.skills ?? join('.claude', 'skills'), 'tarol-model'), skillFiles(), { check, force });
        report('skill', r);
        problems += r.problems.length;
    }
    return problems > 0 ? 1 : 0;
}

/** tarol upgrade: the project's Tarol versions, moved to the newest complete release (docs/roll-forward.md). */
async function upgradeProject(project: string, rest: string[]): Promise<number> {
    const options: { to?: string, out?: string } = {};
    for (let i = 0; i < rest.length; i += 2) {
        const value = rest[i + 1];
        if ((rest[i] !== '--to' && rest[i] !== '--out') || !value) { console.error('usage: tarol upgrade <project> [--to <version>] [--out <folder>]'); return 2; }
        options[rest[i] === '--to' ? 'to' : 'out'] = value;
    }
    if (!existsSync(project) || !statSync(project).isDirectory()) throw new ProjectProblem(`${project}: no such folder`);
    try {
        await upgrade(project, gitHubReleases(process.env['TAROL_GITHUB_API'] ?? 'https://api.github.com', process.env['GITHUB_TOKEN']), options);
        return 0;
    } catch (e) {
        if (e instanceof UpgradeProblem) throw new ProjectProblem(e.message);
        throw e;
    }
}

/** tarol import: extern declarations from C# (tools/import, a Roslyn reader of source; .NET SDK 11). */
function importTypes(folder: string, rest: string[]): number {
    const o = rest.indexOf('-o'), c = rest.indexOf('-c');
    const out = o >= 0 ? rest[o + 1] : undefined;
    const context = c >= 0 ? rest[c + 1] : undefined;
    const types = rest.filter((_, i) => ![o, o + 1, c, c + 1].includes(i) || (i === o + 1 && o < 0) || (i === c + 1 && c < 0));
    const tool = resource(join('tools', 'import'));
    const r = spawnSync('dotnet', ['run', '--project', tool, '--', folder, ...types], { encoding: 'utf8' });
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.status !== 0) return r.status ?? 1;
    const text = (context ? `context ${context}\n\n` : '') + r.stdout;
    if (out) writeFileSync(out, text); else process.stdout.write(text);
    return 0;
}

function report(what: string, r: ReturnType<typeof writeGenerated>) {
    for (const p of r.problems) console.error(`${what}: ${p}`);
    console.log(`${what}: ${r.written.length} written, ${r.removed.length} removed, ${r.unchanged.length} unchanged${r.problems.length ? `, ${r.problems.length} problem(s)` : ''}`);
}

// nothing ends in a stack trace: what stops tarol is one line and a non-zero exit. What the project has wrong is said as that;
// anything else is a mistake in tarol, whatever kind of error it is
try { process.exitCode = await main(process.argv.slice(2)); } catch (e) {
    if (e instanceof ProjectProblem) console.error(`error: ${e.message}`);
    else { traced(e); console.error(`error: tarol stopped on this (a mistake in tarol; please report it, TAROL_TRACE=1 adds the stack): ${e instanceof Error ? e.message : String(e)}`); }
    process.exitCode = 1;
}
