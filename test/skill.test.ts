// The tarol-model skill is loaded into an agent's context: an index that stays small, reference files read one at a time, and
// together they name every keyword of the grammar, so a new construct can't ship without telling the agents about it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const skill = join(root, 'skills/tarol-model');
const index = readFileSync(join(skill, 'SKILL.md'), 'utf8');
const references = readdirSync(join(skill, 'reference')).filter(f => f.endsWith('.md')).sort();
const text = (f: string) => readFileSync(join(skill, 'reference', f), 'utf8');

describe('the tarol-model skill', () => {
    it('keeps the index small and each reference file small', () => {
        expect(Buffer.byteLength(index)).toBeLessThanOrEqual(6 * 1024);
        for (const f of references) expect([f, Buffer.byteLength(text(f)) <= 4 * 1024]).toEqual([f, true]);
    });

    it('links every reference file from the index, and every link resolves', () => {
        const linked = [...new Set([...index.matchAll(/\]\(reference\/([\w-]+\.md)\)/g)].map(m => m[1]!))].sort();
        expect(linked).toEqual(references);
    });

    it('says what to use when in the same words as the language reference (§18)', () => {
        const tables = (t: string) => t.split('\n').filter(l => l.startsWith('|'));
        const docs = readFileSync(join(root, 'docs/language.md'), 'utf8');
        const chapter = docs.slice(docs.indexOf('\n## 18. What to use when'));
        expect(tables(chapter).length).toBeGreaterThan(20);
        expect(tables(text('choosing.md'))).toEqual(tables(chapter));
    });

    it('names every keyword of the grammar', () => {
        const grammar = readFileSync(join(root, 'packages/language/src/language/tarol.langium'), 'utf8');
        const keywords = [...new Set([...grammar.matchAll(/'([A-Za-z]+)'/g)].map(m => m[1]!))].sort();
        const all = [index, ...references.map(text)].join('\n');
        const missing = keywords.filter(k => !new RegExp(`(?<![\\w-])${k}(?![\\w-])`).test(all));
        expect(missing).toEqual([]);
    });
});
