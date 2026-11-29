// The complete models in the README and the skill are checked like any model: no diagnostics, and they generate.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const root = join(import.meta.dirname, '..');

describe.each(['README.md', 'skills/tarol-model/SKILL.md'])('%s', file => {
    const blocks = [...readFileSync(join(root, file), 'utf8').matchAll(/```tarol\n([\s\S]*?)```/g)].map(m => m[1]!).filter(b => b.startsWith('context '));
    it('has a complete model', () => expect(blocks.length).toBeGreaterThan(0));
    it.each(blocks.map((b, i) => [i, b]))('model %i checks and generates', async (_, text) => {
        const r = await loadTexts([{ path: 'doc.tarol', text: text as string }]);
        expect(r.diagnostics).toEqual([]);
        expect([...generateNet(r.model).values()][0]!.files.size).toBeGreaterThan(5);
        generateUi(r.model);
    });
});
