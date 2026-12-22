import { slotsCap } from '@mondapac/ui/storefront-modules';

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

/**
 * Most showcases a page draws: the sum of its showcase slots' caps in the shared module registry,
 * so the site never holds a limit of its own that differs from what the editor allows.
 */
export const PAGE_SHOWCASE_LIMIT: Readonly<Record<ShowcasePage, number>> = Object.fromEntries(
  (Object.keys(SHOWCASE_SLOTS) as ShowcasePage[]).map((page) => [
    page,
    slotsCap(`system.${page}`, SHOWCASE_SLOTS[page]),
  ]),
) as Record<ShowcasePage, number>;
