import type { MarketContext } from '@mondapac/shared-kernel';
import type { SearchSettingsRecord, SearchSettingsStore } from '../ports/search-settings.store';

/** An in-memory site search settings store for specs, kept per Market like the real table. */
export class MemorySearchSettingsStore implements SearchSettingsStore {
  readonly versions = new Map<string, SearchSettingsRecord[]>();

  latest(market: MarketContext): Promise<SearchSettingsRecord | null> {
    return Promise.resolve((this.versions.get(market.marketId) ?? []).at(-1) ?? null);
  }

  append(market: MarketContext, record: SearchSettingsRecord): Promise<boolean> {
    const list = this.versions.get(market.marketId) ?? [];
    if (list.some((entry) => entry.version === record.version)) return Promise.resolve(false);
    this.versions.set(market.marketId, [...list, record]);
    return Promise.resolve(true);
  }
}
