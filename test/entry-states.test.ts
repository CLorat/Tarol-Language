// states … X entry: a creation may also start in X (Tarol-Net [Entry], N-26), e.g. proposed by the system or raised by a person.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Quality
aggregate Deviation {
  reason: String
  states Proposed initial, Raised entry, Confirmed
  event WasProposed { reason: String  -> Proposed }
  event WasRaised { reason: String  -> Raised }
  event WasConfirmed { -> Confirmed }
}
command ProposeDeviation creates Deviation internal { reason: String  emits WasProposed { reason <- input.reason } }
command RaiseDeviation creates Deviation { reason: String  emits WasRaised { reason <- input.reason } }
command ConfirmDeviation on Deviation { transitions Proposed, Raised -> Confirmed  emits WasConfirmed { } }
role Qa { can execute RaiseDeviation, ConfirmDeviation  can read Deviation }
`;

async function generate(text = model) {
    const r = await loadTexts([{ path: 'quality.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Quality') };
}

describe('entry states', () => {
    it('marks a further state a creation may start in [Entry]', async () => {
        const { errors, out } = await generate();
        expect(errors).toEqual([]);
        const lifecycle = out!.files.get('Deviations/DeviationState.Lifecycle.cs')!;
        expect(lifecycle).toContain('[To(Confirmed)] Proposed,');
        expect(lifecycle).toContain('[Entry, To(Confirmed)] Raised,');
        expect(lifecycle).toContain('    Confirmed\n');
    });

    it('refuses a creation that starts in a state that is no entry', async () => {
        const { errors } = await generate(model.replace('Raised entry', 'Raised'));
        expect(errors).toEqual(expect.arrayContaining([expect.stringContaining('RaiseDeviation creates Deviation in Raised, which is no entry state: mark it (states …, Raised entry) or start in Proposed')]));
    });
});
