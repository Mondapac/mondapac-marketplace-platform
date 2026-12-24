// The Market of a module picture's path (page editor 2.4 follow-up). The API builds the paths of a
// slide-library picture from the request's Market, so a path of another Market never arrives from
// a healthy API. The site still drops one that does: a picture path is accepted only for the Market
// the request came to, so a wrong or tampered answer shows no picture instead of another Market's.

const PICTURE_KEYS = [
  'desktopUrl',
  'desktopSmallUrl',
  'mobileUrl',
  'mobileSmallUrl',
  'popupUrl',
  'popupSmallUrl',
] as const;
const PICTURE_PATH = /^\/storefront\/slide-images\/([A-Z]{2})\//u;
/** The routes that carry module pictures: public pages, landing pages and the staff previews. */
const PICTURE_ROUTES =
  /^(?:storefront\/(?:pages|landing)\/|search\/page-preview|storefront\/popup-preview)/u;

export const carriesModulePictures = (path: string): boolean => PICTURE_ROUTES.test(path);

/**
 * `body` without the picture paths that name a Market other than `marketId` (the same object,
 * changed in place). Anything that is not plain JSON data is left alone.
 */
export function ownMarketPictures<T>(body: T, marketId: string): T {
  const walk = (value: unknown, depth: number): void => {
    if (depth > 24 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const entry of value as unknown[]) walk(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const entry = record[key];
      if ((PICTURE_KEYS as readonly string[]).includes(key) && typeof entry === 'string') {
        const market = PICTURE_PATH.exec(entry)?.[1];
        if (market !== undefined && market !== marketId) delete record[key];
      } else walk(entry, depth + 1);
    }
  };
  walk(body, 0);
  return body;
}
