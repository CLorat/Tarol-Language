// A screen's figures (Tarol Atlas 47, 48): the backend's count of a list's rows with fixed values, per value of a filter
// (Tarol-Net's facets), linking to the list's tab with the same values. What the manifest says and what the checks refuse.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (figures: string, filter = 'categories, owner, staffed, state, name') => `context Atlas
aggregate Category { name: String  states Active initial  event Added { name: String  -> Active } }
aggregate Team { name: String  states Active initial  event Founded { name: String  -> Active } }
aggregate Site {
  name: String
  categories: List<Category>
  owner: Team?
  staffed: Bool
  states Open initial, Closed
  event Opened { name: String  categories: List<Category>  owner: Team?  staffed: Bool  -> Open }
  event Closed { -> Closed }
}
list Sites of Site { columns name sort default, categories, owner, staffed, state  filter ${filter} }
list Teams of Team { columns name sort default }
screen SitesScreen {
  route "/sites"
  title en "Sites"
  shows Sites
  tab "open" Sites where state = Open en "Open"
}
screen OverviewScreen {
  route "/overview"
  title en "Overview" de "Übersicht"
  figures {
    ${figures}
  }
}
command CloseSite on Site internal { transitions Open -> Closed  emits Closed }
role Reader { can read Site  can read Team }
role Clerk { can read Team }`;

const load = (figures: string, filter?: string) => loadTexts([{ path: 'atlas.tarol', text: model(figures, filter) }]);
const errors = async (figures: string, filter?: string) =>
    (await load(figures, filter)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);

interface Screen { name: string, reads: unknown[], roles: string[], figures?: unknown[] }

describe('figures', () => {
    it('writes each figure with its request, fixed values, filter to count by, label and the tab with the same values', async () => {
        const r = await load(`count Sites where state = Open by categories as openSites en "Open sites" de "Standorte in Betrieb"
    count Sites by state as sitesByState en "Sites by state"
    count Sites where staffed = true and state = Open by owner as staffedSites en "Staffed"
    count Teams as teams en "Teams"`);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const files = generateUi(r.model);
        const ui = JSON.parse(files.get('tarol-ui.json')!) as { screens: Screen[] };
        const overview = ui.screens.find(s => s.name === 'OverviewScreen')!;
        expect(overview.reads).toEqual([]);
        expect(overview.figures).toEqual([
            { key: 'open-sites', label: 'figure.OverviewScreen.open-sites', request: 'sites', query: { state: 'Open' }, by: 'categories', tab: 'open' },
            { key: 'sites-by-state', label: 'figure.OverviewScreen.sites-by-state', request: 'sites', by: 'state' },
            // no tab fixes staffed and state: the figure links to the list on "All"
            { key: 'staffed-sites', label: 'figure.OverviewScreen.staffed-sites', request: 'sites', query: { staffed: true, state: 'Open' }, by: 'owner' },
            { key: 'teams', label: 'figure.OverviewScreen.teams', request: 'teams' }
        ]);
        // who may read one of the figures' lists may open the screen
        expect(overview.roles).toEqual(['clerk', 'reader']);
        expect(ui.screens.find(s => s.name === 'SitesScreen')!.figures).toBeUndefined();
        const messages = files.get('messages.ts')!;
        expect(messages).toContain('"figure.OverviewScreen.open-sites": "Standorte in Betrieb"');
        expect(messages).toContain('"figure.OverviewScreen.teams": "Teams"');
        expect(files.get('screens.ts')).toContain('figures: [');
    });

    it('refuses a figure the backend could not count', async () => {
        expect(await errors('count Sites by name as a en "A"')).toEqual(['OverviewScreen: figure a: name is String; a figure counts by an enum, Bool or reference filter']);
        expect(await errors('count Sites by staffed as a en "A"', 'state')).toEqual(["OverviewScreen: figure a: Sites doesn't filter staffed (filter staffed); a figure counts by a filter"]);
        expect(await errors('count Sites where state = Open by state as a en "A"')).toEqual(['OverviewScreen: figure a: state is fixed by where; count by another filter']);
        expect(await errors('count Sites where staffed = 1 as a en "A"')).toEqual(['OverviewScreen: figure a: staffed = 1 is not a value of Bool']);
        expect(await errors('count Sites where state = Gone as a en "A"')).toEqual(['OverviewScreen: figure a: state = Gone is not a value of SiteState']);
        expect(await errors('count Sites where state = Open and state = Closed as a en "A"')).toEqual(['OverviewScreen: figure a: state is fixed twice']);
        expect(await errors('count Teams where name = "x" as a en "A"')).toEqual(["OverviewScreen: figure a: Teams doesn't filter name (filter name)"]);
        expect(await errors('count Sites as openSites en "A"\n    count Teams as openSites en "B"')).toEqual(['OverviewScreen: figure openSites: the screen has another figure openSites']);
    });

    it('counts by a reference, a list of references, an enum, a state and a Bool', async () => {
        for (const by of ['owner', 'categories', 'state', 'staffed']) expect([by, await errors(`count Sites by ${by} as a en "A"`)]).toEqual([by, []]);
    });
});
