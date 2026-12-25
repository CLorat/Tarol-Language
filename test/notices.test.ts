// THIRD-PARTY-NOTICES.txt (eng/notices.mjs): every bundled package's licence text; one without a text stops the pack.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { notices } from '../eng/notices.mjs';

function modules(packages: Record<string, Record<string, string>>): string {
    const root = mkdtempSync(join(tmpdir(), 'tarol-notices-'));
    for (const [name, files] of Object.entries(packages)) {
        mkdirSync(join(root, name), { recursive: true });
        writeFileSync(join(root, name, 'package.json'), JSON.stringify({ name, version: '1.0.0', license: 'MIT' }));
        for (const [file, text] of Object.entries(files)) writeFileSync(join(root, name, file), text);
    }
    return root;
}

describe('the third-party notices', () => {
    it('gives each text once, with the packages it is for, and third-party notices', () => {
        const root = modules({ a: { 'LICENSE.txt': 'Copyright A\r\n' }, b: { 'License.md': 'Copyright A' }, c: { LICENSE: 'Copyright C', 'thirdpartynotices.txt': 'from D' } });
        const text = notices(root, ['a', 'b', 'c']) as string;
        expect(text.match(/Copyright A/g)).toHaveLength(1);
        expect(text).toContain('a 1.0.0 (MIT), LICENSE.txt\nb 1.0.0 (MIT), License.md\n');
        expect(text).toContain('Copyright C');
        expect(text).toContain('from D');
    });

    it('refuses a bundled package without a licence text', () => {
        expect(() => notices(modules({ a: { 'README.md': 'MIT' } }), ['a'])).toThrow('a@1.0.0 is bundled and has no licence file');
    });
});
