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
        expect(out.holes.map(h => h.signature)).toEqual(['RentalsRules.RidePrice(TimeSpan duration) -> decimal', 'DutyNamedV1ToIntroduced.Upcast(JsonObject payload)',
            'FactSheet.WriteFactSheet(IReadOnlyList<Entry> entries, DateTimeOffset now)',
            'RepairGuide.KnownTargets(string text, IReadOnlySet<TextTarget> targets, IAggregateReader reader, ChangeContext context, CancellationToken cancellationToken) -> ValueTask<IReadOnlySet<TextTarget>>']);
    });

    // eng/verify-net.sh runs `dotnet format` over the example; here without .NET, what it found (Tarol-Meridian)
    it('writes C# that dotnet format leaves as it is', () => {
        const out = generateNet(loaded.model).get('Rentals')!;
        for (const [path, text] of [...out.files, ...out.tests].filter(([p]) => p.endsWith('.cs'))) {
            expect(text.split('\n').filter(l => /^\s*(if \(|else\b|foreach \(|for \().*;$/.test(l)), path).toEqual([]);
            expect(text.split('\n').filter((l, i, all) => /^\s*\/\/\/ /.test(l) && /^\s*(if|return|var) /.test(all[i + 1] ?? '')), path).toEqual([]);
        }
        // some generated usings may be unused: which ones depends on the model, and on the code written by hand beside it
        expect(out.files.get('Rentals.Usings.cs')).toMatch(/^\/\/ .*\n#pragma warning disable IDE0005 /);
        expect(out.tests.get('Rentals.Model.Tests.cs')).toMatch(/\n#pragma warning disable IDE0005 .*\nusing /);
        // its own namespace encloses the tests'
        expect(out.tests.get('Rentals.Model.Tests.cs')).not.toContain('using Rentals;');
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
