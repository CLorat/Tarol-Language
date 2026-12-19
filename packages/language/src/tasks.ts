// Tasks (D-65): work a person does while a case is in a state. A `task` expands into the model text a person would write
// (the shape the workflow evaluation's style (b) proved, keyed by the case so that every check below is a keyed reaction and
// a model test can run it with `then reactions`):
//
//   aggregate <Task>   keyed by the case: Waiting initial, Open, one state per outcome, Cancelled; frozen once done
//   Open<Task>         reacts to each case event that enters the step, reads the case, opens (or reopens) the task
//   Escalate<Task>     with a deputy: after the due time hands an open task of the same round to the deputy
//   <outcome command>  one per outcome, keyed by the case, run by the assignee (`can work <Task>` in a role)
//   On<Task><Outcome>  the case follows the outcome with the event the outcome names, while it is still in the step
//   Cancel<Task>       reacts to each case event that leaves the step and cancels an open task
//   list My<Task>s     the caller's tasks
//
// The text goes through the same parser, checks and generators as the model's own; a diagnostic in it names the task.
import type { LangiumDocument } from 'langium';
import * as ast from './language/generated/ast.js';
import type { Diagnostic } from './build.js';

export interface TaskExpansion { path: string, text: string, file: string, line: number, task: string }

const camel = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cst = (n: { $cstNode?: { text: string } } | undefined) => n?.$cstNode?.text ?? '';
const lineOf = (n: ast.TaskDecl) => (n.$cstNode?.range.start.line ?? 0) + 1;

interface Found { task: ast.TaskDecl, file: string, context: string }

/** The `task` declarations of the parsed documents, with their file (as the caller names it) and context. */
export function tasksOf(documents: LangiumDocument[], pathOf: (d: LangiumDocument) => string): Found[] {
    return documents.flatMap(doc => {
        const f = doc.parseResult.value as ast.File;
        return f.declarations.filter(ast.isTaskDecl).map(task => ({ task, file: pathOf(doc), context: f.context }));
    });
}

/**
 * Checks each task against its case and writes its expansion. A task the checks refuse expands to nothing; its errors
 * explain why, in the model's words.
 */
export function expandTasks(documents: LangiumDocument[], found: Found[]): { expansions: TaskExpansion[], errors: Diagnostic[] } {
    const files = documents.map(d => d.parseResult.value as ast.File);
    const expansions: TaskExpansion[] = [];
    const errors: Diagnostic[] = [];
    for (const { task: t, file, context } of found) {
        const err = (message: string) => errors.push({ severity: 'error', message: `task ${t.name}: ${message}`, file, line: lineOf(t) });
        const before = errors.length;
        const inContext = files.filter(f => f.context === context);
        const decls = inContext.flatMap(f => f.declarations);
        const kase = decls.filter(ast.isAggregateDecl).find(a => a.name === t.case);
        if (!kase) { err(`${t.case} is no aggregate of ${context}`); continue; }
        if (kase.extern || kase.partial) { err(`${t.case} is ${kase.extern ? 'extern' : 'partial'}; a task's case is an aggregate the model writes`); continue; }
        const states = kase.members.filter(ast.isStatesDecl).flatMap(s => s.states.map(x => x.name));
        const events = kase.members.filter(ast.isEventDecl);
        const fields = kase.members.filter(ast.isField);
        if (!states.includes(t.step)) err(`${t.step} is no state of ${t.case} (${states.join(', ')})`);
        for (const [what, name] of [['assignee', t.assignee], ['deputy', t.deputy]] as const) {
            if (!name) continue;
            const f = fields.find(x => x.name === name);
            if (!f) err(`${what} <- ${name}: ${t.case} has no field ${name}`);
            else if (f.type.builtin !== 'User' || f.type.optional) err(`${what} <- ${name}: ${t.case}.${name} is ${cst(f.type)}; a task is assigned to a required User of its case`);
        }
        const reserved = new Set(['Waiting', 'Open', 'Cancelled']);
        const seen = new Set<string>();
        for (const o of t.outcomes) {
            if (reserved.has(o.name)) err(`outcome ${o.name}: the task has the state ${o.name} already; name the outcome otherwise`);
            if (seen.has(o.name)) err(`outcome ${o.name} is declared twice`);
            seen.add(o.name);
            const ev = events.find(e => e.name === o.event);
            if (!ev) err(`outcome ${o.name} emits ${o.event}: ${t.case} has no event ${o.event}`);
            else if (!ev.to || ev.to === t.step) err(`outcome ${o.name} emits ${o.event}: the event must move ${t.case} out of ${t.step} (-> <state>)`);
            else for (const f of ev.fields.filter(x => !x.type.optional && !o.fields.some(y => y.name === x.name)))
                err(`outcome ${o.name} emits ${o.event}, which needs ${f.name}: ask for it (outcome ${o.name} { ${cst(f)} } by …)`);
            if (o.fields.some(f => f.name === camel(t.case))) err(`outcome ${o.name}: ${camel(t.case)} names the case already`);
        }
        const entering = events.filter(e => e.to === t.step);
        if (entering.length === 0) err(`no event of ${t.case} moves to ${t.step}; nothing opens the task`);
        const outcomeEvents = new Set(t.outcomes.map(o => o.event));
        // the case events that leave the step: those of commands that may run in it and move elsewhere
        const leaving: string[] = [];
        for (const c of decls.filter(ast.isCommandDecl)) {
            if (c.creates || c.aggregate.$refText !== t.case) continue;
            const from = c.members.filter(ast.isTransitionsDecl).flatMap(x => x.from);
            if (!from.includes(t.step)) continue;
            for (const e of c.members.filter(ast.isEmitDecl)) {
                const ev = events.find(x => x.name === e.event);
                if (ev?.to && ev.to !== t.step && !outcomeEvents.has(ev.name) && !leaving.includes(ev.name)) leaving.push(ev.name);
            }
        }
        // the names the expansion declares are the task's
        const T = t.name;
        const written = [[T, 'aggregate'], [`My${T}s`, 'list'], ...entering.map(e => [`Open${T}${entering.length > 1 ? 'On' + e.name : ''}`, 'command']),
            ...(t.deputy ? [[`Escalate${T}`, 'command']] : []), ...t.outcomes.flatMap(o => [[o.command, 'command'], [`On${T}${o.name}`, 'command']]),
            ...leaving.map(e => [`Cancel${T}${leaving.length > 1 ? 'On' + e : ''}`, 'command'])];
        const taken = new Set(decls.flatMap(x => 'name' in x && typeof x.name === 'string' && !ast.isTaskDecl(x) ? [x.name] : []));
        for (const [name, kind] of written) if (taken.has(name!)) err(`${name} is declared already; the task writes a ${kind} of that name`);
        if (errors.length > before) continue;
        expansions.push({ path: `${file}~task-${t.name}.tarol`, text: expansion(t, context, entering.map(e => e.name), leaving, events, kase.members.some(ast.isFrozenDecl)), file, line: lineOf(t), task: t.name });
    }
    return { expansions, errors };
}

function expansion(t: ast.TaskDecl, context: string, entering: string[], leaving: string[], caseEvents: ast.EventDecl[], frozen: boolean): string {
    const C = t.case, c = camel(t.case), T = t.name, t_ = camel(t.name), S = t.step;
    const outcomes = t.outcomes.map(o => o.name);
    // without an event that leaves the step nothing cancels, and Tarol-Net refuses a state nothing reaches (TPRM017)
    const done = leaving.length ? [...outcomes, 'Cancelled'] : outcomes;
    const deputy = !!t.deputy;
    const lines: string[] = [`context ${context}`, ''];
    const out = (s = '') => lines.push(s);
    out(`/// ${cst(t).split('\n')[0]!.replace(/\s*\{\s*$/, '')}: the task (task ${T})`);
    out(`aggregate ${T} {`);
    if (t.labels) out(`  label ${cst(t.labels)}`);
    out(`  key ${c}`);
    out(`  ${c}: ${C}`);
    out('  assignee: User?');
    if (deputy) { out('  deputy: User?'); out('  dueAt: DateTime?'); }
    out(`  states Waiting initial, Open, ${done.join(', ')}`);
    out(`  frozen in ${done.join(', ')} raises ${T}Closed`);
    out(`  event Started { ${c}: ${C}  -> Waiting }`);
    out(`  event Opened { assignee: User${deputy ? '  deputy: User  dueAt: DateTime' : ''}  -> Open }`);
    if (deputy) out('  event Escalated { assignee: User }');
    for (const o of t.outcomes) out(`  event ${o.name} { ${c}: ${C}${o.fields.map(f => '  ' + cst(f)).join('')}  -> ${o.name} }`);
    if (leaving.length) out('  event Cancelled { -> Cancelled }');
    out(`  error ${T}Closed conflict en "The task is done."`);
    out(`  error NotYour${T} forbidden en "The task is someone else's."`);
    out('}');
    for (const e of entering) {
        out('');
        out(`/// ${C} entered ${S}: open the task, or reopen it for the next round (task ${T})`);
        out(`command Open${T}${entering.length > 1 ? 'On' + e : ''} on ${T} key (input.${c}) orStart internal unfreezes {`);
        out(`  ${c}: ${C}`);
        out(`  reactsTo ${C}.${e} { ${c} <- event.stream }`);
        out(`  reads ${C} at input.${c}`);
        out(`  transitions Waiting, ${done.join(', ')} -> Open`);
        out(`  emits Opened { assignee <- ${C}.${t.assignee}${deputy ? `  deputy <- ${C}.${t.deputy}  dueAt <- now + ${t.due}` : ''} }`);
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
    for (const o of t.outcomes) {
        const ev = caseEvents.find(e => e.name === o.event)!;
        const carried = o.fields.filter(f => ev.fields.some(x => x.name === f.name));
        out('');
        out(`/// ${T} ended ${o.name}: ${C} follows with ${o.event}, if it is still in ${S} (task ${T})`);
        out(`command On${T}${o.name} on ${C} internal${frozen ? ' unfreezes' : ''} {`);
        for (const f of carried) out(`  ${f.name}: ${cst(f.type)}`);
        out(`  reactsTo ${T}.${o.name} { ${c} <- event.${c}${carried.map(f => `  ${f.name} <- event.${f.name}`).join('')} }`);
        out(`  skip when state != ${S}`);
        out(`  transitions ${S} -> ${ev.to}`);
        out(`  emits ${o.event}${carried.length ? ' from input' : ''}`);
        out('}');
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
    out('');
    out(`/// The caller's ${T} tasks (task ${T})`);
    out(`list My${T}s of ${T} { columns ${c} sort default, assignee${deputy ? ', dueAt' : ''}, state  forCaller assignee  filter state }`);
    return lines.join('\n') + '\n';
}

/** The commands a person runs on a task (its outcomes): what `can work <Task>` grants. */
export const outcomeCommands = (t: ast.TaskDecl) => t.outcomes.map(o => o.command);

/** Whether a node lies in a task's expansion (its document's path names the task). */
export const inExpansion = (path: string) => /~task-[A-Za-z0-9_]+\.tarol$/.test(path);

