import 'server-only';
import { getLocale, getTranslations } from 'next-intl/server';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { apiGet } from '../storefront/api.ts';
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
    const answer = await apiGet<unknown>('catalog/categories');
    const rows = answer.kind === 'ok' ? treeOf(answer.body) : null;
    return rows === null ? undefined : findInTree(rows, slug)?.node.id;
  },
  // The store and landing pages read the same answers, so these mostly come from the page-read
  // cache. A store that takes no orders now has no public answer, so its page has no popup.
  seller: async (slug: string): Promise<string | undefined> => {
    const answer = await apiGet<unknown>(`sellers/stores/${slug}`, { share: keepStoreAnswer });
    return answer.kind === 'ok' ? publicStoreOf(answer.body).sellerId : undefined;
  },
  landing: loadLandingId,
} as const;

/** The language part of the API read; none for English and for a tag the API does not take. */
function languageParam(locale: string): string {
  const tag = languageTag(locale);
  return tag !== DEFAULT_LOCALE && /^[a-z]{2,3}$/u.test(tag) ? `&language=${tag}` : '';
}

/** The ranked popups for a path and device and the Market's rules; none on a failure or sample data. */
export async function loadPopups(path: string, device: PopupDevice): Promise<PopupAnswer> {
  const config = storefrontApiConfig();
  if (config === null) return NO_POPUPS;
  try {
    const query = await askOf(path, device);
    if (query === null) return NO_POPUPS;
    const locale = await getLocale();
    const answer = await apiGet<unknown>(`storefront/popup?${query}${languageParam(locale)}`, {
      timeoutMs: 1500,
    });
    if (answer.kind !== 'ok') return NO_POPUPS;
    return popupAnswerOf(
      answer.body,
      config.imageOrigin ?? null,
      wordOfferIn(locale, await getTranslations('popup')),
    );
  } catch {
    return NO_POPUPS;
  }
}
