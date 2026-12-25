// The release's SBOM (eng/sbom.mjs): what the bundle contains, at the lockfile's versions; a package it can't identify stops it.
import { describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { sbom } from '../eng/sbom.mjs';

const integrity = `sha512-${Buffer.from('a hash').toString('base64')}`;
const input = () => ({
    json: { name: '@clorat/tarol', version: '1.0.0', license: 'AGPL-3.0-only' }, sha512: 'ab', version: '1.0.0', timestamp: '2026-12-25T00:00:00Z',
    bundled: ['node_modules/a', 'node_modules/a/node_modules/b', 'node_modules/b'],
    lock: { packages: {
        'node_modules/a': { version: '1.1.0', integrity, license: 'MIT', dependencies: { b: '^2.0.0', types: '1' } },
        'node_modules/a/node_modules/b': { version: '2.0.0', integrity, license: 'MIT OR Apache-2.0' },
        'node_modules/b': { version: '3.0.0', integrity },
    } as Record<string, object> },
    csproj: '<PackageReference Include="Roslyn" Version="4.0.0" />',
});
type Bom = { components: { purl: string, hashes?: { content: string }[] }[], dependencies: { ref: string, dependsOn: string[] }[] };

describe('the SBOM', () => {
    it('lists the package, what is bundled and what tools/import restores', () => {
        const bom = sbom(input()) as Bom;
        expect(bom.components.map(c => c.purl)).toEqual(['pkg:npm/%40clorat/tarol@1.0.0', 'pkg:npm/a@1.1.0', 'pkg:npm/b@2.0.0', 'pkg:npm/b@3.0.0', 'pkg:nuget/Roslyn@4.0.0']);
        expect(bom.components[0]!.hashes![0]!.content).toBe('ab');
        expect(bom.components[1]!.hashes![0]!.content).toBe(Buffer.from('a hash').toString('hex'));
        expect(bom.dependencies.find(d => d.ref === 'pkg:npm/a@1.1.0')!.dependsOn).toEqual(['pkg:npm/b@2.0.0']); // the nested one
        expect(JSON.stringify(sbom(input()))).toBe(JSON.stringify(bom));
    });

    it('refuses a bundled package without a hash, an empty bundle and another version', () => {
        const noHash = input(); noHash.lock.packages['node_modules/b'] = { version: '3.0.0' };
        expect(() => sbom(noHash)).toThrow('node_modules/b has no sha512 integrity');
        expect(() => sbom({ ...input(), bundled: [] })).toThrow('names no package');
        expect(() => sbom({ ...input(), version: '1.0.1' })).toThrow('is 1.0.0, the release is 1.0.1');
    });
});
