// A screen's icon (`icon "server"`): a kebab-case key in the manifest that the app maps to a picture; said once.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (icon: string) => `context Fleet
aggregate Trailer {
  name: String
  icon: String?
  states Defined initial
  event Defined { name: String  -> Defined }
}
list Trailers of Trailer { columns name, icon }
screen TrailersScreen { route "/trailers"  title en "Trailers"  shows Trailers${icon} }
screen OtherScreen { route "/other"  title en "Other"  shows Trailers }
role Clerk { can read Trailer }`;

const errors = async (icon: string) =>
    (await loadTexts([{ path: 'fleet.tarol', text: model(icon) }])).diagnostics.filter(d => d.severity === 'error').map(d => d.message);

const manifest = async (icon: string) => {
    const r = await loadTexts([{ path: 'fleet.tarol', text: model(icon) }]);
    return JSON.parse(generateUi(r.model).get('tarol-ui.json')!) as { screens: { name: string, icon?: string }[] };
};

describe('screen icons', () => {
    it('puts the icon into the screen of the manifest, and nothing where a screen names none', async () => {
        expect(await errors('  icon "data-store"')).toEqual([]);
        const screens = (await manifest('  icon "data-store"')).screens;
        expect(screens.find(s => s.name === 'TrailersScreen')?.icon).toBe('data-store');
        expect(screens.find(s => s.name === 'OtherScreen')).not.toHaveProperty('icon');
    });

    it('generates the same manifest as before for a model without icons', async () => {
        expect((await manifest('')).screens.filter(s => 'icon' in s)).toEqual([]);
    });

    it('keeps icon usable as a name (a field, a column)', async () => {
        expect(await errors('')).toEqual([]);
    });

    it('refuses a name that is no kebab-case key', async () => {
        expect(await errors('  icon "Server.svg"')).toEqual([
            'TrailersScreen: the icon "Server.svg" is a kebab-case name the app maps to a picture (`server`, `data-store`)'
        ]);
    });

    it('refuses a second icon line', async () => {
        expect(await errors('  icon "server"  icon "host"')).toEqual(['TrailersScreen: the icon is said once; keep one icon line']);
    });
});
