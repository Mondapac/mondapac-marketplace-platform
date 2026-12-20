import { getLocale } from 'next-intl/server';
import { loadFoodNames, loadOffersFood } from '../../../src/product/food-facts-source.ts';

export const dynamic = 'force-dynamic';

/** A live Offer id (UUID) or a sample one (`whole-chicken`, `whole-chicken:logan-road`). */
const OFFER_ID = /^[0-9a-z][0-9a-z-]{0,39}(:[0-9a-z][0-9a-z-]{0,39})?$/iu;
const HEADERS = { 'cache-control': 'no-store' } as const;
const MAX_IDS = 50;

/**
 * The diet and allergen facts of the cart's Offers and the Market's words for them (diet and
 * allergen plan, DA4 cart warning). Public, no session: the buyer's own preferences never come
 * here, they are compared in the browser. `offerIds` is a comma list of 1 to 50 Offer ids. The
 * body is the API's own answer (`{ shown: false }` while the Market hides food data), checked
 * again in the browser; a failed read is 503 so the cart says it cannot check.
 */
export async function GET(request: Request) {
  const ids = (new URL(request.url).searchParams.get('offerIds') ?? '').split(',');
  if (ids.length < 1 || ids.length > MAX_IDS || !ids.every((id) => OFFER_ID.test(id))) {
    return Response.json({ code: 'validation.failed' }, { status: 400, headers: HEADERS });
  }
  const facts = await loadOffersFood([...new Set(ids)]);
  if (facts === null) {
    return Response.json({ code: 'catalog.unavailable' }, { status: 503, headers: HEADERS });
  }
  const hidden = typeof facts === 'object' && (facts as { shown?: unknown }).shown === false;
  const names = hidden ? null : await loadFoodNames(await getLocale());
  return Response.json({ facts, names }, { headers: HEADERS });
}
