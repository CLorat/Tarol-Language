// Plans and places (Tarol.Plans): what the model says a stored plan and a stored place allow, the checks that keep both where the
// server can hold them to it, and where a command's plan or place ends up. The generators read the same answers.
import { AstUtils, type AstNode } from 'langium';
import * as ast from './language/generated/ast.js';
import type * as ir from './ir.js';
import { columnType, declaredIn, exprText, isPlace, isPlan, kebab, storedRead, typeText } from './ir.js';
import type { Diagnostics } from './build.js';
import { looksUp, placeOf, setBy, storedInputs, textWrites, written, type TextWrite } from './texts.js';
import { existingEntities, existingEntity } from './typing.js';

/** Tarol.Plans' PlanLimits.MaxSheets. */
export const MAX_SHEETS = 50;

/** Whether a type is a plan or a place. */
export const onPlans = (t: ir.TypeIR) => isPlan(t) || isPlace(t);
const builtins = ['PlanSheets', 'PlaceOnPlan'];
/** A plan or a place that a value holds in a record: the record's member, as the model writes it (`Entry.drawing`). */
export interface PlanInRecord { name: string, type: ir.TypeIR }

/**
 * The plans and places inside a type's records, also of another context, in a list and in each other. None for a plan or a place itself.
 * What one allows is known only at run time (`rules in code`), so nothing generated checks it, keeps its pictures or tells a page about it.
 */
export function plansInRecords(t: ir.TypeIR, c: ir.ContextIR, contexts: ir.ContextIR[], seen: ir.RecordIR[] = []): PlanInRecord[] {
    if (t.kind === 'list') return plansInRecords(t.element, c, contexts, seen);
    if (t.kind !== 'record') return [];
    const owner = declaredIn(t, c, contexts), r = owner.records.find(x => x.name === t.name);
    if (!r || seen.includes(r)) return [];
    seen.push(r);
    return r.fields.flatMap(f => onPlans(f.type) ? [{ name: `${r.name}.${f.name}`, type: f.type }] : plansInRecords(f.type, owner, contexts, seen));
}

/** TrailerModel → trailer model: how a sentence names a thing. */
const spoken = (name: string) => kebab(name).replaceAll('-', ' ');
const a = (name: string) => `${/^[AEIOU]/i.test(name) ? 'an' : 'a'} ${name}`;
const and = (words: string[]) => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

// ---- what the model says at the field ----

/** What a stored plan allows. A rule that isn't `max 1` to `max 50` is reported and left out. */
function planRules(owner: string, f: ast.Field, d: Diagnostics): ir.PlanRulesIR {
    const rules: ir.PlanRulesIR = {};
    for (const c of f.constraints) {
        if (!ast.isMaxConstraint(c) || rules.max !== undefined) { d.error(c, `${owner}.${f.name}: a plan has one rule, max 1 to ${MAX_SHEETS}`); continue; }
        const max = /^[1-9]\d{0,8}$/.test(c.value) ? Number(c.value) : 0;
        if (max < 1 || max > MAX_SHEETS) d.error(c, `${owner}.${f.name}: max ${c.value}: a plan has 1 to ${MAX_SHEETS} sheets`);
        else rules.max = max;
    }
    return rules;
}

/** What a thing is called in the model: `room.building`, `this`. */
export const thingText = (t: ir.PlaceThingIR) => t.path.join('.') || 'this';

/** The things of `on room, room.building`. What names none is reported, and then the place has none: no other check asks about the rest. */
function placeThings(c: ir.ContextIR, owner: ir.AggregateIR, entity: ir.EntityIR | undefined, f: ast.Field, d: Diagnostics): ir.PlaceThingIR[] {
    const what = `${entity?.name ?? owner.name}.${f.name}`, things: ir.PlaceThingIR[] = [];
    const aggregate = (name: string) => c.aggregates.find(x => x.name === name);
    /** Follows references from an aggregate (or the record itself): each is one reference, stored there, to an aggregate of this context. */
    const follow = (at: AstNode, text: string, from: ir.AggregateIR, steps: string[], record: boolean): { to: ir.AggregateIR, fromEntity?: true } | undefined => {
        let to = from, fromEntity: true | undefined;
        for (const [i, step] of steps.entries()) {
            const own = record && i === 0 ? entity?.fields.find(x => x.name === step) : undefined;
            const field = own ?? to.fields.find(x => x.name === step);
            if (own) fromEntity = true;
            const path = [...record ? [] : [text.split('.').slice(0, -steps.length).join('.')].filter(x => x), ...steps.slice(0, i + 1)].join('.');
            const holder = record && i === 0 && entity ? entity.name : to.name;
            if (field?.type.kind === 'list') { d.error(at, `${what}: on ${text}: ${path} is a list; a place names one thing`); return undefined; }
            if (field?.type.kind !== 'id') { d.error(at, `${what}: on ${text}: ${holder} has no reference ${step}`); return undefined; }
            if (field.type.context !== c.name) { d.error(at, `${what}: on ${text}: ${field.type.aggregate} belongs to the context ${field.type.context}; a place is on a plan of its own context`); return undefined; }
            const next = aggregate(field.type.aggregate);
            if (!next) return undefined;
            to = next;
        }
        return { to, fromEntity };
    };
    for (const o of f.on!.things) {
        const steps = o.path === 'this' ? [] : o.path.split('.');
        if (steps[0] === 'this') { d.error(o, `${what}: on ${o.path}: this is the ${owner.name} itself; what it refers to starts at the field (on ${steps.slice(1).join('.')})`); continue; }
        const thing = follow(o, o.path, owner, steps, true);
        if (!thing) continue;
        if (things.some(t => thingText(t) === o.path)) { d.error(o, `${what}: ${o.path} stands there twice`); continue; }
        const at = thing.to, plans = at.fields.filter(x => isPlan(x.type));
        const example = (field: string) => `on ${o.path} with ${[...steps, field].join('.')}`;
        let sheets: ir.PlaceThingIR['sheets'] | undefined;
        if (o.sheets !== undefined) {
            const all = o.sheets.split('.'), starts = steps.every((x, i) => all[i] === x) && all.length > steps.length;
            if (!starts) {
                // what is there: a plan of the thing's own (the one that was named, if it is one), or of something it refers to
                const own = plans.find(x => x.name === all.at(-1)) ?? plans[0];
                const through = at.fields.flatMap(x => x.type.kind === 'id' && x.type.context === c.name ? [[x.name, aggregate(x.type.aggregate)?.fields.find(y => isPlan(y.type))?.name] as const] : []).find(x => x[1] !== undefined);
                const field = own?.name ?? through?.join('.');
                d.error(o, `${what}: with starts at the thing it is the plan of${field === undefined ? `; ${at.name} has no plan, and nothing it refers to has one` : ` (${example(field)})`}`);
                continue;
            }
            const rest = all.slice(steps.length), holder = follow(o, o.sheets, at, rest.slice(0, -1), false)?.to;
            if (!holder) continue;
            const field = holder.fields.find(x => x.name === rest.at(-1));
            if (!field || !isPlan(field.type)) { d.error(o, `${what}: ${o.sheets} is no PlanSheets`); continue; }
            sheets = { path: rest.slice(0, -1), aggregate: holder.name, field: field.name };
        } else if (plans.length === 1) sheets = { path: [], aggregate: at.name, field: plans[0]!.name };
        else if (plans.length > 1) { d.error(o, `${what}: ${at.name} has the plans ${and(plans.map(x => x.name))}; say which (${example(plans[0]!.name)})`); continue; }
        else { d.error(o, `${what}: ${at.name} has no plan; add plan: PlanSheets? to it, or say where its sheets are (${example('type.drawings')})`); continue; }
        // PlaceCheck stops at the first thing of an id: with other sheets for the same thing a good place would be refused
        const other = things.find(t => t.aggregate === at.name && [...t.sheets.path, t.sheets.field].join('.') !== [...sheets.path, sheets.field].join('.'));
        if (other) {
            const same = [...other.sheets.path, other.sheets.field], name = (path: string[]) => [...path, ...same].join('.');
            d.error(o, `${what}: ${thingText(other)} and ${o.path} are both ${a(at.name)}, so they take the same sheets: with ${name(other.path)}, with ${name(steps)}`);
            continue;
        }
        things.push({ path: steps, ...(thing.fromEntity ? { fromEntity: true as const } : {}), aggregate: at.name, sheets });
    }
    if (things.length < f.on!.things.length) return [];
    if (new Set(things.map(t => t.aggregate)).size > 1) for (const t of things) t.kind = t.aggregate;
    return things;
}

/** References of a record that have a plan, as an example of what a place may be on. */
function exampleThings(c: ir.ContextIR, owner: ir.AggregateIR, entity?: ir.EntityIR): string {
    const next = (fields: ir.FieldIR[], before: string[]): [string, ir.AggregateIR][] => fields.flatMap(f => {
        const to = f.type.kind === 'id' && f.type.context === c.name ? c.aggregates.find(x => x.name === (f.type as { aggregate: string }).aggregate) : undefined;
        return to ? [[[...before, f.name].join('.'), to] as [string, ir.AggregateIR]] : [];
    });
    const first = next([...entity?.fields ?? [], ...owner.fields], []);
    const planned = [...first, ...first.flatMap(([path, to]) => next(to.fields, [path]))].filter(([, to]) => to.fields.some(f => isPlan(f.type)));
    return planned.map(([path]) => path).join(', ') || 'room, room.building';
}

/**
 * Reads what each stored plan and place allows into the model, and gives a list with a place the columns `placeOf` and `placeSheet`
 * that it is filtered by. Before the other checks: they read columns and filters.
 */
export function resolvePlans(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    for (const file of files) for (const decl of file.declarations.filter(ast.isAggregateDecl)) {
        const c = contexts.find(x => x.name === file.context), owner = c?.aggregates.find(x => x.name === decl.name);
        if (!c || !owner) continue;
        for (const holder of [decl, ...decl.members.filter(ast.isEntityDecl)]) {
            const entity = ast.isEntityDecl(holder) ? owner.entities.find(e => e.name === holder.name) : undefined;
            for (const f of (holder.members as AstNode[]).filter(ast.isField)) {
                const field = (entity?.fields ?? owner.fields).find(x => x.name === f.name);
                if (!field) continue;
                if (f.type.builtin === 'PlanSheets') field.plan = planRules(holder.name, f, d);
                if (f.type.builtin === 'PlaceOnPlan' && f.on) field.place = placeThings(c, owner, entity, f, d);
                else if (f.type.builtin === 'PlaceOnPlan' && f.constraints.length > 0) {
                    const code = f.constraints.filter(x => ast.isTextRule(x) && x.word === 'rules' && x.code);
                    if (code.length > 0) field.place = 'code';
                    if (code.length === 0) d.error(f, `${holder.name}.${f.name}: a place has (on …) or (rules in code)`);
                    else if (f.constraints.length > 1) d.error(f, `${holder.name}.${f.name}: rules in code stands alone: either the model says what a place may be on, or the code`);
                }
            }
        }
    }
    for (const c of contexts) for (const l of c.lists) {
        const fields = c.aggregates.find(x => x.name === l.aggregate)?.fields ?? [];
        l.columns = l.columns.flatMap(col => {
            const f = col.copy || col.rollup ? undefined : fields.find(x => x.name === col.name);
            return f && isPlace(f.type) && !f.pii ? [col, ...(['of', 'sheet'] as const).map((part): ir.ColumnIR => ({
                name: `${f.name}${part === 'of' ? 'Of' : 'Sheet'}`, sort: false, descending: false, defaultSort: false, hidden: true, spot: { place: f.name, part }
            }))] : [col];
        });
        for (const col of l.columns) if (col.spot && !l.filters.includes(col.name)) l.filters.push(col.name);
    }
}

// ---- where a command's plan or place ends up ----

/** The plans and places of a command that the model writes into the store, in the order of its events; `tarol check` leaves one. */
export const planWrites = (owner: ir.AggregateIR, cmd: ir.CommandIR): TextWrite[] => storedInputs(owner, cmd, onPlans);

/** An event whose members hold plans, which keeps their pictures. */
export interface PlansInEvent { aggregate: ir.AggregateIR, event: ir.EventIR, members: ir.FieldIR[] }

/** The events that keep the pictures of their plans (Tarol.Files' KeepFiles). Not an extern aggregate's: its application has them. */
export const planEvents = (c: ir.ContextIR): PlansInEvent[] => c.aggregates.filter(x => !x.extern).flatMap(aggregate => aggregate.events.flatMap(event => {
    const members = event.fields.filter(f => isPlan(f.type));
    return members.length > 0 ? [{ aggregate, event, members }] : [];
}));

/** The aggregates with an event that may hold a plan in a record, and where: only the application's code knows its scope and keeps its pictures. */
export const planRecords = (c: ir.ContextIR, contexts: ir.ContextIR[]): { aggregate: ir.AggregateIR, events: string[], plans: string[] }[] => c.aggregates.flatMap(aggregate => {
    const events = [...aggregate.events, ...aggregate.entities.flatMap(e => e.events)]
        .map(event => ({ event, plans: event.fields.flatMap(f => plansInRecords(f.type, c, contexts)).filter(x => isPlan(x.type)).map(x => x.name) })).filter(x => x.plans.length > 0);
    return events.length > 0 ? [{ aggregate, events: events.map(x => `${x.event.entity ? `${x.event.entity}.` : ''}${x.event.name}`), plans: [...new Set(events.flatMap(x => x.plans))] }] : [];
});

/** The aggregates whose plans only the application's code stores: nothing is generated for an extern one's events. */
export const plansByHand = (c: ir.ContextIR) => c.aggregates.filter(x => x.extern && [...x.fields, ...x.events.flatMap(e => e.fields)].some(f => isPlan(f.type)));

// ---- a list's rows and a view's entries on a plan ----

/** The references a list's column is copied through, from the row's record: `roomBuilding` → room, building. Undefined for what is no reference. */
function columnPath(c: ir.ContextIR, l: ir.ListIR, name: string, seen: string[] = []): string[] | undefined {
    const col = l.columns.find(x => x.name === name);
    if (!col || col.rollup || col.spot || seen.includes(`${l.name}.${name}`)) return undefined;
    if (!col.copy) return [name];
    const own = c.lists.filter(x => x.aggregate === (c.aggregates.find(y => y.name === l.aggregate)?.fields.find(f => f.name === col.copy!.reference)?.type as { aggregate?: string } | undefined)?.aggregate);
    const from = own.find(x => x.name === col.copy!.list) ?? own.find(x => x.columns.some(y => y.name === col.copy!.member));
    const rest = from && columnPath(c, from, col.copy.member, [...seen, `${l.name}.${name}`]);
    return rest && [col.copy.reference, ...rest];
}

/** A list's column that holds the id of a place's thing; the row's own id for `this`. */
const thingColumn = (c: ir.ContextIR, l: ir.ListIR, t: ir.PlaceThingIR): string | undefined =>
    t.path.length === 0 ? 'id' : l.columns.find(x => columnPath(c, l, x.name)?.join('.') === t.path.join('.'))?.name;

/** The input by which an event names the entity it is on; none for an entity that the event makes. */
function entityInput(owner: ir.AggregateIR, emit: ir.EmitIR): string | undefined {
    const made = owner.entities.find(x => x.name === emit.entity)?.events.find(x => x.name === emit.event)?.role === 'creates';
    return !made && emit.at?.kind === 'path' && emit.at.head === 'input' ? emit.at.segments[0] : undefined;
}

/**
 * The field that a command's plan or place is stored in, and the input that names its entity. Where the application's code writes it, a
 * stored one of the same name is the one it means, as for a formatted text.
 */
export function storedIn(owner: ir.AggregateIR, cmd: ir.CommandIR, input: ir.FieldIR): { field: ir.FieldIR, entity?: ir.EntityIR, entry?: string } | undefined {
    if (!onPlans(input.type)) return undefined;
    if (!written(owner, cmd)) {
        const field = owner.fields.find(f => f.name === input.name && (isPlan(input.type) ? isPlan : isPlace)(f.type));
        return field && { field };
    }
    const w = planWrites(owner, cmd).find(x => x.input === input), entry = w?.entity && entityInput(owner, w.emit);
    return w && { field: w.field, ...(w.entity ? { entity: w.entity } : {}), ...(entry ? { entry } : {}) };
}

/**
 * The commands that set a stored place and take it off, where they need nothing but the place and the entity's id: what a page can do
 * by a click on the plan. The first of each in the model's order.
 */
export function placeCommands(c: ir.ContextIR, owner: ir.AggregateIR, field: ir.FieldIR, entity?: ir.EntityIR): Pick<ir.OnPlanIR, 'put' | 'takeOff' | 'entry'> {
    // the one entity that the command's events are on, which is the one it places: no other is changed or made beside it
    const named = (x: ir.CommandIR) => existingEntity(owner, x) && x.emits.every(e => e.entity === undefined || entityInput(owner, e) !== undefined) ? entityInput(owner, x.emits.find(e => e.entity === entity?.name)!) : undefined;
    const own = c.commands.filter(x => x.aggregate === owner.name && x.kind === 'change' && !x.internal && !x.reactsTo && !x.schedule && written(owner, x)
        && (!entity || (x.emits.some(e => e.entity === entity.name) && named(x) !== undefined)));
    const only = (x: ir.CommandIR, place?: ir.FieldIR) => x.inputs.every(i => i === place || (entity !== undefined && i.name === named(x)));
    const put = own.find(x => { const w = planWrites(owner, x).find(y => y.field === field && y.entity === entity); return !!w && only(x, w.input); });
    const takeOff = own.find(x => x.emits.length === 1 && only(x) && (x.emits[0]!.entity ?? '') === (entity?.name ?? '') && x.emits[0]!.mappings.length === 1
        && x.emits[0]!.mappings.every(m => {
            const ev = (entity ?? owner).events.find(e => e.name === x.emits[0]!.event);
            return m.value.kind === 'literal' && m.value.literal.kind === 'null' && !!ev && setBy((entity ?? owner).fields, ev, m.field, isPlace).includes(field);
        }));
    const entry = entity && (put ?? takeOff) ? named((put ?? takeOff)!) : undefined;
    return { ...(put ? { put: put.name } : {}), ...(takeOff ? { takeOff: takeOff.name } : {}), ...(entry ? { entry } : {}) };
}

/** Finds the place of `related Cameras on plan by room`, its things' columns and its commands. What is missing stays so: the checks say it. */
function relatedOnPlan(c: ir.ContextIR, v: ir.ViewIR, r: ir.ViewIR['related'][number], plan: ir.OnPlanIR) {
    const l = c.lists.find(x => x.name === r.list), owner = c.aggregates.find(x => x.name === l?.aggregate);
    if (!l || !owner) return;
    for (const f of owner.fields.filter(x => isPlace(x.type) && Array.isArray(x.place) && l.columns.some(y => y.name === x.name))) {
        const things = (f.place as ir.PlaceThingIR[]).map(t => thingColumn(c, l, t) ?? '');
        const on = (f.place as ir.PlaceThingIR[]).findIndex((t, i) => t.aggregate === v.aggregate && things[i] === r.column);
        if (on < 0) continue;
        Object.assign(plan, { place: f.name, on, things, ...placeCommands(c, owner, f) });
        return;
    }
}

/** Finds the place of `damages on plan`: the entities of the view's own record, which is what the place is on (`this`). */
function entriesOnPlan(c: ir.ContextIR, v: ir.ViewIR, e: ir.ViewIR['entries'][number]) {
    const owner = c.aggregates.find(x => x.name === v.aggregate), entity = owner?.entities.find(x => x.collection === e.field);
    for (const f of entity?.fields.filter(x => isPlace(x.type) && !x.pii && Array.isArray(x.place)) ?? []) {
        const things = f.place as ir.PlaceThingIR[], on = things.findIndex(t => t.path.length === 0);
        if (on < 0) continue;
        const name = entity!.fields.find(x => !x.pii && (x.type.kind === 'builtin' && x.type.name === 'String' || x.type.kind === 'value' && x.type.base === 'String'))?.name;
        // a thing two references away is no member of the view: the page can't tell it from a place that no longer counts
        const members = things.map(t => t.path.length === 0 ? 'id' : t.path.length === 1 && (t.fromEntity || v.fields.includes(t.path[0]!)) ? t.path[0]! : '');
        Object.assign(e.plan, { place: f.name, on, things: members, ...(name ? { name } : {}), ...placeCommands(c, owner!, f, entity) });
        return;
    }
}

// ---- the checks ----

const standsAt = (place: boolean) => place ? 'a place is a field of an aggregate or entity, a member of its event or of a record, or a command\'s input'
    : 'a plan is a field of an aggregate, a member of its event or of a record, or a command\'s input';
/** The one answer where a plan or a place can't stand: a sort, a key, a title, a search. */
const cannot = (where: string, f: { name: string, type: ir.TypeIR }, be: string) => isPlan(f.type) ? `${where}: ${f.name} is a plan; it can't be ${be}`
    : `${where}: ${f.name} can't be ${be}; filter by ${f.name}Of or ${f.name}Sheet`;

/** Plans and places stand where the server holds them to what the model says, and a command that takes one says all it needs. */
export function checkPlans(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    // after the other checks: they write out what `from input` maps
    for (const c of contexts) for (const v of c.views) {
        for (const r of v.related) if (r.plan) relatedOnPlan(c, v, r, r.plan);
        for (const e of v.entries) entriesOnPlan(c, v, e);
    }
    const nodes = files.flatMap(x => AstUtils.streamAllContents(x).toArray());
    for (const f of nodes.filter(ast.isField)) if (f.on && f.type.builtin !== 'PlaceOnPlan') d.error(f, `${f.name}: on … belongs to a PlaceOnPlan`);
    for (const t of nodes.filter(ast.isTypeRef)) if (builtins.includes(t.builtin ?? '')) checkType(t, contexts, d);
    for (const c of contexts) {
        const own = files.filter(f => f.context === c.name).flatMap(x => x.declarations);
        const node = (is: (n: unknown) => boolean, name: string) => own.find(x => is(x) && (x as { name?: string }).name === name) ?? files[0]!;
        for (const x of c.aggregates) checkStored(c, x, node(ast.isAggregateDecl, x.name), d);
        const tasks = own.filter(ast.isTaskDecl);
        for (const t of tasks) checkOutcomes(contexts, c, t, d);
        for (const cmd of c.commands) {
            checkCommand(c, cmd, node(ast.isCommandDecl, cmd.name), d);
            checkStart(contexts, c, cmd, node(ast.isCommandDecl, cmd.name), d);
            // an outcome that holds one is refused at the outcome, not at each command it becomes
            if (!tasks.some(t => t.name === cmd.aggregate || t.name === cmd.reactsTo?.aggregate)) checkRecords(contexts, c, cmd, node(ast.isCommandDecl, cmd.name), d);
        }
        for (const l of c.lists) checkColumns(contexts, c, l, node(ast.isListDecl, l.name), d);
        for (const v of c.views) checkOnPlan(c, v, node(ast.isViewDecl, v.name), d);
        for (const f of c.findings) for (const col of f.plan?.columns ?? []) {
            const t = columnType(c, { name: f.code, aggregate: f.aggregate, columns: f.plan!.columns } as ir.ListIR, col.name);
            const at = own.filter(ast.isFindingDecl).find(x => x.name === f.code) ?? files[0]!;
            const inside = t && plansInRecords(t.type, c, contexts).find(x => isPlan(x.type));
            if (inside) d.error(at, `finding ${f.code} reads ${col.name}, which holds a plan (${inside.name}), and a row doesn't hold one; write it in code`);
            else if (t && isPlan(t.type)) d.error(at, `finding ${f.code} reads ${col.name}, a plan, which a row doesn't hold; write it in code`);
            else if (t && isPlace(t.type) && (t.pii || c.aggregates.find(x => x.name === f.aggregate)?.fields.some(x => x.name === col.name && x.pii))) d.error(at, `finding ${f.code} reads ${col.name}, which is personal data and sealed; a row can't hold it`);
        }
        for (const t of c.tests) for (const s of t.steps) {
            const step = s.kind === 'given' || s.kind === 'when' ? { name: s.command, fields: c.commands.find(x => x.name === s.command)?.inputs ?? [], values: s.values }
                : s.kind === 'emits' ? { name: s.event, fields: c.aggregates.flatMap(x => [...x.events, ...x.entities.flatMap(e => e.events)]).filter(e => e.name === s.event).flatMap(e => e.fields), values: s.values }
                : s.kind === 'reads' ? { name: 'it', fields: c.aggregates.flatMap(x => [...x.events, ...x.entities.flatMap(e => e.events)]).flatMap(e => e.fields).filter(x => onPlans(x.type)), values: s.values } : undefined;
            for (const v of step?.values ?? []) {
                const f = step!.fields.find(x => x.name === v.field && onPlans(x.type));
                if (f && v.literal?.kind !== 'null') d.error(node(ast.isTestDecl, t.name), `${t.name}: ${step!.name}.${v.field} is ${isPlan(f.type) ? 'a plan' : 'a place'}; a model's test has no word for one, write it in a test of the host`);
            }
        }
        checkForms(c, name => node(ast.isCommandDecl, name), d);
    }
}

/**
 * A plan or a place in a record: of an application whose fields are defined at run time. The record doesn't say where it is stored or
 * on what, so the model can't say what the value allows, and every other rule would be stated and checked by nobody.
 */
function checkMember(f: ast.Field, r: ast.RecordDecl, d: Diagnostics) {
    const place = f.type.builtin === 'PlaceOnPlan', name = `${r.name}.${f.name}`, what = place ? 'a place' : 'a plan';
    const inCode = f.constraints.filter(x => ast.isTextRule(x) && x.word === 'rules' && x.code);
    if (f.pii) d.error(f, place ? `${name}: a record is sealed as a whole: mark the member that holds it pii, not its place` : `${f.name}: pictures are encrypted already; personal data isn't offered for a plan`);
    if (f.initial !== undefined || f.initialName !== undefined) d.error(f, `${f.name}: ${what} has no initial value; it starts absent`);
    if (f.on) d.error(f, `${name}: a record doesn't say what it is stored with, so on whose plan a place in it may be is known to the application only: write (rules in code)`);
    else if (inCode.length !== f.constraints.length) d.error(f, `${name}: what ${what} in a record allows is known to the application only: (rules in code) is the one rule there`);
    else if (inCode.length > 1) d.error(f, `${name}: rules in code is said twice`);
    else if (inCode.length === 0 && !r.extern) d.error(f, `${name}: nothing in the model checks ${what} in a record; say that the application's code does: ${f.name}: ${f.type.builtin}${f.type.optional ? '?' : ''} (rules in code)`);
}

/** Where the type is written: a field of an aggregate (a place also of an entity), its event's member, a command's input, a record's member. */
function checkType(t: ast.TypeRef, contexts: ir.ContextIR[], d: Diagnostics) {
    const place = t.builtin === 'PlaceOnPlan', f = t.$container, allowed = standsAt(place);
    // a behaviour of an extern aggregate takes what its C# declares
    if (ast.isParam(f) && ast.isBehaviourDecl(f.$container)) return;
    if (!ast.isField(f)) { d.error(t, `${ast.isTypeRef(f) ? `List<${t.builtin}>: ` : ''}${allowed}`); return; }
    const owner = f.$container, event = ast.isEventDecl(owner);
    if (ast.isRecordDecl(owner)) { checkMember(f, owner, d); return; }
    const holder = event ? owner.$container : owner;
    const entity = ast.isEntityDecl(holder) ? holder : undefined, aggregate = AstUtils.getContainerOfType(holder, ast.isAggregateDecl);
    if (!ast.isCommandDecl(owner) && !aggregate) { d.error(f, `${f.name}: ${allowed}, not of ${placeOf(owner)}`); return; }
    if (entity && !place) { d.error(f, `${entity.name}.${f.name}: a plan is a field of an aggregate; give ${entity.name} a place on its ${spoken(aggregate!.name)}'s plan, or make it an aggregate`); return; }
    if (f.pii && !place) d.error(f, `${f.name}: pictures are encrypted already; personal data isn't offered for a plan`);
    if (f.initial !== undefined || f.initialName !== undefined) d.error(f, `${f.name}: ${place ? 'a place' : 'a plan'} has no initial value; it starts absent`);
    if (ast.isCommandDecl(owner) || event) {
        if (ast.isCommandDecl(owner) && f.pii && !t.optional) d.error(f, `${owner.name}.${f.name}: that it is personal data is said where it is stored, and the input is required; drop pii here (${f.name}: ${t.builtin})`);
        if (!f.on && f.constraints.length === 0) return;
        const where = ast.isCommandDecl(owner) ? owner.aggregate.$refText.split('.').at(-1) : entity?.name ?? aggregate!.name;
        d.error(f, `${owner.name}.${f.name}: ${place ? 'on whose plan' : 'what a plan allows'} is said once, where it is stored (${where}.${f.name}); drop it here`);
        return;
    }
    if (aggregate!.extern || f.extern) return;
    const name = `${(holder as { name: string }).name}.${f.name}`;
    if (!t.optional) d.error(f, place ? `${name}: a record is there before it has a place; write PlaceOnPlan?` : `${name}: a record is there before it has a plan; write PlanSheets?`);
    if (place && !f.on && f.constraints.length === 0) {
        const c = contexts.find(x => x.name === AstUtils.getContainerOfType(f, ast.isFile)!.context), a = c?.aggregates.find(x => x.name === aggregate!.name);
        d.error(f, `${name}: say on whose plan it may be: ${f.name}: PlaceOnPlan? (on ${c && a ? exampleThings(c, a, a.entities.find(e => e.name === entity?.name)) : 'room'}); or (rules in code) where the application decides it`);
    }
}

function checkStored(c: ir.ContextIR, owner: ir.AggregateIR, at: AstNode, d: Diagnostics) {
    for (const part of [owner, ...owner.entities]) for (const m of part.search ?? []) {
        const f = part.fields.find(x => x.name === m.name);
        if (f && onPlans(f.type)) d.error(at, cannot(part.name, f, 'searchable'));
    }
    const field = (name: string) => owner.fields.find(x => x.name === name && onPlans(x.type));
    for (const n of owner.key) { const f = field(n); if (f) d.error(at, cannot(owner.name, f, 'a key')); }
    for (const u of owner.unique) for (const n of u.fields) { const f = field(n); if (f) d.error(at, cannot(owner.name, f, 'unique')); }
    for (const v of c.views.filter(x => x.aggregate === owner.name && x.title)) { const f = field(v.title!); if (f) d.error(at, cannot(v.name, f, 'a title')); }
}

/** A row holds a place as its JSON, with what it is on and its sheet beside it; it holds no plan, and nothing sealed. */
function checkColumns(contexts: ir.ContextIR[], c: ir.ContextIR, l: ir.ListIR, at: AstNode, d: Diagnostics) {
    for (const col of l.columns) {
        const t = columnType(c, l, col.name);
        const inside = t && plansInRecords(t.type, c, contexts).find(x => isPlan(x.type));
        if (inside) d.error(at, `${l.name}: ${col.name} holds a plan (${inside.name}); a row holds none (its view shows it)`);
        if (!t || !onPlans(t.type)) continue;
        const f = { name: col.name, type: t.type };
        if (isPlan(t.type)) d.error(at, `${l.name}: ${col.name} is a plan; a row holds none (its view shows it)`);
        else if (t.pii) d.error(at, `${l.name}: ${col.name} is personal data and sealed; a row can't hold it`);
        else if (col.copy) d.error(at, cannot(l.name, { name: col.copy.member, type: t.type }, `copied from a ${col.copy.reference}`));
        else if (col.sort) d.error(at, cannot(l.name, f, 'sorted'));
    }
    const column = (name: string) => l.columns.some(x => x.name === name) ? columnType(c, l, name)?.type : undefined;
    for (const [names, be] of [[l.filters, 'a filter'], [l.search, 'searched']] as const) for (const name of names) {
        const type = column(name);
        if (type && onPlans(type)) d.error(at, cannot(l.name, { name, type }, be));
    }
    for (const s of l.columns.filter(x => x.spot)) {
        if (l.columns.some(x => x !== s && x.name === s.name) || l.forCaller === s.name) d.error(at, `${l.name}: ${s.name} is the column that ${s.spot!.place} brings; name yours otherwise`);
    }
}

/** What a place hangs on that is stored in the record itself: the first reference to its thing, or to its sheets for `this`. */
const hangsOn = (things: ir.PlaceThingIR[]) => things.flatMap(t => { const first = t.path[0] ?? t.sheets.path[0]; return first === undefined ? [] : [{ field: first, fromEntity: !!t.fromEntity }]; });

/**
 * A command that the model writes holds its plan or place to what is stored and to the things as they are. So it comes from an input,
 * goes into one field, and what it is held to is loaded beside the aggregate, one thing per change. A command says what becomes of
 * every place and plan its events carry: a member without a value would take the thing off without a word.
 */
function checkCommand(c: ir.ContextIR, cmd: ir.CommandIR, at: AstNode, d: Diagnostics) {
    const owner = c.aggregates.find(x => x.name === cmd.aggregate);
    const inputs = cmd.inputs.filter(x => onPlans(x.type));
    if (!owner || !written(owner, cmd)) return;
    if (cmd.reactsTo) {
        for (const i of inputs) d.error(at, isPlan(i.type)
            ? `${cmd.name}.${i.name}: a picture belongs to the ${owner.name} it was uploaded for, so a reaction can't give it another's: it would fail at every attempt. Let a person give the plan, or implement ${cmd.name} in code`
            : `${cmd.name}.${i.name}: a reaction has nobody who could correct a place that isn't there any more: it would fail at every attempt. Let a person place it, or implement ${cmd.name} in code`);
        if (inputs.length > 0) return;
    }
    const writes = planWrites(owner, cmd), existing = existingEntity(owner, cmd);
    const literalNull = (v: ir.ExprIR) => v.kind === 'literal' && v.literal.kind === 'null';
    /** The stored field of the event's own record that a value is: `place`, for an entity `damage.place`; what makes an entity has none. */
    const stored = (e: ir.EmitIR, v: ir.ExprIR): ir.FieldIR | undefined => v.kind !== 'path' ? undefined
        : !e.entity ? v.segments.length === 0 ? owner.fields.find(f => f.name === v.head) : undefined
        : existing?.entity.name === e.entity && existing.entity.events.find(x => x.name === e.event)?.role !== 'creates' && v.head === existing.name && v.segments.length === 1 ? existing.entity.fields.find(f => f.name === v.segments[0]) : undefined;
    for (const e of cmd.emits) {
        const entity = e.entity ? owner.entities.find(x => x.name === e.entity) : undefined;
        const part = entity ?? owner, event = (entity?.events ?? (e.entity ? [] : owner.events)).find(x => x.name === e.event);
        if (!event) continue;
        const made = entity ? event.role === 'creates' : cmd.kind === 'create';
        for (const m of event.fields.filter(x => onPlans(x.type))) {
            const what = `${cmd.name}: ${e.entity ? e.entity + '.' : ''}${e.event}.${m.name}`, value = e.mappings.find(x => x.field === m.name)?.value;
            const into = setBy(part.fields, event, m.name, onPlans), stays = entity ? `${existing?.name ?? entity.name}.${into[0]?.name}` : into[0]?.name;
            if (!value) {
                // a required member without a value is refused already
                if (!made && m.type.optional && into.length > 0) d.error(at, `${what} has no value, so it would ${isPlan(m.type) ? 'remove the plan' : `take the ${spoken(part.name)} off`}: say ${m.name} <- ${stays} (it stays) or ${m.name} <- null`);
                continue;
            }
            if (literalNull(value)) continue;
            // its own stored one was checked when it was saved; into a field with the same rules
            const from = stored(e, value);
            if (from && into.every(f => JSON.stringify([f.plan, f.place]) === JSON.stringify([from.plan, from.place]))) continue;
            const input = value.kind === 'path' && value.head === 'input' ? inputs.find(i => i.name === value.segments[0]) : undefined;
            if (!input) { d.error(at, `${what} comes from an input or is null; anything else is implemented in code, which checks it`); continue; }
            if (into.length === 0) d.error(at, `${what} is stored in no field of ${part.name}, so nothing says ${isPlan(m.type) ? 'what it allows' : 'on whose plan it may be'}; add ${m.name}: ${typeText({ ...m.type, optional: true })}${isPlan(m.type) ? '' : ' (on …)'} to it`);
        }
    }
    for (const i of inputs) {
        const mine = writes.filter(w => w.input === i), what = `${cmd.name}.${i.name}`, plan = isPlan(i.type);
        if (mine.length === 0) {
            if (!JSON.stringify(cmd.emits).includes(`"head":"input","segments":["${i.name}"]`)) d.error(at, `${what} goes into no event, so nothing stores or checks it; remove it, or map it (emits … { ${i.name} <- input.${i.name} })`);
            continue;
        }
        const fields = [...new Set(mine.map(w => w.field))], w = mine[0]!, part = w.entity ?? owner;
        if (fields.length > 1) { d.error(at, `${what} is stored in ${and(fields.map(f => f.name))}; give each a command of its own`); continue; }
        // one place is held to one record: to what is stored in it, and to the things it names
        const records = [...new Set(mine.flatMap(x => x.entity ? [x.event.role === 'creates' ? `a new ${x.entity.name}` : `the ${x.entity.name}${x.emit.at ? ` at ${exprText(x.emit.at)}` : ''}`] : []))];
        if (records.length > 1) { d.error(at, `${what} goes to ${and(records)}; it is checked for one of them, so give each a command of its own`); continue; }
        const made = w.entity ? w.event.role === 'creates' : cmd.kind === 'create';
        const things = Array.isArray(w.field.place) ? w.field.place : [];
        if (cmd.kind === 'create') {
            d.error(at, plan ? `${what}: a picture is uploaded for something that is there; create ${owner.name} without it and give it with a command on ${owner.name}`
                : `${what}: a command that creates ${owner.name} loads nothing to check it with; create ${owner.name} without it and place it with a command on ${owner.name}`);
            continue;
        }
        if (!made && i.type.optional) {
            d.error(at, plan ? `${what} is optional: a request without it would remove the plan and every place on it. Write ${i.name}: PlanSheets (no sheets is an empty plan)`
                : `${what} is optional: a request without it, or with a misspelt name, would take the ${spoken(part.name)} off. Write ${i.name}: PlaceOnPlan${i.pii ? ' (without pii)' : ''}, and a command of its own that takes it off: emits ${w.entity ? w.entity.name + '.' : ''}${w.event.name}${existing && w.entity ? ` at ${exprText(existing.at)}` : ''} { ${w.member.name} <- null }`);
        }
        const late = made ? things.find(t => t.fromEntity) : undefined;
        if (late) d.error(at, `${what}: where it may be hangs on ${part.name}.${late.path[0]}, which isn't stored yet; place it with a command of its own`);
        // the things are loaded before the command's events: a place beside a new room would be held to the old one
        const set = (entity: boolean) => cmd.emits.filter(e => !!e.entity === entity && (!entity || e.entity === w.entity?.name)).flatMap(e => {
            const ev = (entity ? w.entity!.events : owner.events).find(x => x.name === e.event);
            // what an event only carries on, with its own stored value, stays as it is
            const keeps = (f: ir.FieldIR) => { const v = e.mappings.find(x => x.field === f.name)?.value; return !!v && stored(e, v)?.name === f.name; };
            return [...ev?.fields.filter(f => !keeps(f)).map(f => f.name) ?? [], ...ev?.statements.flatMap(st => st.kind === 'apply' ? [st.field] : []) ?? []];
        });
        const moved = late ? undefined : hangsOn(things).find(h => set(h.fromEntity).includes(h.field));
        if (moved) d.error(at, `${cmd.name} sets ${moved.field} and ${w.field.name} at once: the place would be checked with the ${moved.field} before; use two commands`);
        if (cmd.key || owner.perTenant || cmd.kind === 'orStart') d.error(at, `${what}: that needs ${a(owner.name)} found by its id; implement it in code`);
        const text = textWrites(owner, cmd).find(x => looksUp(x.field.text)), other = inputs.find(x => x !== i);
        const beside = other ? (inputs.indexOf(other) < inputs.indexOf(i) ? undefined : `takes ${i.name} and ${other.name}`)
            : text ? `takes ${i.name}, and its ${text.input.name} names things that are looked up` : cmd.loads ? `takes ${i.name} and loads ${cmd.loads.name}`
            : cmd.count ? `takes ${i.name}, and its guard ${cmd.count.guard} asks a list` : storedRead(cmd) ? `takes ${i.name} and reads the ${storedRead(cmd)!.aggregate} its ${owner.name} names` : undefined;
        if (beside) d.error(at, `${cmd.name}: ${beside}; one change loads one thing beside its ${owner.name}, so give each a command of its own`);
    }
    // the entity whose place is checked is found in the load, by what the caller sends
    for (const x of existingEntities(owner, cmd)) if (writes.some(w => w.entity === x.entity) && !(x.at.kind === 'path' && x.at.head === 'input')) d.error(at, `${cmd.name}: at ${exprText(x.at)}: a ${x.entity.name} that is placed is named by an input`);
}

/**
 * A command that the model writes would store a plan or a place in a record as it was sent: pictures that aren't there, sizes that a
 * request claims, a place on anything. So what brings one is implemented in code; only what is stored already may go on into an event.
 */
function checkRecords(contexts: ir.ContextIR[], c: ir.ContextIR, cmd: ir.CommandIR, at: AstNode, d: Diagnostics) {
    const owner = c.aggregates.find(x => x.name === cmd.aggregate);
    if (!owner || !written(owner, cmd)) return;
    const existing = existingEntity(owner, cmd);
    for (const e of cmd.emits) for (const m of (e.entity ? owner.entities.find(x => x.name === e.entity)?.events : owner.events)?.find(x => x.name === e.event)?.fields ?? []) {
        const inside = plansInRecords(m.type, c, contexts)[0], value = e.mappings.find(x => x.field === m.name)?.value;
        if (!inside || !value || (value.kind === 'literal' && value.literal.kind === 'null')) continue;
        if (value.kind === 'path' && (value.head === existing?.name || owner.fields.some(f => f.name === value.head))) continue;
        d.error(at, `${cmd.name}: ${e.entity ? `${e.entity}.` : ''}${e.event}.${m.name} may hold ${isPlan(inside.type) ? 'a plan' : 'a place'} (${inside.name}), whose rules are in code, so ${cmd.name} is implemented in code and checks it (${isPlan(inside.type) ? 'PlanCheck.Check' : 'PlaceCheck.Check'}): as the model writes it, it would be stored as it was sent`);
    }
}

/**
 * What starts by its key is there before the command's code runs: Started's required members are stored as they were sent, and the code
 * that compares with what is stored would find the sent value there already, and ask nothing of it.
 */
function checkStart(contexts: ir.ContextIR[], c: ir.ContextIR, cmd: ir.CommandIR, at: AstNode, d: Diagnostics) {
    const owner = c.aggregates.find(x => x.name === cmd.aggregate);
    if (cmd.kind !== 'orStart' || !cmd.key || !owner || owner.extern || owner.partial) return;
    for (const m of owner.events.find(x => x.name === 'Started')?.fields ?? []) {
        if (m.type.optional || owner.key.includes(m.name)) continue;
        const inside = plansInRecords(m.type, c, contexts)[0];
        if (!inside && !onPlans(m.type)) continue;
        const what = isPlan((inside ?? m).type) ? 'a plan' : 'a place';
        d.error(at, `${cmd.name}: starting ${owner.name} stores Started.${m.name} as it was sent, before any code can check it, and it ${inside ? `may hold ${what} (${inside.name})` : `is ${what}`}: leave ${m.name} out of Started, and let ${cmd.name}'s code store it in an event that follows`);
    }
}

/** An outcome's command, and the event with which the case follows it, are the model's: none of it can be implemented in code. */
function checkOutcomes(contexts: ir.ContextIR[], c: ir.ContextIR, t: ast.TaskDecl, d: Diagnostics) {
    for (const o of t.outcomes) for (const f of o.fields) {
        const type = c.commands.find(x => x.name === o.command)?.inputs.find(x => x.name === f.name)?.type, inside = type && plansInRecords(type, c, contexts)[0];
        if (inside) d.error(f, `outcome ${o.name} of ${t.name}: ${f.name} may hold ${isPlan(inside.type) ? 'a plan' : 'a place'} (${inside.name}), and the model writes what an outcome stores, so nothing would check it; store it with a command on ${t.case} that is implemented in code, before the outcome`);
    }
}

/** `related X on plan by …` and `<entries> on plan`: the view's record is what their places are on, and the page can tell where each stands. */
function checkOnPlan(c: ir.ContextIR, v: ir.ViewIR, at: AstNode, d: Diagnostics) {
    const words = new Map(ast.isViewDecl(at) ? at.members.flatMap(m => ast.isRelatedDecl(m) && m.plan ? [[`${m.list.$refText.split('.').at(-1)}.${m.column}`, m.plan]] : ast.isEntriesOnPlanDecl(m) ? [[m.entries, m.plan]] : []) as [string, string][] : []);
    const other = (key: string) => { const w = words.get(key); return w !== undefined && w !== 'plan' ? w : undefined; };
    for (const r of v.related.filter(x => x.plan)) {
        const where = `${v.name}: related ${r.list} on plan by ${r.column}`, said = other(`${r.list}.${r.column}`);
        if (said) { d.error(at, `${v.name}: related ${r.list} on ${said} by ${r.column}: only on plan`); continue; }
        const l = c.lists.find(x => x.name === r.list), owner = c.aggregates.find(x => x.name === l?.aggregate);
        // a list that isn't there, or doesn't filter the column, is refused already
        if (!l || !owner || !l.columns.some(x => x.name === r.column)) continue;
        const places = owner.fields.filter(f => isPlace(f.type));
        if (places.length === 0) { d.error(at, `${where}: ${owner.name} has no place (place: PlaceOnPlan? (on …))`); continue; }
        if (places.every(f => f.pii)) { d.error(at, `${where}: ${places[0]!.name} of ${owner.name} is personal data and sealed; a row can't hold it`); continue; }
        const known = places.filter(f => Array.isArray(f.place) && f.place.length > 0 && !f.pii);
        // a place that says nothing, or something wrong, about what it may be on is refused where it stands
        if (known.length === 0) { if (places.some(f => f.place === 'code')) d.error(at, `${where}: ${places[0]!.name} of ${owner.name} has things that are in code; write the page by hand`); continue; }
        // what is on this view's record: the field whose things name it by this column, or else the first
        const path = columnPath(c, l, r.column)?.join('.');
        const named = known.filter(x => (x.place as ir.PlaceThingIR[]).some(t => t.aggregate === v.aggregate && t.path.join('.') === path));
        const f = named.find(x => l.columns.some(y => y.name === x.name)) ?? named[0] ?? known[0]!;
        const things = f.place as ir.PlaceThingIR[];
        if (!things.some(t => t.aggregate === v.aggregate)) {
            const of = things.find(t => t.sheets.aggregate === v.aggregate);
            d.error(at, `${v.name}: a place of ${owner.name} is on ${a(of?.aggregate ?? things[0]?.aggregate ?? '…')}${of ? `, not on its ${spoken(v.aggregate).split(' ').at(-1)}` : `, not on ${a(v.aggregate)}`}; write it in the view of ${of?.aggregate ?? things[0]?.aggregate}`);
            continue;
        }
        if (!things.some(t => t.aggregate === v.aggregate && t.path.join('.') === path)) { d.error(at, `${v.name}: a place of ${owner.name} may be on ${things.map(thingText).join(', ')}; by names the column of one of them`); continue; }
        const lacking = things.filter(t => thingColumn(c, l, t) === undefined);
        const far = lacking.find(t => t.path.length > 2);
        if (far) { d.error(at, `${v.name}: ${r.list} on plan needs the column ${far.path.join('.')}: ${wayTo(c, l, far.path)}`); continue; }
        const missing = [...(l.columns.some(x => x.name === f.name) ? [] : [f.name]), ...lacking.map(t => t.path.length === 1 ? t.path[0]! : `${t.path[0]}${t.path[1]![0]!.toUpperCase()}${t.path[1]!.slice(1)} (${t.path.join('.')})`)];
        if (missing.length > 0) d.error(at, `${v.name}: ${r.list} on plan needs the column${missing.length > 1 ? 's' : ''} ${and(missing)}: with ${missing.length > 1 ? 'them' : 'it'} the page tells ${things.length > 1 ? `"on the ${spoken(things.at(-1)!.aggregate)}'s plan" from "no longer on a plan"` : 'where each one is'}`);
    }
    const owner = c.aggregates.find(x => x.name === v.aggregate);
    for (const e of v.entries) {
        const where = `${v.name}: ${e.field} on plan`, entity = owner?.entities.find(x => x.collection === e.field), said = other(e.field);
        if (said) { d.error(at, `${v.name}: ${e.field} on ${said}: only on plan`); continue; }
        if (v.entries.find(x => x.field === e.field) !== e) { d.error(at, `${where}: said twice`); continue; }
        if (!entity) { d.error(at, `${where}: ${e.field} are no entities of ${v.aggregate} (entity X in ${e.field} { … })`); continue; }
        if (!v.fields.includes(e.field)) { d.error(at, `${where}: the view doesn't show ${e.field}`); continue; }
        const places = entity.fields.filter(f => isPlace(f.type));
        if (places.length === 0) { d.error(at, `${where}: ${entity.name} has no place`); continue; }
        if (places.every(f => f.pii)) { d.error(at, `${where}: ${places[0]!.name} of ${entity.name} is personal data and sealed`); continue; }
        const known = places.filter(f => Array.isArray(f.place) && f.place.length > 0 && !f.pii);
        if (known.length === 0) { if (places.some(f => f.place === 'code')) d.error(at, `${where}: ${entity.name} has a place whose things are in code; write the page by hand`); continue; }
        if (e.plan.on < 0) { d.error(at, `${where}: a place of ${entity.name} may be on ${(known[0]!.place as ir.PlaceThingIR[]).map(thingText).join(', ')}, and this view shows ${a(v.aggregate)}; only what is on this stands on its plan`); continue; }
        const unknown = (known.find(f => f.name === e.plan.place)!.place as ir.PlaceThingIR[])[e.plan.things.indexOf('')];
        if (unknown) d.error(at, `${where}: the view doesn't show ${thingText(unknown)}, which a place may be on too${unknown.path.length > 1 ? `; ${unknown.path[0]} holds it, so write the page by hand` : `; show ${unknown.path[0]}`}`);
    }
}

/** How a list gets a column of something several references away: each list on the way copies the next one's. */
function wayTo(c: ir.ContextIR, l: ir.ListIR, path: string[]): string {
    const join = (x: string[]) => x[0]! + x.slice(1).map(s => s[0]!.toUpperCase() + s.slice(1)).join('');
    const adds: string[] = [];
    let list: ir.ListIR | undefined = l;
    for (let i = 0; i < path.length - 1 && list; i++) {
        adds.unshift(`${path[i]}.${join(path.slice(i + 1))} to ${list.name}`);
        const t: ir.TypeIR | undefined = c.aggregates.find(x => x.name === list!.aggregate)?.fields.find(f => f.name === path[i])?.type;
        list = t?.kind === 'id' ? c.lists.find(x => x.aggregate === t.aggregate) : undefined;
    }
    return `add ${adds.join(' and ')}`;
}

/** A step from a record to what one of its members names: whose member it is (`entity`: a member of the placed entity itself). */
export interface PlaceStep { aggregate: string, field: string, entity?: ir.EntityIR }

/** The steps from the record with a place to one of its things, and on from there to what stores the sheets. */
export function stepsTo(c: ir.ContextIR, owner: ir.AggregateIR, t: ir.PlaceThingIR, entity?: ir.EntityIR): { thing: PlaceStep[], sheets: PlaceStep[] } {
    const steps: PlaceStep[] = [];
    let at = owner;
    for (const [i, field] of [...t.path, ...t.sheets.path].entries()) {
        const own = i === 0 && t.fromEntity ? entity : undefined;
        steps.push({ aggregate: at.name, field, ...(own ? { entity: own } : {}) });
        const type = (own ?? at).fields.find(f => f.name === field)?.type;
        at = c.aggregates.find(x => type?.kind === 'id' && x.name === type.aggregate) ?? at;
    }
    return { thing: steps.slice(0, t.path.length), sheets: steps.slice(t.path.length) };
}

/** The fields a form reads to offer a plan: each reference on the way to the thing and on to its sheets, and the sheets. */
function needed(owner: ir.AggregateIR, t: ir.PlaceThingIR, c: ir.ContextIR, entity?: ir.EntityIR): { aggregate: string, field: string }[] {
    const { thing, sheets } = stepsTo(c, owner, t, entity);
    return [...[...thing, ...sheets].map(x => ({ aggregate: x.aggregate, field: x.entity?.collection ?? x.field })), { aggregate: t.sheets.aggregate, field: t.sheets.field }];
}

/**
 * A form offers a plan only from views its caller may read. Where no role that may run the command can read one, the form is of no use to
 * anybody: a warning, as a page of the application's own may give the plans. (A role that can't is often meant so.)
 */
function checkForms(c: ir.ContextIR, node: (name: string) => AstNode, d: Diagnostics) {
    for (const cmd of c.commands) {
        const owner = c.aggregates.find(x => x.name === cmd.aggregate);
        const w = owner && planWrites(owner, cmd).find(x => isPlace(x.input.type));
        if (!w || !Array.isArray(w.field.place) || w.field.place.length === 0 || !c.screens.some(s => !s.code && s.actions.includes(cmd.name))) continue;
        const roles = c.roles.filter(r => r.grants.some(g => g.action === 'execute' && g.targets.some(t => t.name === cmd.name)));
        const reads = (r: ir.RoleIR, n: { aggregate: string, field: string }) => c.views.some(v => v.aggregate === n.aggregate && v.fields.includes(n.field)
            && r.grants.some(g => g.action === 'read' && g.targets.some(t => (t.kind === 'view' && t.name === v.name) || (t.kind === 'aggregate' && t.name === v.aggregate && !v.restricted))));
        const ways = w.field.place.map(t => needed(owner!, t, c, w.entity));
        if (roles.length === 0 || roles.some(r => ways.some(way => way.every(n => reads(r, n))))) continue;
        const lacks = ways[0]!.find(n => !roles.some(r => reads(r, n))) ?? ways[0]!.find(n => !reads(roles[0]!, n))!;
        d.warning(node(cmd.name), `${cmd.name}: no role that may run it can read a view that shows ${lacks.aggregate}.${lacks.field}, so the default form can't offer a plan; show the field in a view, grant can read ${lacks.aggregate}, or give the page yours`);
    }
}
