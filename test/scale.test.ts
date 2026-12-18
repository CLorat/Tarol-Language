// A large model checks in seconds: names resolve from a scope built once per build, and the checks find a declaration
// from an index, instead of walking the whole model for each reference or declaration (Tarol-Atlas's suggestion 84,
// where a model of 28 files and 10 700 lines took minutes). The model here is made up, about Atlas's size; the slow
// path took minutes on it, the fast one well under the budget.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';

const files = 30;
const perFile = 12;

function model(): { path: string, text: string }[] {
    const out: { path: string, text: string }[] = [];
    const names: string[] = [];
    for (let f = 0; f < files; f++) {
        const lines = ['context Scale', `enum Kind${f}: A, B, C`];
        const mine: string[] = [];
        for (let i = 0; i < perFile; i++) {
            const name = `Thing${f}x${i}`;
            const refs = names.slice(-3);
            lines.push(`aggregate ${name} {`, '  title: String', `  kind: Kind${f}`, ...refs.map((r, j) => `  link${j}: ${r}?`),
                `  event Added { title: String  kind: Kind${f} }`, `  event Renamed { title: String }`, '}');
            lines.push(`command Add${name} creates ${name} {`, '  title: String', `  kind: Kind${f}`,
                '  emits Added { title <- input.title  kind <- input.kind }', '}');
            lines.push(`command Rename${name} on ${name} {`, `  thing: ${name}`, '  title: String',
                ...refs.map(r => `  ${r.toLowerCase()}: ${r}`), `  reads ${name} at input.thing`,
                ...refs.map(r => `  reads ${r} at input.${r.toLowerCase()}`), '  emits Renamed { title <- input.title }', '}');
            lines.push(`list ${name}List of ${name} {`, '  columns title sort default, kind', '  filter kind', '}');
            mine.push(name);
        }
        names.push(...mine);
        lines.push(`role Editor${f} { can execute ${mine.flatMap(n => [`Add${n}`, `Rename${n}`]).join(', ')}  can read ${mine.join(', ')} }`);
        out.push({ path: `scale${String(f).padStart(2, '0')}.tarol`, text: lines.join('\n') + '\n' });
    }
    return out;
}

describe('a large model', () => {
    it('is about the size of Tarol-Atlas\'s', () => {
        const lines = model().reduce((n, f) => n + f.text.split('\n').length, 0);
        expect(lines).toBeGreaterThan(8000);
    });

    it('checks in seconds', async () => {
        const texts = model();
        const start = performance.now();
        const r = await loadTexts(texts);
        const seconds = (performance.now() - start) / 1000;
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(r.model.contexts[0]?.aggregates.length).toBe(files * perFile);
        // the slow path took minutes on this model; the fast one takes a second or two, so a slow machine has room
        expect(seconds).toBeLessThan(15);
    }, 600_000);
});
