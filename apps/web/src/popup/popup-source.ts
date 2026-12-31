import 'server-only';
import { getLocale, getTranslations } from 'next-intl/server';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { apiGet, READ_TIMEOUT_MS } from '../storefront/api.ts';
import { storefrontApiConfig } from '../storefront/config.ts';
import { findInTree, treeOf } from '../storefront/category-tree.ts';
import { loadLandingId } from '../storefront/landing-source.ts';
import { keepStoreAnswer } from '../storefront/page-read-cache.ts';
import { publicStoreOf } from '../storefront/real-sellers.ts';
import { NO_POPUPS, popupAnswerOf, type PopupAnswer } from './popup-answer.ts';
import { wordOfferIn } from './popup-offer-words.ts';
import { popupPageOf } from './popup-page.ts';

// The server side of the popup read (`GET /api/popup?path=&device=`): the browser sends its path
// and device; this turns the path into the page the API knows (the slug of a category, a store or
// a landing page becomes its id), asks `storefront/popup` and hands back its ranked popups (up to
// three), each checked; the browser shows the first one its own memory allows. The popups are in
// the language of the page (the signed-in buyer's, English for everyone else), never one the browser
// names. Every failure is "no popup": a page never waits for, or breaks on, a promotion.
//
// A popup may be aimed at delivery areas. The buyer's place is the postcode they chose in "Deliver
// to" (a cookie of this site), never one guessed from their address. It is personal data, so it is
// used only when the API says an area would change the answer (`byArea`): the postcode goes to the
// one read that knows areas (`shipping/delivery-area`), and only the area's code goes on to the
// popup read. Neither is kept, logged or handed to the browser. No place, a place outside every
// open area or a failed lookup leaves the popups that are for every area.

export type PopupDevice = 'desktop' | 'mobile';

export const isDevice = (value: string | null): value is PopupDevice =>
  value === 'desktop' || value === 'mobile';

/** The query of the API read, or null when this path has no popup. */
async function askOf(path: string, device: PopupDevice): Promise<string | null> {
  const page = popupPageOf(path);
  if (page === null) return null;
  if (page.kind === 'home') return `page=home&device=${device}`;
  if (page.kind === 'product') return `page=product&id=${page.id}&device=${device}`;
  const id = await ID_OF[page.kind](page.slug);
  return id === undefined ? null : `page=${page.kind}&id=${id}&device=${device}`;
}

/** The id behind the slug of a page buyers can open now; undefined for any other slug. */
const ID_OF = {
  category: async (slug: string): Promise<string | undefined> => {
    // Ids and slugs only: no language.
    const answer = await apiGet<unknown>('catalog/categories', { timeoutMs: READ_TIMEOUT_MS });
    const rows = answer.kind === 'ok' ? treeOf(answer.body) : null;
    return rows === null ? undefined : findInTree(rows, slug)?.node.id;
  },
  // The store and landing pages read the same answers, so these mostly come from the page-read
  // cache. A store that takes no orders now has no public answer, so its page has no popup.
  seller: async (slug: string): Promise<string | undefined> => {
    const answer = await apiGet<unknown>(`sellers/stores/${slug}`, {
      share: keepStoreAnswer,
      timeoutMs: READ_TIMEOUT_MS,
    });
    return answer.kind === 'ok' ? publicStoreOf(answer.body).sellerId : undefined;
  },
  landing: loadLandingId,
} as const;

const TIMEOUT = { timeoutMs: 1500 } as const;
/** A ServiceArea code (sellers' `AREA_CODE`). */
const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

const fieldOf = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;

/** The code of the open delivery area a postcode is in; null when there is none, or nobody can say. */
async function areaOf(postcode: string): Promise<string | null> {
  const answer = await apiGet<unknown>(
    `shipping/delivery-area?postcode=${encodeURIComponent(postcode)}`,
    TIMEOUT,
  );
  const area = answer.kind === 'ok' ? fieldOf(answer.body, 'area') : null;
  return typeof area === 'string' && AREA_CODE.test(area) ? area : null;
}

/** The language part of the API read; none for English and for a tag the API does not take. */
function languageParam(locale: string): string {
  const tag = languageTag(locale);
  return tag !== DEFAULT_LOCALE && /^[a-z]{2,3}$/u.test(tag) ? `&language=${tag}` : '';
}

/**
 * The ranked popups for a path, a device and the postcode the buyer chose (null: none), with the
 * Market's rules; no popup on a failure or sample data.
 */
export async function loadPopups(
  path: string,
  device: PopupDevice,
  postcode: string | null,
): Promise<PopupAnswer> {
  const config = storefrontApiConfig();
  if (config === null) return NO_POPUPS;
  try {
    const query = await askOf(path, device);
    if (query === null) return NO_POPUPS;
    const locale = await getLocale();
    const ask = `${query}${languageParam(locale)}`;
    const everywhere = await apiGet<unknown>(`storefront/popup?${ask}`, TIMEOUT);
    if (everywhere.kind !== 'ok') return NO_POPUPS;
    const area =
      postcode !== null && fieldOf(everywhere.body, 'byArea') === true
        ? await areaOf(postcode)
        : null;
    const here =
      area === null
        ? everywhere
        : await apiGet<unknown>(`storefront/popup?${ask}&area=${area}`, TIMEOUT);
    const answer = here.kind === 'ok' ? here : everywhere;
    return popupAnswerOf(
      answer.body,
      config.imageOrigin ?? null,
      wordOfferIn(locale, await getTranslations('popup')),
    );
  } catch {
    return NO_POPUPS;
  }
}
