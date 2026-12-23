import type { MarketContext } from '@mondapac/shared-kernel';
import type { SiteMenu } from '../../domain/site-menu';
import type { SiteMenuStore, SiteMenuVersionRecord } from '../ports/site-menu.store';

/** An in-memory site menu store for specs, kept per Market and menu like the real table. */
export class MemorySiteMenuStore implements SiteMenuStore {
  readonly #versions = new Map<string, SiteMenuVersionRecord[]>();

  rows(market: MarketContext, menu: SiteMenu): readonly SiteMenuVersionRecord[] {
    return this.#versions.get(`${market.marketId}:${menu}`) ?? [];
  }

  latest(market: MarketContext, menu: SiteMenu) {
    return Promise.resolve(this.rows(market, menu).at(-1) ?? null);
  }

  published(market: MarketContext, menu: SiteMenu, limit: number) {
    const list = this.rows(market, menu).filter((entry) => entry.kind === 'published');
    return Promise.resolve(list.reverse().slice(0, limit));
  }

  find(market: MarketContext, menu: SiteMenu, version: number) {
    return Promise.resolve(
      this.rows(market, menu).find((entry) => entry.version === version) ?? null,
    );
  }

  append(market: MarketContext, menu: SiteMenu, record: SiteMenuVersionRecord) {
    const list = this.rows(market, menu);
    if (list.some((entry) => entry.version === record.version)) return Promise.resolve(false);
    this.#versions.set(`${market.marketId}:${menu}`, [...list, record]);
    return Promise.resolve(true);
  }
}
