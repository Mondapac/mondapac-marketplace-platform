import 'server-only';
import { getLocale } from 'next-intl/server';
import { cache } from 'react';
import { apiGet } from './api.ts';
import { categoriesOf } from './home-source.ts';
import { categoryIdOfSlug, inPageOrder, showcaseIdsInSlots } from './page-showcase-source.ts';
import { keepInfoAnswer } from './info-page-source.ts';
import { relatedRows } from './related-rows.ts';
import { storefrontApiConfig } from './config.ts';
import { brandImages, photoUrls } from './photo-source.ts';
import { showcasesOf, showcasesPath } from './showcase-source.ts';
import type { ShowcaseView } from './types.ts';

/** Where a page keeps its showcases, per system page (the template's slot keys). */
export const SHOWCASE_SLOTS = {
  offers: ['top'],
  category: ['top', 'bottom'],
  // `after-details` (before the reviews) is drawn in the page's own render; `below` streams in.
  product: ['after-details', 'below'],
  search: ['no-results'],
  seller: ['below-header'],
  cart: ['below-cart'],
} as const;

export type ShowcasePage = keyof typeof SHOWCASE_SLOTS;

/** A product id the API accepts; sample-data ids that are not UUIDs are never sent. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Most showcases a page draws: the cart holds one, the others the slot's own maximum. */
const LIMIT: Readonly<Record<ShowcasePage, number>> = {
  offers: 3,
  category: 5,
  product: 4,
  search: 2,
  seller: 2,
  cart: 1,
};

/** The showcases of a page by slot key; a slot with none is absent. */
export type PageShowcaseMap = Readonly<Record<string, readonly ShowcaseView[]>>;

/**
 * The showcases of a system page, ready to draw, by slot, in page order. Never throws and never
 * blocks the page: a failed or empty read gives no showcases (the page simply has none).
 * `categorySlug` is the page's category (category page, the product's own category): a showcase
 * whose source is "this page" reads it; without one the API omits that showcase.
 * `productId` is the product page's own product: the API leaves it out of every showcase;
 * `soldOut` says that no seller has it in stock (its related rows change, see `relatedRows`). One request
 * answers every slot, so the API's page de-duplication follows the order of the page (top first).
 */
async function readPageShowcases(
  page: ShowcasePage,
  categorySlug: string | undefined,
  language: string,
  productId: string | undefined,
  soldOut: boolean,
): Promise<PageShowcaseMap> {
  try {
    const layout = await apiGet<unknown>(`storefront/pages/${page}`, { share: keepInfoAnswer });
    if (layout.kind !== 'ok') return {};
    const slots = SHOWCASE_SLOTS[page];
    const seen = new Set<string>();
    const idsBySlot = slots.map((slot) => {
      const ids = showcaseIdsInSlots(layout.body, [slot]).filter((id) => !seen.has(id));
      for (const id of ids) seen.add(id);
      return ids;
    });
    const ids = idsBySlot.flat().slice(0, 8);
    if (ids.length === 0) return {};
    const tree = await apiGet<unknown>('catalog/categories', { share: keepInfoAnswer });
    const treeBody = tree.kind === 'ok' ? tree.body : null;
    const category =
      categorySlug === undefined ? undefined : categoryIdOfSlug(treeBody, categorySlug);
    const path =
      showcasesPath(ids, language) +
      (category === undefined ? '' : `&category=${encodeURIComponent(category)}`) +
      (productId === undefined || !UUID.test(productId)
        ? ''
        : `&product=${encodeURIComponent(productId)}`);
    const [answer, photo, brands] = await Promise.all([
      apiGet<unknown>(path),
      photoUrls(),
      brandImages(),
    ]);
    if (answer.kind !== 'ok') return {};
    const views = showcasesOf(answer.body, categoriesOf(treeBody), photo, Date.now(), {
      brandImages: brands,
      media: storefrontApiConfig()?.imageOrigin ?? null,
    });
    let room = LIMIT[page];
    const bySlot: Record<string, ShowcaseView[]> = {};
    slots.forEach((slot, i) => {
      const own = inPageOrder(idsBySlot[i] ?? [], views, room);
      room -= own.length;
      if (own.length > 0) bySlot[slot] = own;
    });
    // The product page's own state decides what its related rows are (design 5.1.1).
    return page === 'product' ? relatedRows(bySlot, soldOut) : bySlot;
  } catch {
    return {};
  }
}

const readOnce = cache(readPageShowcases);

/**
 * The showcases of a system page by slot (see {@link readPageShowcases}). One request reads them
 * once even when a page asks for several slots, so a page with a top and a bottom slot makes one
 * set of reads.
 */
export const loadPageShowcases = async (
  page: ShowcasePage,
  options: {
    readonly categorySlug?: string;
    readonly productId?: string;
    readonly soldOut?: boolean;
  } = {},
): Promise<PageShowcaseMap> =>
  readOnce(
    page,
    options.categorySlug,
    await getLocale(),
    options.productId,
    options.soldOut === true,
  );
