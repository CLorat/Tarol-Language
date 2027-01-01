// Hand-written: the two functions ScreenApp needs for the plans. On whose plan something may be, how many sheets there may be and what
// stands on a plan is in the model. In the app:
//   <ScreenApp … plans={planPictures(client, token)} />
import type { TarolClient } from '@clorat/tarol-client';
import type { ScreenPlans, ScreenPlanSheets } from '@clorat/tarol-components';
import { requests, type AreaId, type BikeModelId, type StationId } from './api.js';
import { pictureFiles } from './picture-files.js';

/** Where the pictures of a plan are, over the two endpoints of PlanPictures.cs. */
function picturesOf(sheets: ScreenPlanSheets | undefined): string {
  switch (sheets?.aggregate) {
    case 'Station': return `${requests.stationDetails({ station: sheets.id as StationId }).path}/plan/pictures`;
    case 'Area': return `${requests.areaDetails({ area: sheets.id as AreaId }).path}/plan/pictures`;
    case 'BikeModel': return `${requests.bikeModelDetails({ bikeModel: sheets.id as BikeModelId }).path}/drawings/pictures`;
    default: throw new Error(`no pictures of a plan of ${sheets?.aggregate ?? 'nobody'}`);
  }
}

export function planPictures(client: TarolClient, token: () => Promise<string>): ScreenPlans {
  const files = pictureFiles(client, token);
  /** What was read stays: a picture never changes under its id. */
  const read = new Map<string, Promise<string>>();
  return {
    picture(id, sheets) {
      const known = read.get(id);
      if (known) return known;
      const asked = files.open(picturesOf(sheets), id).then((blob) => URL.createObjectURL(blob));
      read.set(id, asked);
      asked.catch(() => read.delete(id));
      return asked;
    },
    upload: (picture, { signal }, sheets) => files.store(picturesOf(sheets), picture, signal),
  };
}
