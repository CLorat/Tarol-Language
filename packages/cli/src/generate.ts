// What the generators write for a model, in memory; what one of them can't write, as diagnostics. `tarol check` runs this too,
// so a model that passes it is one `tarol generate` writes.
import { GeneratorRefusal, refusingAt, type Diagnostic, type ModelIR } from '@tarol/language';
import { generateNet, type NetOutput } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

export interface Generated { net?: Map<string, NetOutput>, ui?: Map<string, string>, diagnostics: Diagnostic[] }

/** A thrown value as a diagnostic: at the declaration it names (line 0: the model as a whole). */
export function refusal(e: unknown, what: string): Diagnostic {
    const r = e instanceof GeneratorRefusal ? e : undefined;
    const cause = r ? r.cause ?? r : e;
    const text = e instanceof Error ? e.message : String(e);
    // the generators refuse with a plain Error; anything else (a TypeError, …) is a mistake in the generator, not in the model
    const mistake = !(cause instanceof Error) || cause.constructor !== Error;
    return {
        severity: 'error', file: r?.source?.file ?? '', line: r?.source?.line ?? 0,
        message: mistake ? `${what} stopped on this (a mistake in tarol, not in the model; please report it): ${text}` : `${what} can't write this: ${text}`
    };
}

/** The stack of what a diagnostic of `refusal` came from, for a report (TAROL_TRACE=1 prints it). */
export function trace(e: unknown): string {
    const cause = e instanceof GeneratorRefusal ? e.cause ?? e : e;
    return cause instanceof Error ? cause.stack ?? cause.message : String(cause);
}

/**
 * Runs the generators the project uses; one that stops gives a diagnostic and no output. `searchVersions` are the contexts'
 * search index versions, counted in tarol.lock.json (D-78).
 */
export function generate(model: ModelIR, use: { net: boolean, ui: boolean }, onError: (e: unknown) => void = () => {}, searchVersions: Record<string, number> = {}): Generated {
    const out: Generated = { diagnostics: [] };
    const run = <T>(what: string, write: () => T): T | undefined => {
        try { return refusingAt(undefined, write); } catch (e) { onError(e); out.diagnostics.push(refusal(e, what)); return undefined; }
    };
    if (use.net) out.net = run('the .NET generator', () => generateNet(model, searchVersions));
    if (use.ui) out.ui = run('the UI generator', () => generateUi(model));
    return out;
}
