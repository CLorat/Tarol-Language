#!/usr/bin/env node
// The software bill of materials of a release: CycloneDX 1.6, JSON (docs/roll-forward.md).
//   node eng/sbom.mjs <the package's .tgz> <version>     print the SBOM to stdout (after npm run pack)
// @clorat/tarol has no dependencies: what it needs is bundled into dist/tarol.js. The SBOM lists the packages esbuild put into the
// bundle (artifacts/bundled.json, written by eng/pack.mjs) at the lockfile's versions and hashes, and the NuGet package that
// tools/import restores when `tarol import` runs. The same commit and tarball give the same bytes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registry, versionOf } from './release.mjs';

const npm = (name, version) => `pkg:npm/${name.replaceAll('@', '%40')}@${version}`;
const licences = l => l ? { licenses: [/^[\w.+-]+$/.test(l) ? { license: { id: l } } : { expression: l }] } : {};

/** `bundled`: folders in node_modules; `lock`: package-lock.json; `csproj`: the text of tools/import's project. */
export function sbom({ json, sha512, bundled, lock, csproj, version, timestamp }) {
    if (json.version !== version) throw new Error(`${json.name} is ${json.version}, the release is ${version}`);
    if (bundled.length === 0) throw new Error('artifacts/bundled.json names no package (npm run pack)');
    const own = npm(json.name, version), top = `pkg:github/clorat/tarol-language@v${version}`;
    const components = new Map(), edges = new Map();
    components.set(own, { type: 'application', 'bom-ref': own, name: json.name, version, hashes: [{ alg: 'SHA-512', content: sha512 }],
        ...licences(json.license), purl: own, externalReferences: [{ type: 'distribution', url: registry }] });
    edges.set(top, new Set([own]));
    edges.set(own, new Set());
    const refs = new Map();
    for (const folder of bundled) {
        const p = lock.packages[folder];
        if (!p?.integrity?.startsWith('sha512-')) throw new Error(`${folder} has no sha512 integrity in package-lock.json`);
        const name = folder.slice(folder.lastIndexOf('node_modules/') + 'node_modules/'.length), ref = npm(name, p.version);
        refs.set(folder, ref);
        components.set(ref, { type: 'library', 'bom-ref': ref, name, version: p.version,
            hashes: [{ alg: 'SHA-512', content: Buffer.from(p.integrity.slice('sha512-'.length), 'base64').toString('hex') }],
            ...licences(p.license), purl: ref });
        edges.set(ref, new Set());
        edges.get(own).add(ref); // all of them are inside the tarball
    }
    for (const [folder, ref] of refs) {
        for (const name of Object.keys(lock.packages[folder].dependencies ?? {})) {
            // node's resolution: the nearest node_modules on the way up
            for (let at = folder; ; at = at.slice(0, at.lastIndexOf('/node_modules/'))) {
                const found = refs.get(`${at}/node_modules/${name}`);
                if (found) { edges.get(ref).add(found); break; }
                if (!at.includes('/node_modules/')) {
                    const hoisted = refs.get(`node_modules/${name}`);
                    if (hoisted) edges.get(ref).add(hoisted);
                    break;
                }
            }
        }
    }
    for (const [, name, at] of csproj.matchAll(/<PackageReference Include="([^"]+)" Version="([^"]+)"/g)) {
        const ref = `pkg:nuget/${name}@${at}`;
        components.set(ref, { type: 'library', 'bom-ref': ref, name, version: at, scope: 'optional', purl: ref });
        edges.set(ref, new Set());
        edges.get(own).add(ref);
    }
    const byKey = ([a], [b]) => a < b ? -1 : 1;
    const body = {
        metadata: {
            timestamp,
            component: { type: 'framework', 'bom-ref': top, name: 'Tarol-Language', version, ...licences('AGPL-3.0-only'), purl: top,
                externalReferences: [{ type: 'vcs', url: 'https://github.com/CLorat/Tarol-Language' }] },
        },
        components: [...components].sort(byKey).map(([, c]) => c),
        dependencies: [...edges].sort(byKey).map(([ref, on]) => ({ ref, dependsOn: [...on].sort() })),
    };
    // a UUID (version 8, "custom") of the content: the same content, the same serial number
    const h = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const serial = `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
    return { $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json', bomFormat: 'CycloneDX', specVersion: '1.6',
        serialNumber: `urn:uuid:${serial}`, version: 1, ...body };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    try {
        const [tgz, wanted] = process.argv.slice(2);
        if (!tgz || !wanted) throw new Error('usage: sbom.mjs <the package\'s .tgz> <version>');
        const root = new URL('..', import.meta.url).pathname;
        const read = path => readFileSync(join(root, path), 'utf8');
        const bom = sbom({
            json: JSON.parse(execFileSync('tar', ['-xOzf', tgz, 'package/package.json'], { encoding: 'utf8' })),
            sha512: createHash('sha512').update(readFileSync(tgz)).digest('hex'),
            bundled: JSON.parse(read('artifacts/bundled.json')),
            lock: JSON.parse(read('package-lock.json')),
            csproj: read('tools/import/Tarol.Import.csproj'),
            version: versionOf(wanted),
            timestamp: new Date(Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8' })) * 1000).toISOString().replace('.000', ''),
        });
        process.stdout.write(`${JSON.stringify(bom, null, 2)}\n`);
    } catch (e) {
        console.error(`::error::sbom: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
    }
}
