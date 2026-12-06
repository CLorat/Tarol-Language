#!/usr/bin/env node
// Builds packages/tarol (@clorat/tarol, D-37): the CLI with the language and both generators bundled into one file without
// dependencies, the tarol-model skill, the import tool's source, the licence. The copied files are not committed (.gitignore):
// the sources stay where they are, this script lays them out the way the package ships them.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'packages', 'tarol');
const { version } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));

for (const d of ['dist', 'skills', 'tools']) rmSync(join(pkg, d), { recursive: true, force: true });
await build({
    entryPoints: [join(root, 'packages', 'cli', 'src', 'main.ts')],
    outfile: join(pkg, 'dist', 'tarol.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // deterministic: no timestamps, no absolute paths in the output
    legalComments: 'none',
    define: { TAROL_VERSION: JSON.stringify(version) },
    // a bundled CommonJS dependency calls require(): give the ES module one
    banner: { js: "import { createRequire as __tarolRequire } from 'node:module';\nconst require = __tarolRequire(import.meta.url);" },
    logLevel: 'warning',
});
cpSync(join(root, 'skills', 'tarol-model'), join(pkg, 'skills', 'tarol-model'), { recursive: true });
mkdirSync(join(pkg, 'tools', 'import'), { recursive: true });
for (const f of ['Importer.cs', 'Program.cs', 'Tarol.Import.csproj', 'global.json', 'nuget.config'])
    cpSync(join(root, 'tools', 'import', f), join(pkg, 'tools', 'import', f));
for (const f of ['LICENSE', 'NOTICE']) cpSync(join(root, f), join(pkg, f));
console.log(`packages/tarol: @clorat/tarol ${version}`);
