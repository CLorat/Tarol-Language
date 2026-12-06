// A navigation group's heading in messages.ts (`nav.<group>`, Tarol-Svelte S-8): the group's name is a key, its labels
// translate it; one screen of the group gives them, and two that differ are refused.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateUi } from '@tarol/generator-ui';

const model = (second: string) => `context Fleet
aggregate Trailer {
  name: String
  states Defined initial
  event Defined { name: String  -> Defined }
}
aggregate Probe {
  name: String
  states Defined initial
  event Defined { name: String  -> Defined }
}
list Trailers of Trailer { columns name }
list Probes of Probe { columns name }
screen TrailersScreen { route "/trailers"  title en "Trailers"  shows Trailers  navigation group "Assets" en "Assets" de "Anlagen" }
screen ProbesScreen { route "/probes"  title en "Probes"  shows Probes  navigation group "Assets"${second} }
role Clerk { can read Trailer  can read Probe }`;

const catalogue = (file: string, lang: string): Record<string, string> =>
    JSON.parse(new RegExp(`export const ${lang}: Readonly<Record<string, string>> = (\\{[\\s\\S]*?\\});`).exec(file)![1]!);

describe('navigation groups', () => {
    it('translates a group by the labels one of its screens gives', async () => {
        const r = await loadTexts([{ path: 'fleet.tarol', text: model('') }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const files = generateUi(r.model);
        expect(catalogue(files.get('messages.ts')!, 'de')['nav.Assets']).toBe('Anlagen');
        expect(catalogue(files.get('messages.ts')!, 'en')['nav.Assets']).toBe('Assets');
        expect(files.get('screens.ts')).not.toContain('Anlagen');
    });

    it('refuses two screens that translate one group differently', async () => {
        const r = await loadTexts([{ path: 'fleet.tarol', text: model(' de "Geräte"') }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message))
            .toEqual(['ProbesScreen: the navigation group "Assets" is "Anlagen" in de on TrailersScreen, not "Geräte"']);
    });
});
