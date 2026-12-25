// Proves that running the models' tests checks something: breaks a rule of the rentals model, and a test must fail.
import { readFileSync } from 'node:fs';
import { loadFolder, loadTexts } from '../../../../packages/language/src/index.ts';
import { World } from '../src/interp.ts';
import { standIns } from '../src/standins.ts';
const root = new URL('../../../../examples/rentals/model/', import.meta.url).pathname;
const files = (await loadFolder(root)).files.map(path => ({ path, text: readFileSync(root + path, 'utf8') }));
const breaks: [string, RegExp, string][] = [['the overdue check comes too early', /startedAt \+ 1 d/, 'startedAt + 9 d'], ['the fee is another', /fee <- 50/, 'fee <- 51'], ['an active bike cannot come back', /transitions Active, Overdue -> Returned/, 'transitions Overdue -> Returned']];
let missed = 0;
for (const [what, from, to] of breaks) {
    const changed = files.map(f => ({ ...f, text: f.text.replace(from, to) })), touched = changed.some((f, i) => f.text !== files[i]!.text);
    const { model } = await loadTexts(changed), failed = model.contexts.flatMap(c => c.tests.filter(t => { try { return !new World(model, standIns).test(c.name, t).ok; } catch { return true; } }).map(t => t.name));
    if (!touched || !failed.length) missed++;
    console.log(`${what}: ${touched ? failed.length ? 'caught by ' + failed.join(', ') : 'NOT CAUGHT' : 'nothing to break found'}`);
}
process.exit(missed ? 1 : 0);
