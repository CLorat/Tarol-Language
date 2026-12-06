// sum(list, x => duration): durations add up (ThermoSphere's stability budget: the time its quality events used). LINQ has
// no Sum over TimeSpan, so the generator adds ticks.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Budgets
record Use { start: DateTime  end: DateTime }
aggregate Budget {
  uses: List<Use>
  allowed: Duration
  derived used: Duration = sum(uses, u => u.end - u.start)
  derived exceeded: Bool = sum(uses, u => u.end - u.start) > allowed
  event Opened { uses: List<Use>  allowed: Duration }
}
command OpenBudget creates Budget { uses: List<Use>  allowed: Duration  emits Opened from input }
role Planner { can execute OpenBudget }
`;

async function load(replace?: [string, string]) {
    return loadTexts([{ path: 'budgets.tarol', text: replace ? model.replace(replace[0], replace[1]) : model }]);
}

describe('sum over durations', () => {
    it('adds durations as ticks', async () => {
        const r = await load();
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const files = [...generateNet(r.model).get('Budgets')!.files.values()].join('\n');
        expect(files).toContain('TimeSpan.FromTicks(Uses.Sum(u => (u.End - u.Start).Ticks))');
    });

    it('still refuses what is neither a number nor a duration', async () => {
        const r = await load(['derived used: Duration = sum(uses, u => u.end - u.start)', 'derived used: Duration = sum(uses, u => u.end)']);
        expect(r.diagnostics.map(d => d.message)).toContainEqual(expect.stringContaining('sum adds numbers or durations, not DateTime'));
    });
});
