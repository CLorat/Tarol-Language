// A screen as a tab of another one's page (`navigation under …`, D-81) and a page the app writes (`implemented in code`,
// D-82): what the manifest says for Tarol-Svelte's ScreenApp, and what `tarol check` refuses.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const fleet = (screens: string) => `context Fleet
aggregate Trailer { name: String  states Defined initial  event Defined { name: String  -> Defined } }
aggregate Secret { name: String  states Kept initial  event Kept { name: String  -> Kept } }
command DefineTrailer creates Trailer { name: String  emits Defined from input }
view TrailerDetails of Trailer { shows all }
list Trailers of Trailer { columns name, state  filter state }
list Archive of Trailer { columns name }
list Secrets of Secret { columns name }
role Clerk { can execute DefineTrailer  can read Trailer }
role Boss { can read Secret }
${screens}`;

const trailers = 'screen TrailersScreen { route "/trailers"  title en "Trailers"  shows Trailers, TrailerDetails  navigation group "Assets" en "Assets" }';
const load = (screens: string) => loadTexts([{ path: 'fleet.tarol', text: fleet(screens) }]);
const errors = async (screens: string) => (await load(screens)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
type Screen = { name: string, reads: unknown[], roles: string[], code?: true, navigation: Record<string, unknown> };
const screensOf = async (screens: string) => {
    expect(await errors(screens)).toEqual([]);
    return JSON.parse(generateUi((await load(screens)).model).get('tarol-ui.json')!).screens as Screen[];
};

describe('navigation under', () => {
    it('names the screen and takes its group, also when declared before it', async () => {
        const [archive, parent] = await screensOf(`screen ArchiveScreen { route "/archive"  title en "Archive"  shows Archive  navigation under TrailersScreen }\n${trailers}`);
        expect(archive!.navigation).toEqual({ hidden: false, group: 'Assets', under: 'TrailersScreen' });
        expect(parent!.navigation).toEqual({ hidden: false, group: 'Assets' });
    });

    it('stays in the order of its group', async () => {
        const screens = await screensOf(`${trailers}
screen SecretsScreen { route "/secrets"  title en "Secrets"  shows Secrets  navigation group "Safe" }
screen ArchiveScreen { route "/archive"  title en "Archive"  shows Archive  navigation under TrailersScreen }
navigation order "Safe", "Assets"`);
        expect(screens.map(s => s.name)).toEqual(['SecretsScreen', 'TrailersScreen', 'ArchiveScreen']);
    });

    it('refuses itself, a second level, a hidden screen and a group beside it', async () => {
        const screen = (name: string, navigation: string) => `screen ${name} { route "/${name.toLowerCase()}"  title en "${name}"  shows Archive  ${navigation} }`;
        expect(await errors(screen('AScreen', 'navigation under AScreen'))).toEqual(["AScreen: a screen isn't under itself"]);
        expect(await errors([trailers, screen('AScreen', 'navigation under TrailersScreen'), screen('BScreen', 'navigation under AScreen')].join('\n')))
            .toEqual(['BScreen: AScreen is itself under TrailersScreen; name TrailersScreen, tabs have one level']);
        expect(await errors([screen('AScreen', 'navigation hidden'), screen('BScreen', 'navigation under AScreen')].join('\n')))
            .toEqual(['BScreen: AScreen is hidden from the navigation, so its tabs would be too']);
        expect(await errors([trailers, screen('AScreen', 'navigation under TrailersScreen  navigation group "Safe"')].join('\n')))
            .toEqual(['AScreen: a screen under another one takes its group and is a tab, not an entry; keep one navigation line']);
    });

    it('keeps under usable as a name', async () => {
        expect((await loadTexts([{ path: 'x.tarol', text: 'context X\naggregate Item { under: String  states A initial  event Added { under: String  -> A } }' }]))
            .diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    });
});

describe('a screen implemented in code', () => {
    const map = 'screen MapScreen implemented in code { route "/map"  title en "Map"  shows Trailers  navigation under TrailersScreen }';

    it('has no reads of its own; who may read what it shows may open it', async () => {
        const screen = (await screensOf(`${trailers}\n${map}`)).find(s => s.name === 'MapScreen')!;
        expect(screen).toMatchObject({ code: true, reads: [], roles: ['clerk'], navigation: { under: 'TrailersScreen' } });
    });

    it('is not the page a figure of its list links to', async () => {
        const ui = await screensOf(`screen MapScreen implemented in code { route "/map"  title en "Map"  shows Trailers }
screen TrailersScreen { route "/trailers"  title en "Trailers"  shows Trailers  tab "defined" Trailers where state = Defined en "Defined" }
screen HomeScreen { route "/home"  title en "Home"  figures { count Trailers where state = Defined as defined en "Defined" } }`);
        expect(ui.find(s => s.name === 'HomeScreen')).toMatchObject({ figures: [{ tab: 'defined' }] });
    });

    it('refuses one that shows nothing, and actions, tabs or figures on it', async () => {
        expect(await errors('screen MapScreen implemented in code { route "/map"  title en "Map" }'))
            .toEqual(['MapScreen is implemented in code: say with `shows` what its page reads; who may read one of them may open it']);
        expect(await errors(`screen MapScreen implemented in code { route "/map"  title en "Map"  shows Trailers  actions DefineTrailer
  tab "defined" Trailers where state = Defined en "Defined"
  figures { count Trailers as trailers en "Trailers" } }`)).toEqual([
            'MapScreen is implemented in code: its page offers its own actions; remove `actions`',
            'MapScreen is implemented in code: its page offers its own tabs; remove `tab`',
            'MapScreen is implemented in code: its page offers its own figures; remove `figures`'
        ]);
    });
});
