// finding <code> <severity> about <Aggregate> x when … names …: findings declared in the model (D-39), read by the server with
// today as a parameter (FD-1). Every check here is triggered by a model that breaks it.
import { readFileSync } from 'node:fs';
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

    it('takes any word as a segment of a code, keywords included (link-to-retired)', async () => {
        const grammar = readFileSync(new URL('../packages/language/src/language/tarol.langium', import.meta.url), 'utf8');
        const words = [...new Set([...grammar.matchAll(/'([a-z][a-z]*)'/g)].map(m => m[1]!))];
        expect(words).toContain('to');
        for (const w of words) {
            const code = `${w}-${w}-to-1`;
            const { errors, model } = await load(catalogue.replace('finding hosted-on-retired-system info', `finding ${code} info`));
            expect(errors, code).toEqual([]);
            expect(model.contexts[0]!.findings.map(f => f.code), code).toContain(code);
        }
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
        // names reads the item where the finding holds: what when compared with null is present
        const named = catalogue.replace('when c.host != null and c.host.state == Retired', 'when c.host != null and c.host.state == Retired\n  names c.host.name as host');
        expect((await load(named)).errors).toEqual([]);
        expect(await errorsOf('when c.host != null and c.host.state == Retired', 'when c.host.state != Active\n  names c.host.name as host'))
            .toContain('finding hosted-on-retired-system: names c.host.name: c.host.name: c.host (SoftwareSystem?) may be absent; compare it with null first (c.host != null and …)');
    });

    it('refuses a reference followed from an element of a list, which the row has no copy of', async () => {
        const text = catalogue.replace('record FrameworkUse { framework: String  endOfSupport: Date }', 'record FrameworkUse { framework: String  endOfSupport: Date  vendor: SoftwareSystem? }');
        const errors = (await load(text.replace('any(c.frameworks, u => u.endOfSupport < today)', 'any(c.frameworks, u => u.endOfSupport < today) and any(c.frameworks, u => u.vendor != null and u.vendor.state == Retired)'))).errors;
        expect(errors).toContain('finding framework-out-of-support: when: u.vendor.state: u.vendor is a reference in an element of a list, and a finding\'s row copies only what c\'s own references hold; keep the value in the element (copy it when the element is added) or write the finding implemented in code');
        expect((await load(text)).errors).toEqual([]);
    });

    it('reads two references through the copy a list of the first one\'s aggregate holds, and refuses them without it', async () => {
        const links = catalogue.replace('role Architect {', `aggregate Link {
  target: Component
  states Active initial
  event Added { target: Component  -> Active }
}
list Components of Component { columns name, system, system.state, system.name as systemTitle }
command AddLink creates Link { target: Component  emits Added from input }
finding link-to-retired warning about Link l
  when l.state == Active and l.target.system.state == Retired
  names l.target.name as component, l.target.system.name as system
  en "{component} of the retired {system}"
role Architect {
  can execute AddLink
  can read Link`);
        const { errors, model } = await load(links);
        expect(errors).toEqual([]);
        const plan = finding(model.contexts[0]!, 'link-to-retired').plan!;
        expect(plan.columns.filter(x => x.copy)).toEqual([
            { name: 'targetSystemState', sort: false, descending: false, defaultSort: false, copy: { reference: 'target', member: 'systemState', list: 'Components' } },
            { name: 'targetName', sort: false, descending: false, defaultSort: false, copy: { reference: 'target', member: 'name', list: 'Components' } },
            { name: 'targetSystemTitle', sort: false, descending: false, defaultSort: false, copy: { reference: 'target', member: 'systemTitle', list: 'Components' } },
        ]);
        const { generateNet } = await import('@tarol/generator-net');
        const cs = generateNet(model).get('Catalogue')!.files.get('Links/LinkToRetired.Finding.cs')!;
        expect(cs).toContain('public bool Holds => State == LinkState.Active && TargetSystemState == SoftwareSystemState.Retired;');
        expect(cs).toContain('[From<ComponentsRow>(nameof(Target), nameof(ComponentsRow.SystemState))]');
        expect(cs).toContain('["system"] = FindingValues.Of(r.TargetSystemTitle)');
        expect((await load(links.replace(', system.state, system.name as systemTitle', ''))).errors)
            .toContain('finding link-to-retired: l.target.system.state follows 2 references; a finding reads two through a copy: add the column system.state to a list of Component');
    });

    it('turns a date the item\'s fields give (days(n) from a whole number) into a computed column compared with today', async () => {
        const rotated = catalogue
            .replace('  frameworks: List<FrameworkUse>\n', '  frameworks: List<FrameworkUse>\n  rotatedOn: Date?\n  rotationDays: Int?\n')
            .replace('  event Retired { -> Retired }\n}\nlist', '  event Rotated { rotatedOn: Date?  rotationDays: Int? }\n  event Retired { -> Retired }\n}\nlist')
            .replace('role Architect {', `command RotateComponent on Component { rotatedOn: Date?  rotationDays: Int?  emits Rotated from input }
finding rotation-overdue warning about Component c
  when c.rotatedOn != null and c.rotationDays != null and c.rotatedOn + days(c.rotationDays) < today
  names c.name
role Architect {
  can execute RotateComponent`);
        const { errors, model } = await load(rotated);
        expect(errors).toEqual([]);
        const plan = finding(model.contexts[0]!, 'rotation-overdue').plan!;
        expect(plan.computed).toEqual([{ name: 'rotationOverdueDate', value: expect.objectContaining({ kind: 'binary', op: '+' }), type: 'Date', present: ['c.rotatedOn', 'c.rotationDays'] }]);
        expect(plan.ranges).toEqual([{ column: 'rotationOverdueDate', bound: 'Below', clock: 'today', offsetMs: 0 }]);
        const { generateNet } = await import('@tarol/generator-net');
        const cs = generateNet(model).get('Catalogue')!.files.get('Components/RotationOverdue.Finding.cs')!;
        expect(cs).toContain('public DateOnly? RotationOverdueDate => RotatedOn is not null && RotationDays is not null ? RotatedOn.Value.AddDays(RotationDays.Value) : null;');
        expect(cs).toContain('new("rotation_overdue_date", RangeBound.Below, c.Today)');
        // days takes a whole number that is present
        expect((await load(rotated.replace('c.rotationDays != null and c.rotatedOn + days(c.rotationDays)', 'c.rotatedOn + days(c.rotationDays)')).then(x => x.errors)))
            .toContain('finding rotation-overdue: when: days(c.rotationDays): Int? may be absent; compare it with null first');
        expect((await load(rotated.replace('days(c.rotationDays)', 'days(c.name)'))).errors).toContain('finding rotation-overdue: when: days takes a whole number, not String');
    });

    it('refuses a reverse question over a list the context lacks (the rest: test/rollups.test.ts)', async () => {
        expect(await errorsOf('when c.host != null and c.host.state == Retired', 'when not any(Components where system == c)'))
            .toContain('finding hosted-on-retired-system: when: any(Components where system == c): Components is no list of Catalogue; a reverse question reads the rows of a list (any(<List> where <column> == c))');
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

describe('findings: what the generators write', () => {
    const owned = catalogue.replace('role Architect {', 'role Maintainer claim "maintainer" { can read Component where owner == currentUser }\nrole Architect {');

    it('writes each finding\'s row and rule: the clock-free condition computed, today a range, copies kept in step', async () => {
        const { generateNet } = await import('@tarol/generator-net');
        const out = generateNet((await load()).model).get('Catalogue')!;
        const retired = out.files.get('Components/ComponentOfRetiredSystem.Finding.cs')!;
        expect(retired).toContain('[Projection("component-of-retired-system-finding", Version = 1)]');
        expect(retired).toContain('public bool Holds => State == ComponentState.Active && SystemState == SoftwareSystemState.Retired;');
        expect(retired).toContain('[From<SystemsRow>(nameof(System), nameof(SystemsRow.State))]');
        expect(retired).toContain('static (_, q) => q with { Filters = [new("holds", true)] },');
        expect(retired).toContain('static r => new Dictionary<string, string> { ["name"] = FindingValues.Of(r.Name), ["system"] = FindingValues.Of(r.SystemName) });');
        const expiring = out.files.get('Components/CertificateExpiring.Finding.cs')!;
        expect(expiring).toContain('Ranges = [new("expires", RangeBound.AtMost, c.Today.AddDays(30)), new("expires", RangeBound.AtLeast, c.Today)]');
        expect(expiring).toContain('static r => r.Renewal == Renewal.Manual ? FindingSeverity.Warning : FindingSeverity.Info,');
        const frameworks = out.files.get('Components/FrameworkOutOfSupport.Finding.cs')!;
        expect(frameworks).toContain('public DateOnly FrameworksEarliestEndOfSupport => Frameworks.Count == 0 ? DateOnly.MaxValue : Frameworks.Min(static u => u.EndOfSupport);');
        expect(frameworks).toContain('new("frameworks_earliest_end_of_support", RangeBound.Below, c.Today)');
        expect(out.files.get('Components/HostedOnRetiredSystem.Finding.cs')).toContain('public bool Holds => Host is not null && HostState == SoftwareSystemState.Retired;');
        // a value through a reference when checked: present where the finding holds, a nullable copy in the row all the same
        const named = generateNet((await load(catalogue.replace('when c.host != null and c.host.state == Retired', 'when c.host != null and c.host.state == Retired\n  names c.host.name as host'))).model).get('Catalogue')!;
        expect(named.files.get('Components/HostedOnRetiredSystem.Finding.cs')).toContain('["host"] = r.HostName is { } host ? FindingValues.Of(host) : FindingValues.None');
        const index = out.files.get('Catalogue.Findings.cs')!;
        expect(index).toContain('public static IReadOnlyList<FindingRule> Rules { get; } = [ComponentOfRetiredSystemFinding.Rule, CertificateExpiringFinding.Rule, FrameworkOutOfSupportFinding.Rule, HostedOnRetiredSystemFinding.Rule, TransitiveProtection];');
        expect(index).toContain('public static partial FindingRule TransitiveProtection { get; }');
        expect(out.holes).toContainEqual({ file: 'Catalogue.Findings.cs', signature: 'CatalogueFindings.TransitiveProtection -> FindingRule', why: 'finding transitive-protection is implemented in code' });
        expect(index).not.toContain('IFindingScope');
        expect(out.files.get('Catalogue.Json.cs')).toContain('[JsonSerializable(typeof(CertificateExpiringFindingRow))]');
    });

    it('reads count of a list of the item as the length of its array column (Atlas 52)', async () => {
        const { generateNet } = await import('@tarol/generator-net');
        const text = catalogue.replace('aggregate Component {\n  name: String', 'aggregate Component {\n  name: String\n  tags: List<String>\n  systems: List<SoftwareSystem>')
            + '\nfinding component-untagged info about Component c\n  when c.state == Active and count(c.tags) == 0 and count(c.systems) < 2 and count(c.frameworks) == 0\n';
        const { errors, model } = await load(text);
        expect(errors).toEqual([]);
        const row = generateNet(model).get('Catalogue')!.files.get('Components/ComponentUntagged.Finding.cs')!;
        // the row keeps a list of text or references as an array (string[], Guid[]): Length, not the method group Count;
        // a list of records stays a list in the row's JSON: Count
        expect(row).toContain('string[] Tags, Guid[] Systems');
        expect(row).toContain('public bool Holds => State == ComponentState.Active && Tags.Length == 0 && Systems.Length < 2 && Frameworks.Count == 0;');
    });

    it('names a finding\'s projection within Tarol-Net\'s 40 characters, whatever the code\'s length (Atlas 51)', async () => {
        const { generateNet } = await import('@tarol/generator-net');
        const code = 'interface-from-retired-application-or-data-store';
        const text = catalogue + `\nfinding ${code} info about Component c\n  when c.state == Active and c.system.state == Retired\n`;
        const { errors, model } = await load(text);
        expect(errors).toEqual([]);
        const files = generateNet(model).get('Catalogue')!.files;
        const name = (f: string) => /\[Projection\("([^"]+)"/.exec(files.get(f)!)![1]!;
        // Tarol.Queries' rule for a projection name: ^[a-z][a-z0-9-]{0,39}$ (NpgsqlReadModels.ProjectionName, TQRY001)
        const long = name('Components/InterfaceFromRetiredApplicationOrDataStore.Finding.cs');
        expect(long).toMatch(/^[a-z][a-z0-9-]{0,39}$/);
        expect(long).toMatch(/^interface-from-retired-applicat-[0-9a-f]{8}$/);
        expect(files.get('Components/InterfaceFromRetiredApplicationOrDataStore.Finding.cs')).toContain(`("${code}",`);
        // a name that fits stays as it was (no projection rebuilds), and one 40 long fits exactly
        expect(name('Components/ComponentOfRetiredSystem.Finding.cs')).toBe('component-of-retired-system-finding');
        const { projectionName } = await import('@tarol/generator-net');
        expect(projectionName('a'.repeat(40))).toBe('a'.repeat(40));
        expect(projectionName('a'.repeat(41))).toHaveLength(40);
        expect(projectionName('a'.repeat(41))).not.toBe(projectionName('a'.repeat(42)));
        // the hash is the name's, not the machine's or the run's
        expect(projectionName(code + '-finding')).toBe(long);
    });

    it('restricts a role that reads only its own items by the owner column, and registers the scope', async () => {
        const { generateNet } = await import('@tarol/generator-net');
        const out = generateNet((await load(owned)).model).get('Catalogue')!;
        expect(out.files.get('Catalogue.Findings.cs')).toContain(`public sealed class ComponentFindingScope : IFindingScope<Component>
{
    /// <inheritdoc />
    public ValueTask<ListScope> Scope(ChangeContext context, System.Security.Claims.ClaimsPrincipal principal, CancellationToken cancellationToken)
        => ValueTask.FromResult(principal.IsInRole("architect")
            ? ListScope.All
            : (principal.IsInRole("maintainer")) && principal.FindFirst("sub")?.Value is { } sub ? ListScope.Where("owner", sub) : ListScope.None);
}`);
        expect(out.files.get('Catalogue.Security.cs')).toContain('services.AddSingleton<IFindingScope<Component>, ComponentFindingScope>();');
    });

    it('restricts a finding implemented in code by the same owner column, and says so at the hole', async () => {
        const { generateNet } = await import('@tarol/generator-net');
        // no finding with a when is left about the component: the scope is there for the one in code alone
        const inCode = owned.replace(/finding (?!transitive)[\s\S]*?(?=\n\n|finding )/g, '');
        expect(inCode.match(/^finding /gm)).toHaveLength(1);
        const { errors, model } = await load(inCode);
        expect(errors).toEqual([]);
        const out = generateNet(model).get('Catalogue')!;
        expect(out.files.get('Catalogue.Findings.cs')).toContain('ListScope.Where("owner", sub) : ListScope.None');
        expect(out.files.get('Catalogue.Security.cs')).toContain('services.AddSingleton<IFindingScope<Component>, ComponentFindingScope>();');
        expect(out.holes.find(h => h.signature.includes('TransitiveProtection'))!.why).toBe(
            'finding transitive-protection is implemented in code; its row needs the column Owner (owner), by which a role reads only its own');
        // another read condition can't restrict it: refused, as for a finding with a when
        const other = inCode.replace('where owner == currentUser', 'where renewal == Manual');
        expect((await load(other)).errors).toEqual([expect.stringContaining(
            'finding transitive-protection: Maintainer may read Component only where renewal == Manual; findings are restricted by an owner column')]);
    });

    it('writes a model test\'s then finding with the step\'s today', async () => {
        const { generateNet } = await import('@tarol/generator-net');
        const text = catalogue + `
test RetiredSystem {
  given AddSystem { name <- "Shop" } at 2026-11-02T10:00 -> shop
  given AddComponent { name <- "api" system <- shop expires <- 2027-01-01 renewal <- Manual } -> api
  then no finding component-of-retired-system on api
  given RetireSystem on shop
  then finding component-of-retired-system on api at 2026-12-06
}`;
        const { errors, model } = await load(text);
        expect(errors).toEqual([]);
        const tests = generateNet(model).get('Catalogue')!.tests.get('Catalogue.Model.Tests.cs')!;
        expect(tests).toContain('using Tarol.Queries;');
        expect(tests).toContain('var test = ChangeTest.At(new DateTimeOffset(2026, 11, 2, 10, 0, 0, TimeSpan.Zero), Json).InTenant(tenant);');
        expect(tests).toContain('var rows1 = ProjectionTest<ComponentOfRetiredSystemFindingRow>.Over(test.Store);');
        expect(tests).toContain('FindingClock.At(new DateTimeOffset(2026, 11, 2, 10, 0, 0, TimeSpan.Zero), TimeZoneInfo.Utc)) { Id = api.Value }, FindingAccess.All, CancellationToken.None)).GetValueOrThrow();');
        expect(tests).toContain('Assert.DoesNotContain(found1.Items, f => f.Code == "component-of-retired-system");');
        // a date alone is the start of that day: FindingClock.At takes an instant
        expect(tests).toContain('FindingClock.At(new DateTimeOffset(2026, 12, 6, 0, 0, 0, TimeSpan.Zero), TimeZoneInfo.Utc)');
        expect(tests).toContain('Assert.Contains(found2.Items, f => f.Code == "component-of-retired-system");');
        expect((await load(text.replace('given RetireSystem on shop', 'given RetireSystem on shop -> retired'))).errors)
            .toContain('RetiredSystem: RetireSystem -> retired: RetireSystem acts on a SoftwareSystem it is given (on <binding>); only a creating or keyed command names a new one');
        expect((await load(text.replace('then finding component-of-retired-system on api at', 'then finding transitive-protection on api at'))).errors)
            .toContain('RetiredSystem: then finding transitive-protection: transitive-protection is implemented in code; test it where its rule is written');
    });

    it('gives the client the codes, severities, messages and the operation (tarol-ui.json, findings.ts, messages.ts, access.ts)', async () => {
        const { generateUi } = await import('@tarol/generator-ui');
        const files = generateUi((await load()).model);
        const manifest = JSON.parse(files.get('tarol-ui.json')!);
        expect(manifest.findings[1]).toEqual({ code: 'certificate-expiring', context: 'Catalogue', aggregate: 'Component', severities: ['warning', 'info'],
            message: 'finding.certificate-expiring', values: ['name', 'expires'] });
        expect(manifest.access.tarolFindings).toEqual({ architect: 'always' });
        expect(files.get('messages.ts')).toContain('"finding.component-of-retired-system": "{name} gehört zum stillgelegten System {system}"');
        expect(files.get('findings.ts')).toContain('export type FindingCode = keyof typeof findings;');
        // a model without findings writes no findings.ts and no findings entry
        const none = generateUi((await load(catalogue.slice(0, catalogue.indexOf('/// A component still in use')))).model);
        expect(none.has('findings.ts')).toBe(false);
        expect(JSON.parse(none.get('tarol-ui.json')!).findings).toBeUndefined();
    });

    it('locks a finding\'s row: a changed condition needs the next version, and generating is deterministic', async () => {
        const { lockOf, compareLock } = await import('@tarol/language');
        const { generateNet } = await import('@tarol/generator-net');
        const before = lockOf((await load()).model);
        expect(before.findings!['Catalogue/component-of-retired-system']!.columns.at(-1)).toEqual({ name: 'holds', type: 'Bool', pii: false,
            derived: 'c.state == Component.Active and c.system.state == SoftwareSystem.Retired' });
        const changed = catalogue.replace('c.system.state == Retired\n', 'c.system.state == Active\n');
        expect(compareLock(before, lockOf((await load(changed)).model))).toEqual([
            'finding Catalogue/component-of-retired-system\'s row changed at version 1: make it version 2 (the projection rebuilds)']);
        const bumped = changed.replace('component-of-retired-system error about Component c', 'component-of-retired-system error about Component c version 2');
        expect(compareLock(before, lockOf((await load(bumped)).model))).toEqual([]);
        expect(lockOf((await load(catalogue.slice(0, catalogue.indexOf('/// A component still in use')))).model).findings).toBeUndefined();
        const one = generateNet((await load()).model).get('Catalogue')!.files, two = generateNet((await load()).model).get('Catalogue')!.files;
        expect([...one]).toEqual([...two]);
    });
});
