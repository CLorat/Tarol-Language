// A rollup matched by the row's own columns and a rollup over a rollup (D-64, Tarol-Net's On, AndReference, AndOn; Tarol Atlas
// upstream suggestion 55): a space earns the needs of its type by an active process at its site, a host what the systems of the
// applications on it earn.
import { describe, expect, it } from 'vitest';
import { compareLock, loadTexts, lockOf } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `
context Atlas
enum ProtectionLevel: Public, Internal, Restricted, HighSecurity
aggregate Site { name: String  states Open initial  event Opened { name: String  -> Open } }
aggregate Process {
  name: String
  sites: List<Site>
  states Active initial, Retired
  event Defined { name: String  sites: List<Site>  -> Active }
  event Retired { -> Retired }
}
aggregate SpaceType { name: String  states Defined initial  event Defined { name: String  -> Defined } }
aggregate Space {
  name: String
  type: SpaceType
  site: Site
  parent: Space?
  states Active initial
  event Added { name: String  type: SpaceType  site: Site  parent: Space?  -> Active }
}
aggregate SpaceTypeNeed {
  process: Process
  spaceType: SpaceType
  protection: ProtectionLevel
  states Active initial
  event Recorded { process: Process  spaceType: SpaceType  protection: ProtectionLevel  -> Active }
}
aggregate TechSystem { name: String  parent: TechSystem?  states InUse initial  event Added { name: String  parent: TechSystem?  -> InUse } }
aggregate SystemNeed { system: TechSystem  level: ProtectionLevel  states Active initial  event Added { system: TechSystem  level: ProtectionLevel  -> Active } }
aggregate Host { name: String  runsOn: Host?  states InUse initial  event Added { name: String  runsOn: Host?  -> InUse } }
aggregate Application {
  name: String
  system: TechSystem
  hosts: List<Host>
  states InUse initial
  event Added { name: String  system: TechSystem  hosts: List<Host>  -> InUse }
}
command OpenSite creates Site { name: String  emits Opened from input }
command DefineProcess creates Process { name: String  sites: List<Site>  emits Defined from input }
command RetireProcess on Process internal { transitions Active -> Retired  emits Retired }
command DefineSpaceType creates SpaceType { name: String  emits Defined from input }
command AddSpace creates Space { name: String  type: SpaceType  site: Site  parent: Space?  emits Added from input }
command RecordSpaceTypeNeed creates SpaceTypeNeed { process: Process  spaceType: SpaceType  protection: ProtectionLevel  emits Recorded from input }
command AddSystem creates TechSystem { name: String  parent: TechSystem?  emits Added from input }
command AddSystemNeed creates SystemNeed { system: TechSystem  level: ProtectionLevel  emits Added from input }
command AddHost creates Host { name: String  runsOn: Host?  emits Added from input }
command AddApplication creates Application { name: String  system: TechSystem  hosts: List<Host>  emits Added from input }
role Planner {
  can execute OpenSite, DefineProcess, DefineSpaceType, AddSpace, RecordSpaceTypeNeed, AddSystem, AddSystemNeed, AddHost, AddApplication
  can read Site, Process, SpaceType, Space, SpaceTypeNeed, TechSystem, SystemNeed, Host, Application
}
list Sites of Site { columns name sort default }
list Processes of Process { columns name sort default, sites, state }
list SpaceTypes of SpaceType { columns name sort default }
list SpaceTypeNeeds of SpaceTypeNeed {
  columns process, spaceType, protection, state,
    collect Processes.sites by id on process where state == Active as sites
}
list Spaces of Space {
  columns name sort default, type, site, parent, state,
    max SpaceTypeNeeds.protection by spaceType on type and sites on site where state == Active
      within parent where state == Active as typeProtection en "Through its type" de "Über seinen Typ",
    count SpaceTypeNeeds by spaceType on type as typeNeeds
}
list SystemNeeds of SystemNeed { columns system, level, state }
list Applications of Application { columns name sort default, system, hosts, state }
list Systems of TechSystem {
  columns name sort default, parent, state,
    max SystemNeeds.level by system within parent as level,
    collect Applications.hosts by system where state == InUse as hosts
}
list Hosts of Host {
  columns name sort default, runsOn, state,
    max Systems.level by hosts within runsOn where state == InUse as level
}
`;

async function load(text = model) {
    const r = await loadTexts([{ path: 'atlas.tarol', text }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const at = 'count SpaceTypeNeeds by spaceType on type as typeNeeds';
const errorsOf = async (to: string, text = model) => {
    expect(text).toContain(at);
    return (await load(text.replace(at, to))).errors;
};

describe('a rollup matched by the row\'s columns', () => {
    it('reads on, the second pair and within together', async () => {
        const { errors, model: m } = await load();
        expect(errors).toEqual([]);
        const spaces = m.contexts[0]!.lists.find(l => l.name === 'Spaces')!;
        const [type, count] = spaces.columns.filter(x => x.rollup).map(x => x.rollup!);
        expect({ ...type, where: undefined, withinWhere: undefined }).toEqual({ kind: 'max', list: 'SpaceTypeNeeds', by: 'spaceType', member: 'protection',
            on: 'type', andBy: 'sites', andOn: 'site', where: undefined, whereColumn: 'spacesTypeProtectionWhere', within: 'parent', withinWhere: undefined,
            withinWhereColumn: 'spacesTypeProtectionWithin', labels: { en: 'Through its type', de: 'Über seinen Typ' } });
        expect(count).toEqual({ kind: 'count', list: 'SpaceTypeNeeds', by: 'spaceType', on: 'type', labels: {} });
    });

    it('writes On, AndReference and AndOn', async () => {
        const files = generateNet((await load()).model).get('Atlas')!.files;
        const spaces = files.get('Spaces/SpacesRow.Projection.cs')!;
        expect(spaces).toContain('[Max<SpaceTypeNeedsRow>(nameof(SpaceTypeNeedsRow.SpaceType), nameof(SpaceTypeNeedsRow.Protection), '
            + 'Where = nameof(SpaceTypeNeedsRow.SpacesTypeProtectionWhere), On = nameof(Type), AndReference = nameof(SpaceTypeNeedsRow.Sites), AndOn = nameof(Site), '
            + 'Within = nameof(Parent), WithinWhere = nameof(SpacesTypeProtectionWithin))]\n    public ProtectionLevel? TypeProtection { get; init; }');
        expect(spaces).toContain('[Count<SpaceTypeNeedsRow>(nameof(SpaceTypeNeedsRow.SpaceType), On = nameof(Type))]\n    public int TypeNeeds { get; init; }');
    });

    it('collects through the other list\'s own id: the sites of the need\'s process while it is active', async () => {
        const files = generateNet((await load()).model).get('Atlas')!.files;
        expect(files.get('SpaceTypeNeeds/SpaceTypeNeedsRow.Projection.cs')!).toContain('[Collect<ProcessesRow>(nameof(ProcessesRow.Id), nameof(ProcessesRow.Sites), '
            + 'Where = nameof(ProcessesRow.SpaceTypeNeedsSitesWhere), On = nameof(Process))]\n    public Guid[] Sites { get; init; } = [];');
        expect(await errorsOf('collect Processes.sites by id as typeNeeds', model.replace('collect Processes.sites by id on process where state == Active as sites', 'process.name as processName')))
            .toContain('Spaces: collect Processes.sites by id: by id matches the other list\'s own id; name the column of this row that holds it (by id on <column>)');
    });

    it('locks the match: a change needs the list\'s next version', async () => {
        const before = lockOf((await load()).model);
        expect(before.lists['Atlas/Spaces']!.columns.find(x => x.name === 'typeNeeds')!.rollup).toBe('count SpaceTypeNeeds by spaceType on type');
        expect(before.lists['Atlas/Spaces']!.columns.find(x => x.name === 'typeProtection')!.rollup)
            .toBe('max SpaceTypeNeeds.protection by spaceType on type and sites on site where state == Active within parent where state == Active');
        const changed = lockOf((await load(model.replace(' and sites on site where', ' where'))).model);
        expect(compareLock(before, changed)).toEqual(['Atlas/Spaces\'s columns changed at version 1: make it version 2 (the projection rebuilds)']);
    });

    it('refuses a match Tarol-Net can\'t follow', async () => {
        expect(await errorsOf('count SpaceTypeNeeds by spaceType as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType: spaceType doesn\'t refer to a Space (it is SpaceType); a rollup counts the rows whose column holds this row\'s id');
        expect(await errorsOf('count SpaceTypeNeeds by spaceType on site as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType: spaceType doesn\'t refer to a Site (it is SpaceType); a rollup counts the rows whose column holds this row\'s site');
        expect(await errorsOf('count SpaceTypeNeeds by spaceType on name as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType on name: name is no reference (it is String); on names a reference of this row');
        expect(await errorsOf('count SpaceTypeNeeds by spaceType on kind as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType on kind: Spaces has no column kind; add the reference to its columns');
        expect(await errorsOf('count SpaceTypeNeeds by spaceType on typeProtection as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType on typeProtection: typeProtection is a rollup; on names a reference the row holds itself');
        expect(await errorsOf('count SpaceTypeNeeds by spaceType on type and sites on parent as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType and sites on parent: sites doesn\'t refer to a Space (it is List<Site>); it must hold this row\'s parent');
        expect(await errorsOf('count SpaceTypeNeeds by spaceType on type and site on site as typeNeeds'))
            .toContain('Spaces: count SpaceTypeNeeds by spaceType and site on site: SpaceTypeNeeds has no column site');
    });
});

describe('a rollup over a rollup', () => {
    it('reads another list\'s collected references and its max', async () => {
        const { errors, model: m } = await load();
        expect(errors).toEqual([]);
        const hosts = m.contexts[0]!.lists.find(l => l.name === 'Hosts')!;
        expect(hosts.columns.find(x => x.rollup)!.rollup).toMatchObject({ kind: 'max', list: 'Systems', by: 'hosts', member: 'level', within: 'runsOn' });
        const files = generateNet(m).get('Atlas')!.files;
        expect(files.get('Hosts/HostsRow.Projection.cs')!).toContain('[Max<SystemsRow>(nameof(SystemsRow.Hosts), nameof(SystemsRow.Level), Within = nameof(RunsOn), '
            + 'WithinWhere = nameof(HostsLevelWithin))]\n    public ProtectionLevel? Level { get; init; }');
        expect(files.get('TechSystems/SystemsRow.Projection.cs')!).toContain('[Collect<ApplicationsRow>(nameof(ApplicationsRow.System), nameof(ApplicationsRow.Hosts), '
            + 'Where = nameof(ApplicationsRow.SystemsHostsWhere))]\n    public Guid[] Hosts { get; init; } = [];');
    });

    it('refuses a rollup over a count as a reference, and a chain that comes back', async () => {
        const hosts = 'max Systems.level by hosts within runsOn where state == InUse as level';
        expect((await load(model.replace(hosts, 'max Systems.level by needs as level').replace('max SystemNeeds.level by system within parent as level,',
            'max SystemNeeds.level by system within parent as level, count SystemNeeds by system as needs,'))).errors)
            .toContain('Hosts: max Systems.level by needs: needs is a count of Systems; a rollup reads a reference, or the references another rollup collects');
        expect((await load(model.replace(hosts, 'collect Systems.hosts by hosts as level'))).errors)
            .toContain('Hosts: collect Systems.hosts by hosts: hosts is a rollup of Systems; a rollup reads that list\'s own columns');
        // Systems over Hosts over Systems
        const loop = model.replace('collect Applications.hosts by system where state == InUse as hosts',
            'collect Applications.hosts by system where state == InUse as hosts, max Hosts.level by onSystem as hostLevel')
            .replace('columns name sort default, runsOn, state,', 'columns name sort default, runsOn, state, onSystem,')
            .replace('aggregate Host { name: String  runsOn: Host?', 'aggregate Host { name: String  onSystem: TechSystem?  runsOn: Host?');
        expect((await load(loop)).errors).toEqual(expect.arrayContaining([
            'Systems: its rollups read rollups that read its own (Systems → Hosts → Systems); a rollup over a rollup must not come back to its list',
            'Hosts: its rollups read rollups that read its own (Hosts → Systems → Hosts); a rollup over a rollup must not come back to its list',
        ]));
    });
});
