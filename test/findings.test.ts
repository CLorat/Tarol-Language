// finding <code> <severity> about <Aggregate> x when … names …: findings declared in the model (D-37), read by the server with
// today as a parameter (FD-1). Every check here is triggered by a model that breaks it.
import { describe, expect, it } from 'vitest';
import { loadTexts, typeOf, type ContextIR, type FindingIR } from '@tarol/language';

export const catalogue = `
context Catalogue
enum Renewal: Manual, Automatic
record FrameworkUse { framework: String  endOfSupport: Date }
aggregate SoftwareSystem {
  name: String
  states Active initial, Retired
  event Added { name: String  -> Active }
  event Retired { -> Retired }
}
aggregate Component {
  name: String
  owner: User
  system: SoftwareSystem
  host: SoftwareSystem?
  expires: Date
  renewal: Renewal
  frameworks: List<FrameworkUse>
  states Active initial, Retired
  event Added { name: String  owner: User  system: SoftwareSystem  host: SoftwareSystem?  expires: Date  renewal: Renewal  -> Active }
  event Renewed { expires: Date }
  event FrameworkAdded { framework: String  endOfSupport: Date  add frameworks { framework <- event.framework  endOfSupport <- event.endOfSupport } }
  event Retired { -> Retired }
}
list Systems of SoftwareSystem { columns name, state }
command AddSystem creates SoftwareSystem { name: String  emits Added from input }
command RetireSystem on SoftwareSystem { transitions Active -> Retired  emits Retired { } }
command AddComponent creates Component {
  name: String  system: SoftwareSystem  host: SoftwareSystem?  expires: Date  renewal: Renewal
  emits Added from input { owner <- currentUser }
}
command RenewComponent on Component { expires: Date  emits Renewed from input }
command AddFramework on Component { framework: String  endOfSupport: Date  emits FrameworkAdded from input }
command RetireComponent on Component { transitions Active -> Retired  emits Retired { } }
role Architect {
  can execute AddSystem, RetireSystem, AddComponent, RenewComponent, AddFramework, RetireComponent
  can read SoftwareSystem, Component
}

/// A component still in use on a system that is retired.
finding component-of-retired-system error about Component c
  when c.state == Active and c.system.state == Retired
  names c.name, c.system.name as system
  en "{name} belongs to the retired system {system}" de "{name} gehört zum stillgelegten System {system}"

finding certificate-expiring about Component c
  severity if c.renewal == Manual then warning else info
  when c.state == Active and c.expires <= today + 30 d and c.expires >= today
  names c.name, c.expires
  en "The certificate of {name} expires on {expires}"

finding framework-out-of-support warning about Component c
  when c.state == Active and any(c.frameworks, u => u.endOfSupport < today)

finding hosted-on-retired-system info about Component c
  when c.host != null and c.host.state == Retired

finding transitive-protection warning about Component c implemented in code
  names c.name
  en "{name} needs a higher protection"
`;

async function load(text = catalogue) {
    const r = await loadTexts([{ path: 'catalogue.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

const finding = (c: ContextIR, code: string) => c.findings.find(f => f.code === code) as FindingIR;

describe('findings: the declaration and how the server reads it', () => {
    it('parses a finding: code, severity, item, condition, values and messages', async () => {
        const { errors, model } = await load();
        expect(errors).toEqual([]);
        const c = model.contexts[0]!;
        expect(c.findings.map(f => f.code)).toEqual(['component-of-retired-system', 'certificate-expiring', 'framework-out-of-support',
            'hosted-on-retired-system', 'transitive-protection']);
        const retired = finding(c, 'component-of-retired-system');
        expect(retired).toMatchObject({ aggregate: 'Component', item: 'c', version: 1, inCode: false, severity: { kind: 'fixed', severity: 'error' },
            docs: ['A component still in use on a system that is retired.'] });
        expect(retired.names.map(n => n.name)).toEqual(['name', 'system']);
        expect(retired.labels).toEqual({ en: '{name} belongs to the retired system {system}', de: '{name} gehört zum stillgelegten System {system}' });
        expect(finding(c, 'certificate-expiring').severity.kind).toBe('if');
        expect(finding(c, 'transitive-protection').inCode).toBe(true);
        expect(finding(c, 'transitive-protection').plan).toBeUndefined();
    });

    it('keeps the clock-free part as the row\'s condition and copies what references hold (D-34)', async () => {
        const plan = finding((await load()).model.contexts[0]!, 'component-of-retired-system').plan!;
        expect(plan.columns).toEqual([
            { name: 'state', sort: false, descending: false, defaultSort: false },
            { name: 'system', sort: false, descending: false, defaultSort: false },
            { name: 'systemState', sort: false, descending: false, defaultSort: false, copy: { reference: 'system', member: 'state', list: 'Systems' } },
            { name: 'name', sort: false, descending: false, defaultSort: false },
            { name: 'systemName', sort: false, descending: false, defaultSort: false, copy: { reference: 'system', member: 'name', list: 'Systems' } },
        ]);
        expect(plan.holds).toHaveLength(2);
        expect(plan.ranges).toEqual([]);
    });

    it('turns comparisons with today into ranges of the row, today a parameter of the query', async () => {
        const c = (await load()).model.contexts[0]!;
        expect(finding(c, 'certificate-expiring').plan!.ranges).toEqual([
            { column: 'expires', bound: 'AtMost', clock: 'today', offsetMs: 30 * 86_400_000 },
            { column: 'expires', bound: 'AtLeast', clock: 'today', offsetMs: 0 },
        ]);
        // the severity reads renewal: a column of the row too
        expect(finding(c, 'certificate-expiring').plan!.columns.map(x => x.name)).toEqual(['state', 'expires', 'renewal', 'name']);
        // today on the left side is the same range
        const flipped = (await load(catalogue.replace('c.expires >= today\n', 'today <= c.expires\n'))).model.contexts[0]!;
        expect(finding(flipped, 'certificate-expiring').plan!.ranges[1]).toEqual({ column: 'expires', bound: 'AtLeast', clock: 'today', offsetMs: 0 });
    });

    it('reads any and all over a list of records with today as the list\'s earliest or latest date', async () => {
        const plan = finding((await load()).model.contexts[0]!, 'framework-out-of-support').plan!;
        expect(plan.extremes).toEqual([{ name: 'frameworksEarliestEndOfSupport', list: 'frameworks', param: 'u', member: 'endOfSupport', fn: 'min', type: 'Date', empty: 'MaxValue' }]);
        expect(plan.ranges).toEqual([{ column: 'frameworksEarliestEndOfSupport', bound: 'Below', clock: 'today', offsetMs: 0 }]);
        const all = finding((await load(catalogue.replace('any(c.frameworks, u => u.endOfSupport < today)', 'all(c.frameworks, u => u.endOfSupport < today)'))).model.contexts[0]!, 'framework-out-of-support').plan!;
        expect(all.extremes[0]).toMatchObject({ name: 'frameworksLatestEndOfSupport', fn: 'max', empty: 'MinValue' });
    });

    it('restricts the findings by an owner column where a role reads only its own items', async () => {
        const owned = catalogue.replace('role Architect {', 'role Maintainer { can read Component where owner == currentUser }\nrole Architect {');
        const { errors, model } = await load(owned);
        expect(errors).toEqual([]);
        const plan = finding(model.contexts[0]!, 'certificate-expiring').plan!;
        expect(plan.owner).toBe('owner');
        expect(plan.columns.map(x => x.name)).toContain('owner');
    });

    it('types Date ± Duration as a Date', async () => {
        const c = (await load()).model.contexts[0]!;
        const t = typeOf({ kind: 'binary', op: '-', left: { kind: 'path', head: 'today', segments: [] }, right: { kind: 'literal', literal: { kind: 'duration', value: '7 d', ms: 7 * 86_400_000 } } },
            { context: c, inputs: [], creating: false });
        expect(t).toEqual({ type: { kind: 'builtin', name: 'Date', optional: false } });
    });
});

describe('findings: each check, triggered', () => {
    const errorsOf = async (from: string, to: string) => {
        const text = catalogue.replace(from, to);
        expect(text).not.toBe(catalogue);
        return (await load(text)).errors;
    };

    it('refuses an unknown aggregate', async () => {
        expect(await errorsOf('framework-out-of-support warning about Component c', 'framework-out-of-support warning about Componnet c'))
            .toContain('Could not resolve reference to AggregateDecl named \'Componnet\'. If two aggregates declare it, name one: <Aggregate>.Componnet.');
    });

    it('refuses an unknown field', async () => {
        expect(await errorsOf('c.system.state == Retired\n', 'c.system.stat == Retired\n'))
            .toContain('finding component-of-retired-system: when: SoftwareSystem has no field stat');
        expect(await errorsOf('when c.host != null', 'when c.hots != null')).toContain('finding hosted-on-retired-system: when: Component has no field hots');
    });

    it('refuses a condition that is no condition', async () => {
        expect(await errorsOf('when c.host != null and c.host.state == Retired', 'when c.name'))
            .toContain('finding hosted-on-retired-system: when is String, not a condition');
    });

    it('refuses a code declared twice', async () => {
        expect(await errorsOf('finding hosted-on-retired-system info', 'finding certificate-expiring info'))
            .toContain('finding certificate-expiring is declared twice (in Catalogue); a code names one finding');
    });

    it('refuses a value a message can\'t print', async () => {
        expect(await errorsOf('names c.name, c.system.name as system', 'names c.name, c.system as system'))
            .toContain('finding component-of-retired-system: names c.system is SoftwareSystem, which a message can\'t print (a text, number, date, time, duration, yes/no or enum is; name what a reader knows it by, c.system.name)');
        expect(await errorsOf('names c.name, c.expires', 'names c.name, c.frameworks as expires'))
            .toContain('finding certificate-expiring: names c.frameworks is List<FrameworkUse>, which a message can\'t print (a text, number, date, time, duration, yes/no or enum is; name what a reader knows it by, c.frameworks.name)');
    });

    it('refuses a placeholder without a value', async () => {
        expect(await errorsOf('expires on {expires}', 'expires on {expiry}'))
            .toContain('finding certificate-expiring: the en message\'s {expiry} has no value (names …; it has {name}, {expires})');
    });

    it('refuses a reference followed through an optional field without a null check, and takes one with it', async () => {
        expect(await errorsOf('when c.host != null and c.host.state == Retired', 'when c.host.state == Retired'))
            .toContain('finding hosted-on-retired-system: when: c.host.state: c.host (SoftwareSystem?) may be absent; compare it with null first (c.host != null and …)');
        expect(await errorsOf('when c.host != null and c.host.state == Retired', 'when c.host.state == Retired and c.host != null'))
            .toContain('finding hosted-on-retired-system: when: c.host.state: c.host (SoftwareSystem?) may be absent; compare it with null first (c.host != null and …)');
    });

    it('refuses a reverse question until Tarol-Net has rollup columns (Tarol-Net 07)', async () => {
        expect(await errorsOf('when c.host != null and c.host.state == Retired', 'when not any(Components where system == c)'))
            .toContain('finding hosted-on-retired-system: when: any(Components where system == c): a reverse question (any(<List> where …)) needs Tarol-Net\'s rollup columns (Tarol-Net 07), which don\'t exist yet; until they do, write the finding implemented in code');
    });

    it('refuses today where the server can\'t read it as a range', async () => {
        expect(await errorsOf('when c.state == Active and c.expires <= today + 30 d and c.expires >= today', 'when c.state == Active or c.expires <= today'))
            .toContain('finding certificate-expiring: (c.state == Component.Active) or (c.expires <= today): today (or now) stands only in a comparison of a date with it (r.due < today - 7 d), joined to the rest by and: not inside or, not, if or a calculation, so that the server reads it as a range');
        expect(await errorsOf('c.expires >= today\n', 'c.expires >= today + 2 h\n')).toContain('finding certificate-expiring: c.expires >= (today + 2 h): today moves by whole days (today - 7 d)');
        expect(await errorsOf('names c.name, c.expires', 'names c.name, c.expires - today as expires'))
            .toContain('finding certificate-expiring: names c.expires - today: Date - Date');
    });

    it('refuses a code that is no kebab-case, and a finding without a severity', async () => {
        expect(await errorsOf('finding hosted-on-retired-system info', 'finding hostedOnRetiredSystem info'))
            .toContain('finding hostedOnRetiredSystem: a code is kebab-case without spaces (rental-overdue): clients key its message by it');
        expect(await errorsOf('finding hosted-on-retired-system info', 'finding hosted - on-retired-system info'))
            .toContain('finding hosted-on-retired-system: a code is kebab-case without spaces (rental-overdue): clients key its message by it');
        expect(await errorsOf('finding hosted-on-retired-system info about', 'finding hosted-on-retired-system about'))
            .toContain('finding hosted-on-retired-system: say its severity (finding hosted-on-retired-system warning about …, or severity if … then … else …)');
    });

    it('refuses a role whose read condition is no owner column', async () => {
        expect(await errorsOf('role Architect {', 'role Auditor { can read Component where renewal == Manual }\nrole Architect {'))
            .toContain('finding certificate-expiring: Auditor may read Component only where renewal == Manual; findings are restricted by an owner column (where <field> == currentUser), so say it that way or keep the finding off Component');
    });

    it('refuses a copy no list of the referenced aggregate has', async () => {
        expect(await errorsOf('list Systems of SoftwareSystem { columns name, state }', 'list Systems of SoftwareSystem { columns name }'))
            .toContain('finding component-of-retired-system: system.state: no list of SoftwareSystem has a column state; add it to one, the copy reads that list\'s row');
    });

    it('refuses a model test step for a finding that is not declared', async () => {
        const text = catalogue + `
test RetiredSystem {
  given AddSystem { name <- "Shop" } -> shop
  when AddComponent { name <- "api" system <- shop expires <- 2027-01-01 renewal <- Manual }
  then finding component-of-retired-systems
}`;
        expect((await load(text)).errors).toContain('RetiredSystem: then finding component-of-retired-systems: Catalogue declares no finding component-of-retired-systems');
    });
});
