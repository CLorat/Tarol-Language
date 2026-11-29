// The rentals example: what the generators write is what is committed, byte for byte, twice in a row.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadFolder } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const root = join(import.meta.dirname, '..', 'examples', 'rentals');

describe('examples/rentals', async () => {
    const loaded = await loadFolder(join(root, 'model'));

    it('has no diagnostics', () => {
        expect(loaded.diagnostics).toEqual([]);
    });

    it('generates the committed C# and tests', () => {
        const out = generateNet(loaded.model).get('Rentals')!;
        for (const [path, text] of out.files) expect(readFileSync(join(root, 'net', 'Rentals', path), 'utf8'), path).toBe(text);
        for (const [path, text] of out.tests) expect(readFileSync(join(root, 'net', 'Rentals.Tests', path), 'utf8'), path).toBe(text);
        expect(out.holes.map(h => h.signature)).toEqual(['RentalsRules.RidePrice(TimeSpan duration) -> decimal']);
    });

    it('generates the committed UI files', () => {
        for (const [path, text] of generateUi(loaded.model)) expect(readFileSync(join(root, 'ui', 'src', 'lib', 'tarol', path), 'utf8'), path).toBe(text);
    });

    it('is deterministic', async () => {
        const again = await loadFolder(join(root, 'model'));
        const a = generateNet(loaded.model).get('Rentals')!, b = generateNet(again.model).get('Rentals')!;
        expect([...b.files]).toEqual([...a.files]);
        expect([...generateUi(again.model)]).toEqual([...generateUi(loaded.model)]);
    });

    it('names only operations the generated client has', () => {
        // api.ts is tarol-codegen's output for the example host's OpenAPI document (README: regenerate it)
        const api = readFileSync(join(root, 'ui', 'src', 'lib', 'api.ts'), 'utf8');
        const block = api.slice(api.indexOf('export const requests = {'), api.indexOf('} as const', api.indexOf('export const requests = {')));
        const requests = new Set([...block.matchAll(/^ {2}(\w+):/gm)].map(m => m[1]));
        const manifest = JSON.parse(readFileSync(join(root, 'ui', 'src', 'lib', 'tarol', 'tarol-ui.json'), 'utf8'));
        const named = [...Object.keys(manifest.access), ...manifest.screens.flatMap((s: { reads: { request: string }[], actions: { request: string }[] }) =>
            [...s.reads, ...s.actions].map(x => x.request))];
        expect(named.filter(n => !requests.has(n))).toEqual([]);
    });
});
