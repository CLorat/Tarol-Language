// The navigation groups' order (ThermoSphere gap 72): `navigation order "A", "B"` puts the screens of the model, across its
// contexts, in that order of their groups; screens without a group stay first, as the navigation shows them.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const fleet = (order: string) => `context Fleet
${order}
aggregate Trailer { name: String  states Defined initial  event Defined { name: String  -> Defined } }
list Trailers of Trailer { columns name }
list Archive of Trailer { columns name }
screen TrailersScreen { route "/trailers"  title en "Trailers"  shows Trailers  navigation group "Assets" }
screen HomeScreen { route "/home"  title en "Home"  shows Archive }
role Clerk { can read Trailer }`;

const watch = `context Watch
aggregate Alert { text: String  states Open initial  event Raised { text: String  -> Open } }
list Alerts of Alert { columns text }
list Closed of Alert { columns text }
screen AlertsScreen { route "/alerts"  title en "Alerts"  shows Alerts  navigation group "Monitoring" }
screen SetupScreen { route "/setup"  title en "Setup"  shows Closed  navigation group "Configuration" }
role Clerk { can read Alert }`;

const generate = async (order: string) => {
    const r = await loadTexts([{ path: 'fleet.tarol', text: fleet(order) }, { path: 'watch.tarol', text: watch }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, screens: errors.length ? [] : (JSON.parse(generateUi(r.model).get('tarol-ui.json')!).screens as { name: string }[]).map(s => s.name) };
};

describe('navigation order', () => {
    it('keeps the model\'s order without one', async () => {
        expect((await generate('')).screens).toEqual(['TrailersScreen', 'HomeScreen', 'AlertsScreen', 'SetupScreen']);
    });

    it('orders the screens by their groups across contexts, ungrouped first', async () => {
        const { errors, screens } = await generate('navigation order "Monitoring", "Assets", "Configuration"');
        expect(errors).toEqual([]);
        expect(screens).toEqual(['HomeScreen', 'AlertsScreen', 'TrailersScreen', 'SetupScreen']);
    });

    it('refuses an unknown group, one named twice, and a group it leaves out', async () => {
        expect((await generate('navigation order "Monitoring", "Assets", "Configuration", "Reports"')).errors)
            .toEqual(['navigation order: no screen is in the group "Reports" (the groups: "Assets", "Monitoring", "Configuration")']);
        expect((await generate('navigation order "Monitoring", "Assets", "Monitoring", "Configuration"')).errors)
            .toEqual(['navigation order: "Monitoring" is named twice']);
        expect((await generate('navigation order "Monitoring", "Assets"')).errors)
            .toEqual(['navigation order: the group "Configuration" is missing; name every group once']);
    });

    it('is said once in the model', async () => {
        const r = await loadTexts([
            { path: 'fleet.tarol', text: fleet('navigation order "Monitoring", "Assets", "Configuration"') },
            { path: 'watch.tarol', text: watch.replace('context Watch', 'context Watch\nnavigation order "Assets", "Monitoring", "Configuration"') }
        ]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message))
            .toEqual(['the navigation order is said once in the model; keep one navigation order']);
    });
});
