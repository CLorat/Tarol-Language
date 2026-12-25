// tarol upgrade (docs/roll-forward.md): which release a project moves to, what is written, and every refusal, against a server
// that answers as GitHub's releases API does.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { compareVersions, gitHubReleases, upgrade, type Component } from '../packages/cli/src/upgrade.js';

const net = 'Tarol-Net', svelte = 'Tarol-Svelte', language = 'Tarol-Language', lens = 'Tarol-Lens';
/** repository → version → the SBOM's components; null: a release without an SBOM */
let releases: Record<string, Record<string, Component[] | null>>;
let server: Server, api: string;

const nuget = (name: string, version: string): Component => ({ name, version, purl: `pkg:nuget/${name}@${version}` });
const npm = (name: string, version: string): Component => ({ name, version, purl: `pkg:npm/${name.replaceAll('@', '%40')}@${version}` });
const all = (v: string, npgsql = '11.0.0') => ({
    [net]: [nuget('Tarol', v), nuget('Tarol.Audit', v), nuget('Npgsql', npgsql)],
    [svelte]: [npm('@clorat/tarol-client', v), npm('@clorat/tarol-codegen', v), npm('oauth4webapi', '3.8.9')],
    [language]: [npm('@clorat/tarol', v), npm('langium', '4.4.2')],
});
function publish(v: string, boms: Record<string, Component[] | null> = all(v)) {
    for (const [r, bom] of Object.entries(boms)) (releases[r] ??= {})[v] = bom;
}

beforeAll(async () => {
    server = createServer((q, a) => {
        const list = /^\/repos\/CLorat\/([^/]+)\/releases\?/.exec(q.url!), asset = /^\/asset\/([^/]+)\/(.+)$/.exec(q.url!);
        if (list && releases[list[1]!]) {
            a.end(JSON.stringify(Object.entries(releases[list[1]!]!).map(([v, bom]) => ({
                tag_name: `v${v}`, draft: false,
                assets: bom ? [{ name: `${list[1]!.toLowerCase()}-${v}.cdx.json`, url: `${api}/asset/${list[1]}/${v}` }] : [],
            }))));
        } else if (asset && q.headers.accept === 'application/octet-stream') {
            a.end(JSON.stringify({ bomFormat: 'CycloneDX', components: releases[asset[1]!]![asset[2]!] }));
        } else { a.statusCode = 404; a.end('{}'); }
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { releases = {}; });

function project(at: string, more: Record<string, string> = {}): string {
    const dir = mkdtempSync(join(tmpdir(), 'tarol-upgrade-'));
    const files: Record<string, string> = {
        'Directory.Build.props': `<Project>\n  <PropertyGroup>\n    <TarolVersion>${at}</TarolVersion>\n  </PropertyGroup>\n</Project>\n`,
        'Directory.Packages.props': '<Project>\n  <PackageVersion Include="Tarol" Version="$(TarolVersion)" />\n  <PackageVersion Include="Npgsql" Version="11.0.0" />\n</Project>\n',
        'package.json': `{\n  "devDependencies": { "@clorat/tarol": "${at}" }\n}\n`,
        'ui/package.json': `{\n  "version": "${at}",\n  "dependencies": {\n    "@clorat/tarol-client": "^${at}",\n    "svelte": "5.59.2"\n  }\n}\n`,
        'node_modules/x/package.json': `{ "dependencies": { "@clorat/tarol": "${at}" } }`,
        ...more,
    };
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    return dir;
}
const read = (dir: string, file: string) => readFileSync(join(dir, file), 'utf8');
async function run(dir: string, options: { to?: string, out?: string } = {}) {
    const lines: string[] = [];
    const at = await upgrade(dir, gitHubReleases(api), { ...options, log: l => lines.push(l) });
    return { at, log: lines.join('\n') };
}

describe('tarol upgrade', () => {
    it('moves every place that names a Tarol version, and nothing else', async () => {
        publish('0.8.0-beta.4'); publish('0.8.0-beta.5');
        const dir = project('0.8.0-beta.4', { 'net/A.csproj': '<Project><PackageReference Include="Tarol.Audit" Version="0.8.0-beta.4" /></Project>' });
        const before = read(dir, 'Directory.Packages.props');
        expect((await run(dir)).at).toBe('0.8.0-beta.5');
        expect(read(dir, 'Directory.Build.props')).toBe('<Project>\n  <PropertyGroup>\n    <TarolVersion>0.8.0-beta.5</TarolVersion>\n  </PropertyGroup>\n</Project>\n');
        expect(read(dir, 'package.json')).toContain('"@clorat/tarol": "0.8.0-beta.5"');
        expect(read(dir, 'net/A.csproj')).toContain('Include="Tarol.Audit" Version="0.8.0-beta.5"');
        expect(read(dir, 'ui/package.json')).toBe('{\n  "version": "0.8.0-beta.4",\n  "dependencies": {\n    "@clorat/tarol-client": "^0.8.0-beta.5",\n    "svelte": "5.59.2"\n  }\n}\n');
        expect(read(dir, 'Directory.Packages.props')).toBe(before);
        expect(read(dir, 'node_modules/x/package.json')).toContain('0.8.0-beta.4');
    });

    it('says what changed in the third-party packages', async () => {
        publish('0.8.0-beta.4');
        publish('0.8.0-beta.5', { ...all('0.8.0-beta.5', '11.0.1'), [language]: [npm('@clorat/tarol', '0.8.0-beta.5'), npm('chevrotain', '13.2.0')] });
        const dir = project('0.8.0-beta.4'), out = join(dir, 'out');
        await run(dir, { out });
        expect(read(out, 'version')).toBe('0.8.0-beta.5\n');
        const text = read(out, 'summary.md');
        expect(text).toContain('| Tarol-Net | Npgsql (nuget) | 11.0.0 | 11.0.1 |');
        expect(text).toContain('| Tarol-Language | chevrotain (npm) | – | 13.2.0 |');
        expect(text).toContain('| Tarol-Language | langium (npm) | 4.4.2 | – |');
        expect(text).not.toContain('oauth4webapi');
        expect(text).toContain('https://github.com/CLorat/Tarol-Net/compare/v0.8.0-beta.4...v0.8.0-beta.5');
    });

    it('says when the version it leaves has no SBOM to compare with', async () => {
        publish('0.8.0-beta.4', { [net]: null, [svelte]: null, [language]: null }); publish('0.8.0-beta.5');
        const dir = project('0.8.0-beta.4');
        await run(dir, { out: join(dir, 'out') });
        expect(read(dir, 'out/summary.md')).toContain('Not compared: Tarol-Net, Tarol-Svelte, Tarol-Language 0.8.0-beta.4 has no SBOM.');
        expect(read(dir, 'out/summary.md')).not.toContain('No change');
    });

    it('waits for a version that is not released by all three, and takes the newest that is', async () => {
        for (const v of ['0.8.0-beta.9', '0.8.0-beta.10', '0.8.0-beta.11']) publish(v);
        releases[svelte]!['0.8.0-beta.11'] = null; // released, but without an SBOM
        const dir = project('0.8.0-beta.9'), r = await run(dir);
        expect(r.at).toBe('0.8.0-beta.10');
        expect(r.log).toContain('0.8.0-beta.11 is not complete yet: no release with an SBOM in Tarol-Svelte');
    });

    it('waits for Tarol Lens too when the project uses it, and moves it', async () => {
        const lensAt = (v: string) => [npm('@clorat/tarol-lens', v), nuget('Tarol.Lens', v), nuget('Tarol', v), { name: language, version: v }];
        for (const v of ['0.8.0-beta.9', '0.8.0-beta.10', '0.8.0-beta.11']) publish(v);
        for (const v of ['0.8.0-beta.9', '0.8.0-beta.10']) publish(v, { [lens]: lensAt(v) });
        const uses: Record<string, string>[] = [
            { 'package.json': '{ "devDependencies": { "@clorat/tarol": "0.8.0-beta.9", "@clorat/tarol-lens": "0.8.0-beta.9" } }' },
            { 'net/Host.csproj': '<Project><PackageReference Include="Tarol.Lens" Version="0.8.0-beta.9" /></Project>' },
        ];
        for (const more of uses) {
            const dir = project('0.8.0-beta.9', more), r = await run(dir, { out: join(dir, 'out') });
            expect(r.at).toBe('0.8.0-beta.10');
            expect(r.log).toContain('0.8.0-beta.11 is not complete yet: no release with an SBOM in Tarol-Lens');
            for (const file of Object.keys(more)) { expect(read(dir, file)).toMatch(/lens".*0\.8\.0-beta\.10"/i); expect(read(dir, file)).not.toContain('beta.9'); }
            expect(read(dir, 'out/summary.md')).toContain('| Tarol-Lens | [0.8.0-beta.10](https://github.com/CLorat/Tarol-Lens/releases/tag/v0.8.0-beta.10)');
            expect(read(dir, 'out/summary.md')).toContain('No change.');
        }
        // the others don't ask it
        const dir = project('0.8.0-beta.9'), r = await run(dir, { out: join(dir, 'out') });
        expect(r.at).toBe('0.8.0-beta.11');
        expect(read(dir, 'out/summary.md')).not.toContain('Tarol-Lens');
    });

    it('is up to date without a newer release, and writes nothing', async () => {
        publish('0.8.0-beta.4');
        const dir = project('0.8.0-beta.4'), r = await run(dir, { out: join(dir, 'out') });
        expect(r.log).toBe('Tarol 0.8.0-beta.4: up to date');
        expect(existsSync(join(dir, 'out'))).toBe(false);
    });

    it('moves a project on a release to a pre-release only when told to', async () => {
        publish('1.0.0'); publish('1.1.0-beta.1');
        expect((await run(project('1.0.0'))).at).toBe('1.0.0');
        expect((await run(project('1.0.0'), { to: '1.1.0-beta.1' })).at).toBe('1.1.0-beta.1');
        expect((await run(project('1.0.0-rc.1'))).at).toBe('1.1.0-beta.1');
    });

    it('brings a project with several versions to one', async () => {
        publish('0.8.0-beta.4');
        const dir = project('0.8.0-beta.4', { 'mock/package.json': '{ "dependencies": { "@clorat/tarol-client": "0.8.0-beta.3" } }' });
        const r = await run(dir);
        expect(r.log).toContain('several versions');
        expect(read(dir, 'mock/package.json')).toContain('"0.8.0-beta.4"');
    });

    it('refuses, and writes nothing', async () => {
        publish('0.8.0-beta.4'); publish('0.8.0-beta.5', { ...all('0.8.0-beta.5'), [net]: [nuget('Tarol', '0.8.0-beta.5')] });
        const dir = project('0.8.0-beta.4');
        await expect(run(dir, { to: '0.8.0-beta.3' })).rejects.toThrow('only rolls forward');
        await expect(run(dir, { to: '0.8.0-beta.6' })).rejects.toThrow('not a complete release: no release with an SBOM in Tarol-Net, Tarol-Svelte, Tarol-Language');
        await expect(run(dir, { to: 'next' })).rejects.toThrow('not a version: next');
        const gone = project('0.8.0-beta.4', { 'net/A.csproj': '<Project><PackageReference Include="Tarol.Audit" Version="$(TarolVersion)" /></Project>' });
        await expect(run(gone)).rejects.toThrow('Tarol 0.8.0-beta.5 has no Tarol.Audit (net/A.csproj)');
        for (const d of [dir, gone]) expect(read(d, 'Directory.Build.props')).toContain('0.8.0-beta.4');
        await expect(run(mkdtempSync(join(tmpdir(), 'tarol-empty-')))).rejects.toThrow('no TarolVersion');
        releases = {};
        await expect(run(dir)).rejects.toThrow('404');
    });

    it('orders versions as SemVer does', () => {
        const sorted = ['0.8.0-alpha', '0.8.0-alpha.1', '0.8.0-beta.2', '0.8.0-beta.10', '0.8.0-rc.1', '0.8.0', '0.10.0'];
        expect([...sorted].reverse().sort(compareVersions)).toEqual(sorted);
    });
});
