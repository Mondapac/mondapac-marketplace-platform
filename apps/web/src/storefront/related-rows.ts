import type { ProductDetail, ShowcaseView } from './types.ts';

/** The showcases of a page by slot key (see `page-showcases.ts`). */
export type SlotShowcases = Readonly<Record<string, readonly ShowcaseView[]>>;

/** The product page's slots in page order: `after-details` comes first and is drawn first. */
const SLOT_ORDER = ['after-details', 'below'] as const;

/** Rows a phone draws on the product page (related products design v2, section 4). */
export const PHONE_RELATED_ROWS = 3;

/**
 * True when no seller has the product in stock: every offer of every Variant is at a limit of 0
 * (the API gives an out-of-stock offer a `lowStock` of 0), and there is at least one. A product with one seller out of stock
 * and another in stock is not sold out: "Other sellers" does its own work.
 */
export function isSoldOutEverywhere(product: ProductDetail): boolean {
  const offers = product.variants?.flatMap((variant) => variant.offers) ?? product.offers;
  // A product with no offer to look at (unread or partial) is not "sold out": nothing is known.
  return offers.length > 0 && offers.every((offer) => offer.lowStock === 0);
}

/**
 * The related rows of the product page after the open product's own state is applied (design
 * sections 4 and 5.1.1):
 * - a product no seller has in stock hides every row with "hide when sold out" ("bought together"
 *   always has it on) and moves the first "similar" row of its own source up to `after-details`,
 *   titled "Similar products in stock";
 * - a phone draws at most three rows in all: the fourth row shows on desktop only (a row meant
 *   for phones only is dropped, as it would be the fourth).
 * Slots other than the two of the product page are left as they are.
 */
export function relatedRows(bySlot: SlotShowcases, soldOut: boolean): SlotShowcases {
  let after: ShowcaseView[] = [...(bySlot['after-details'] ?? [])];
  let below: ShowcaseView[] = [...(bySlot.below ?? [])];
  if (soldOut) {
    after = after.filter((view) => view.hideWhenSoldOut !== true);
    below = below.filter((view) => view.hideWhenSoldOut !== true);
    const isSimilar = (view: ShowcaseView) =>
      view.sourceKind === 'similar' && view.fromFallback !== true;
    const own = after.find(isSimilar) ?? below.find(isSimilar);
    if (own !== undefined) {
      below = below.filter((view) => view !== own);
      // The slot holds one row: a row that was there goes to the top of `below`.
      below.unshift(...after.filter((view) => view !== own));
      after = [own.titleKey === 'similar' ? { ...own, titleKey: 'similar-in-stock' } : own];
    }
  }
  const out: Record<string, ShowcaseView[]> = {};
  let drawn = 0;
  const lists: Record<(typeof SLOT_ORDER)[number], ShowcaseView[]> = {
    'after-details': after,
    below,
  };
  for (const slot of SLOT_ORDER) {
    const kept: ShowcaseView[] = [];
    for (const view of lists[slot]) {
      // A desktop-only row never reaches a phone, so it does not count against the three.
      if (view.devices === 'desktop') {
        kept.push(view);
        continue;
      }
      drawn += 1;
      if (drawn <= PHONE_RELATED_ROWS) kept.push(view);
      // The fourth row and later: desktop only.
      else if (view.devices === 'all') kept.push({ ...view, devices: 'desktop' });
    }
    if (kept.length > 0) out[slot] = kept;
  }
  return out;
}
