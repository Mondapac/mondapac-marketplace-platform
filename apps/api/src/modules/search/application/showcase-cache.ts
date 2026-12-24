import type { MarketContext } from '@mondapac/shared-kernel';
import {
  SHOWCASE_CACHE_ENTRIES,
  SHOWCASE_PAGE_CACHE_ENTRIES,
  SHOWCASE_RELATED_CACHE_ENTRIES,
} from '../domain/showcase-query';

/**
 * The server-side answer cache of the buyer showcases read (design v5, section 8; Hassan, design
 * review must 2): in this instance's memory only, never a browser or CDN cache (the route answers
 * `no-store`). The caller builds the key from the showcase's live version and state counter, so a
 * publish or pause is a new key at once, and gives each entry its own life (at most 30 seconds,
 * never past the nearest special or window end). The oldest entry goes first when a part is full.
 *
 * Two parts (Hassan, PR 2021 review): an answer that depends on the page's category ("this page"
 * source), or a category row in another language than the Market's (the
 * language comes from the request too), goes to its own small part ({@link SHOWCASE_PAGE_CACHE_ENTRIES}), because the category
 * comes from the request and any id is accepted; asking with made-up categories then evicts only
 * other page answers, never the shared answers of the other showcases
 * ({@link SHOWCASE_CACHE_ENTRIES}).
 */
export type ShowcaseCachePart = 'showcase' | 'page' | 'related';

type Entries = Map<string, { readonly value: unknown; readonly until: number }>;

export class ShowcaseCache {
  readonly #parts: Record<ShowcaseCachePart, { entries: Entries; capacity: number }>;

  constructor(
    capacity = SHOWCASE_CACHE_ENTRIES,
    pageCapacity = SHOWCASE_PAGE_CACHE_ENTRIES,
    relatedCapacity = SHOWCASE_RELATED_CACHE_ENTRIES,
  ) {
    this.#parts = {
      showcase: { entries: new Map(), capacity },
      page: { entries: new Map(), capacity: pageCapacity },
      related: { entries: new Map(), capacity: relatedCapacity },
    };
  }

  get<T>(market: MarketContext, part: ShowcaseCachePart, key: string, now: number): T | undefined {
    const { entries } = this.#parts[part];
    const full = `${market.marketId}\u0000${market.tenantId}\u0000${key}`;
    const entry = entries.get(full);
    if (entry === undefined) return undefined;
    if (entry.until <= now) {
      entries.delete(full);
      return undefined;
    }
    return entry.value as T;
  }

  set(
    market: MarketContext,
    part: ShowcaseCachePart,
    key: string,
    value: unknown,
    until: number,
    now: number,
  ): void {
    if (until <= now) return;
    const { entries, capacity } = this.#parts[part];
    const full = `${market.marketId}\u0000${market.tenantId}\u0000${key}`;
    entries.delete(full);
    entries.set(full, { value, until });
    while (entries.size > capacity) {
      const oldest = entries.keys().next().value as string;
      entries.delete(oldest);
    }
  }

  size(part?: ShowcaseCachePart): number {
    if (part !== undefined) return this.#parts[part].entries.size;
    return (
      this.#parts.showcase.entries.size +
      this.#parts.page.entries.size +
      this.#parts.related.entries.size
    );
  }
}

export const SHOWCASE_CACHE = Symbol('SHOWCASE_CACHE');
