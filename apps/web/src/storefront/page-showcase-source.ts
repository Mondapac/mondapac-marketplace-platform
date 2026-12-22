import { isObject } from './home-source.ts';
import { MAX_SHOWCASES_PER_PAGE, showcaseIdsOf } from './showcase-source.ts';
import type { ShowcaseView } from './types.ts';

// The showcases of a page that is not the home page (showcases phase 4): category, product, offers,
// search without results, cart, seller store and the landing pages. The layout of such a page is
// `GET storefront/pages/<key>`; its slots hold `showcase` modules the same way the home page's do.
// This file only picks the showcase ids of the named slots, in page order, and puts the answer's
// showcases back in that order. The reads live in ./page-showcases.ts.

/**
 * The showcase modules of the named slots of a published page, in page order. A slot the page does
 * not have, or a module that is not a showcase, adds nothing.
 */
export function showcaseModulesOf(
  body: unknown,
  slotKeys: readonly string[],
): { readonly module: string; readonly config: Readonly<Record<string, unknown>> }[] {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return [];
  if (!Array.isArray(body.page.slots)) return [];
  const placed: { module: string; config: Readonly<Record<string, unknown>> }[] = [];
  for (const slotKey of slotKeys) {
    for (const slot of body.page.slots as unknown[]) {
      if (!isObject(slot) || slot.key !== slotKey || !Array.isArray(slot.modules)) continue;
      for (const entry of slot.modules as unknown[]) {
        if (!isObject(entry) || entry.module !== 'showcase') continue;
        placed.push({ module: 'showcase', config: isObject(entry.config) ? entry.config : {} });
      }
    }
  }
  return placed;
}

/** The showcase ids of the named slots, in page order, without repeats (at most 8). */
export const showcaseIdsInSlots = (body: unknown, slotKeys: readonly string[]): string[] =>
  showcaseIdsOf(showcaseModulesOf(body, slotKeys));

/**
 * The views of `ids` in the order the page lists them; a showcase the answer lacks (not live,
 * paused, ended, too few products) leaves no gap. `limit` caps how many a page draws (the cart
 * holds one).
 */
export function inPageOrder(
  ids: readonly string[],
  views: readonly ShowcaseView[],
  limit: number = MAX_SHOWCASES_PER_PAGE,
): ShowcaseView[] {
  const ordered: ShowcaseView[] = [];
  for (const id of ids) {
    const view = views.find((v) => v.id === id);
    if (view !== undefined) ordered.push(view);
  }
  return ordered.slice(0, limit);
}

/** Category-id of a slug in the live tree body (`GET catalog/categories`), or undefined. */
export function categoryIdOfSlug(treeBody: unknown, slug: string): string | undefined {
  if (!isObject(treeBody) || !Array.isArray(treeBody.categories)) return undefined;
  for (const row of treeBody.categories as unknown[]) {
    if (isObject(row) && row.slug === slug && typeof row.id === 'string') return row.id;
  }
  return undefined;
}
