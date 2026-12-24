import type { MarketContext } from '@mondapac/shared-kernel';
import type { PopupSettingsRecord, PopupSettingsStore } from '../ports/popup-settings.store';

/** An in-memory popup settings store for specs, kept per Market like the real table. */
export class MemoryPopupSettingsStore implements PopupSettingsStore {
  readonly versions = new Map<string, PopupSettingsRecord[]>();

  latest(market: MarketContext): Promise<PopupSettingsRecord | null> {
    return Promise.resolve((this.versions.get(market.marketId) ?? []).at(-1) ?? null);
  }

  append(market: MarketContext, record: PopupSettingsRecord): Promise<boolean> {
    const list = this.versions.get(market.marketId) ?? [];
    if (list.some((entry) => entry.version === record.version)) return Promise.resolve(false);
    this.versions.set(market.marketId, [...list, record]);
    return Promise.resolve(true);
  }
}
