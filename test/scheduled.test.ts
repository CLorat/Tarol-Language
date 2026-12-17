// Tarol-Atlas upstream suggestion 71: a scheduled command's factory named `Tarol.Jobs.JobOccurrence`, which doesn't exist
// (CS0234, then TCHG009). Tarol-Net declares it in `Tarol.Changes`, which every generated project imports globally;
// `eng/verify-net.sh examples/rentals` builds the example's scheduled command (StartRentalSettings) against Tarol-Net.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Ledger
aggregate DayBook {
  closedAt: DateTime
  event Closed { closedAt: DateTime }
}
command CloseDay creates DayBook {
  schedule "*/15 * * * *" perTenant
  emits Closed { closedAt <- now }
}
role Clerk { can read DayBook }
`;

describe('a scheduled command', () => {
    it('takes the JobOccurrence of Tarol.Changes in its factory', async () => {
        const r = await loadTexts([{ path: 'ledger.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const files = generateNet(r.model).get('Ledger')!.files;
        const change = files.get('DayBooks/CloseDay.Change.cs')!;
        expect(change).toContain('[Scheduled("*/15 * * * *", PerTenant = true)]');
        expect(change).toContain('public static CloseDay From(JobOccurrence occurrence) => new();');
        expect(change).not.toContain('Tarol.Jobs');
        expect([...files.values()].join('\n')).toContain('global using Tarol.Changes;');
    });

    it('takes no inputs: tarol check refuses one, which the factory could not give a value', async () => {
        const r = await loadTexts([{ path: 'ledger.tarol', text: model.replace('perTenant\n', 'perTenant\n  day: Date\n') }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([
            "CloseDay is scheduled, so nothing gives its inputs a value (day): a job's change takes no inputs; read what it needs in its behaviour, or run an IJob in code",
        ]);
    });
});
