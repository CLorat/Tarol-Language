// A screen's tabs of fixed filters (D-44) and a view's related lists (D-45), Tarol-Svelte S-11: what the manifest says and
// what the checks refuse.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (tab: string, related: string, filter = 'openLink, kind, assets, state') => `context Plant
enum Kind: Air, Door
aggregate Asset { name: String  states Defined initial  event Defined { name: String  -> Defined } }
aggregate Sensor {
  kind: Kind
  assets: List<Asset>
  primary: Asset?
  channel: Int
  states Active initial, Retired
  openLink: Bool
  kinds: List<Kind>
  event Registered { kind: Kind  assets: List<Asset>  channel: Int  openLink: Bool  kinds: List<Kind>  -> Active }
}
view AssetDetails of Asset {
  shows all
  ${related}
}
list AllSensors of Sensor { columns kind sort default, channel, assets, primary, openLink, kinds, state  filter ${filter} }
list AllAssets of Asset { columns name sort default }
screen SensorsScreen {
  route "/sensors"
  title en "Sensors"
  shows AllSensors
  ${tab}
}
screen AssetsScreen { route "/assets"  title en "Assets"  shows AllAssets, AssetDetails }
role Clerk { can read Sensor  can read Asset }`;

const errors = async (tab: string, related = '', filter?: string) => {
    const r = await loadTexts([{ path: 'plant.tarol', text: model(tab, related, filter) }]);
    return r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
};

describe('tabs and related lists', () => {
    it('writes a tab with its query values and its label, and a related list with its column', async () => {
        const r = await loadTexts([{
            path: 'plant.tarol', text: model(
                'tab "unlinked" AllSensors where openLink = false and state = Active en "Unlinked" de "Nicht verknüpft"\n  tab "doors" AllSensors where kind = Door en "Doors"',
                'related AllSensors by assets en "Sensors" de "Sensoren"')
        }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const files = generateUi(r.model);
        const ui = JSON.parse(files.get('tarol-ui.json')!) as { screens: { name: string, reads: { tabs?: unknown }[] }[], reads: Record<string, unknown> };
        expect(ui.screens.find(s => s.name === 'SensorsScreen')!.reads[0]!.tabs).toEqual([
            { key: 'unlinked', label: 'tab.SensorsScreen.unlinked', query: { openLink: false, state: 'Active' } },
            { key: 'doors', label: 'tab.SensorsScreen.doors', query: { kind: 'Door' } }
        ]);
        expect(ui.reads['assetDetails']).toEqual({
            kind: 'view', aggregate: 'Asset', related: [{ request: 'allSensors', column: 'assets', label: 'related.AssetDetails.AllSensors' }]
        });
        const messages = files.get('messages.ts')!;
        expect(messages).toContain('"tab.SensorsScreen.unlinked": "Nicht verknüpft"');
        expect(messages).toContain('"related.AssetDetails.AllSensors": "Sensoren"');
        expect(files.get('screens.ts')).toContain('may: allows');
    });

    it('fixes a number as a number and a set filter as a set', async () => {
        const r = await loadTexts([{ path: 'plant.tarol', text: model('tab "x" AllSensors where channel = 2 and kinds = Door en "Two"', '', 'openLink, kind, assets, state, channel, kinds') }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const ui = JSON.parse(generateUi(r.model).get('tarol-ui.json')!) as { screens: { reads: { tabs?: { query: unknown }[] }[] }[] };
        expect(ui.screens[0]!.reads[0]!.tabs![0]!.query).toEqual({ channel: 2, kinds: ['Door'] });
    });

    it('refuses a tab the list page could not show', async () => {
        expect(await errors('tab "Un linked" AllSensors where openLink = false en "U"')).toEqual(['SensorsScreen: tab "Un linked": a tab\'s key is kebab-case (it names the tab\'s message, tab.SensorsScreen.<key>)']);
        expect(await errors('tab "a" AllAssets where name = "x" en "A"')).toEqual(["SensorsScreen: tab \"a\": the screen doesn't show AllAssets (shows AllAssets)"]);
        expect(await errors('tab "a" AllSensors where channel = 2 en "A"')).toEqual(["SensorsScreen: tab \"a\": AllSensors doesn't filter channel (filter channel)"]);
        expect(await errors('tab "a" AllSensors where openLink = 1 en "A"')).toEqual(['SensorsScreen: tab "a": openLink = 1 is not a value of Bool']);
        expect(await errors('tab "a" AllSensors where kind = Window en "A"')).toEqual(['SensorsScreen: tab "a": kind = Window is not a value of Kind']);
        expect(await errors('tab "a" AllSensors where state = Gone en "A"')).toEqual(['SensorsScreen: tab "a": state = Gone is not a value of SensorState']);
        expect(await errors('tab "a" AllSensors where kind = Air and kind = Door en "A"')).toEqual(['SensorsScreen: tab "a": kind is fixed twice']);
        expect(await errors('tab "a" AllSensors where kind = Air en "A"\n  tab "a" AllSensors where kind = Door en "B"')).toEqual(['SensorsScreen: tab "a": AllSensors has another tab "a"']);
    });

    it('refuses a related list that does not refer to the view by a filtered column', async () => {
        expect(await errors('', 'related AllSensors by primary')).toEqual(["AssetDetails: related AllSensors by primary: AllSensors doesn't filter primary (filter primary)"]);
        expect(await errors('', 'related AllSensors by kind')).toEqual(["AssetDetails: related AllSensors by kind: kind doesn't refer to a Asset (it is Kind)"]);
        expect(await errors('', 'related AllSensors by primary', 'openLink, kind, assets, state, primary')).toEqual([]);
    });

    it('names the column in the heading of a list the view lists by two columns (D-46)', async () => {
        const r = await loadTexts([{
            path: 'plant.tarol',
            text: model('', 'related AllSensors by assets en "Sensors"\n  related AllSensors by primary en "Primary sensors"', 'openLink, kind, assets, state, primary')
        }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const files = generateUi(r.model);
        const ui = JSON.parse(files.get('tarol-ui.json')!) as { reads: Record<string, { related?: unknown }> };
        expect(ui.reads['assetDetails']!.related).toEqual([
            { request: 'allSensors', column: 'assets', label: 'related.AssetDetails.AllSensors.assets' },
            { request: 'allSensors', column: 'primary', label: 'related.AssetDetails.AllSensors.primary' }
        ]);
        const messages = files.get('messages.ts')!;
        expect(messages).toContain('"related.AssetDetails.AllSensors.assets": "Sensors"');
        expect(messages).toContain('"related.AssetDetails.AllSensors.primary": "Primary sensors"');
        expect(messages).not.toContain('"related.AssetDetails.AllSensors":');
        expect(await errors('', 'related AllSensors by assets en "A"\n  related AllSensors by assets en "B"'))
            .toEqual(['AssetDetails: related AllSensors by assets: the view lists AllSensors by assets twice']);
    });
});
