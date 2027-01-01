// Hand-written: what ScreenApp can't know about the text of a repair guide (D-97). In the app:
//   <ScreenApp … richtext={guideTexts(client, token)} inputs={{ 'writeRepairGuide.startedFrom': startedFrom }} />
//   {#snippet startedFrom(form)}<StartedFrom {form} />{/snippet}
import type { TarolClient } from '@clorat/tarol-client';
import type { ScreenRichText } from '@clorat/tarol-components';
import { requests, tarol, type RepairGuideId } from './api.js';
import { pictureFiles } from './picture-files.js';

/** The guide on the page. A picture belongs to one guide, and ScreenApp asks for a picture without saying whose text it is in. */
export function guideShown(): RepairGuideId {
  return (/^#\/repair-guides\/([^/?]+)/.exec(location.hash)?.[1] ?? '') as RepairGuideId;
}

/** Links to other guides and the pictures, over the two endpoints of RepairGuidePictures.cs. */
export function guideTexts(client: TarolClient, token: () => Promise<string>): ScreenRichText {
  const names = $state<Record<string, string>>({ '': 'a guide that is gone' });
  const api = tarol(client);
  const files = pictureFiles(client, token);
  const pictures = (): string => `${requests.repairGuideDetails({ repairGuide: guideShown() }).path}/pictures`;
  return {
    names: { guide: names },
    wantNames(targets) {
      for (const { id } of targets)
        void api.queries.repairGuideDetails({ repairGuide: id as RepairGuideId }).then((guide) => {
          if (guide.ok) names[id] = guide.value.title;
        });
    },
    async search(words, _kinds, signal) {
      const page = await api.queries.repairGuides({ limit: 200 }, { signal });
      if (!page.ok) throw new Error(page.status.toString());
      const wanted = words.toLowerCase();
      return page.value.items.filter((g) => g.title.toLowerCase().includes(wanted)).slice(0, 8).map((g) => ({ target: 'guide', id: g.id, name: g.title }));
    },
    href: (_target, id) => `#/repair-guides/${id}`,
    upload: (picture, { signal }) => files.store(pictures(), picture, signal),
    async image(id) {
      const blob = await files.open(pictures(), id);
      const { width, height } = await createImageBitmap(blob);
      return { url: URL.createObjectURL(blob), width, height };
    },
  };
}
