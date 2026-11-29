// Writing generated files: the generator owns exactly the files its manifest lists, never one a person wrote or edited.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const MANIFEST = 'tarol.generated.json';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export interface WriteResult { written: string[], removed: string[], unchanged: string[], problems: string[] }

/** Writes `files` below `root`; with `check`, writes nothing and reports every difference as a problem. */
export function writeGenerated(root: string, files: Map<string, string>, options: { check: boolean, force: boolean }): WriteResult {
    const manifestPath = join(root, MANIFEST);
    const previous: Record<string, string> = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')).files : {};
    const result: WriteResult = { written: [], removed: [], unchanged: [], problems: [] };
    const sorted = [...files.keys()].sort();
    for (const path of sorted) {
        const target = join(root, path);
        const text = files.get(path)!;
        const current = existsSync(target) ? readFileSync(target, 'utf8') : undefined;
        if (current === text) { result.unchanged.push(path); continue; }
        if (options.check) { result.problems.push(current === undefined ? `${path}: missing` : `${path}: stale`); continue; }
        if (current !== undefined && !(path in previous) && !options.force) {
            result.problems.push(`${path}: a file the generator didn't write is in the way (move it, or --force)`);
            continue;
        }
        if (current !== undefined && path in previous && hash(current) !== previous[path] && !options.force) {
            result.problems.push(`${path}: edited by hand since it was generated; move the change into a file of your own (or --force)`);
            continue;
        }
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
        result.written.push(path);
    }
    for (const path of Object.keys(previous).sort()) {
        if (files.has(path)) continue;
        const target = join(root, path);
        if (options.check) { if (existsSync(target)) result.problems.push(`${path}: no longer generated`); continue; }
        if (existsSync(target)) {
            if (hash(readFileSync(target, 'utf8')) !== previous[path] && !options.force) { result.problems.push(`${path}: no longer generated but edited by hand; delete it yourself`); continue; }
            rmSync(target);
        }
        result.removed.push(path);
    }
    if (!options.check && result.problems.length === 0) {
        const manifest = { generator: 'tarol', files: Object.fromEntries(sorted.map(p => [p, hash(files.get(p)!)])) };
        const text = JSON.stringify(manifest, null, 2) + '\n';
        mkdirSync(root, { recursive: true });
        if (!existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== text) writeFileSync(manifestPath, text);
    }
    if (options.check && existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')).files as Record<string, string>;
        const want = Object.fromEntries(sorted.map(p => [p, hash(files.get(p)!)]));
        if (JSON.stringify(manifest) !== JSON.stringify(want)) result.problems.push(`${MANIFEST}: stale`);
    } else if (options.check) result.problems.push(`${MANIFEST}: missing`);
    return result;
}
