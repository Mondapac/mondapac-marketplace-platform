import 'server-only';
import { SAMPLE_PRODUCTS } from './sample-catalog.ts';
import type { OffersPage } from './offers.ts';

/**
 * Sample specials, for the buyer site while API_BASE_URL is empty: the products with a was price,
 * pages `page` to `page + span - 1` of `pageSize` as one list.
 */
export function sampleOffers(page = 1, pageSize = 24, span = 1): OffersPage {
  const all = SAMPLE_PRODUCTS.filter((p) => p.wasPrice !== undefined);
  const start = (page - 1) * pageSize;
  const end = start + pageSize * span;
  return {
    kind: 'ok',
    items: all.slice(start, end),
    page,
    pageSize,
    hasMore: all.length > end,
    filter: {},
    facets: { categories: [], areas: [] },
    lines: [],
  };
}
