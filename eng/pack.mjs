#!/usr/bin/env node
// Builds packages/tarol (@clorat/tarol, D-37): the CLI with the language and both generators bundled into one file without
// dependencies, the tarol-model skill, the import tool's source, the licence. The copied files are not committed (.gitignore):
// the sources stay where they are, this script lays them out the way the package ships them.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { notices } from './notices.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'packages', 'tarol');
const { version } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));

for (const d of ['dist', 'skills', 'tools']) rmSync(join(pkg, d), { recursive: true, force: true });
const { metafile } = await build({
    absWorkingDir: root,
    metafile: true,
    entryPoints: [join(root, 'packages', 'cli', 'src', 'main.ts')],
    outfile: join(pkg, 'dist', 'tarol.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // deterministic: no timestamps, no absolute paths in the output
    legalComments: 'none', // the licences are in THIRD-PARTY-NOTICES.txt
    define: { TAROL_VERSION: JSON.stringify(version) },
    // a bundled CommonJS dependency calls require(): give the ES module one
    banner: { js: "import { createRequire as __tarolRequire } from 'node:module';\nconst require = __tarolRequire(import.meta.url);" },
    logLevel: 'warning',
});
// what the bundle contains, for eng/sbom.mjs: the package's own package.json names no dependency
const bundled = new Set();
for (const [file, { bytesInOutput }] of Object.values(metafile.outputs).flatMap(o => Object.entries(o.inputs))) {
    const folder = /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0];
    if (folder && bytesInOutput > 0) bundled.add(folder);
}
mkdirSync(join(root, 'artifacts'), { recursive: true });
writeFileSync(join(root, 'artifacts', 'bundled.json'), JSON.stringify([...bundled].sort(), null, 2) + '\n');
writeFileSync(join(pkg, 'THIRD-PARTY-NOTICES.txt'), notices(root, [...bundled].sort()));
cpSync(join(root, 'skills', 'tarol-model'), join(pkg, 'skills', 'tarol-model'), { recursive: true });
mkdirSync(join(pkg, 'tools', 'import'), { recursive: true });
for (const f of ['Importer.cs', 'Program.cs', 'Tarol.Import.csproj', 'global.json', 'nuget.config'])
    cpSync(join(root, 'tools', 'import', f), join(pkg, 'tools', 'import', f));
for (const f of ['LICENSE', 'NOTICE']) cpSync(join(root, f), join(pkg, f));
console.log(`packages/tarol: @clorat/tarol ${version}`);
