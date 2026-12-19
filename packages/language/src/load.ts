// Loading a model folder: every .tarol file below it, parsed, linked and built into the IR.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { EmptyFileSystem, URI, type AstNode, type LangiumDocument } from 'langium';
import { createTarolServices } from './module.js';
import { buildModel, Diagnostics, type Diagnostic } from './build.js';
import type { ModelIR } from './ir.js';
import { expandTasks, inExpansion, tasksOf } from './tasks.js';
import { calendarsOf, expandCalendars, inCalendarExpansion } from './calendars.js';

export interface LoadedModel { model: ModelIR, diagnostics: Diagnostic[], files: string[] }

function tarolFiles(root: string): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
        for (const name of readdirSync(dir).sort()) {
            const p = join(dir, name);
            if (statSync(p).isDirectory()) { if (name !== 'node_modules' && !name.startsWith('.')) walk(p); }
            else if (name.endsWith('.tarol')) out.push(p);
        }
    };
    walk(root);
    return out;
}

/** Loads the model from files given as (relative path, text); the tests and the CLI both come here. */
export async function loadTexts(texts: { path: string, text: string }[]): Promise<LoadedModel> {
    const files = texts.map(t => t.path);
    const first = await parse(texts);
    const found = tasksOf(first.documents, d => first.pathOf.get(d.uri.toString())!);
    const calendars = calendarsOf(first.documents, d => first.pathOf.get(d.uri.toString())!);
    if (found.length === 0 && calendars.length === 0) return { ...build(first), files };
    // a name only an expansion declares can't resolve before it is written: the parse errors alone
    if (first.parseErrors.length > 0) return { model: { contexts: [] }, diagnostics: first.parseErrors, files };
    // calendars (N-45) and tasks (D-65): their expansion is model text, parsed, checked and generated with the rest; its
    // diagnostics name the calendar or task
    const c = expandCalendars(first.documents, calendars);
    const t = expandTasks(first.documents, found);
    const expansions = [...c.expansions, ...t.expansions];
    // without an expansion what it serves can't be checked (nothing follows a task's outcomes): its errors alone
    if (c.errors.length + t.errors.length > 0) return { model: { contexts: [] }, diagnostics: [...c.errors, ...t.errors], files };
    const second = await parse([...texts, ...expansions.map(e => ({ path: e.path, text: e.text }))]);
    const loaded = build(second);
    const diagnostics = loaded.diagnostics.map(d => {
        const e = inExpansion(d.file) || inCalendarExpansion(d.file) ? expansions.find(x => x.path === d.file) : undefined;
        return e ? { ...d, file: e.file, line: e.line, message: `${e.kind ?? 'task'} ${e.task}: ${d.message}` } : d;
    });
    return { model: loaded.model, diagnostics, files };
}

interface Parsed { documents: LangiumDocument[], pathOf: Map<string, string>, texts: { path: string, text: string }[], parseErrors: Diagnostic[] }

async function parse(texts: { path: string, text: string }[]): Promise<Parsed> {
    const { shared } = createTarolServices(EmptyFileSystem);
    const documents: LangiumDocument[] = texts.map(t =>
        shared.workspace.LangiumDocumentFactory.fromString(t.text, URI.file('/model/' + t.path)));
    for (const doc of documents) shared.workspace.LangiumDocuments.addDocument(doc);
    await shared.workspace.DocumentBuilder.build(documents, { validation: false });
    const pathOf = new Map(documents.map((d, i) => [d.uri.toString(), texts[i]!.path]));
    const parseErrors: Diagnostic[] = [];
    for (const [i, doc] of documents.entries()) {
        const file = texts[i]!.path;
        for (const e of doc.parseResult.lexerErrors) parseErrors.push({ severity: 'error', message: e.message, file, line: e.line ?? 0 });
        for (const e of doc.parseResult.parserErrors) parseErrors.push({ severity: 'error', message: e.message, file, line: e.token.startLine ?? 0 });
    }
    return { documents, pathOf, texts, parseErrors };
}

function build({ documents, pathOf, texts, parseErrors }: Parsed): { model: ModelIR, diagnostics: Diagnostic[] } {
    const fileOf = (node: AstNode) => {
        let n: AstNode | undefined = node;
        while (n?.$container) n = n.$container;
        const doc = (n as { $document?: LangiumDocument } | undefined)?.$document;
        return doc ? pathOf.get(doc.uri.toString()) ?? '?' : '?';
    };
    const diagnostics = new Diagnostics(fileOf);
    const syntax: Diagnostic[] = [...parseErrors];
    for (const [i, doc] of documents.entries()) {
        const file = texts[i]!.path;
        for (const r of doc.references) {
            const err = r.error;
            // a plain name two aggregates declare doesn't resolve outside them (module.ts): say how to name one
            const hint = r.$refText.includes('.') ? '' : ` If two aggregates declare it, name one: <Aggregate>.${r.$refText}.`;
            if (err) syntax.push({ severity: 'error', message: err.message + hint, file, line: (r.$refNode?.range.start.line ?? 0) + 1 });
        }
    }
    if (syntax.length > 0) return { model: { contexts: [] }, diagnostics: syntax };
    const model = buildModel(documents, diagnostics);
    return { model, diagnostics: diagnostics.items };
}

export async function loadFolder(root: string): Promise<LoadedModel> {
    const files = tarolFiles(root);
    return loadTexts(files.map(f => ({ path: relative(root, f).split(sep).join('/'), text: readFileSync(f, 'utf8') })));
}
