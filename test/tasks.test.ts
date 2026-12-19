// Tasks (D-65): work a person does while a case is in a state. A task expands into the model text a person would write: a
// task aggregate keyed by its case, the reactions that open, escalate and cancel it, the outcome commands and the case's
// follow-ups, and the caller's list. Every refusal here is triggered by a model that breaks it.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const task = `task ManagerReview of PurchaseRequest in ManagerApproval {
  assignee <- manager
  deputy <- deputy after 3 d
  outcome Approved by ApproveRequest emits ReviewApproved
  outcome SentBack { reason: Reason } by SendBackRequest emits ReviewSentBack
}`;

const model = (t = task, extra = '') => `context Purchasing
value Reason: Text (length 1..2000)
aggregate PurchaseRequest {
  requester: User
  manager: User
  deputy: User
  backup: User?
  states Draft initial, ManagerApproval, Ordered, Withdrawn
  frozen in Ordered, Withdrawn raises Closed
  event Created { requester: User  manager: User  deputy: User  -> Draft }
  event Submitted { -> ManagerApproval }
  event Withdrawn { -> Withdrawn }
  event ReviewApproved { -> Ordered }
  event ReviewSentBack { reason: Reason  -> Draft }
  error Closed conflict en "Closed."
}
command CreateRequest creates PurchaseRequest { manager: User  deputy: User  emits Created from input { requester <- currentUser } }
command SubmitRequest on PurchaseRequest { transitions Draft -> ManagerApproval  emits Submitted }
command WithdrawRequest on PurchaseRequest { transitions Draft, ManagerApproval -> Withdrawn  emits Withdrawn }
${t}
role Employee {
  can execute CreateRequest
  can execute SubmitRequest, WithdrawRequest where requester == currentUser
  can work ManagerReview
  can read PurchaseRequest where requester == currentUser
}
${extra}`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'purchasing.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => `${d.line}: ${d.message}`), diagnostics: r.diagnostics, model: r.model, files: r.files };
}
const errorsOf = async (from: string, to: string, base = model()) => {
    expect(base).toContain(from);
    return (await load(base.replace(from, to))).errors.map(e => e.replace(/^\d+: /, ''));
};

describe('a task', () => {
    it('expands into the task aggregate, its commands, the case\'s follow-ups and the caller\'s list', async () => {
        const { errors, model: m, files } = await load(model());
        expect(errors).toEqual([]);
        expect(files).toEqual(['purchasing.tarol']);
        const c = m.contexts[0]!;
        const review = c.aggregates.find(a => a.name === 'ManagerReview')!;
        expect(review.key).toEqual(['purchaseRequest']);
        expect(review.states.map(s => s.name)).toEqual(['Waiting', 'Open', 'Approved', 'SentBack', 'Cancelled']);
        expect(review.events.map(e => e.name)).toEqual(['Started', 'Opened', 'Escalated', 'Approved', 'SentBack', 'Cancelled']);
        expect(c.commands.map(x => x.name).filter(n => !['CreateRequest', 'SubmitRequest', 'WithdrawRequest'].includes(n))).toEqual([
            'OpenManagerReview', 'EscalateManagerReview', 'ApproveRequest', 'SendBackRequest', 'OnManagerReviewApproved',
            'OnManagerReviewSentBack', 'CancelManagerReview']);
        expect(c.lists.map(l => l.name)).toEqual(['MyManagerReviews']);
        const files2 = [...generateNet(m).get('Purchasing')!.files.entries()];
        const change = (n: string) => files2.find(([p]) => p.endsWith(`/${n}.Change.cs`))![1];
        expect(change('OpenManagerReview')).toContain('[OnEvent<PurchaseRequest.Submitted>]');
        expect(change('EscalateManagerReview')).toContain('[OnEvent<ManagerReview.Opened>(DueAt = nameof(global::Purchasing.ManagerReview.Opened.DueAt))]');
        expect(change('CancelManagerReview')).toContain('[OnEvent<PurchaseRequest.Withdrawn>]');
        expect(change('OnManagerReviewSentBack')).toContain('[OnEvent<ManagerReview.SentBack>]');
    });

    it('grants the outcomes and the task to its assignee: can work', async () => {
        const { model: m } = await load(model());
        const grants = m.contexts[0]!.roles[0]!.grants.filter(g => g.error?.name === 'NotYourManagerReview' || g.targets.some(t => t.name === 'ManagerReview'));
        expect(grants.map(g => `${g.action} ${g.targets.map(t => t.name).join(', ')}`)).toEqual(['execute ApproveRequest, SendBackRequest', 'read ManagerReview']);
        // the outcomes are then granted to no one, which the checks of the expansion say too
        expect(await errorsOf('can work ManagerReview', 'can work PurchaseRequest')).toContain(
            'can work PurchaseRequest: PurchaseRequest is no task (can work names a task, can execute its commands)');
        expect(await errorsOf('can work ManagerReview', 'can work ManagerReview where requester == currentUser')).toEqual([
            "can work takes no where: the task's assignee is the condition"]);
    });

    it('has no Cancelled state when no event leaves the step (Tarol-Net refuses a state nothing reaches)', async () => {
        const { errors, model: m } = await load(model().replace('command WithdrawRequest on PurchaseRequest { transitions Draft, ManagerApproval -> Withdrawn  emits Withdrawn }',
            'command WithdrawRequest on PurchaseRequest { transitions Draft -> Withdrawn  emits Withdrawn }'));
        expect(errors).toEqual([]);
        expect(m.contexts[0]!.aggregates.find(a => a.name === 'ManagerReview')!.states.map(s => s.name)).toEqual(['Waiting', 'Open', 'Approved', 'SentBack']);
        expect(m.contexts[0]!.commands.some(x => x.name.startsWith('Cancel'))).toBe(false);
    });

    it('has no escalation without a deputy', async () => {
        const { errors, model: m } = await load(model(task.replace('  deputy <- deputy after 3 d\n', '')));
        expect(errors).toEqual([]);
        expect(m.contexts[0]!.commands.some(x => x.name === 'EscalateManagerReview')).toBe(false);
        expect(m.contexts[0]!.aggregates.find(a => a.name === 'ManagerReview')!.fields.map(f => f.name)).toEqual(['purchaseRequest', 'assignee']);
    });

    it.each([
        ['an aggregate of the context', 'task ManagerReview of PurchaseRequest in', 'task ManagerReview of Order in', 'task ManagerReview: Order is no aggregate of Purchasing'],
        ['a state of the case', 'in ManagerApproval {', 'in Approval {', 'task ManagerReview: Approval is no state of PurchaseRequest (Draft, ManagerApproval, Ordered, Withdrawn)'],
        ['a field of the case', 'assignee <- manager', 'assignee <- boss', 'task ManagerReview: assignee <- boss: PurchaseRequest has no field boss'],
        ['a required User', 'deputy <- deputy', 'deputy <- backup', 'task ManagerReview: deputy <- backup: PurchaseRequest.backup is User?; a task is assigned to a required User of its case'],
        ['an event of the case', 'emits ReviewApproved', 'emits Approved', 'task ManagerReview: outcome Approved emits Approved: PurchaseRequest has no event Approved'],
        ['an event that leaves the step', 'emits ReviewApproved', 'emits Submitted', 'task ManagerReview: outcome Approved emits Submitted: the event must move PurchaseRequest out of ManagerApproval (-> <state>)'],
        ['a name of its own', 'outcome Approved by', 'outcome Open by', 'task ManagerReview: outcome Open: the task has the state Open already; name the outcome otherwise'],
        ['one outcome of a name', 'outcome SentBack {', 'outcome Approved {', 'task ManagerReview: outcome Approved is declared twice']
    ])('refuses a task without %s', async (_, from, to, message) => {
        expect(await errorsOf(from, to)).toContain(message);
    });

    it('refuses a step nothing enters: nothing would open the task', async () => {
        const parked = model(task.replace('in ManagerApproval', 'in Parked')).replace('states Draft initial,', 'states Draft initial, Parked,');
        expect((await load(parked)).errors.map(e => e.replace(/^\d+: /, ''))).toContain(
            'task ManagerReview: no event of PurchaseRequest moves to Parked; nothing opens the task');
    });

    it('refuses an outcome that doesn\'t ask for what the case\'s event needs', async () => {
        expect(await errorsOf('outcome SentBack { reason: Reason } by', 'outcome SentBack by')).toEqual([
            'task ManagerReview: outcome SentBack emits ReviewSentBack, which needs reason: ask for it (outcome SentBack { reason: Reason } by …)']);
    });

    it('refuses a name the task writes that the context declares already', async () => {
        expect(await errorsOf('by ApproveRequest', 'by SubmitRequest')).toEqual([
            'task ManagerReview: SubmitRequest is declared already; the task writes a command of that name']);
        expect(await errorsOf('role Employee', 'list MyManagerReviews of PurchaseRequest { columns state }\nrole Employee')).toEqual([
            'task ManagerReview: MyManagerReviews is declared already; the task writes a list of that name']);
    });

    it('names the task in a diagnostic of its expansion, at the task\'s line', async () => {
        // the outcome's input lands on the task's own field of that name
        const text = model(task.replace('outcome Approved by', 'outcome Approved { assignee: Reason } by'));
        const line = text.split('\n').findIndex(l => l.startsWith('task ManagerReview')) + 1;
        const r = await load(text);
        expect(r.diagnostics.map(d => `${d.file}:${d.line}: ${d.message}`)).toEqual([
            `purchasing.tarol:${line}: task ManagerReview: ManagerReview.Approved.assignee is Reason but the state field is User?`]);
    });

    it('reports the parse errors alone when the model doesn\'t parse: a name only the expansion declares can\'t resolve yet', async () => {
        const r = await load(model() + '\ntest T {\n  given ApproveRequest { purchaseRequest <- x } by max\n}\n');
        expect(r.errors.length).toBe(1);
        expect(r.errors[0]).toContain("Expecting token of type 'ID' but found `max`");
    });
});
