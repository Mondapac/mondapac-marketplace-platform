import type { MarketContext } from '@mondapac/shared-kernel';
import { SHOWCASE_CACHE_ENTRIES } from '../domain/showcase-query';

/**
 * The server-side answer cache of the buyer showcases read (design v5, section 8; Hassan, design
 * review must 2): in this instance's memory only, never a browser or CDN cache (the route answers
 * `no-store`). The caller builds the key from the showcase's live version and state counter, so a
 * publish or pause is a new key at once, and gives each entry its own life (at most 30 seconds,
 * never past the nearest special or window end). At most {@link SHOWCASE_CACHE_ENTRIES} entries;
 * the oldest goes first.
 */
export class ShowcaseCache {
  readonly #entries = new Map<string, { readonly value: unknown; readonly until: number }>();

  constructor(private readonly capacity = SHOWCASE_CACHE_ENTRIES) {}

  get<T>(market: MarketContext, key: string, now: number): T | undefined {
    const full = `${market.marketId}\u0000${market.tenantId}\u0000${key}`;
    const entry = this.#entries.get(full);
    if (entry === undefined) return undefined;
    if (entry.until <= now) {
      this.#entries.delete(full);
      return undefined;
    }
    return entry.value as T;
  }

  set(market: MarketContext, key: string, value: unknown, until: number, now: number): void {
    if (until <= now) return;
    const full = `${market.marketId}\u0000${market.tenantId}\u0000${key}`;
    this.#entries.delete(full);
    this.#entries.set(full, { value, until });
    while (this.#entries.size > this.capacity) {
      const oldest = this.#entries.keys().next().value as string;
      this.#entries.delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}

export const SHOWCASE_CACHE = Symbol('SHOWCASE_CACHE');
