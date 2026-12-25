// @clorat/tarol (D-37) as an app gets it: the bundled CLI without dependencies, the skill it writes into the project, and the
// lockstep check against the project's TarolVersion.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const pkg = join(root, 'packages', 'tarol');
const cli = join(pkg, 'dist', 'tarol.js');
const json = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
const tarol = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

const model = readFileSync(join(root, 'skills', 'tarol-model', 'reference', 'tests.md'), 'utf8').match(/```tarol\n([\s\S]*?)```/)![1]!;

function project(props?: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'tarol-app-'));
    mkdirSync(join(dir, 'model'));
    writeFileSync(join(dir, 'model', 'rentals.tarol'), model);
    writeFileSync(join(dir, 'tarol.json'), JSON.stringify({ model: 'model', net: 'net', ui: 'ui' }));
    if (props) { mkdirSync(join(dir, 'net')); writeFileSync(join(dir, 'net', 'Directory.Build.props'), props); }
    return dir;
}
const props = (v: string) => `<Project><PropertyGroup><TarolVersion>${v}</TarolVersion></PropertyGroup></Project>`;

beforeAll(() => { execFileSync(process.execPath, [join(root, 'eng', 'pack.mjs')]); }, 60_000);

describe('@clorat/tarol', () => {
    it('is one file without dependencies, licensed and published like Tarol-Net and Tarol-Svelte, in lockstep', () => {
        expect(json.dependencies).toBeUndefined();
        expect(json.scripts).toBeUndefined();
        expect(json.license).toBe('AGPL-3.0-only');
        expect(json.publishConfig.registry).toBe('https://npm.pkg.github.com');
        expect(json.version).toBe(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version);
        expect(tarol(root, '--version').stdout.trim()).toBe(json.version);
    });

    it('ships the CLI, the whole skill, the import tool and the licence', () => {
        const packed = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: pkg, encoding: 'utf8' }))[0];
        const files: string[] = packed.files.map((f: { path: string }) => f.path);
        expect(files).toEqual(expect.arrayContaining(['dist/tarol.js', 'skills/tarol-model/SKILL.md', 'skills/tarol-model/reference/cannot-say.md',
            'tools/import/Importer.cs', 'tools/import/Tarol.Import.csproj', 'LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.txt', 'README.md']));
        expect(files.filter(f => f.startsWith('skills/'))).toHaveLength(1 + 17);
    });

    it('ships the licence of every package bundled into the CLI', () => {
        const text = readFileSync(join(pkg, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
        const bundled = JSON.parse(readFileSync(join(root, 'artifacts', 'bundled.json'), 'utf8')) as string[];
        expect(bundled).toContain('node_modules/langium');
        for (const folder of bundled) {
            const { name, version } = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'));
            expect(text).toContain(`\n${name} ${version} (`);
        }
    });

    it('writes the skill into the project as a generated folder, and refuses a hand edit', () => {
        const dir = project(props(json.version));
        expect(tarol(dir, 'generate', '.').status).toBe(0);
        const written = join(dir, '.claude', 'skills', 'tarol-model');
        expect(readFileSync(join(written, 'SKILL.md'), 'utf8')).toBe(readFileSync(join(root, 'skills', 'tarol-model', 'SKILL.md'), 'utf8'));
        expect(readFileSync(join(written, 'reference', 'commands.md'), 'utf8')).toContain('emits E from input');
        expect(tarol(dir, 'generate', '.', '--check').status).toBe(0);
        writeFileSync(join(written, 'SKILL.md'), 'mine');
        const r = tarol(dir, 'generate', '.');
        expect(r.status).toBe(1);
        expect(r.stderr).toContain('skill: SKILL.md: edited by hand');
    });

    it('writes the skill where tarol.json says, or not at all', () => {
        const dir = project();
        writeFileSync(join(dir, 'tarol.json'), JSON.stringify({ model: 'model', skills: 'agents' }));
        expect(tarol(dir, 'generate', '.').status).toBe(0);
        expect(readFileSync(join(dir, 'agents', 'tarol-model', 'SKILL.md'), 'utf8')).toContain('name: tarol-model');
        const off = project();
        writeFileSync(join(off, 'tarol.json'), JSON.stringify({ model: 'model', skills: false }));
        expect(tarol(off, 'generate', '.').stdout).not.toContain('skill:');
    });

    it('refuses a project whose TarolVersion is another version', () => {
        const dir = project(props('0.1.0-preview.9'));
        for (const command of ['check', 'generate']) {
            const r = tarol(dir, command, '.');
            expect(r.status).toBe(1);
            expect(r.stderr).toContain(`net/Directory.Build.props: TarolVersion is 0.1.0-preview.9, but tarol ${json.version} generates code for Tarol-Net ${json.version}`);
        }
    });

    it('runs from any folder: its resources are found beside the bundle', () => {
        const copy = mkdtempSync(join(tmpdir(), 'tarol-pkg-'));
        cpSync(pkg, copy, { recursive: true });
        const dir = project(props(json.version));
        const r = spawnSync(process.execPath, [join(copy, 'dist', 'tarol.js'), 'generate', '.'], { cwd: dir, encoding: 'utf8' });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain('skill: 18 written');
    });

    it('can be released only as the version everything carries, with its CHANGELOG section', () => {
        const release = (...args: string[]) => spawnSync(process.execPath, [join(root, 'eng', 'release.mjs'), ...args], { encoding: 'utf8' });
        expect(release('check', json.version, '--dry-run').stdout).toContain('0 problem(s)');
        const other = release('check', '9.9.9-preview.1');
        expect(other.status).toBe(1);
        expect(other.stdout).toContain('@clorat/tarol: version ' + json.version + ', the release is 9.9.9-preview.1');
        expect(other.stdout).toContain('examples/rentals/net/Directory.Build.props: TarolVersion ' + json.version);
        expect(other.stdout).toContain('CHANGELOG.md has no "## [9.9.9]" section');
    });
});
