// A command that moves to one of several states (D-67): `transitions A -> B, C`, its events choose with `emits … when`. The
// lifecycle gets an edge to each target; the behaviour checks the from-state, since RequireTransitionTo names one target.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = (approve = `transitions Waiting -> Ordered, Finance
  emits Approved { }
  emits SentToFinance when amount > 10000 { }
  emits Ordered when amount <= 10000 { }`) => `context Buying
aggregate Request {
  amount: Decimal
  states Waiting initial, Finance, Ordered
  event Asked { amount: Decimal  -> Waiting }
  event Approved { }
  event SentToFinance { -> Finance }
  event Ordered { -> Ordered }
}
command AskRequest creates Request { amount: Decimal  emits Asked from input }
command ApproveRequest on Request {
  ${approve}
}
command ApproveAsFinance on Request { transitions Finance -> Ordered  emits Ordered }
role Buyer { can execute AskRequest, ApproveRequest, ApproveAsFinance  can read Request }
test LargeGoesToFinance {
  given AskRequest { amount <- 20000 } by bea -> r
  when ApproveRequest on r by mo
  then state Finance of r
}
test SmallIsOrdered {
  given AskRequest { amount <- 200 } by bea -> r
  when ApproveRequest on r by mo
  then state Ordered of r
}
`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'buying.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('several targets (D-67)', () => {
    it('draws an edge to each target and checks the from-state before the events choose', async () => {
        const { errors, model: m } = await load(model());
        expect(errors).toEqual([]);
        const files = [...generateNet(m).values()][0]!.files;
        expect(files.get('Requests/RequestState.Lifecycle.cs')).toContain('[To(Finance, Ordered)] Waiting,');
        const root = files.get('Requests/Request.Aggregate.cs')!;
        expect(root).toContain('if (State is not RequestState.Waiting) return Error.Conflict("RequestState.NotAllowed", $"{State} -> Ordered, Finance");');
        expect(root).toContain('if (Amount > 10000) Raise(new SentToFinance());');
        expect(root).toContain('if (Amount <= 10000) Raise(new Ordered());');
    });

    it('refuses a target no event moves to, an event that moves to no target, and a target twice', async () => {
        expect((await load(model(`transitions Waiting -> Ordered, Finance\n  emits Ordered { }`))).errors).toEqual([
            'ApproveRequest transitions to Finance, but none of its events moves there']);
        expect((await load(model(`transitions Waiting -> Ordered\n  emits Approved { }\n  emits SentToFinance when amount > 10000 { }\n  emits Ordered when amount <= 10000 { }`))).errors)
            .toContain('ApproveRequest: SentToFinance moves to Finance, which isn\'t a target of its transitions (-> Ordered); add it: transitions … -> Ordered, Finance');
        expect((await load(model(`transitions Waiting -> Ordered, Ordered\n  emits Ordered { }`))).errors).toContain(
            'ApproveRequest: transitions names a target twice');
    });
});
