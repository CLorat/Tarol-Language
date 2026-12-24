// A model that passes `tarol check` is one `tarol generate` writes (LANG-2, Atlas 64, Workbook WS-23): what a generator can't
// write is a diagnostic with the file and line of the test or command, never a JavaScript stack trace; what the model shows
// (`then state`, `then finding` and a step without the aggregate they need) is a check of its own. Every check here is
// triggered by a model that breaks it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generate } from '../packages/cli/src/generate.js';

const shop = `context Shop
aggregate Parcel {
  customer: String
  tags: List<String>
  states Open initial, Sent
  event Placed { customer: String  tags: List<String>  -> Open }
  event Shipped { -> Sent }
}
aggregate Desk perTenant { name: String  event Named { name: String } }
aggregate Shelf {
  key code
  code: String
  n: Int
  states Empty initial, Used
  event Started { code: String  -> Empty }
  event Filled { n: Int  -> Used }
}
command NameDesk on Desk { name: String  emits Named from input }
command PlaceParcel creates Parcel { customer: String  tags: List<String>  emits Placed from input }
command ShipParcel on Parcel { transitions Open -> Sent  emits Shipped }
command StampParcel on Parcel { reads Desk  emits Shipped }
command FillShelf on Shelf key (input.code) orStart { code: String  transitions Empty -> Used  emits Filled { n <- n + 1 } }
finding parcel-waits info about Parcel p
  when p.state == Open
  names p.customer
  en "{customer} waits"
role Clerk { can execute NameDesk, PlaceParcel, ShipParcel, StampParcel, FillShelf  can read Parcel, Desk, Shelf }
`;
const testLine = shop.split('\n').length;   // the line of `test T`, which follows the model
const place = 'given PlaceParcel { customer <- "ann"  tags <- [] } by ann';
const load = (steps: string) => loadTexts([{ path: 'shop.tarol', text: `${shop}test T {\n${steps}\n}\n` }]);
const errors = async (steps: string) => (await load(steps)).diagnostics.filter(x => x.severity === 'error').map(x => `${x.file}:${x.line}: ${x.message}`);
const at = `shop.tarol:${testLine}: T: `;

describe('tarol check says what the generated test needs', () => {
    it('accepts a state and a finding of what the test bound', async () => {
        for (const steps of [
            `  ${place}\n  then state Open\n  then finding parcel-waits`,
            `  ${place} -> one\n  ${place} -> two\n  then state Open of one\n  then finding parcel-waits on two\n  when ShipParcel on two by ann\n  then state Sent`,
            `  when FillShelf { code <- "a" } by ann -> shelf\n  then state Used\n  then state Used of shelf`,
            `  when FillShelf { code <- "a" } by ann\n  then no finding parcel-waits`
        ]) {
            expect(await errors(steps)).toEqual([]);
            const { model } = await load(steps);
            expect(() => generateNet(model)).not.toThrow();
        }
    });

    it('refuses then state without an aggregate the test bound (Atlas 64)', async () => {
        expect(await errors(`  when FillShelf { code <- "a" } by ann\n  then state Used`)).toEqual([
            `${at}then state Used needs an aggregate (of <binding>): FillShelf names no Shelf here; bind one (-> name on the step that creates, finds or starts it) and say then state Used of name`]);
        expect(await errors(`  ${place}\n  then state Open of other`)).toEqual([`${at}then state Open of other: the test binds no other (-> other on the step that creates it)`]);
        expect(await errors(`  when NameDesk { name <- "front" } by ann\n  then state Open`)).toEqual([
            `${at}then state Open: Desk is per tenant, which a test can't load; say what NameDesk emits (then emits)`]);
    });

    it('refuses then finding without an aggregate of the finding (Atlas 64)', async () => {
        expect(await errors(`  when FillShelf { code <- "a" } by ann\n  then finding parcel-waits`)).toEqual([
            `${at}then finding parcel-waits needs a Parcel (on <binding>): name the one a step creates, finds or starts (-> name), then say then finding parcel-waits on name`]);
        expect(await errors(`  when FillShelf { code <- "a" } by ann -> shelf\n  then no finding parcel-waits on shelf`)).toEqual([
            `${at}then finding parcel-waits on shelf: shelf is no Parcel the test bound`]);
    });

    it('refuses a step on an aggregate the test did not name, and a then before any step', async () => {
        expect(await errors('  when ShipParcel by ann\n  then state Sent')).toEqual([`${at}ShipParcel needs a Parcel (on <binding>)`]);
        expect(await errors(`  then state Open\n  ${place}`)).toEqual([`${at}a then before any given or when`]);
    });

    it('writes the test of a command that reads the tenant\'s aggregate, which is no input (Workbook WS-23)', async () => {
        const r = await load(`  given NameDesk { name <- "front" } by ann\n  ${place} -> parcel\n  when StampParcel on parcel by ann\n  then emits Shipped`);
        expect(r.diagnostics.filter(x => x.severity === 'error')).toEqual([]);
        const out = generateNet(r.model).get('Shop')!;
        expect([...out.files.values()].join('\n')).toContain('public sealed partial record StampParcel(Id<Parcel> Parcel)');
        expect([...out.tests.values()].join('\n')).toContain('await test.When(new StampParcel(parcel), Actor.User("ann"));');
    });
});

// what the checks don't know yet: a list where the input holds one text passes them, and the generator can't write it
const unchecked = `  given PlaceParcel { customer <- ["ann"]  tags <- [] } by ann\n  then state Open`;

describe('what a generator cannot write is a diagnostic', () => {
    it('names the test\'s file and line, and gives no output of that generator', async () => {
        const r = await load(unchecked);
        expect(r.diagnostics.filter(x => x.severity === 'error')).toEqual([]);
        expect(() => generateNet(r.model)).toThrow('T: a list value for a field of type string');
        const g = generate(r.model, { net: true, ui: true });
        expect(g.diagnostics).toEqual([{ severity: 'error', file: 'shop.tarol', line: testLine, message: 'the .NET generator can\'t write this: T: a list value for a field of type string' }]);
        expect(g.net).toBeUndefined();
        expect(g.ui?.has('tarol-ui.json')).toBe(true);
    });

    it('names the command\'s file and line', async () => {
        const r = await load(`  ${place}\n  then state Open`);
        // a guard no model gives (the checks refuse a name nothing declares): the generator can't type it
        const cmd = r.model.contexts[0]!.commands.find(x => x.name === 'ShipParcel')!;
        cmd.guards.push({ name: 'known', condition: { kind: 'path', head: 'nowhere', segments: [] }, inCode: false, error: { name: 'Unknown', context: 'Shop' }, docs: [] });
        const [d] = generate(r.model, { net: true, ui: false }).diagnostics;
        expect(d).toMatchObject({ severity: 'error', file: 'shop.tarol', line: shop.split('\n').findIndex(l => l.startsWith('command ShipParcel')) + 1 });
        expect(d!.message).toMatch(/^the \.NET generator can't write this: /);
    });

    it('says so when the generator itself is wrong, and gives the stack to who asks for it', async () => {
        const r = await load(`  ${place}\n  then state Open`);
        (r.model.contexts[0]!.tests[0]!.steps[0] as { values?: unknown }).values = undefined;   // no model gives this
        const seen: unknown[] = [];
        const [d] = generate(r.model, { net: true, ui: false }, e => seen.push(e)).diagnostics;
        expect(d).toMatchObject({ file: 'shop.tarol', line: testLine });
        expect(d!.message).toMatch(/^the \.NET generator stopped on this \(a mistake in tarol, not in the model; please report it\): /);
        expect(seen).toHaveLength(1);
    });
});

describe('the tarol command never ends in a stack trace', () => {
    const root = join(import.meta.dirname, '..');
    const tarol = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(root, 'packages', 'cli', 'src', 'main.ts'), ...args],
        { cwd: root, encoding: 'utf8', env: { ...process.env, TAROL_TRACE: '' } });
    const project = (steps: string, config = JSON.stringify({ net: 'net', ui: 'ui', skills: false })) => {
        const dir = mkdtempSync(join(tmpdir(), 'tarol-refusal-'));
        mkdirSync(join(dir, 'model'));
        writeFileSync(join(dir, 'model', 'shop.tarol'), `${shop}test T {\n${steps}\n}\n`);
        writeFileSync(join(dir, 'tarol.json'), config);
        return dir;
    };
    const stack = /^\s+at .+:\d+:\d+\)?$/m;

    it('check and generate report what the generator can\'t write, and generate writes nothing', () => {
        const dir = project(unchecked);
        for (const command of ['check', 'generate']) {
            const r = tarol(command, dir);
            expect(r.status).toBe(1);
            expect(r.stderr).toBe(`shop.tarol:${testLine}: error: the .NET generator can't write this: T: a list value for a field of type string\n1 error(s)\n`);
            expect(r.stderr).not.toMatch(stack);
        }
        expect(existsSync(join(dir, 'net'))).toBe(false);
        expect(existsSync(join(dir, 'ui'))).toBe(false);
    });

    it('checks only the generators the project uses', () => {
        expect(tarol('check', project(unchecked, JSON.stringify({ ui: 'ui' }))).status).toBe(0);
    });

    it('says in one line what the project has wrong, as the project\'s and not as a mistake in tarol', () => {
        const ok = `  ${place}\n  then state Open`;
        const lock = project(ok);
        writeFileSync(join(lock, 'tarol.lock.json'), '{');
        const model = project(ok, JSON.stringify({ model: 'nowhere' }));
        for (const [dir, says] of [[project(ok, '{ "net": '), /^error: tarol\.json: not valid JSON \(/], [lock, /^error: tarol\.lock\.json: not valid JSON \(/],
            [model, /^error: .*nowhere: no folder with the model/]] as const) {
            for (const command of ['check', 'generate']) {
                const r = tarol(command, dir);
                expect(r.status).toBe(1);
                expect(r.stderr.trim().split('\n')).toHaveLength(1);
                expect(r.stderr).toMatch(says);
                expect(r.stderr).not.toMatch(/mistake in tarol/);
                expect(r.stderr).not.toMatch(stack);
            }
        }
    });
});
