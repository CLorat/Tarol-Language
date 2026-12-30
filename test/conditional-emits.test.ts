// emits E when c: an event raised only when its condition holds, read after the events before it (Raise applies at once).
// ThermoSphere's evaluation, exceeded budget and flagging were three reactions chained with skip when.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const base = `context Budgets
aggregate Budget {
  limit: Int
  used: Int
  proposed: Bool
  derived exceeded: Bool = used > limit
  states Open initial
  event Opened { limit: Int  -> Open }
  event Spent { used: Int }
  event Overrun { used: Int  apply proposed <- true }
}
command OpenBudget creates Budget internal { limit: Int  emits Opened from input }
`;

async function load(extra: string) {
    const r = await loadTexts([{ path: 'b.tarol', text: base + extra }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('conditional emits', () => {
    it('raises the event only when its condition holds after the events before it', async () => {
        const r = await load(`command Use on Budget internal {
  used: Int
  emits Spent from input
  emits Overrun when exceeded and not proposed { used <- used }
}`);
        expect(r.errors).toEqual([]);
        const files = [...generateNet(r.model).get('Budgets')!.files.values()].join('\n');
        expect(files).toContain(`        Raise(new Spent(used));
        if (Exceeded && !Proposed)
            Raise(new Overrun(Used));
        return Result.Success();`);
    });

    it('raises the other branch with else emits, so a command whose events all depend on a condition always says something (D-71)', async () => {
        const r = await load(`command Use on Budget internal {
  used: Int
  emits Overrun when input.used > limit { used <- input.used }
  else emits Spent from input
}
command UseTwice on Budget internal {
  used: Int
  emits Spent from input
  emits Overrun when exceeded { used <- used }
  else emits Spent { used <- 0 }
  emits Overrun when proposed { used <- used }
}`);
        expect(r.errors).toEqual([]);
        const root = generateNet(r.model).get('Budgets')!.files.get('Budgets/Budget.Aggregate.cs')!;
        expect(root).toContain(`        if (used > Limit)
            Raise(new Overrun(used));
        else
            Raise(new Spent(used));
        return Result.Success();`);
        expect(root).toContain('else\n            Raise(new Spent(0));');
    });

    it.each([
        ['without a condition before it', 'emits Spent from input\n  else emits Overrun { used <- used }', 'else emits Overrun needs an emits … when right before it'],
        ['after another else', 'emits Spent when exceeded { used <- 1 }\n  else emits Spent from input\n  else emits Overrun { used <- used }', 'else emits Overrun needs an emits … when right before it'],
        ['with a condition of its own', 'emits Spent when exceeded { used <- 1 }\n  else emits Overrun when proposed { used <- used }', 'else emits Overrun has a condition']
    ])('refuses else emits %s', async (_, emits, message) => {
        const r = await load(`command Use on Budget internal {\n  used: Int\n  ${emits}\n}`);
        expect(r.errors).toEqual(expect.arrayContaining([expect.stringContaining(message)]));
    });

    it.each([
        ['a condition', 'emits Spent from input\n  emits Overrun when used { used <- used }', 'when needs a condition, not Int'],
        ['a known name', 'emits Spent from input\n  emits Overrun when spent > 1 { used <- used }', 'unknown name spent'],
        ['an event without condition', 'emits Overrun when exceeded { used <- used }', 'every emits has a condition']
    ])('refuses emits … when without %s', async (_, emits, message) => {
        const r = await load(`command Use on Budget internal {
  used: Int
  ${emits}
}`);
        expect(r.errors.join('\n')).toContain(message);
    });

    it('refuses a condition on the creating event', async () => {
        const r = await load(`command Open2 creates Budget internal { limit: Int  emits Opened when input.limit > 0 from input }`);
        expect(r.errors.join('\n')).toContain('a creating command always emits its first event');
    });
});
