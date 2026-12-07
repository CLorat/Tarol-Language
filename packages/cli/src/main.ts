#!/usr/bin/env node
// tarol: check a model and generate Tarol-Net and Tarol-Svelte code from it.
//   tarol check <project>
//   tarol generate <project> [--check] [--force]
//   tarol --version
// <project> holds tarol.json: { "model": "model", "net": "net", "ui": "ui/src/lib/tarol", "skills": ".claude/skills",
// "projects": { "<Context>": "<folder>" }, "contracts": "<folder>" } (paths relative to it).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineOf, compareLock, contractsNamespace, loadFolder, lockFileOf, lockOf, type Diagnostic, type LockFile } from '@tarol/language';
import { generateContracts, generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';
import { writeGenerated } from './files.js';

/**
 * `projects`: a context's project folder below `net` when it isn't the context's name (Tatalu: Anwesenheit → Tatalu.Anwesenheit);
 * one project per context (D-46).
 * `contracts`: the Contracts project's folder below `net` (default: its namespace, <Root>.Contracts).
 * `skills`: where the `tarol-model` skill is written for the project's agents (default `.claude/skills`; `false`: not at all).
 */
interface Config { model?: string, net?: string, ui?: string, skills?: string | false, projects?: Record<string, string>, contracts?: string }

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

const print = (d: Diagnostic) => console.error(`${d.file}:${d.line}: ${d.severity}: ${d.message}`);

async function main(args: string[]): Promise<number> {
    const [command, project = '.', ...rest] = args;
    if (command === '--version' || command === 'version') { console.log(version); return 0; }
    if (command === 'import') return importTypes(project, rest);
    if (command !== 'check' && command !== 'generate' && command !== 'release') {
        console.error('usage: tarol check <project> | tarol generate <project> [--check] [--force] | tarol release <project> [--none] | tarol --version | tarol import <folder> [-p] <Type>… [-c <Context>] [-o <file>]');
        return 2;
    }
    const configPath = join(project, 'tarol.json');
    const config: Config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
    const mismatch = versionProblem(project, config);
    if (mismatch) { console.error(mismatch); return 1; }
    const loaded = await loadFolder(join(project, config.model ?? 'model'));
    loaded.diagnostics.forEach(print);
    const errors = loaded.diagnostics.filter(d => d.severity === 'error').length;
    if (errors > 0) { console.error(`${errors} error(s)`); return 1; }
    // L-8: what is stored is forever; the model is checked against the last release in tarol.lock.json before anything is
    // written (gap 54: a shape generated but never released was stored nowhere, so it may still change)
    const lockPath = join(project, 'tarol.lock.json');
    const lock = lockOf(loaded.model);
    const locked: LockFile | undefined = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : undefined;
    // release --none says no installation stores anything: there is nothing to keep compatible with
    const baseline = command === 'release' && rest.includes('--none') ? undefined : baselineOf(locked);
    const breaking = baseline ? compareLock(baseline, lock) : [];
    for (const b of breaking) console.error(`tarol.lock.json: ${b}`);
    if (breaking.length > 0) { console.error(`${breaking.length} change(s) to stored shapes`); return 1; }
    if (command === 'check') { console.log(`${loaded.files.length} files, ${loaded.model.contexts.length} context(s), no errors`); return 0; }
    if (command === 'release') {
        // the shapes an installation may store from now on; --none: nothing is released yet (no installation stores data)
        const none = rest.includes('--none');
        writeFileSync(lockPath, JSON.stringify(lockFileOf(lock, locked, none ? null : lock), null, 2) + '\n');
        console.log(none ? 'tarol.lock.json: nothing released; generated shapes may change until tarol release' : 'tarol.lock.json: released the model\'s shapes');
        return 0;
    }
    const check = rest.includes('--check'), force = rest.includes('--force');
    const lockText = JSON.stringify(lockFileOf(lock, locked), null, 2) + '\n';
    if (check && (!existsSync(lockPath) || readFileSync(lockPath, 'utf8') !== lockText)) { console.error('tarol.lock.json: stale (run tarol generate)'); return 1; }
    if (!check && (!existsSync(lockPath) || readFileSync(lockPath, 'utf8') !== lockText)) writeFileSync(lockPath, lockText);
    let problems = 0;
    if (config.net !== undefined) {
        // one project per context (D-46): contexts mapped to one folder would be one assembly again (D-41, replaced)
        const folders = new Map<string, string>();
        for (const c of loaded.model.contexts) {
            const folder = config.projects?.[c.name] ?? c.name;
            const other = folders.get(folder);
            if (other) { console.error(`tarol.json: ${other} and ${c.name} are both in ${folder}; each context is a project of its own (D-46), with a folder of its own`); return 1; }
            folders.set(folder, c.name);
        }
        for (const [context, out] of generateNet(loaded.model)) {
            const folder = config.projects?.[context] ?? context;
            const r = writeGenerated(join(project, config.net, folder), out.files, { check, force });
            report(`net/${folder}`, r);
            problems += r.problems.length;
            if (out.tests.size > 0) {
                const t = writeGenerated(join(project, config.net, `${folder}.Tests`), out.tests, { check, force });
                report(`net/${folder}.Tests`, t);
                problems += t.problems.length;
            }
            for (const h of out.holes) console.log(`  hole: ${h.signature}  (${h.why}; ${h.file})`);
        }
        // what the contexts say to each other, the one project they all reference
        const contracts = generateContracts(loaded.model);
        if (contracts) {
            const folder = config.contracts ?? contractsNamespace(loaded.model);
            const r = writeGenerated(join(project, config.net, folder), contracts.files, { check, force });
            report(`net/${folder}`, r);
            problems += r.problems.length;
        }
    }
    if (config.ui !== undefined) {
        const r = writeGenerated(join(project, config.ui), generateUi(loaded.model), { check, force });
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

process.exitCode = await main(process.argv.slice(2));
