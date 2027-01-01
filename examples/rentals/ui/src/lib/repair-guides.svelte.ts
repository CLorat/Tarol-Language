// Hand-written: what ScreenApp can't know about the text of a repair guide (D-97). In the app:
//   <ScreenApp … richtext={guideTexts(client, token)} inputs={{ 'writeRepairGuide.startedFrom': startedFrom }} />
//   {#snippet startedFrom(form)}<StartedFrom {form} />{/snippet}
import type { TarolClient } from '@clorat/tarol-client';
import type { ScreenRichText } from '@clorat/tarol-components';
import { requests, tarol, type RepairGuideId } from './api.js';

/** The guide on the page. A picture belongs to one guide, and ScreenApp asks for a picture without saying whose text it is in. */
export function guideShown(): RepairGuideId {
  return (/^#\/repair-guides\/([^/?]+)/.exec(location.hash)?.[1] ?? '') as RepairGuideId;
}

/** Links to other guides and the pictures, over the two endpoints of RepairGuidePictures.cs. */
export function guideTexts(client: TarolClient, token: () => Promise<string>): ScreenRichText {
  const names = $state<Record<string, string>>({ '': 'a guide that is gone' });
  const api = tarol(client);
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
    async upload(picture, { signal }) {
      const answer = await fetch(client.url(pictures()), { method: 'POST', body: picture, signal, headers: { Authorization: `Bearer ${await token()}` } });
      const body = (await answer.json()) as { code?: string; file: { id: string } };
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the editor says the code in words
      if (!answer.ok) throw { code: body.code };
      return body.file.id;
    },
    async image(id) {
      const answer = await client.run<{ blob: Blob }>({ method: 'GET', path: `${pictures()}/${id}`, file: true });
      if (!answer.ok) throw new Error(answer.status.toString());
      const { width, height } = await createImageBitmap(answer.value.blob);
      return { url: URL.createObjectURL(answer.value.blob), width, height };
    },
  };
}
