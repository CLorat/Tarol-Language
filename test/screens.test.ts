// What a default screen app reads from tarol-ui.json / screens.ts (Tarol-Svelte ScreenApp, Tarol-Atlas upstream 04): each
// read's route, each action's aggregate and whether it creates or changes, the list a reference picker searches, the
// input a coded refusal belongs to, and widget hints.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (extra = { lists: '', screens: '' }) => `context Map
value Name: String (length 1..80)
value Description: Text (length 1..2000)
aggregate Vendor {
  name: Name
  event Registered { name: Name }
}
aggregate SoftwareSystem {
  name: Name
  vendor: Vendor?
  supportBy: List<Vendor>
  unique name raises NameTaken
  states Planned initial en "Planned" de "Geplant", Live en "Live" de "Live"
  event Planned { name: Name  vendor: Vendor?  supportBy: List<Vendor> }
  event Described { }
  event Launched { -> Live }
  error NameTaken conflict en "The name is taken." de "Der Name ist vergeben."
}
aggregate Settings perTenant {
  days: Int
  event Changed { days: Int }
}
aggregate DayCount {
  key day
  day: Date
  count: Int
  event Started { day: Date }
  event Counted { count: Int }
}
command RegisterVendor creates Vendor { name: Name  emits Registered { name <- input.name } }
command PlanSystem creates SoftwareSystem {
  name: Name
  vendor: Vendor?
  supportBy: List<Vendor>
  emits Planned { name <- input.name  vendor <- input.vendor  supportBy <- input.supportBy }
}
command DescribeSystem on SoftwareSystem { description: Description  emits Described { } }
command LaunchSystem on SoftwareSystem internal { transitions Planned -> Live  emits Launched }
command ChangeSettings on Settings orStart { days: Int  emits Changed { days <- input.days } }
command CountDay on DayCount key (input.day) orStart { day: Date  emits Counted { count <- count + 1 } }
view SystemDetails of SoftwareSystem { shows all }
view VendorDetails of Vendor { shows all }
view SettingsView of Settings { shows days }
list Systems of SoftwareSystem { columns name sort default, vendor, vendor.name as vendorName from Vendors, state  filter state }
list Vendors of Vendor { columns name sort default }
${extra.lists}
role Architect claim "architect" {
  can execute RegisterVendor, PlanSystem, DescribeSystem, ChangeSettings, CountDay
  can read SoftwareSystem, Vendor, Settings, DayCount
}
role Viewer claim "viewer" { can read SoftwareSystem }
screen SystemsScreen {
  route "/systems"
  title en "Systems"
  shows Systems, SystemDetails, Vendors, VendorDetails
  actions PlanSystem, DescribeSystem, CountDay
}
screen SettingsScreen {
  route "/settings"
  title en "Settings"
  shows SettingsView
  actions ChangeSettings
}
${extra.screens}`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'map.tarol', text }]);
    const of = (severity: string) => r.diagnostics.filter(d => d.severity === severity).map(d => d.message);
    return { errors: of('error'), warnings: of('warning'), model: r.model };
}

async function manifest(text = model()) {
    const { errors, model: m } = await load(text);
    expect(errors).toEqual([]);
    return JSON.parse(generateUi(m).get('tarol-ui.json')!) as {
        screens: { name: string, reads: { request: string, aggregate: string, route: string }[], actions: { request: string, aggregate: string, kind: string }[] }[];
        reads: Record<string, { kind: string, aggregate: string, columns?: string[], references?: Record<string, string>, copies?: Record<string, string> }>;
        pickers: Record<string, { list: string, label: string }>;
        hints: Record<string, Record<string, string>>;
        errorFields: Record<string, Record<string, string>>;
    };
}

describe('screens for a default app', () => {
    it('gives every read a route: the first list at the screen, a view by id below it, the others by name', async () => {
        const m = await manifest();
        const systems = m.screens.find(s => s.name === 'SystemsScreen')!;
        expect(systems.reads.map(r => [r.request, r.aggregate, r.route])).toEqual([
            ['systems', 'SoftwareSystem', '/systems'],
            ['systemDetails', 'SoftwareSystem', '/systems/:id'],
            ['vendors', 'Vendor', '/systems/vendors'],
            ['vendorDetails', 'Vendor', '/systems/vendor-details/:id'],
        ]);
        // a per-tenant aggregate has one stream: its view has no id and sits at the screen's route
        expect(m.screens.find(s => s.name === 'SettingsScreen')!.reads.map(r => r.route)).toEqual(['/settings']);
    });

    it('says which aggregate each action targets and whether it creates one (from the list) or changes one (on a detail)', async () => {
        const m = await manifest();
        const actions = m.screens.flatMap(s => s.actions.map(a => [a.request, a.aggregate, a.kind]));
        expect(actions).toEqual([
            ['planSystem', 'SoftwareSystem', 'create'],
            ['describeSystem', 'SoftwareSystem', 'change'],
            // found by its key, so there is no detail to open it on: it opens from the list as a creation does
            ['countDay', 'DayCount', 'create'],
            // the tenant's one Settings: changed on its view, without an id
            ['changeSettings', 'Settings', 'change'],
        ]);
    });

    it('describes a list: its visible columns, the columns that refer to another aggregate and the copies', async () => {
        const m = await manifest();
        expect(m.reads['systems']).toEqual({
            kind: 'list', aggregate: 'SoftwareSystem', columns: ['name', 'vendor', 'vendorName', 'state'],
            references: { vendor: 'Vendor' }, copies: { vendorName: 'vendor' },
        });
        expect(m.reads['systemDetails']).toEqual({ kind: 'view', aggregate: 'SoftwareSystem', references: { supportBy: 'Vendor', vendor: 'Vendor' } });
    });

    it('names the list each aggregate is picked from, with its first text column as the label', async () => {
        const m = await manifest();
        expect(m.pickers).toEqual({ SoftwareSystem: { list: 'systems', label: 'name' }, Vendor: { list: 'vendors', label: 'name' } });
    });

    it('takes the list marked picker when an aggregate has two', async () => {
        const two = model({ lists: 'list VendorNames of Vendor { columns name  picker }', screens: '' });
        expect((await load(two)).warnings).toEqual([]);
        expect((await manifest(two)).pickers['Vendor']).toEqual({ list: 'vendorNames', label: 'name' });
    });

    it('warns when a command takes a reference to an aggregate with two lists and none says picker', async () => {
        const two = model({ lists: 'list VendorNames of Vendor { columns name }', screens: '' });
        const { errors, warnings } = await load(two);
        expect(errors).toEqual([]);
        // vendor and supportBy both refer to Vendor
        expect(warnings).toEqual([
            "PlanSystem.vendor: Vendors and VendorNames list Vendor; say which one a form's picker searches (picker in that list), or the form asks for the id as text",
            "PlanSystem.supportBy: Vendors and VendorNames list Vendor; say which one a form's picker searches (picker in that list), or the form asks for the id as text",
        ]);
        expect((await manifest(two)).pickers['Vendor']).toBeUndefined();
    });

    it('refuses two lists of one aggregate that both say picker', async () => {
        const two = model({ lists: 'list VendorNames of Vendor { columns name  picker }\nlist VendorList of Vendor { columns name  picker }', screens: '' });
        expect((await load(two)).errors).toEqual(['VendorNames and VendorList of Vendor both say picker; keep it on the list a form searches']);
    });

    it('warns when the picker list has no text column to name its rows', async () => {
        const bare = model().replace('list Vendors of Vendor { columns name sort default }', 'list Vendors of Vendor { columns state }')
            .replace('aggregate Vendor {\n  name: Name', 'aggregate Vendor {\n  name: Name\n  states Active initial');
        const { warnings } = await load(bare);
        expect(warnings).toContain('PlanSystem.vendor: the picker list Vendors has no text column to name its rows; add one to its columns (name, for example), or the form asks for the id as text');
    });

    it('places a unique key’s refusal on the input that sets it, and hints a long text as multiline', async () => {
        const m = await manifest();
        expect(m.errorFields).toEqual({ planSystem: { 'SoftwareSystem.NameTaken': 'name' } });
        expect(m.hints).toEqual({ describeSystem: { description: 'multiline' } });
    });

    it('labels the state column’s values by the enum the OpenAPI document names (<Aggregate>State)', async () => {
        const { model: m } = await load(model());
        const messages = generateUi(m).get('messages.ts')!;
        expect(messages).toContain('"enum.SoftwareSystemState.Live": "Live"');
        expect(messages).toContain('"enum.SoftwareSystemState.Planned": "Geplant"');
    });

    it('writes the same bytes for the same model', async () => {
        const { model: m } = await load(model());
        const { model: again } = await load(model());
        expect([...generateUi(again)]).toEqual([...generateUi(m)]);
    });
});
