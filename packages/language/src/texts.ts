// Formatted text (D-95): what the model says a stored text allows, the checks that keep it where Tarol.RichText can hold it, and
// where a command's text ends up, which decides the rules it is held to. The generators read the same answers.
import { AstUtils, type AstNode } from 'langium';
import * as ast from './language/generated/ast.js';
import type * as ir from './ir.js';
import { columnType, storedRead, typeText } from './ir.js';
import type { Diagnostics } from './build.js';

export const isFormatted = (t: ir.TypeIR) => t.kind === 'builtin' && t.name === 'FormattedText';

const flags = ['lists', 'tables', 'images', 'bold', 'italic', 'webLinks'] as const;
/** The names a rule lists, and their form: what Tarol.RichText takes, so that a name it would refuse is refused here. */
const names: Readonly<Record<'targets' | 'paragraphStyles' | 'textStyles' | 'blocks' | 'inlines', { form: RegExp, example: string }>> = {
    targets: { form: /^(?!image$)[a-z][a-z0-9-]{0,39}$/, example: 'targets "machine"' },
    paragraphStyles: { form: /^[a-z][a-z0-9-]{0,39}$/, example: 'paragraphStyles "note"' },
    textStyles: { form: /^[a-z][a-z0-9-]{0,39}$/, example: 'textStyles "term"' },
    blocks: { form: /^[a-z][a-z0-9-]{0,19}\.[a-z][a-z0-9-]{0,39}$/, example: 'blocks "acme.check"' },
    inlines: { form: /^[a-z][a-z0-9-]{0,19}\.[a-z][a-z0-9-]{0,39}$/, example: 'inlines "acme.field"' }
};
const words = 'headings 1..2, lists, tables, images, bold, italic, webLinks, targets "…", paragraphStyles "…", textStyles "…", blocks "…", inlines "…", max 5000';

/**
 * The rules in the parentheses of a stored text, or that code has them. A word that is unknown, said twice or in another form is
 * reported and left out.
 */
export function textRules(f: ast.Field, d: Diagnostics): ir.TextRulesIR | 'code' | undefined {
    if (f.constraints.length === 0) return undefined;
    const found: Record<string, unknown> = {};
    const say = (at: AstNode, message: string) => d.error(at, `${f.name}: ${message}`);
    let inCode = false;
    for (const c of f.constraints) {
        const max = ast.isMaxConstraint(c);
        if (!max && !ast.isTextRule(c)) { say(c, `${c.$cstNode?.text.split(' ')[0]} is no rule of a formatted text (${words})`); continue; }
        const word = max ? 'max' : c.word;
        if (word in found || (word === 'rules' && inCode)) { say(c, `${word} is said twice`); continue; }
        if (max) {
            if (!/^[1-9]\d{0,8}$/.test(c.value)) say(c, `max is a whole number of characters (max 5000), not ${c.value}`);
            else found.max = Number(c.value);
            continue;
        }
        const plain = !c.code && c.min === undefined && c.keys.length === 0;
        if (word === 'rules') {
            if (c.code) inCode = true;
            else say(c, 'rules in code: the application says what the text allows; or say it here (' + words + ')');
        } else if (word === 'headings') {
            const from = Number(c.min), to = Number(c.max ?? c.min);
            if (c.min === undefined || from < 1 || to > 3 || from > to) say(c, 'headings names the levels a text may have, 1 to 3 (headings 1..2, headings 1)');
            else found.headings = Array.from({ length: to - from + 1 }, (_, i) => from + i);
        } else if ((flags as readonly string[]).includes(word)) {
            if (!plain) say(c, `${word} takes no value: it is allowed when it stands here`);
            else found[word] = true;
        } else if (Object.hasOwn(names, word)) {
            const { form, example } = names[word as keyof typeof names];
            const keys = c.keys.map(k => k.startsWith('"') ? JSON.parse(k) as string : k);
            const bad = keys.find(k => !form.test(k));
            if (keys.length === 0) say(c, `${word} names what is allowed (${example})`);
            else if (bad !== undefined) say(c, `${word} "${bad}": ${bad === 'image' ? 'a picture is allowed by images' : `a name is lowercase letters, digits and hyphens${example.includes('.') ? ', after the owner\'s name and a dot' : ''} (${example})`}`);
            else if (new Set(keys).size < keys.length) say(c, `${word} names one twice`);
            else found[word] = keys;
        } else say(c, `${word} is no rule of a formatted text (${words})`);
    }
    if (inCode) {
        if (f.constraints.length > 1) say(f, 'rules in code stands alone: either the model says what the text allows, or the code');
        return 'code';
    }
    const out: Record<string, unknown> = {};
    for (const k of ['headings', ...flags, ...Object.keys(names), 'max']) if (found[k] !== undefined) out[k] = found[k];
    return out as ir.TextRulesIR;
}

/** A command's input on its way into the store: the event's member it is copied to and the field that member sets. */
export interface TextWrite {
    emit: ir.EmitIR;
    event: ir.EventIR;
    member: ir.FieldIR;
    input: ir.FieldIR;
    /** The stored field, whose rules hold for the value. */
    field: ir.FieldIR;
    /** The entity the field belongs to; else the aggregate itself. */
    entity?: ir.EntityIR;
}

type Is = (t: ir.TypeIR) => boolean;
/** The stored fields of a type an event's member sets: the field of its name, and those an `apply f <- event.member` names. */
export const setBy = (fields: ir.FieldIR[], e: ir.EventIR, member: string, is: Is = isFormatted) => fields.filter(f => is(f.type) && !f.extern && (f.name === member
    || e.statements.some(st => st.kind === 'apply' && st.field === f.name && st.value.kind === 'path' && st.value.head === 'event' && st.value.segments.join('.') === member)));

/** Whether the model writes what the command does (`emits`), and so checks its texts, plans and places; else its code does. */
export const written = (a: ir.AggregateIR, cmd: ir.CommandIR) => !cmd.inCode && !cmd.does && !a.extern && !a.partial;

/** The texts of a command that the model writes into the store, in the order of its events. */
export const textWrites = (a: ir.AggregateIR, cmd: ir.CommandIR): TextWrite[] => storedInputs(a, cmd, isFormatted);

/** The inputs of a type that the model writes into the store, in the order of the command's events. */
export function storedInputs(a: ir.AggregateIR, cmd: ir.CommandIR, is: Is): TextWrite[] {
    if (!written(a, cmd)) return [];
    return cmd.emits.flatMap(emit => {
        const entity = emit.entity ? a.entities.find(x => x.name === emit.entity) : undefined;
        const event = (entity?.events ?? (emit.entity ? [] : a.events)).find(x => x.name === emit.event);
        return (event?.fields ?? []).filter(m => is(m.type)).flatMap(member => {
            const value = emit.mappings.find(m => m.field === member.name)?.value;
            const input = value?.kind === 'path' && value.head === 'input' && value.segments.length === 1 ? cmd.inputs.find(i => i.name === value.segments[0]) : undefined;
            return input && is(input.type) ? setBy(entity?.fields ?? a.fields, event!, member.name, is).map(field => ({ emit, event: event!, member, input, field, entity })) : [];
        });
    });
}

/** Whether a text of these rules can name something that has to be looked up before it is stored: a target, a picture, an own kind's data. */
export const looksUp = (r: ir.FieldIR['text']) => r !== undefined && r !== 'code' && !!(r.targets || r.images || r.blocks || r.inlines);
/** Whether the application has kinds of its own in a text of these rules. */
export const hasOwnKinds = (r: ir.FieldIR['text']) => r !== undefined && r !== 'code' && !!(r.blocks || r.inlines);

/** Whether texts of these rules may show a picture: the rules allow it, or only the application's code knows (rules in code, an own kind's data, no stored field). */
function showsPictures(rules: ir.FieldIR['text'][]): { sure: boolean, none: boolean } {
    const known = (r: ir.FieldIR['text']): r is ir.TextRulesIR => r !== undefined && r !== 'code';
    return { sure: rules.some(r => known(r) && !!r.images), none: rules.length > 0 && rules.every(r => known(r) && !r.images && !hasOwnKinds(r)) };
}

/** An event whose texts show pictures, and the members that hold them. `sure`: the rules allow pictures; else only the application's code knows. */
export interface PicturesInEvent { aggregate: ir.AggregateIR, event: ir.EventIR, members: ir.FieldIR[], sure: boolean }

const picturesIn = (a: ir.AggregateIR): PicturesInEvent[] => [{ fields: a.fields, events: a.events }, ...a.entities].flatMap(({ fields, events }) => events.flatMap(event => {
    const held = event.fields.filter(m => isFormatted(m.type)).map(member => ({ member, ...showsPictures(setBy(fields, event, member.name).map(f => f.text)) })).filter(x => !x.none);
    return held.length > 0 ? [{ aggregate: a, event, members: held.map(x => x.member), sure: held.some(x => x.sure) }] : [];
}));

/**
 * The events that keep the pictures of their texts (Tarol.Files' KeepFiles): every one whose text the model lets show some, and every
 * one where it can't tell: rules in code, the data of an own kind, a text that code puts into an event. Not an extern aggregate's: its
 * application may keep them already, in a scope of its own, and a second scope would refuse every picture.
 */
export const pictureEvents = (c: ir.ContextIR): PicturesInEvent[] => c.aggregates.filter(a => !a.extern).flatMap(picturesIn);

/**
 * The aggregates whose texts may show pictures that nothing generated keeps: an extern one, and one where a command in code takes a text
 * and the model has no event that holds one.
 */
export function picturesByHand(c: ir.ContextIR): ir.AggregateIR[] {
    return c.aggregates.filter(a => {
        const holders = [{ fields: a.fields, events: a.events }, ...a.entities];
        if (holders.some(x => x.events.some(e => e.fields.some(m => isFormatted(m.type))))) return a.extern && picturesIn(a).length > 0;
        return (a.extern && holders.some(x => x.fields.some(f => isFormatted(f.type) && !showsPictures([f.text]).none)))
            || c.commands.some(x => x.aggregate === a.name && !written(a, x) && x.inputs.some(i => isFormatted(i.type) && !showsPictures([rulesOfInput(a, x, i)]).none));
    });
}

/** The rules a form shows for a command's text: those of the field it is stored in; `code` where only the application knows them. */
export function rulesOfInput(a: ir.AggregateIR | undefined, cmd: ir.CommandIR, input: ir.FieldIR): ir.TextRulesIR | 'code' {
    if (!a) return 'code';
    if (written(a, cmd)) return textWrites(a, cmd).find(w => w.input === input)?.field.text ?? 'code';
    // the code writes it: a stored text of the same name is the one it means
    return a.fields.find(f => f.name === input.name && isFormatted(f.type))?.text ?? 'code';
}

export const placeOf = (n: AstNode | undefined): string => ast.isRecordDecl(n) ? `record ${n.name}` : ast.isOperationDecl(n) ? `the operation ${n.name}` : ast.isTaskOutcome(n) ? 'a task\'s outcome' : 'here';
const allowedAt = 'a formatted text is a field of an aggregate or entity, a member of its event or a command\'s input';

/**
 * A formatted text (D-95): Tarol.RichText's `FormattedText`. It stands where the server checks it against the text stored before, so
 * it is a field of an aggregate or entity, its event's member or a command's input; its rules are said once, at the stored field.
 */
export function checkFormattedTexts(contexts: ir.ContextIR[], files: ast.File[], d: Diagnostics) {
    const nodes = files.flatMap(x => AstUtils.streamAllContents(x).toArray());
    for (const r of nodes.filter(ast.isTextRule)) {
        const f = r.$container as AstNode & { name?: string };
        if (ast.isField(f) && ['FormattedText', 'PlanSheets', 'PlaceOnPlan'].includes(f.type.builtin ?? '')) continue;
        d.error(r, `${f.name}: unknown constraint ${r.word} (length, range, min, max, scale, count, pattern, email, notEmpty)`);
    }
    for (const t of nodes.filter(ast.isTypeRef)) {
        if (t.builtin !== 'FormattedText') continue;
        const f = t.$container;
        if (ast.isTypeRef(f)) { d.error(t, 'List<FormattedText> is not stored: one text has headings and lists of its own, or an entity holds one text each'); continue; }
        const owner = f.$container;
        if (!ast.isField(f) || !owner) { d.error(t, allowedAt); continue; }
        if (f.pii) d.error(f, `${f.name}: personal data in a formatted text isn't offered yet; keep it in a Text? pii beside it`);
        if (f.initial !== undefined || f.initialName !== undefined) d.error(f, `${f.name}: a formatted text has no initial value; a required one starts empty, an optional one absent`);
        const rules = f.constraints.length > 0;
        if (ast.isCommandDecl(owner) || ast.isEventDecl(owner)) {
            if (rules) d.error(f, `${owner.name}.${f.name}: what a text allows is said once, where it is stored (the aggregate's or entity's field); drop it here`);
            continue;
        }
        if (!ast.isAggregateDecl(owner) && !ast.isEntityDecl(owner)) d.error(f, `${f.name}: ${allowedAt}, not of ${placeOf(owner)}`);
    }
    const node = (is: (n: unknown) => boolean, context: string, name: string) =>
        files.filter(f => f.context === context).flatMap(x => x.declarations).find(x => is(x) && (x as { name?: string }).name === name) ?? files[0]!;
    for (const c of contexts) {
        for (const a of c.aggregates) checkStored(c, a, node(ast.isAggregateDecl, c.name, a.name), d);
        for (const cmd of c.commands) {
            checkCommand(c, cmd, node(ast.isCommandDecl, c.name, cmd.name), d);
            checkCopied(contexts, c, cmd, node(ast.isCommandDecl, c.name, cmd.name), d);
        }
        for (const l of c.lists) for (const name of new Set([...l.columns.map(x => x.name), ...l.filters])) {
            const t = columnType(c, l, name)?.type;
            if (t && isFormatted(t)) d.error(node(ast.isListDecl, c.name, l.name), `${l.name}: ${name} is a formatted text; a row holds none (its view shows it)`);
        }
        for (const f of c.findings) for (const col of f.plan?.columns ?? []) {
            const t = columnType(c, { name: f.code, aggregate: f.aggregate, columns: f.plan!.columns } as ir.ListIR, col.name)?.type;
            if (t && isFormatted(t)) d.error(files.filter(x => x.context === c.name).flatMap(x => x.declarations.filter(ast.isFindingDecl)).find(x => x.name === f.code) ?? files[0]!, `finding ${f.code} reads ${col.name}, a formatted text, which a row doesn't hold; write it in code`);
        }
        for (const t of c.tests) for (const s of t.steps) {
            if (s.kind === 'given' || s.kind === 'when') {
                const inputs = c.commands.find(x => x.name === s.command)?.inputs.filter(i => isFormatted(i.type)) ?? [];
                for (const v of s.values) if (inputs.some(i => i.name === v.field) && v.literal?.kind !== 'string' && v.literal?.kind !== 'null')
                    d.error(node(ast.isTestDecl, c.name, t.name), `${t.name}: ${s.command}.${v.field} is a formatted text; a test gives its words, which become one paragraph (${v.field} <- "Switch it off.")`);
                continue;
            }
            if (s.kind !== 'emits' && s.kind !== 'reads') continue;
            const events = c.aggregates.flatMap(a => [...a.events, ...a.entities.flatMap(e => e.events)]);
            const step = s.kind === 'emits' ? events.filter(e => e.name === s.event) : events;
            for (const v of s.values) if (v.literal?.kind !== 'null' && step.some(e => e.fields.some(x => x.name === v.field && isFormatted(x.type))))
                d.error(node(ast.isTestDecl, c.name, t.name), `${t.name}: ${v.field} is a formatted text; its parts have ids a test can't foresee, compare it in a test of the host`);
        }
    }
}

function checkStored(c: ir.ContextIR, a: ir.AggregateIR, at: AstNode, d: Diagnostics) {
    if (a.extern) return;
    for (const [owner, fields, events, name] of [[a, a.fields, a.events, a.name], ...a.entities.map(e => [e, e.fields, e.events, `${a.name}.${e.name}`])] as [ir.AggregateIR | ir.EntityIR, ir.FieldIR[], ir.EventIR[], string][]) {
        const formatted = (n: string) => fields.some(f => f.name === n && isFormatted(f.type));
        for (const f of fields.filter(x => isFormatted(x.type) && !x.extern)) {
            // a copy of another stored text (`apply issued <- text`) needs none: what is copied was checked
            if (!f.text && events.some(e => e.fields.some(m => setBy([f], e, m.name).length > 0)))
                d.error(at, `${name}.${f.name}: say what the text allows: ${f.name}: ${typeText(f.type)} (headings 1..2, lists, bold, max 5000); or (rules in code) where the application decides it`);
        }
        for (const m of owner.search ?? []) if (formatted(m.name)) d.error(at, `${name}: searchable ${m.name} is a formatted text; search reads text (write its words into a Text field in code: TextWords.Search)`);
    }
    for (const u of a.unique) for (const n of u.fields) if (a.fields.some(f => f.name === n && isFormatted(f.type))) d.error(at, `${a.name}: unique ${n} is a formatted text; a key is a single value`);
    for (const v of c.views.filter(x => x.aggregate === a.name)) if (v.title && a.fields.some(f => f.name === v.title && isFormatted(f.type))) d.error(at, `${v.name}: title ${v.title} is a formatted text; a title is one line of text`);
}

/**
 * A command that the model writes checks each of its texts against the stored one before it raises the event. So the text comes from
 * an input and goes into a field with rules, and what the rules let it name is looked up while the aggregate is loaded.
 */
function checkCommand(c: ir.ContextIR, cmd: ir.CommandIR, at: AstNode, d: Diagnostics) {
    const a = c.aggregates.find(x => x.name === cmd.aggregate);
    if (!a || !written(a, cmd)) return;
    const writes = textWrites(a, cmd);
    for (const e of cmd.emits) {
        const entity = e.entity ? a.entities.find(x => x.name === e.entity) : undefined;
        const event = (entity?.events ?? a.events).find(x => x.name === e.event);
        for (const m of event?.fields.filter(x => isFormatted(x.type)) ?? []) {
            const what = `${cmd.name}: ${e.entity ? e.entity + '.' : ''}${e.event}.${m.name}`;
            const value = e.mappings.find(x => x.field === m.name)?.value;
            if (!value || (value.kind === 'literal' && value.literal.kind === 'null')) continue;
            if (value.kind === 'path' && value.head !== 'input') {
                // the aggregate's own stored text was checked when it was saved
                if (value.segments.length === 0 && a.fields.some(f => f.name === value.head && isFormatted(f.type))) continue;
            }
            const input = value.kind === 'path' && value.head === 'input' ? cmd.inputs.find(i => i.name === value.segments[0]) : undefined;
            if (!input) { d.error(at, `${what}: a formatted text comes from an input or is a text ${a.name} stores already; anything else is implemented in code, which checks it`); continue; }
            const into = writes.filter(w => w.emit === e && w.member === m);
            if (into.length === 0) d.error(at, `${what} is stored in no field of ${entity?.name ?? a.name}, so no rules hold for it; add ${m.name}: ${typeText(m.type)} (…) to it`);
            if (into.some(w => w.field.text === 'code')) d.error(at, `${what}: the rules of ${into[0]!.field.name} are in code, so ${cmd.name} is implemented in code and checks the text with them (TextCheck.Check)`);
            if (entity && event!.role !== 'creates') d.error(at, `${what}: a text of an existing ${entity.name} is checked against the one it has, which the model doesn't find; implement ${cmd.name} in code`);
        }
    }
    for (const i of cmd.inputs.filter(x => isFormatted(x.type))) {
        const mine = writes.filter(w => w.input === i);
        if (mine.length === 0) {
            if (!JSON.stringify(cmd.emits).includes(`"head":"input","segments":["${i.name}"]`)) d.error(at, `${cmd.name}.${i.name} goes into no event, so nothing stores or checks it; remove it, or map it (emits … { ${i.name} <- input.${i.name} })`);
            continue;
        }
        if (new Set(mine.map(w => JSON.stringify(w.field.text))).size > 1) d.error(at, `${cmd.name}.${i.name} is stored in ${mine.map(w => w.field.name).join(' and ')}, whose rules differ; a form shows one set of rules, so give each an input of its own`);
    }
    const named = writes.find(w => looksUp(w.field.text));
    if (!named) return;
    // what a text names is looked up with the aggregate it is loaded for (Tarol-Net's ILoads<T, TData>): one load per command
    const why = `${cmd.name}.${named.input.name} may name things that are looked up first (${['targets', 'images', 'blocks', 'inlines'].filter(k => (named.field.text as Record<string, unknown>)[k]).join(', ')})`;
    if (cmd.kind === 'create') d.error(at, `${why}, and a command that creates ${a.name} loads nothing; create it without the text and write it with a command on ${a.name}`);
    else if (cmd.loads) d.error(at, `${why}, and the command loads ${cmd.loads.name} already; implement it in code`);
    else if (cmd.count) d.error(at, `${why}, and its guard asks a list already; a command loads data or asks a list, not both`);
    else if (storedRead(cmd)) d.error(at, `${why}, and the command reads the ${storedRead(cmd)!.aggregate} its ${a.name} names already; a change loads one thing beside its ${a.name}, so write the text with a command of its own`);
    else if (cmd.key || a.perTenant) d.error(at, `${why}: that needs a ${a.name} found by its id, not by ${cmd.key ? 'a key' : 'its tenant'}; implement it in code`);
}

/** What the rules of a copied text allow and those of the field it goes into don't, as the model writes it; pictures aside. */
function beyond(from: ir.TextRulesIR, to: ir.TextRulesIR): string[] {
    const more = (word: string, had: readonly (string | number)[] = [], has: readonly (string | number)[] = []) =>
        had.filter(x => !has.includes(x)).map(x => `${word} ${typeof x === 'number' ? x : `"${x}"`}`);
    return [...more('headings', from.headings, to.headings), ...flags.filter(k => k !== 'images' && from[k] && !to[k]),
        ...(Object.keys(names) as (keyof typeof names)[]).flatMap(k => more(k, from[k], to[k])),
        ...to.max !== undefined && !(from.max !== undefined && from.max <= to.max) ? [from.max === undefined ? `more than ${to.max} characters` : `max ${from.max}`] : []];
}

/**
 * A reaction has nobody who could write its text anew: what its command refuses, it refuses at every attempt. So a text it copies may
 * hold nothing that the command's field doesn't allow, and no picture, which belongs to the aggregate it was uploaded for.
 */
function checkCopied(contexts: ir.ContextIR[], c: ir.ContextIR, cmd: ir.CommandIR, at: AstNode, d: Diagnostics) {
    const r = cmd.reactsTo, a = c.aggregates.find(x => x.name === cmd.aggregate);
    const from = r && contexts.find(x => x.name === (r.context ?? c.name));
    const source = from?.aggregates.find(x => x.name === r!.aggregate), event = source?.events.find(e => e.name === r!.event);
    if (!r || !a || !source || !event || !written(a, cmd)) return;
    // the aggregate that raised the event changes itself: one scope, the pictures are its own
    const own = from === c && source === a && r.mappings.some(m => m.field === a.name.charAt(0).toLowerCase() + a.name.slice(1)
        && m.value.kind === 'path' && m.value.head === 'event' && m.value.segments.join('.') === 'stream');
    for (const m of r.mappings) for (const member of event.fields.filter(f => isFormatted(f.type) && JSON.stringify(m.value).includes(`"head":"event","segments":["${f.name}"]`))) {
        const rules = setBy(source.fields, event, member.name).map(f => f.text), { sure, none } = showsPictures(rules);
        const what = `${cmd.name}.${m.field} copies ${source.name}.${event.name}.${member.name}`;
        const never = `a picture belongs to the ${source.name} it was uploaded for, so ${a.name} can't keep it: the reaction fails at every attempt, and ${cmd.name} never happens`;
        if (!own && sure) d.error(at, `${what}, whose text may show pictures, and ${never}. Implement ${cmd.name} in code and leave the pictures out`);
        else if (!own && !none) d.warning(at, `${what}. Where your code lets that text show pictures: ${never}; then implement ${cmd.name} in code and leave them out`);
        for (const w of textWrites(a, cmd).filter(x => x.input.name === m.field)) {
            const more = [...new Set(rules.flatMap(x => x && x !== 'code' && w.field.text && w.field.text !== 'code' ? beyond(x, w.field.text) : []))];
            if (more.length > 0) d.error(at, `${what}, which may hold ${more.join(', ')}; ${w.field.name} of ${w.entity?.name ?? a.name} doesn't allow that, so the reaction fails at every attempt. Allow it there, or implement ${cmd.name} in code`);
        }
    }
}
