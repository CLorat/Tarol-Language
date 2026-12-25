// Tasks (D-65): work a person does while a case is in a state. A `task` expands into the model text a person would write
// (the shape the workflow evaluation's style (b) proved, keyed by the case so that every step below is a keyed reaction and
// a model test can run it with `then reactions`):
//
//   aggregate <Task>   keyed by the case: Waiting initial, Open, one state per outcome, Cancelled; frozen once done
//   Open<Task>         reacts to each case event that enters the step, reads the case, opens (or reopens) the task
//   Escalate<Task>     with a deputy: after the due time hands an open task of the same round to the deputy (a due time in
//                      working days is addWorkingDays(now, n): Monday to Friday, Tarol.Kernel's WorkingCalendar)
//   <outcome command>  one per outcome, keyed by the case, run by the assignee (`can work <Task>` in a role)
//   On<Task><Outcome>  the case follows the outcome with the event the outcome names, while it is still in the step; one
//                      command per alternative (`emits A when c, B`), each skipped unless it is the first that holds
//   Cancel<Task>       reacts to each case event that leaves the step (a sibling task's outcome too) and cancels an open task
//   list My<Task>s     the caller's tasks
//
// With `candidates <- f` (a group inbox) the task opens untaken for a List<User> of the case: Take<Task> makes it the
// caller's, and the list <Task>Inbox shows the caller the tasks offered to them (an IListScope over the array column).
//
// Tasks of one step run in parallel. An outcome that emits decides alone, and the others are cancelled; an outcome that
// `joins E` counts toward the step's join, which follows with E once every task of the step has joined:
//
//   aggregate <Case><Step>Join   keyed by the case: one Bool per task, all reset when the case enters the step
//   Reset<Case><Step>Join        the case entered the step: no task has joined in this round
//   Join<Task><Outcome>          the task ended so; the last one to join raises AllJoined
//   On<Case><Step>Join           the case follows with E, while it is still in the step
//
// The text goes through the same parser, checks and generators as the model's own; a diagnostic in it names the task.
import type { LangiumDocument } from 'langium';
import * as ast from './language/generated/ast.js';
import type { Diagnostic } from './build.js';
import { calendarAggregate } from './calendars.js';

/** A part of the model the language writes: `task` names the task or calendar it comes from (kind), for its diagnostics. */
export interface TaskExpansion { path: string, text: string, file: string, line: number, task: string, kind?: 'calendar' }

const camel = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cst = (n: { $cstNode?: { text: string } } | undefined) => n?.$cstNode?.text ?? '';
/** A field without its constraints: the outcome's command checks them, its event states what was accepted. */
const unconstrained = (f: ast.Field) => {
    const text = cst(f), at = f.$cstNode?.offset ?? 0;
    const first = f.constraints[0]?.$cstNode, last = f.constraints.at(-1)?.$cstNode;
    if (!first || !last) return text;
    return text.slice(0, text.lastIndexOf('(', first.offset - at)).trimEnd() + text.slice(text.indexOf(')', last.end - at) + 1);
};
const lineOf = (n: ast.TaskDecl) => (n.$cstNode?.range.start.line ?? 0) + 1;

interface Found { task: ast.TaskDecl, file: string, context: string }

/** The `task` declarations of the parsed documents, with their file (as the caller names it) and context. */
export function tasksOf(documents: LangiumDocument[], pathOf: (d: LangiumDocument) => string): Found[] {
    return documents.flatMap(doc => {
        const f = doc.parseResult.value as ast.File;
        return f.declarations.filter(ast.isTaskDecl).map(task => ({ task, file: pathOf(doc), context: f.context }));
    });
}

/** What a step's expansion reads of its case. */
interface Case {
    decl: ast.AggregateDecl, events: ast.EventDecl[], frozen: boolean,
    entering: string[], /** the case events a model command emits that leave the step */ leaving: string[]
}

/**
 * Checks each task against its case and writes its expansion. A task the checks refuse expands to nothing; its errors
 * explain why, in the model's words.
 */
export function expandTasks(documents: LangiumDocument[], found: Found[]): { expansions: TaskExpansion[], errors: Diagnostic[] } {
    const files = documents.map(d => d.parseResult.value as ast.File);
    const expansions: TaskExpansion[] = [];
    const errors: Diagnostic[] = [];
    const errorOf = (f: Found) => (message: string) => errors.push({ severity: 'error', message: `task ${f.task.name}: ${message}`, file: f.file, line: lineOf(f.task) });
    // the tasks of one step of one case run in parallel
    const steps = new Map<string, Found[]>();
    for (const f of found) {
        const k = `${f.context}.${f.task.case}.${f.task.step}`;
        steps.set(k, [...steps.get(k) ?? [], f]);
    }
    for (const tasks of steps.values()) {
        const { context } = tasks[0]!;
        const { case: caseName, step } = tasks[0]!.task;
        const before = errors.length;
        const decls = files.filter(f => f.context === context).flatMap(f => f.declarations);
        const decl = decls.filter(ast.isAggregateDecl).find(a => a.name === caseName);
        if (!decl) { for (const f of tasks) errorOf(f)(`${caseName} is no aggregate of ${context}`); continue; }
        if (decl.extern || decl.partial) { for (const f of tasks) errorOf(f)(`${caseName} is ${decl.extern ? 'extern' : 'partial'}; a task's case is an aggregate the model writes`); continue; }
        const events = decl.members.filter(ast.isEventDecl);
        const leaving: string[] = [];
        for (const c of decls.filter(ast.isCommandDecl)) {
            if (c.creates || c.aggregate.$refText !== caseName || !c.members.filter(ast.isTransitionsDecl).some(x => x.from.includes(step))) continue;
            for (const e of c.members.filter(ast.isEmitDecl)) {
                const ev = events.find(x => x.name === e.event);
                if (ev?.to && ev.to !== step && !leaving.includes(ev.name)) leaving.push(ev.name);
            }
        }
        const kase: Case = { decl, events, frozen: decl.members.some(ast.isFrozenDecl), entering: events.filter(e => e.to === step).map(e => e.name), leaving };
        for (const f of tasks) checkTask(f, kase, errorOf(f));
        // working days count in the calendar the task names, else in the one of the roles that work it (N-45)
        const calendarOf = new Map<Found, string | undefined>();
        for (const f of tasks) calendarOf.set(f, taskCalendar(f, decls, errorOf(f)));
        // a join waits for every task of the step, and follows with one event
        const joining = tasks.filter(f => f.task.outcomes.some(o => o.joins));
        const joined = [...new Set(joining.flatMap(f => f.task.outcomes.filter(o => o.joins).map(o => o.joined!)))];
        if (joining.length > 0) {
            for (const f of tasks.filter(x => !joining.includes(x)))
                errorOf(f)(`no outcome of ${f.task.name} joins, so the join of ${caseName} in ${step} (${joining.map(x => x.task.name).join(', ')}) would wait for it forever: let one join (outcome … joins ${joined[0]})`);
            if (joined.length > 1) errorOf(joining[0]!)(`the tasks of ${caseName} in ${step} join with ${joined.join(' and ')}; a step's join follows with one event`);
            if (tasks.length < 2) errorOf(joining[0]!)(`joins: ${tasks[0]!.task.name} is the only task of ${caseName} in ${step}; with one task, emits ${joined[0]}`);
        }
        // the names the expansion declares are the model's to check
        const join = `${caseName}${step}Join`;
        const written: [string, string, Found][] = [];
        for (const f of tasks) {
            const t = f.task, T = t.name;
            written.push([T, 'aggregate', f], [`My${T}s`, 'list', f]);
            if (t.candidates) written.push([takeName(t), 'command', f], [`${T}Inbox`, 'list', f]);
            for (const e of kase.entering) written.push([`Open${T}${kase.entering.length > 1 ? 'On' + e : ''}`, 'command', f]);
            if (t.deputy) written.push([`Escalate${T}`, 'command', f]);
            for (const o of t.outcomes) written.push([o.command, 'command', f], ...followNames(t, o).map(n => [n, 'command', f] as [string, string, Found]));
            const cancels = cancelling(f, tasks, kase);
            for (const e of cancels) written.push([`Cancel${T}${cancels.length > 1 ? 'On' + e : ''}`, 'command', f]);
            if (joining.includes(f)) written.push(...t.outcomes.filter(o => o.joins).map(o => [`Join${T}${o.name}`, 'command', f] as [string, string, Found]));
        }
        if (joining.length > 0) written.push([join, 'aggregate', joining[0]!], [`On${join}`, 'command', joining[0]!],
            ...kase.entering.map(e => [`Reset${join}${kase.entering.length > 1 ? 'On' + e : ''}`, 'command', joining[0]!] as [string, string, Found]));
        const taken = new Set(decls.flatMap(x => 'name' in x && typeof x.name === 'string' && !ast.isTaskDecl(x) ? [x.name] : []));
        const seen = new Set<string>();
        for (const [name, kind, f] of written) {
            if (taken.has(name)) errorOf(f)(`${name} is declared already; the task writes a ${kind} of that name`);
            else if (seen.has(name)) errorOf(f)(`${name} is written twice by the tasks of ${caseName} in ${step}; name the commands apart`);
            seen.add(name);
        }
        if (errors.length > before) continue;
        for (const f of tasks)
            expansions.push({ path: `${f.file}~task-${f.task.name}.tarol`, text: taskText(f, kase, cancelling(f, tasks, kase), joining.includes(f) ? { name: join, tasks: joining.map(x => x.task) } : undefined, calendarOf.get(f)), file: f.file, line: lineOf(f.task), task: f.task.name });
        if (joining.length > 0) {
            const f = joining[0]!;
            expansions.push({ path: `${f.file}~task-${join}.tarol`, text: joinText(join, context, caseName, step, joining.map(x => x.task), joined[0]!, kase), file: f.file, line: lineOf(f.task), task: f.task.name });
        }
    }
    return { expansions, errors };
}

function checkTask({ task: t }: Found, kase: Case, err: (m: string) => void) {
    const C = t.case, S = t.step;
    const states = kase.decl.members.filter(ast.isStatesDecl).flatMap(s => s.states.map(x => x.name));
    const fields = kase.decl.members.filter(ast.isField);
    if (!states.includes(S)) { err(`${S} is no state of ${C} (${states.join(', ')})`); return; }
    if (kase.entering.length === 0) err(`no event of ${C} moves to ${S}; nothing opens the task`);
    for (const [what, name] of [['assignee', t.assignee], ['deputy', t.deputy]] as const) {
        if (!name) continue;
        const f = fields.find(x => x.name === name);
        if (!f) err(`${what} <- ${name}: ${C} has no field ${name}`);
        else if (f.type.builtin !== 'User' || f.type.optional) err(`${what} <- ${name}: ${C}.${name} is ${cst(f.type)}; a task is assigned to a required User of its case`);
    }
    if (t.workingDays !== undefined && Number(t.workingDays) < 1) err(`deputy <- ${t.deputy} after ${t.workingDays} working days: count at least one working day`);
    if (t.candidates) {
        const f = fields.find(x => x.name === t.candidates);
        if (!f) err(`candidates <- ${t.candidates}: ${C} has no field ${t.candidates}`);
        else if (!f.type.list || f.type.optional || f.type.element?.builtin !== 'User' || f.type.element.optional)
            err(`candidates <- ${t.candidates}: ${C}.${t.candidates} is ${cst(f.type)}; a group inbox offers the task to a List<User> of its case`);
    }
    const reserved = new Set(['Waiting', 'Open', 'Cancelled']);
    const seen = new Set<string>();
    const leaves = (o: ast.TaskOutcome, name: string) => {
        const ev = kase.events.find(e => e.name === name);
        if (!ev) { err(`outcome ${o.name} ${o.joins ? 'joins' : 'emits'} ${name}: ${C} has no event ${name}`); return undefined; }
        if (!ev.to || ev.to === S) { err(`outcome ${o.name} ${o.joins ? 'joins' : 'emits'} ${name}: the event must move ${C} out of ${S} (-> <state>)`); return undefined; }
        return ev;
    };
    for (const o of t.outcomes) {
        if (reserved.has(o.name)) err(`outcome ${o.name}: the task has the state ${o.name} already; name the outcome otherwise`);
        if (seen.has(o.name)) err(`outcome ${o.name} is declared twice`);
        seen.add(o.name);
        if (o.fields.some(f => f.name === camel(C))) err(`outcome ${o.name}: ${camel(C)} names the case already`);
        if (o.joins) {
            const ev = leaves(o, o.joined!);
            const needs = ev?.fields.filter(x => !x.type.optional) ?? [];
            if (needs.length) err(`outcome ${o.name} joins ${o.joined}, which needs ${needs.map(x => x.name).join(', ')}: a joined event carries nothing (the inputs stay with each task's outcome); emits it, or make them optional`);
            continue;
        }
        o.targets.forEach((x, i) => {
            const last = i === o.targets.length - 1;
            if (last && x.condition) err(`outcome ${o.name} emits ${x.event} when …: the last event has no condition, it follows when none before it holds`);
            if (!last && !x.condition) err(`outcome ${o.name} emits ${x.event}, ${o.targets[i + 1]!.event}: every event but the last needs a condition (emits ${x.event} when …, ${o.targets.at(-1)!.event})`);
            const ev = leaves(o, x.event);
            if (ev) for (const f of ev.fields.filter(y => !y.type.optional && !o.fields.some(z => z.name === y.name)))
                err(`outcome ${o.name} emits ${x.event}, which needs ${f.name}: ask for it (outcome ${o.name} { ${cst(f)} } by …)`);
        });
        if (new Set(o.targets.map(x => x.event)).size < o.targets.length) err(`outcome ${o.name} emits an event twice`);
    }
}

/** The command with which one of a group inbox's candidates takes the task. */
export const takeName = (t: ast.TaskDecl) => t.take ?? `Take${t.name}`;

/** The commands with which the case follows an outcome: one, or one per alternative. */
const followNames = (t: ast.TaskDecl, o: ast.TaskOutcome) =>
    o.joins ? [] : o.targets.length === 1 ? [`On${t.name}${o.name}`] : o.targets.map(x => `On${t.name}${o.name}${x.event}`);

/** The case events that cancel the task: those that leave its step, and the outcome events of its sibling tasks. */
function cancelling(f: Found, tasks: Found[], kase: Case): string[] {
    // an event only its own outcomes emit finds the task done already; one a sibling emits too may come first
    const own = new Set(f.task.outcomes.flatMap(o => o.targets.map(x => x.event)));
    const siblings = tasks.filter(x => x !== f).flatMap(x => x.task.outcomes.flatMap(o => o.targets.map(y => y.event)));
    return [...new Set([...kase.leaving.filter(e => !own.has(e)), ...siblings])];
}

/**
 * The calendar a task's `after n working days` counts in: the one it names (`in Workshop`), else the one of the roles that
 * work it (`calendar Workshop` in a role); undefined: Monday to Friday (addWorkingDays without a calendar).
 */
function taskCalendar({ task: t }: Found, decls: ast.Declaration[], err: (m: string) => void): string | undefined {
    if (t.workingDays === undefined) return undefined;
    if (t.calendar) return t.calendar.ref?.name ?? t.calendar.$refText;
    const roles = decls.filter(ast.isRoleDecl).filter(r => r.grants.some(g => g.action === 'work' && g.targets.some(x => x.$refText === t.name)));
    const named = [...new Set(roles.flatMap(r => r.calendar ? [r.calendar.ref?.name ?? r.calendar.$refText] : []))];
    if (named.length > 1)
        err(`after ${t.workingDays} working days: the roles that work it count in ${named.join(' and ')}; name the calendar (after ${t.workingDays} working days in ${named[0]})`);
    return named[0];
}

function taskText({ task: t, context }: Found, kase: Case, leaving: string[], join: { name: string, tasks: ast.TaskDecl[] } | undefined, calendar: string | undefined): string {
    const C = t.case, c = camel(t.case), T = t.name, t_ = camel(t.name), S = t.step;
    const outcomes = t.outcomes.map(o => o.name);
    // without an event that cancels nothing does, and Tarol-Net refuses a state nothing reaches (TPRM017)
    const done = leaving.length ? [...outcomes, 'Cancelled'] : outcomes;
    const deputy = !!t.deputy;
    const lines: string[] = [`context ${context}`, ''];
    const out = (s = '') => lines.push(s);
    for (const d of t.docs) out(d);
    if (t.docs.length === 0) out(`/// The task ${T} of ${C} in ${S}`);
    out(`aggregate ${T} {`);
    if (t.labels) out(`  label ${cst(t.labels)}`);
    out(`  key ${c}`);
    out(`  ${c}: ${C}`);
    if (t.candidates) out('  candidates: List<User>');
    out('  assignee: User?');
    if (deputy) { out('  deputy: User?'); out('  dueAt: DateTime?'); }
    out(`  states Waiting initial, Open, ${done.join(', ')}`);
    out(`  frozen in ${done.join(', ')} raises ${T}Closed`);
    out(`  event Started { ${c}: ${C}  -> Waiting }`);
    // a group inbox opens untaken: Opened clears the assignee of an earlier round
    out(`  event Opened { ${t.candidates ? 'candidates: List<User>  assignee: User?' : 'assignee: User'}${deputy ? '  deputy: User  dueAt: DateTime' : ''}  -> Open }`);
    if (t.candidates) out('  event Taken { assignee: User }');
    if (deputy) out('  event Escalated { assignee: User }');
    for (const o of t.outcomes) out(`  event ${o.name} { ${c}: ${C}${o.fields.map(f => '  ' + unconstrained(f)).join('')}  -> ${o.name} }`);
    if (leaving.length) out('  event Cancelled { -> Cancelled }');
    out(`  error ${T}Closed conflict en "The task is done."`);
    out(`  error NotYour${T} forbidden en "The task is someone else's."`);
    if (t.candidates) out(`  error ${T}Taken conflict en "Someone else has taken the task."`);
    out('}');
    for (const e of kase.entering) {
        out('');
        out(`/// ${C} entered ${S}: open the task, or reopen it for the next round (task ${T})`);
        out(`command Open${T}${kase.entering.length > 1 ? 'On' + e : ''} on ${T} key (input.${c}) orStart internal unfreezes {`);
        out(`  ${c}: ${C}`);
        out(`  reactsTo ${C}.${e} { ${c} <- event.stream }`);
        out(`  reads ${C} at input.${c}`);
        // the tenant's calendar, if it has one yet; else the model's defaults count
        if (calendar) out(`  reads ${calendarAggregate(calendar)} optional`);
        out(`  transitions Waiting, ${done.join(', ')} -> Open`);
        out(`  emits Opened { ${t.candidates ? `candidates <- ${C}.${t.candidates}` : `assignee <- ${C}.${t.assignee}`}${deputy ? `  deputy <- ${C}.${t.deputy}  dueAt <- ${t.workingDays !== undefined ? `addWorkingDays(now, ${t.workingDays}${calendar ? ', ' + calendarAggregate(calendar) : ''})` : `now + ${t.due}`}` : ''} }`);
        out('}');
    }
    if (deputy) {
        out('');
        out(`/// Past its due time an open task goes to the deputy; a timer of an earlier round finds another due time (task ${T})`);
        out(`command Escalate${T} on ${T} internal unfreezes {`);
        out('  dueAt: DateTime');
        out('  deputy: User');
        out(`  reactsTo ${T}.Opened after dueAt { ${t_} <- event.stream  dueAt <- event.dueAt  deputy <- event.deputy }`);
        out('  skip when state != Open or dueAt == null or dueAt != input.dueAt');
        out('  emits Escalated { assignee <- input.deputy }');
        out('}');
    }
    if (t.candidates) {
        out('');
        out(`/// One of the candidates takes the open task; it is then theirs (task ${T})`);
        out(`command ${takeName(t)} on ${T} key (input.${c}) {`);
        out(`  ${c}: ${C}`);
        out('  skip when assignee != null and assignee == currentUser');
        out(`  guard open: state == Open raises ${T}Closed`);
        out(`  guard free: assignee == null raises ${T}Taken`);
        out('  emits Taken { assignee <- currentUser }');
        out('}');
    }
    for (const o of t.outcomes) {
        out('');
        for (const d of o.docs) out(d);
        out(`command ${o.command} on ${T} key (input.${c}) {`);
        out(`  ${c}: ${C}`);
        for (const f of o.fields) out(`  ${cst(f)}`);
        if (o.labels) out(`  label ${cst(o.labels)}`);
        out(`  transitions Open -> ${o.name}`);
        out(`  emits ${o.name} from input`);
        out('}');
    }
    for (const o of t.outcomes.filter(x => !x.joins)) {
        const names = followNames(t, o);
        o.targets.forEach((x, i) => {
            const ev = kase.events.find(e => e.name === x.event)!;
            const carried = o.fields.filter(f => ev.fields.some(y => y.name === f.name));
            // the first alternative whose condition holds: earlier conditions don't, its own does (the last has none)
            const earlier = o.targets.slice(0, i).map(y => ` or (${cst(y.condition)})`).join('');
            const own = x.condition ? ` or not (${cst(x.condition)})` : '';
            out('');
            out(`/// ${T} ended ${o.name}: ${C} follows with ${x.event}${x.condition ? ` when ${cst(x.condition)}` : i > 0 ? ' otherwise' : ''}, if it is still in ${S} (task ${T})`);
            out(`command ${names[i]} on ${C} internal${kase.frozen ? ' unfreezes' : ''} {`);
            for (const f of o.fields) out(`  ${f.name}: ${cst(f.type)}`);
            out(`  reactsTo ${T}.${o.name} { ${c} <- event.${c}${o.fields.map(f => `  ${f.name} <- event.${f.name}`).join('')} }`);
            out(`  skip when state != ${S}${earlier}${own}`);
            out(`  transitions ${S} -> ${ev.to}`);
            out(`  emits ${x.event}${carried.length ? ' from input' : ''}`);
            out('}');
        });
    }
    for (const e of leaving) {
        out('');
        out(`/// ${C} left ${S} (${e}): an open task is cancelled (task ${T})`);
        out(`command Cancel${T}${leaving.length > 1 ? 'On' + e : ''} on ${T} key (input.${c}) orStart internal unfreezes {`);
        out(`  ${c}: ${C}`);
        out(`  reactsTo ${C}.${e} { ${c} <- event.stream }`);
        out('  skip when state != Open');
        out('  transitions Open -> Cancelled');
        out('  emits Cancelled');
        out('}');
    }
    if (join) {
        const J = join.name, flag = `${t_}Done`;
        for (const o of t.outcomes.filter(x => x.joins)) {
            out('');
            out(`/// ${T} ended ${o.name}: it has joined; the last task to join completes the step (task ${T})`);
            out(`command Join${T}${o.name} on ${J} key (input.${c}) orStart internal {`);
            out(`  ${c}: ${C}`);
            out(`  reactsTo ${T}.${o.name} { ${c} <- event.${c} }`);
            out(`  skip when ${flag}`);
            out(`  emits ${T}Joined { ${flag} <- true }`);
            // it reads the state its first event left: this task's flag is set
            out(`  emits AllJoined when ${join.tasks.map(x => `${camel(x.name)}Done`).join(' and ')} { ${c} <- ${c} }`);
            out('}');
        }
    }
    out('');
    out(`/// The caller's ${T} tasks (task ${T})`);
    out(`list My${T}s of ${T} { columns ${c} sort default, assignee${deputy ? ', dueAt' : ''}, state  forCaller assignee  filter state }`);
    if (t.candidates) {
        out('');
        out(`/// The ${T} tasks offered to the caller, taken or not (task ${T})`);
        out(`list ${T}Inbox of ${T} { columns ${c} sort default, assignee${deputy ? ', dueAt' : ''}, state  forCaller candidates  filter state }`);
    }
    return lines.join('\n') + '\n';
}

function joinText(J: string, context: string, C: string, S: string, tasks: ast.TaskDecl[], joined: string, kase: Case): string {
    const c = camel(C);
    const flags = tasks.map(t => `${camel(t.name)}Done`);
    const lines: string[] = [`context ${context}`, ''];
    const out = (s = '') => lines.push(s);
    out(`/// ${C} in ${S}: which of its tasks (${tasks.map(t => t.name).join(', ')}) have joined in this round`);
    out(`aggregate ${J} {`);
    out(`  key ${c}`);
    out(`  ${c}: ${C}`);
    for (const f of flags) out(`  ${f}: Bool`);
    out(`  event Started { ${c}: ${C} }`);
    out(`  event Reset { ${flags.map(f => `${f}: Bool`).join('  ')} }`);
    for (const [i, t] of tasks.entries()) out(`  event ${t.name}Joined { ${flags[i]}: Bool }`);
    out(`  event AllJoined { ${c}: ${C} }`);
    out('}');
    for (const e of kase.entering) {
        out('');
        out(`/// ${C} entered ${S}: no task has joined in this round`);
        out(`command Reset${J}${kase.entering.length > 1 ? 'On' + e : ''} on ${J} key (input.${c}) orStart internal {`);
        out(`  ${c}: ${C}`);
        out(`  reactsTo ${C}.${e} { ${c} <- event.stream }`);
        out(`  emits Reset { ${flags.map(f => `${f} <- false`).join('  ')} }`);
        out('}');
    }
    out('');
    out(`/// Every task of ${C} in ${S} has joined: ${C} follows with ${joined}, if it is still in ${S}`);
    out(`command On${J} on ${C} internal${kase.frozen ? ' unfreezes' : ''} {`);
    out(`  reactsTo ${J}.AllJoined { ${c} <- event.${c} }`);
    out(`  skip when state != ${S}`);
    out(`  transitions ${S} -> ${kase.events.find(e => e.name === joined)!.to}`);
    out(`  emits ${joined}`);
    out('}');
    return lines.join('\n') + '\n';
}

/** Whether a node lies in a task's expansion (its document's path names the task). */
export const inExpansion = (path: string) => /~task-[A-Za-z0-9_]+\.tarol$/.test(path);
