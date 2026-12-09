import type { ApiRead } from './api.ts';
import { searchCardsOf } from './home-source.ts';
import type { PhotoUrl } from './photos.ts';
import type { ShelfCard, StoreProducts } from './types.ts';

/** The API's largest page: a walk reads the route in chunks of it. */
export const WALK_CHUNK = 48;
const WALK_MAX_READS = 30;

/**
 * One full page of a store's or a brand's products. The route pages Offers, so one page of it can
 * hold fewer cards than asked (a product two sellers offer shows once, a hit no longer visible is
 * dropped) while `hasMore` stays true. The list is read from its first Offer in chunks of
 * {@link WALK_CHUNK}, made of distinct products, and page N is cut from it. A failed or malformed
 * chunk is `failed`, never half a page.
 */
export async function productsPage(
  readChunk: (apiPage: number) => Promise<ApiRead<unknown>>,
  page: number,
  pageSize: number,
  slugs: Promise<ReadonlyMap<string, string>>,
  photo: Promise<PhotoUrl | null>,
): Promise<StoreProducts> {
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  const seen = new Set<string>();
  const cards: ShelfCard[] = [];
  let more = true;
  for (let n = 1; n <= WALK_MAX_READS && more && cards.length <= end; n += 1) {
    const answer = await readChunk(n);
    if (answer.kind !== 'ok') return { kind: 'failed', page };
    const body = answer.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body))
      return { kind: 'failed', page };
    const { items, hasMore } = body as { items?: unknown; hasMore?: unknown };
    if (!Array.isArray(items) || typeof hasMore !== 'boolean') return { kind: 'failed', page };
    for (const card of searchCardsOf(items, await slugs, await photo)) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      cards.push(card);
    }
    more = hasMore;
  }
  return { kind: 'ok', items: cards.slice(start, end), page, hasMore: cards.length > end };
}
