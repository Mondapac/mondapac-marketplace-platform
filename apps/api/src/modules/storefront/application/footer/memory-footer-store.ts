import type { MarketContext } from '@mondapac/shared-kernel';
import type { FooterStore, FooterVersionRecord } from '../ports/footer.store';

/** An in-memory footer store for specs, kept per Market like the real table. */
export class MemoryFooterStore implements FooterStore {
  readonly versions = new Map<string, FooterVersionRecord[]>();

  latest(market: MarketContext): Promise<FooterVersionRecord | null> {
    return Promise.resolve((this.versions.get(market.marketId) ?? []).at(-1) ?? null);
  }

  published(market: MarketContext, limit: number): Promise<readonly FooterVersionRecord[]> {
    const list = (this.versions.get(market.marketId) ?? []).filter(
      (entry) => entry.kind === 'published',
    );
    return Promise.resolve(list.reverse().slice(0, limit));
  }

  find(market: MarketContext, version: number): Promise<FooterVersionRecord | null> {
    const list = this.versions.get(market.marketId) ?? [];
    return Promise.resolve(list.find((entry) => entry.version === version) ?? null);
  }

  append(market: MarketContext, record: FooterVersionRecord): Promise<boolean> {
    const list = this.versions.get(market.marketId) ?? [];
    if (list.some((entry) => entry.version === record.version)) return Promise.resolve(false);
    this.versions.set(market.marketId, [...list, record]);
    return Promise.resolve(true);
  }
}
