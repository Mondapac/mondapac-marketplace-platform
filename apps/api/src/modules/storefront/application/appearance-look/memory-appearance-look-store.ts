import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { AppearanceLookRecord, AppearanceLookStore } from '../ports/appearance-look.store';

/** An in-memory appearance store for specs, kept per Market like the real table. */
export class MemoryAppearanceLookStore implements AppearanceLookStore {
  readonly versions = new Map<string, AppearanceLookRecord[]>();

  latest(market: MarketContext): Promise<AppearanceLookRecord | null> {
    return Promise.resolve((this.versions.get(market.marketId) ?? []).at(-1) ?? null);
  }

  append(
    market: MarketContext,
    record: AppearanceLookRecord & { readonly changedBy: Id<'Account'> },
  ): Promise<boolean> {
    const list = this.versions.get(market.marketId) ?? [];
    if (list.some((entry) => entry.version === record.version)) return Promise.resolve(false);
    this.versions.set(market.marketId, [...list, record]);
    return Promise.resolve(true);
  }
}
