// Global search (ThermoSphere gap 50, D-54): `searchable title name, notes weight C, owner exact` in an aggregate or an entity
// writes Tarol.Search's attributes on the members, [Searchable] on the class, `<Context>Search.Add<Context>()` for the host's
// one AddSearch, and the manifest's `search` (a hit's type → the aggregate whose page opens it). `tarol check` refuses what
// Tarol.Search can't index, personal data as text, and a read condition that isn't an owner field.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTexts, lockOf, type LockFile } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const model = (search: string, entity = '', role = 'role Clerk { can read Ticket }', extra = '') => `context Desk
value Subject: String (length 1..80)
enum Channel: Phone, Mail
record Step { text: String }
aggregate Ticket {
  owner: User
  number: Int
  subject: Subject
  reason: String
  channel: Channel
  tags: List<String>
  steps: List<Step>
  subjects: List<Subject>
  reference: Guid
  closedAt: DateTime?
  remark: String?
  contact: String? pii
  derived summary: String = reason
  derived subjectTexts: List<String> = map(subjects, x => "" + x)
  ${search}
  states Open initial
  entity Call in calls {
    caller: String? pii
    topic: String
    ${entity}
    event Logged creates { caller: String? pii  topic: String }
  }
  event Opened { owner: User  number: Int  subject: Subject  reason: String  channel: Channel  tags: List<String>  steps: List<Step>  reference: Guid  contact: String? pii  -> Open }
}
${role}
${extra}`;

const load = async (search: string, entity = '', role?: string, extra?: string) => {
    const r = await loadTexts([{ path: 'desk.tarol', text: model(search, entity, role, extra) }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
};

const files = async (search: string, entity = '', role?: string) => {
    const { errors, model } = await load(search, entity, role);
    expect(errors).toEqual([]);
    return generateNet(model).get('Desk')!.files;
};

describe('searchable', () => {
    it('marks the class and the members: a title weighs A, a member B unless it says, personal data exact', async () => {
        const f = await files('searchable title subject, reason, channel weight C, tags weight D, contact exact, summary weight A', 'searchable title topic, caller exact');
        const root = f.get('Tickets/Ticket.Aggregate.cs')!;
        expect(root).toContain('[Searchable]\npublic partial class Ticket : AggregateRoot<Ticket>');
        expect(root).toContain('[SearchTitle, Searchable(SearchWeight.A)] public Subject Subject { get; private set; }');
        expect(root).toContain('[Searchable] public string Reason { get; private set; } = "";');
        expect(root).toContain('[Searchable(SearchWeight.C)] public Channel Channel { get; private set; }');
        expect(root).toContain('[Searchable(SearchWeight.D)] public IReadOnlyList<string> Tags { get; private set; } = [];');
        expect(root).toContain('[PersonalData, Searchable(Exact = true)] public string? Contact { get; private set; }');
        expect(root).toContain('[Searchable(SearchWeight.A)] public string Summary => Reason;');
        expect(root).toContain('public int Number { get; private set; }');
        expect(root).not.toContain('SearchAudience');
        const entity = f.get('Tickets/Call.Entity.cs')!;
        expect(entity).toContain('[PersonalData, Searchable(Exact = true)] public string? Caller { get; private set; }');
        expect(entity).toContain('[SearchTitle, Searchable(SearchWeight.A)] public string Topic { get; private set; } = "";');
        expect(f.get('Desk.Search.cs')).toContain('return search.Add<Ticket>();');
        expect(f.get('Desk.Usings.cs')).toContain('global using Tarol.Results;\nglobal using Tarol.Search;\nglobal using Tarol.Security;');
    });

    it('marks the class of an aggregate whose entities alone are searchable', async () => {
        const f = await files('', 'searchable topic');
        expect(f.get('Tickets/Ticket.Aggregate.cs')).toContain('[Searchable]\npublic partial class Ticket');
        expect(f.get('Desk.Search.cs')).toContain('search.Add<Ticket>()');
    });

    it('writes nothing for search without searchable', async () => {
        const f = await files('');
        expect(f.has('Desk.Search.cs')).toBe(false);
        expect(f.get('Desk.Usings.cs')).not.toContain('Tarol.Search');
        expect([...f.values()].some(t => t.includes('Searchable'))).toBe(false);
        expect(JSON.parse(generateUi((await load('')).model).get('tarol-ui.json')!).search).toBeUndefined();
    });

    it('restricts the hits of a role that reads its own items by the owner field and the roles that read every one', async () => {
        const f = await files('searchable title subject', '', 'role Clerk { can read Ticket where owner == currentUser }  role Lead claim "lead" { can read Ticket }');
        expect(f.get('Tickets/Ticket.Aggregate.cs')).toContain('[SearchAudience] public IReadOnlyList<string> SearchAudience => [Owner, "lead"];');
    });

    it('lists each document type with the aggregate that opens it in the manifest', async () => {
        const { model } = await load('searchable title subject', 'searchable topic');
        const ui = generateUi(model);
        expect(JSON.parse(ui.get('tarol-ui.json')!).search).toEqual({ ticket: 'Ticket', 'ticket.call': 'Ticket' });
        expect(ui.get('screens.ts')).toContain('export const search: Readonly<Record<string, string>> = {\n  ticket: "Ticket",\n  "ticket.call": "Ticket"\n};');
    });

    it('refuses members without text, a title that is no single text, and optional fields', async () => {
        expect((await load('searchable number')).errors).toEqual(['Ticket: searchable number: Int has no text to find (String, Text, a value of them, an enum, a list of these)']);
        expect((await load('searchable reference, steps, owner')).errors).toEqual([
            'Ticket: searchable reference: Guid has no text to find (String, Text, a value of them, an enum, a list of these)',
            'Ticket: searchable steps: List<Step> has no text to find (String, Text, a value of them, an enum, a list of these)',
            'Ticket: searchable owner: User has no text to find (String, Text, a value of them, an enum, a list of these)'
        ]);
        expect((await load('searchable title channel')).errors).toEqual(['Ticket: searchable channel: a title is one text (String, Text or a value of them), not Channel']);
        expect((await load('searchable title tags')).errors).toEqual(['Ticket: searchable tags: a title is one text (String, Text or a value of them), not List<String>']);
        expect((await load('searchable remark')).errors).toEqual(['Ticket: searchable remark: an optional field is an Option, which Tarol.Search indexes as "Some(…)" (N-34); make it required, or derive a required text from it']);
        expect((await load('searchable closedAt')).errors).toEqual(['Ticket: searchable closedAt: DateTime? has no text to find (String, Text, a value of them, an enum, a list of these)']);
    });

    it('takes a list of a text value or of an enum, each value indexed by its text (N-35, L5)', async () => {
        expect((await load('searchable subjects')).errors).toEqual([]);
        const root = (await files('searchable subjects')).get('Tickets/Ticket.Aggregate.cs')!;
        expect(root).toMatch(/\[Searchable\] public \S*List<Subject> Subjects/);
        expect((await load('searchable subjects, subjectTexts')).errors).toEqual([]);
        expect((await load('searchable title subjects')).errors).toEqual(['Ticket: searchable subjects: a title is one text (String, Text or a value of them), not List<Subject>']);
    });

    it('refuses personal data as text or as a title, exact lists, and an exact value with a weight', async () => {
        expect((await load('searchable contact')).errors).toEqual(['Ticket: searchable contact: personal data is searchable only as an exact value (contact exact), never as text']);
        expect((await load('', 'searchable caller')).errors).toEqual(['Ticket.Call: searchable caller: personal data is searchable only as an exact value (caller exact), never as text']);
        expect((await load('searchable title contact exact')).errors).toEqual(['Ticket: searchable contact: personal data can\'t title a hit (the title is shown and indexed in clear)']);
        expect((await load('searchable tags exact')).errors).toEqual(['Ticket: searchable tags exact: a list has no single value to match']);
        expect((await load('searchable contact weight A exact')).errors).toEqual(['Ticket: searchable contact exact: an exact value has no weight; drop weight A']);
        expect((await load('searchable title reason exact')).errors).toEqual(['Ticket: searchable reason: a title is found as text; drop exact']);
    });

    it('refuses an unknown weight or member, a member twice, two titles and two searchable lines', async () => {
        expect((await load('searchable reason weight E')).errors).toEqual(['Ticket: searchable reason weight E: a weight is A, B, C or D']);
        expect((await load('searchable reasons')).errors).toEqual(['Ticket: searchable reasons: Ticket has no field or derived member reasons']);
        expect((await load('searchable reason, reason')).errors).toEqual(['Ticket: searchable reason: named twice']);
        expect((await load('searchable title reason, title subject')).errors).toEqual(['Ticket: searchable: one title (reason, subject)']);
        expect((await load('searchable reason  searchable subject')).errors).toEqual(['Ticket: one searchable line (searchable title name, notes weight C)']);
    });

    it('refuses a read condition that is no owner field: search runs no row rules', async () => {
        expect((await load('searchable reason', '', 'role Clerk { can read Ticket where state == Open }')).errors).toEqual([
            'Ticket: searchable, but Clerk reads it only where state == Open: search runs no row rules, it restricts hits by an owner field (where <field> == currentUser); say it that way or leave Ticket unsearchable'
        ]);
    });

    it('refuses an extern aggregate and a hand-written field of a partial one', async () => {
        const extern = `context Desk
extern aggregate Archive { title: String  searchable title }
role Clerk { can read Archive }`;
        const r = await loadTexts([{ path: 'desk.tarol', text: extern }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual(['Archive: searchable: Archive is extern; mark the hand-written class [Searchable]']);
        const partial = `context Desk
partial aggregate Archive {
  extern title: String
  name: String
  searchable title, name
  event Named { name: String }
}
role Clerk { can read Archive }`;
        const p = await loadTexts([{ path: 'desk.tarol', text: partial }]);
        expect(p.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual(['Archive: searchable title: the field is hand-written (extern); mark it on the hand-written class']);
    });

    it('marks the model\'s part of a partial aggregate', async () => {
        const partial = `context Desk
partial aggregate Archive {
  name: String
  searchable title name
  event Named { name: String }
}
role Clerk { can read Archive }`;
        const r = await loadTexts([{ path: 'desk.tarol', text: partial }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(generateNet(r.model).get('Desk')!.files.get('Archives/Archive.Model.cs')).toContain('[Searchable]\npublic partial class Archive\n{\n    [SearchTitle, Searchable(SearchWeight.A)] public string Name');
    });

    it('keeps searchable, weight and exact as names', async () => {
        const text = `context Desk
aggregate Parcel {
  searchable: String
  weight: String
  exact: String
  searchable title weight, exact weight C, searchable
  event Weighed { searchable: String  weight: String  exact: String }
}
role Clerk { can read Parcel }`;
        const r = await loadTexts([{ path: 'desk.tarol', text }]);
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(r.model.contexts[0]!.aggregates[0]!.search).toEqual([
            { name: 'weight', title: true, weight: 'A', exact: false },
            { name: 'exact', title: false, weight: 'C', exact: false },
            { name: 'searchable', title: false, weight: 'B', exact: false }
        ]);
    });

    // D-78 (review DATA-2): the index version is counted in tarol.lock.json and applied by Add<Context>(), not bumped by hand
    describe('the index version', () => {
        const lock = async (search: string, before?: LockFile, entity = '', role?: string) => {
            const { errors, model } = await load(search, entity, role);
            expect(errors).toEqual([]);
            return lockOf(model, before);
        };

        it('records what each document type is found by, at version 1', async () => {
            const own = 'role Clerk claim "clerk" { can read Ticket }\nrole Caller claim "caller" { can read Ticket where owner == currentUser }';
            expect((await lock('searchable title subject, tags weight D, contact exact', undefined, 'searchable topic', own)).search).toEqual({
                Desk: {
                    version: 1,
                    types: {
                        Ticket: ['title subject: Subject weight A', 'tags: List<String> weight D', 'contact: String? exact', 'audience owner, "clerk"', 'entities calls: Call'],
                        'Ticket.Call': ['topic: String weight B']
                    }
                }
            });
            expect((await lock('')).search).toBeUndefined();
        });

        it('stays while the searchable members stay, also when the model changes elsewhere', async () => {
            const first = await lock('searchable title subject');
            expect((await lock('searchable title subject', first)).search).toEqual(first.search);
            const { model } = await load('searchable title subject', '', undefined, 'list Tickets of Ticket { columns number }');
            expect(lockOf(model, first).search).toEqual(first.search);
        });

        it('goes up with every change of what the index stores: a member, a weight, exact, a type, an entity, who finds a hit', async () => {
            const first = await lock('searchable title subject, reason');
            for (const [search, entity, role] of [
                ['searchable title subject'], ['searchable title subject, reason weight C'], ['searchable title subject, reason, contact exact'],
                ['searchable title reason, subject'], ['searchable title subject, reason', 'searchable topic'],
                ['searchable title subject, reason', '', 'role Clerk { can read Ticket where owner == currentUser }']
            ] as const)
                expect((await lock(search, first, entity, role)).search!.Desk!.version, search + (entity ?? '') + (role ?? '')).toBe(2);
            const retyped = await loadTexts([{ path: 'desk.tarol', text: model('searchable title subject, reason').replace('reason: String', 'reason: Subject') }]);
            expect(lockOf(retyped.model, first).search!.Desk!.version).toBe(2);
            // an entity without searchable members is in Tarol.Search's fingerprint too ([Call] by its set's name): renamed, moved, gone
            for (const [from, to] of [['entity Call in calls', 'entity Visit in calls'], ['entity Call in calls', 'entity Call in visits']] as const) {
                const changed = await loadTexts([{ path: 'desk.tarol', text: model('searchable title subject, reason').replace(from, to) }]);
                expect(changed.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
                expect(lockOf(changed.model, first).search!.Desk!.version, to).toBe(2);
            }
            // each change counts on from the file as it is
            const second = await lock('searchable title subject', first);
            expect((await lock('searchable title subject, reason', second)).search!.Desk!.version).toBe(3);
        });

        it('counts on from the last release too, and keeps counting for a context that is no longer searchable', async () => {
            const released = await lock('searchable title subject');
            const next = await lock('searchable title subject, reason', released);
            // the file's own entry lost (a merge took the released one's version with the new members): still past the release
            const merged: LockFile = { ...next, search: { Desk: { version: 1, types: next.search!.Desk!.types } }, released };
            expect((await lock('searchable title subject, reason', merged)).search!.Desk!.version).toBe(2);
            const none = await lock('', next);
            expect(none.search).toEqual({ Desk: { version: 3, types: {} } });
            expect((await lock('', none)).search).toEqual(none.search);
            expect((await lock('searchable title subject', none)).search!.Desk!.version).toBe(4);
        });

        // a host has one index for all its contexts: its version is 1 plus every context's steps past 1, and it must go up
        // whenever any context's types change, also when a context joins or its last searchable member goes
        const hostVersion = (l: { search?: LockFile['search'] }) => 1 + Object.values(l.search ?? {}).reduce((sum, s) => sum + s.version - 1, 0);
        const yardModel = (search: string) => `context Yard\naggregate Gate {\n  name: String\n  ${search}\n  event Built { name: String }\n}\nrole Guard { can read Gate }`;
        const lockTwo = async (desk: string, yard: string, before?: LockFile) => {
            const r = await loadTexts([{ path: 'desk.tarol', text: model(desk) }, { path: 'yard.tarol', text: yardModel(yard) }]);
            expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
            return { lock: lockOf(r.model, before), model: r.model };
        };

        it('starts at 2 for a context that becomes searchable beside others, so the host\'s one index is a new one', async () => {
            const together = (await lockTwo('searchable title subject', 'searchable title name')).lock;
            expect([together.search!.Desk!.version, together.search!.Yard!.version]).toEqual([1, 1]);
            const alone = (await lockTwo('searchable title subject', '')).lock;
            expect(alone.search!.Yard).toBeUndefined();
            const joined = (await lockTwo('searchable title subject', 'searchable title name', alone)).lock;
            expect(joined.search!.Yard!.version).toBe(2);
            expect(hostVersion(joined)).toBeGreaterThan(hostVersion(alone));
            expect((await lockTwo('searchable title subject', 'searchable title name', joined)).lock.search).toEqual(joined.search);
        });

        it('keeps Add<Context>() for a context whose last searchable member went: its steps stay in the host\'s version', async () => {
            const both = (await lockTwo('searchable title subject', 'searchable title name')).lock;
            const { lock: left, model: m } = await lockTwo('searchable title subject', '', both);
            expect(left.search!.Yard).toEqual({ version: 2, types: {} });
            expect(hostVersion(left)).toBeGreaterThan(hostVersion(both));
            const versions = Object.fromEntries(Object.entries(left.search!).map(([c, s]) => [c, s.version]));
            const yard = generateNet(m, versions).get('Yard')!.files;
            expect(yard.get('Yard.Search.cs')).toContain('public const int Version = 2;');
            expect(yard.get('Yard.Search.cs')).toContain('    public static Tarol.Search.SearchRegistry AddYard(this Tarol.Search.SearchRegistry search)\n    {\n        search.Version += Version - 1;\n        return search;\n    }');
            expect(yard.get('Yard.Usings.cs')).not.toContain('Tarol.Search');
            // a context that never was searchable has no such file
            expect(generateNet(m, { Desk: 1 }).get('Yard')!.files.has('Yard.Search.cs')).toBe(false);
        });

        it('is the generated constant, and Add<Context>() raises the registry\'s Version by its steps past 1', async () => {
            const { model } = await load('searchable title subject');
            const at = (version?: number) => generateNet(model, version ? { Desk: version } : {}).get('Desk')!.files.get('Desk.Search.cs')!;
            expect(at()).toContain('public const int Version = 1;');
            expect(at(3)).toContain('public const int Version = 3;');
            expect(at(3)).toContain('    public static SearchRegistry AddDesk(this SearchRegistry search)\n    {\n        search.Version += Version - 1;\n        return search.Add<Ticket>();\n    }');
        });

        it('tarol generate writes the next version when a searchable member changes, and --check says a stale one', () => {
            const root = join(import.meta.dirname, '..');
            const tarol = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(root, 'packages', 'cli', 'src', 'main.ts'), ...args], { cwd: root, encoding: 'utf8' });
            const dir = mkdtempSync(join(tmpdir(), 'tarol-search-'));
            mkdirSync(join(dir, 'model'));
            writeFileSync(join(dir, 'tarol.json'), JSON.stringify({ net: 'net', skills: false }));
            const write = (search: string) => writeFileSync(join(dir, 'model', 'desk.tarol'), model(search));
            const generated = () => readFileSync(join(dir, 'net', 'Desk', 'Desk.Search.cs'), 'utf8');
            const locked = () => (JSON.parse(readFileSync(join(dir, 'tarol.lock.json'), 'utf8')) as LockFile).search!.Desk!.version;
            write('searchable title subject');
            expect(tarol('generate', dir).status).toBe(0);
            expect([locked(), generated().includes('Version = 1;')]).toEqual([1, true]);
            expect(tarol('generate', dir, '--check').status).toBe(0);
            write('searchable title subject, reason');
            const stale = tarol('generate', dir, '--check');
            expect(stale.status).toBe(1);
            expect(stale.stderr).toContain('tarol.lock.json: stale (run tarol generate)');
            expect(tarol('generate', dir).status).toBe(0);
            expect([locked(), generated().includes('Version = 2;')]).toEqual([2, true]);
            expect(tarol('generate', dir, '--check').status).toBe(0);
            expect(tarol('release', dir).status).toBe(0);
            expect(tarol('generate', dir, '--check').status).toBe(0);
            expect(locked()).toBe(2);
        }, 120_000);
    });
});
