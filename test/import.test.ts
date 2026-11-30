// tarol import's list of words a parameter can't be named is the grammar's keywords that are no names.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it("tools/import knows every keyword that can't be a name", () => {
    const root = join(import.meta.dirname, '..');
    const grammar = readFileSync(join(root, 'packages/language/src/language/tarol.langium'), 'utf8');
    const keywords = new Set([...grammar.matchAll(/'([A-Za-z]+)'/g)].map(m => m[1]!));
    const start = grammar.indexOf('Name returns string:');
    const names = new Set([...grammar.slice(start, grammar.indexOf(';', start)).matchAll(/'([A-Za-z]+)'/g)].map(m => m[1]!));
    const reserved = [...keywords].filter(k => !names.has(k)).sort();
    const importer = readFileSync(join(root, 'tools/import/Importer.cs'), 'utf8');
    const listed = [...importer.slice(importer.indexOf('Reserved = new'), importer.indexOf('};', importer.indexOf('Reserved = new'))).matchAll(/"([A-Za-z]+)"/g)].map(m => m[1]!).sort();
    expect(listed).toEqual(reserved);
});
