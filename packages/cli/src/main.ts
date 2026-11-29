#!/usr/bin/env node
// tarol: check a model and generate Tarol-Net and Tarol-Svelte code from it.
//   tarol check <project>
//   tarol generate <project> [--check] [--force]
// <project> holds tarol.json: { "model": "model", "net": "net", "ui": "ui/src/lib/tarol", "projects": { "<Context>": "<folder>" } }
// (paths relative to it).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFolder, type Diagnostic } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';
import { writeGenerated } from './files.js';

/** `projects`: a context's project folder below `net` when it isn't the context's name (Tatalu: Anwesenheit → Tatalu.Anwesenheit). */
interface Config { model?: string, net?: string, ui?: string, projects?: Record<string, string> }

const print = (d: Diagnostic) => console.error(`${d.file}:${d.line}: ${d.severity}: ${d.message}`);

async function main(args: string[]): Promise<number> {
    const [command, project = '.', ...rest] = args;
    if (command !== 'check' && command !== 'generate') {
        console.error('usage: tarol check <project> | tarol generate <project> [--check] [--force]');
        return 2;
    }
    const configPath = join(project, 'tarol.json');
    const config: Config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
    const loaded = await loadFolder(join(project, config.model ?? 'model'));
    loaded.diagnostics.forEach(print);
    const errors = loaded.diagnostics.filter(d => d.severity === 'error').length;
    if (errors > 0) { console.error(`${errors} error(s)`); return 1; }
    if (command === 'check') { console.log(`${loaded.files.length} files, ${loaded.model.contexts.length} context(s), no errors`); return 0; }
    const check = rest.includes('--check'), force = rest.includes('--force');
    let problems = 0;
    if (config.net !== undefined) {
        for (const [context, out] of generateNet(loaded.model)) {
            const folder = config.projects?.[context] ?? context;
            const r = writeGenerated(join(project, config.net, folder), out.files, { check, force });
            report(`net/${context}`, r);
            problems += r.problems.length;
            if (out.tests.size > 0) {
                const t = writeGenerated(join(project, config.net, `${folder}.Tests`), out.tests, { check, force });
                report(`net/${context}.Tests`, t);
                problems += t.problems.length;
            }
            for (const h of out.holes) console.log(`  hole: ${h.signature}  (${h.why}; ${h.file})`);
        }
    }
    if (config.ui !== undefined) {
        const r = writeGenerated(join(project, config.ui), generateUi(loaded.model), { check, force });
        report('ui', r);
        problems += r.problems.length;
    }
    return problems > 0 ? 1 : 0;
}

function report(what: string, r: ReturnType<typeof writeGenerated>) {
    for (const p of r.problems) console.error(`${what}: ${p}`);
    console.log(`${what}: ${r.written.length} written, ${r.removed.length} removed, ${r.unchanged.length} unchanged${r.problems.length ? `, ${r.problems.length} problem(s)` : ''}`);
}

process.exitCode = await main(process.argv.slice(2));
