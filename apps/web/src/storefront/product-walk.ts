import type { ApiRead } from './api.ts';
import { searchCardsOf } from './home-source.ts';
import type { PhotoUrl } from './photos.ts';
import type { ShelfCard, StoreProducts } from './types.ts';

/** The API's largest page (search `MAX_PAGE_SIZE`): a walk reads the route in chunks of it. */
export const WALK_CHUNK = 48;
/** Chunks read at once after the first (a short list needs only the first); the answers are used in order, so a surplus read is only wasted. */
const WALK_BATCH = 4;
/** The most chunks one listing page may read (48 Offers each). */
const WALK_MAX_READS = 32;

/** One chunk of the route as the walk needs it; null is a failed or malformed read. */
export interface WalkChunk {
  readonly cards: readonly ShelfCard[];
  readonly hasMore: boolean;
}

export interface WalkedPage {
  readonly items: ShelfCard[];
  readonly hasMore: boolean;
  /** The first chunk, for what only it carries (filters, GTIN match). */
  readonly first: WalkChunk;
}

/**
 * One full page of a listing. The route pages Offers, so one page of it can hold fewer cards than
 * asked (a product two sellers offer shows once, a hit no longer visible is dropped) while
 * `hasMore` stays true, and a product can come on two pages. The list is read from its first
 * Offer in chunks, made of distinct products, and page N is cut from it. `hasMore` is true when a
 * product follows the page, and also when the read budget ran out with the route still having
 * more (a link to a later page rather than a silent end). Undefined when a chunk failed.
 * `span` pages (default 1) are cut as one list: a listing that loaded more shows pages `page`
 * to `page + span - 1`.
 */
export async function walkPage(
  readChunk: (apiPage: number) => Promise<WalkChunk | undefined>,
  page: number,
  pageSize: number,
  span = 1,
): Promise<WalkedPage | undefined> {
  const start = (page - 1) * pageSize;
  const end = start + pageSize * span;
  const seen = new Set<string>();
  const cards: ShelfCard[] = [];
  let first: WalkChunk | undefined;
  let more = true;
  let next = 1;
  while (more && cards.length <= end && next <= WALK_MAX_READS) {
    const batch = Array.from(
      { length: Math.min(next === 1 ? 1 : WALK_BATCH, WALK_MAX_READS - next + 1) },
      // Settled here so a surplus read that fails is never an unhandled rejection; its failure
      // counts only if the page needs that chunk.
      (_, i) =>
        readChunk(next + i).then(
          (value) => ({ value }) as const,
          (error: unknown) => ({ error }) as const,
        ),
    );
    next += batch.length;
    for (const read of batch) {
      const settled = await read;
      if (!more || cards.length > end) continue;
      if ('error' in settled) throw settled.error;
      const chunk = settled.value;
      if (chunk === undefined) return undefined;
      first ??= chunk;
      for (const card of chunk.cards) {
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        cards.push(card);
      }
      more = chunk.hasMore;
    }
  }
  if (first === undefined) return undefined;
  return { items: cards.slice(start, end), hasMore: cards.length > end || more, first };
}

/** One full page of a store's or a brand's products; any failed chunk is `failed`. */
export async function productsPage(
  readChunk: (apiPage: number) => Promise<ApiRead<unknown>>,
  page: number,
  pageSize: number,
  slugs: Promise<ReadonlyMap<string, string>>,
  photo: Promise<PhotoUrl | null>,
  span = 1,
): Promise<StoreProducts> {
  const walked = await walkPage(
    async (n) => {
      const answer = await readChunk(n);
      if (answer.kind !== 'ok') return undefined;
      const body = answer.body;
      if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
      const { items, hasMore } = body as { items?: unknown; hasMore?: unknown };
      if (!Array.isArray(items) || typeof hasMore !== 'boolean') return undefined;
      return { cards: searchCardsOf(items, await slugs, await photo), hasMore };
    },
    page,
    pageSize,
    span,
  );
  if (walked === undefined) return { kind: 'failed', page };
  return { kind: 'ok', items: walked.items, page, hasMore: walked.hasMore };
}
