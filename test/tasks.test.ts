// Tasks (D-65): work a person does while a case is in a state. A task expands into the model text a person would write: a
// task aggregate keyed by its case, the reactions that open, escalate and cancel it, the outcome commands and the case's
// follow-ups, and the caller's list. Every refusal here is triggered by a model that breaks it.
import { describe, expect, it } from 'vitest';
import { callerRowsOnly, exprText as exprOf, loadTexts } from '@tarol/language';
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

describe('an outcome with several targets', () => {
    const targets = task.replace('outcome Approved by ApproveRequest emits ReviewApproved',
        'outcome Approved by ApproveRequest emits SentToFinance when amount > 10000, ReviewApproved');
    const withFinance = (t: string) => model(t).replace('  amount: Decimal\n', '').replace('  backup: User?\n', '  backup: User?\n  amount: Decimal\n')
        .replace('states Draft initial, ManagerApproval,', 'states Draft initial, ManagerApproval, FinanceApproval,')
        .replace('  event Submitted { -> ManagerApproval }', '  event Submitted { -> ManagerApproval }\n  event SentToFinance { -> FinanceApproval }')
        .replace('command WithdrawRequest on PurchaseRequest { transitions Draft, ManagerApproval -> Withdrawn',
            'command WithdrawRequest on PurchaseRequest { transitions Draft, ManagerApproval, FinanceApproval -> Withdrawn');

    it('follows with the first event whose condition holds, the last one otherwise: one reaction each', async () => {
        const { errors, model: m } = await load(withFinance(targets));
        expect(errors).toEqual([]);
        const skips = (n: string) => (m.contexts[0]!.commands.find(x => x.name === n)!.skips.map(exprOf).join(" | "));
        expect(skips('OnManagerReviewApprovedSentToFinance')).toBe('(state != ManagerApproval) or not (amount > 10000)');
        expect(skips('OnManagerReviewApprovedReviewApproved')).toBe('(state != ManagerApproval) or (amount > 10000)');
        expect(m.contexts[0]!.commands.some(x => x.name === 'OnManagerReviewApproved')).toBe(false);
    });

    it.each([
        ['a condition on every event but the last', 'emits SentToFinance when amount > 10000, ReviewApproved', 'emits SentToFinance, ReviewApproved',
            'task ManagerReview: outcome Approved emits SentToFinance, ReviewApproved: every event but the last needs a condition (emits SentToFinance when …, ReviewApproved)'],
        ['a last event without one', 'emits SentToFinance when amount > 10000, ReviewApproved', 'emits SentToFinance when amount > 10000',
            'task ManagerReview: outcome Approved emits SentToFinance when …: the last event has no condition, it follows when none before it holds'],
        ['each event once', 'emits SentToFinance when amount > 10000, ReviewApproved', 'emits ReviewApproved when amount > 10000, ReviewApproved',
            'task ManagerReview: outcome Approved emits an event twice']
    ])('refuses an outcome without %s', async (_, from, to, message) => {
        expect(await errorsOf(from, to, withFinance(targets))).toContain(message);
    });
});

describe('tasks in parallel', () => {
    const parallel = (itOutcome = 'outcome Done by FinishIt joins Prepared', hr = 'outcome Done by FinishHr joins Prepared') => `context People
value Reason: Text (length 1..2000)
aggregate Onboarding {
  itLead: User
  hrLead: User
  states Preparing initial, Ready, Stopped
  event Started { itLead: User  hrLead: User  -> Preparing }
  event Prepared { -> Ready }
  event Stopped { reason: Reason  -> Stopped }
}
command StartOnboarding creates Onboarding { itLead: User  hrLead: User  emits Started from input }
task ItSetup of Onboarding in Preparing {
  assignee <- itLead
  ${itOutcome}
  outcome Blocked { reason: Reason } by BlockIt emits Stopped
}
task HrSetup of Onboarding in Preparing {
  assignee <- hrLead
  ${hr}
}
role Staff { can execute StartOnboarding  can work ItSetup, HrSetup  can read Onboarding }
`;

    it('joins: a join keyed by the case counts the tasks, and the last to join moves the case', async () => {
        const { errors, model: m } = await load(parallel());
        expect(errors).toEqual([]);
        const c = m.contexts[0]!;
        const join = c.aggregates.find(a => a.name === 'OnboardingPreparingJoin')!;
        expect(join.key).toEqual(['onboarding']);
        expect(join.fields.map(f => f.name)).toEqual(['onboarding', 'itSetupDone', 'hrSetupDone']);
        expect(c.commands.map(x => x.name).filter(n => /Join|Reset/.test(n))).toEqual(['JoinItSetupDone', 'JoinHrSetupDone', 'ResetOnboardingPreparingJoin', 'OnOnboardingPreparingJoin']);
        const joinIt = c.commands.find(x => x.name === 'JoinItSetupDone')!;
        expect(joinIt.emits.map(e => `${e.event}${e.when ? ' when ' + exprOf(e.when) : ''}`)).toEqual(['ItSetupJoined', 'AllJoined when itSetupDone and hrSetupDone']);
        // a sibling's outcome that emits moves the case and cancels the other task
        expect(c.commands.some(x => x.name === 'CancelHrSetup' && x.reactsTo?.event === 'Stopped')).toBe(true);
    });

    it.each([
        ['every task of the step joining', 'outcome Done by FinishHr joins Prepared', 'outcome Done by FinishHr emits Prepared',
            'task HrSetup: no outcome of HrSetup joins, so the join of Onboarding in Preparing (ItSetup) would wait for it forever: let one join (outcome … joins Prepared)'],
        ['one joined event', 'outcome Done by FinishHr joins Prepared', 'outcome Done by FinishHr joins Stopped',
            'task ItSetup: the tasks of Onboarding in Preparing join with Prepared and Stopped; a step\'s join follows with one event'],
        ['a joined event that carries nothing', 'outcome Done by FinishHr joins Prepared', 'outcome Done by FinishHr joins Stopped',
            'task HrSetup: outcome Done joins Stopped, which needs reason: a joined event carries nothing (the inputs stay with each task\'s outcome); emits it, or make them optional']
    ])('refuses a join without %s', async (_, from, to, message) => {
        expect(await errorsOf(from, to, parallel())).toContain(message);
    });

    it('refuses a join of one task', async () => {
        const one = parallel().replace(/task HrSetup[\s\S]*?\n}\n/, '').replace('can work ItSetup, HrSetup', 'can work ItSetup');
        expect((await load(one)).errors.map(e => e.replace(/^\d+: /, ''))).toEqual([
            'task ItSetup: joins: ItSetup is the only task of Onboarding in Preparing; with one task, emits Prepared']);
    });
});

describe('a group inbox', () => {
    const inbox = (review = 'candidates <- controllers', extra = '') => `context Purchasing
value Reason: Text (length 1..2000)
aggregate PurchaseRequest {
  requester: User
  controllers: List<User>
  approvers: List<User>?
  states Draft initial, FinanceApproval, Ordered
  event Created { requester: User  controllers: List<User>  -> Draft }
  event Submitted { -> FinanceApproval }
  event Approved { -> Ordered }
  event SentBack { reason: Reason  -> Draft }
}
command CreateRequest creates PurchaseRequest { controllers: List<User>  emits Created from input { requester <- currentUser } }
command SubmitRequest on PurchaseRequest { transitions Draft -> FinanceApproval  emits Submitted }
task FinanceReview of PurchaseRequest in FinanceApproval {
  ${review}
  outcome Approved by ApproveSpending emits Approved
  outcome SentBack { reason: Reason } by SendBackSpending emits SentBack
}
role Employee { can execute CreateRequest  can execute SubmitRequest where requester == currentUser  can read PurchaseRequest where requester == currentUser }
role Controller claim "controller" { can work FinanceReview }
${extra}`;

    it('offers the task to the case\'s candidates: one takes it, and the inbox shows it to each of them', async () => {
        const { errors, model: m } = await load(inbox());
        expect(errors).toEqual([]);
        const c = m.contexts[0]!;
        const review = c.aggregates.find(a => a.name === 'FinanceReview')!;
        expect(review.fields.map(f => `${f.name}: ${f.type.optional ? '?' : ''}${f.type.kind}`)).toEqual(['purchaseRequest: id', 'candidates: list', 'assignee: ?builtin']);
        // no Cancelled: only the outcomes' events leave the step
        expect(review.events.map(e => e.name)).toEqual(['Started', 'Opened', 'Taken', 'Approved', 'SentBack']);
        const take = c.commands.find(x => x.name === 'TakeFinanceReview')!;
        expect(take.guards.map(g => g.name)).toEqual(['open', 'free']);
        expect(take.skips.map(exprOf)).toEqual(['(assignee != null) and (assignee == currentUser)']);
        expect(c.lists.map(l => `${l.name} forCaller ${l.forCaller}`)).toEqual(['MyFinanceReviews forCaller assignee', 'FinanceReviewInbox forCaller candidates']);
        const grants = c.roles.find(r => r.name === 'Controller')!.grants;
        expect(grants.map(g => `${g.action} ${g.targets.map(t => t.name).join(', ')} where ${exprOf(g.condition!)}`)).toEqual([
            'execute ApproveSpending, SendBackSpending where (assignee != null) and (assignee == currentUser)',
            'execute TakeFinanceReview where any(candidates, c => c == currentUser)',
            'read FinanceReview where ((assignee != null) and (assignee == currentUser)) or any(candidates, c => c == currentUser)']);
    });

    it('scopes the inbox to the caller in the query: Tarol-Net\'s IListScope, ListScope.In over the candidates', async () => {
        const { model: m } = await load(inbox());
        const files = [...generateNet(m).get('Purchasing')!.files.entries()];
        const all = files.map(([, t]) => t).join('\n');
        expect(all).toContain('public sealed class FinanceReviewInboxScope : IListScope<FinanceReviewInbox>');
        expect(all).toContain('ListScope.In("candidates", [sub])');
        expect(all).toContain('RequiresScope = true');
        expect(all).toContain('services.AddSingleton<IListScope<FinanceReviewInbox>, FinanceReviewInboxScope>();');
        // the role that works the task reads the inbox and the task: its read condition allows every row the inbox shows
        expect(all).toMatch(/\.MayRead<FinanceReview, FinanceReviewInbox>\(\)/);
    });

    it.each([
        ['a list of users', 'candidates <- controllers', 'candidates <- requester',
            'task FinanceReview: candidates <- requester: PurchaseRequest.requester is User; a group inbox offers the task to a List<User> of its case'],
        ['a required list', 'candidates <- controllers', 'candidates <- approvers',
            'task FinanceReview: candidates <- approvers: PurchaseRequest.approvers is List<User>?; a group inbox offers the task to a List<User> of its case']
    ])('refuses candidates that are not %s', async (_, from, to, message) => {
        expect(await errorsOf(from, to, inbox())).toContain(message);
    });

    it('names the take command as the model says', async () => {
        const { errors, model: m } = await load(inbox('candidates <- controllers take by ClaimReview'));
        expect(errors).toEqual([]);
        expect(m.contexts[0]!.commands.some(x => x.name === 'ClaimReview')).toBe(true);
        expect(m.contexts[0]!.commands.some(x => x.name === 'TakeFinanceReview')).toBe(false);
    });
});

describe('a list for the caller', () => {
    const lists = (forCaller: string) => `context Purchasing
aggregate PurchaseRequest {
  requester: User
  watcher: User?
  owner: User? pii
  controllers: List<User>
  approvers: List<User>?
  states Draft initial
  event Created { requester: User  controllers: List<User>  -> Draft }
}
command CreateRequest creates PurchaseRequest { controllers: List<User>  emits Created from input { requester <- currentUser } }
list Mine of PurchaseRequest { columns requester sort default, state  forCaller ${forCaller} }
role Employee { can execute CreateRequest  can read PurchaseRequest where requester == currentUser }
`;

    it('takes a List<User>, of whom each sees the row', async () => {
        expect((await load(lists('controllers'))).errors).toEqual([]);
        expect((await load(lists('requester'))).errors).toEqual([]);
        expect((await load(lists('watcher'))).errors).toEqual([]);
        expect((await load(lists('approvers'))).errors.map(e => e.replace(/^\d+: /, ''))).toEqual([
            'Mine: forCaller approvers must be a User field, or a List<User> of whom each sees the row']);
        expect((await load(lists('owner'))).errors.map(e => e.replace(/^\d+: /, ''))).toEqual([
            'Mine: forCaller owner is personal data; a list compares the caller with a stored column']);
    });

    it.each([
        ['requester == currentUser', 'requester', true],
        ['currentUser == requester', 'requester', true],
        ['requester != null and requester == currentUser', 'requester', true],
        ['requester != null and requester != null', 'requester', false],
        ['requester == currentUser or state == Draft', 'requester', true],
        ['requester == currentUser and state == Draft', 'requester', false],
        ['watcher == currentUser', 'requester', false],
        ['any(controllers, c => c == currentUser)', 'controllers', true],
        ['any(controllers, c => c != currentUser)', 'controllers', false]
    ])('counts %s as the caller\'s rows of forCaller %s: %s', async (condition, column, expected) => {
        const { model: m } = await load(lists(column).replace('where requester == currentUser', `where ${condition}`));
        const grant = m.contexts[0]!.roles[0]!.grants.find(g => g.action === 'read')!;
        expect(callerRowsOnly(grant.condition!, column)).toBe(expected);
    });
});

describe('working days', () => {
    it('counts the deputy\'s due time in working days: addWorkingDays, Tarol.Kernel\'s WorkingCalendar', async () => {
        const { errors, model: m } = await load(model(task.replace('after 3 d', 'after 3 working days')));
        expect(errors).toEqual([]);
        const files = [...generateNet(m).get('Purchasing')!.files.entries()];
        const aggregate = files.find(([p]) => p.endsWith('/ManagerReview.Aggregate.cs'))![1];
        expect(aggregate).toContain('Tarol.Kernel.WorkingCalendar.MondayToFriday.AddWorkingDays(now, 3)');
        expect(aggregate).not.toContain('TimeSpan.FromDays(3)');
    });

    it('refuses no working day', async () => {
        expect(await errorsOf('after 3 d', 'after 0 working days')).toContain(
            'task ManagerReview: deputy <- deputy after 0 working days: count at least one working day');
    });

    const timed = (due: string) => `context Desk
aggregate Ticket {
  openedAt: DateTime
  openedOn: Date
  lastSeen: DateTime?
  days: Int
  share: Decimal
  states Open initial
  event Opened { openedAt: DateTime  openedOn: Date  days: Int  share: Decimal  -> Open }
  derived due: DateTime = ${due}
}
command OpenTicket creates Ticket { openedOn: Date  days: Int  share: Decimal  emits Opened from input { openedAt <- now } }
role Agent { can execute OpenTicket  can read Ticket }
`;

    it.each([
        ['addWorkingDays(openedAt, 3)', undefined],
        ['addWorkingDays(openedAt, days)', undefined],
        ['addWorkingDays(openedOn, 3)', 'addWorkingDays counts from a DateTime, not Date'],
        ['addWorkingDays(lastSeen, 3)', 'addWorkingDays: lastSeen is DateTime? and may be absent; compare it with null first'],
        ['addWorkingDays(openedAt, share)', 'addWorkingDays adds a whole number of days (Int), not Decimal'],
        ['addWorkingDays(openedAt)', 'addWorkingDays takes a time and a whole number of days (addWorkingDays(now, 3))']
    ])('types %s', async (due, message) => {
        const errors = (await load(timed(due))).errors.map(e => e.replace(/^\d+: /, ''));
        if (message === undefined) expect(errors).toEqual([]);
        else expect(errors.some(e => e.includes(message))).toBe(true);
    });
});
