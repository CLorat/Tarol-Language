// if x != null then x else d: x is present in the then-branch, so an optional value becomes a value with a default
// (ThermoSphere's goods ranges, optional until a product profile version applies, compared by live monitoring).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Cold
aggregate Goods {
  limit: Decimal?
  checkedLimit: Decimal
  event Limited { limit: Decimal? }
  event Checked { checkedLimit: Decimal }
}
command LimitGoods creates Goods { limit: Decimal?  emits Limited from input }
command CheckGoods on Goods {
  fallback: Decimal?
  emits Checked { checkedLimit <- if limit != null then limit else if input.fallback != null then input.fallback else 0.0 }
}
role Clerk { can execute LimitGoods, CheckGoods }
`;

async function load(replace?: [string, string]) {
    return loadTexts([{ path: 'cold.tarol', text: replace ? model.replace(replace[0], replace[1]) : model }]);
}

describe('if narrows', () => {
    it('reads x as present in then after x != null, for state and inputs', async () => {
        const r = await load();
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const files = [...generateNet(r.model).get('Cold')!.files.values()].join('\n');
        expect(files).toContain('Limit.IsSome ? Limit.GetValueOrThrow() : (fallback is not null ? fallback.Value : 0.0m)');
    });

    it('does not narrow the else-branch', async () => {
        const r = await load(['if limit != null then limit else if', 'if limit != null then 1.0 else if limit != null then limit else if']);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const bad = await load(['then limit else if input.fallback', 'then 1.0 else if input.fallback']);
        expect(bad.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const wrong = await load(['if limit != null then limit else', 'if limit == null then limit else']);
        expect(wrong.diagnostics.map(d => d.message)).toEqual([expect.stringContaining('Decimal?')]);
    });
});
