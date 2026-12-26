import type { Id, MarketContext, Money } from '@mondapac/shared-kernel';
import type { StoreProfileRepository, StoreSettings } from '../ports/store-profile.repository';

/** A store profile held in memory by a test; `approved` stands for the file's approved pointer. */
export interface StoredProfile {
  version: number;
  approved: boolean;
  minimumOrder: Money | null;
  /** The allergens handled on site (decision P2); empty when none. */
  handledAllergens: readonly string[];
  /** The approved revision's public store name; null when the test sets none. */
  publicStoreName?: string | null;
}

/** An in-memory {@link StoreProfileRepository} keyed by `<market>|<seller>`. */
export class InMemoryStoreProfiles implements StoreProfileRepository {
  readonly stored = new Map<string, StoredProfile>();
  failReads = false;
  saves = 0;

  put(market: MarketContext, sellerId: Id<'Seller'>, profile: Partial<StoredProfile> = {}): void {
    this.stored.set(`${market.marketId}|${sellerId}`, {
      version: 1,
      approved: true,
      minimumOrder: null,
      handledAllergens: [],
      ...profile,
    });
  }

  at(market: MarketContext, sellerId: Id<'Seller'>): StoredProfile | undefined {
    return this.stored.get(`${market.marketId}|${sellerId}`);
  }

  approvedMinimumOrders(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Money | null>> {
    if (this.failReads) return Promise.reject(new Error('store profiles down'));
    const found = new Map<Id<'Seller'>, Money | null>();
    for (const sellerId of sellerIds) {
      const profile = this.at(market, sellerId);
      if (profile?.approved === true) found.set(sellerId, profile.minimumOrder);
    }
    return Promise.resolve(found);
  }

  approvedStoreNames(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    if (this.failReads) return Promise.reject(new Error('store profiles down'));
    const found = new Map<Id<'Seller'>, string>();
    for (const sellerId of sellerIds) {
      const profile = this.at(market, sellerId);
      if (profile?.approved === true && typeof profile.publicStoreName === 'string') {
        found.set(sellerId, profile.publicStoreName);
      }
    }
    return Promise.resolve(found);
  }

  searchApprovedStoreIds(
    market: MarketContext,
    term: string,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]> {
    if (this.failReads) return Promise.reject(new Error('store profiles down'));
    const needle = term.toLowerCase();
    const prefix = `${market.marketId}|`;
    const ids: Id<'Seller'>[] = [];
    for (const [key, profile] of this.stored) {
      if (
        key.startsWith(prefix) &&
        profile.approved &&
        typeof profile.publicStoreName === 'string' &&
        profile.publicStoreName.toLowerCase().includes(needle)
      ) {
        ids.push(key.slice(prefix.length) as Id<'Seller'>);
      }
    }
    return Promise.resolve(ids.sort().slice(0, limit));
  }

  listApprovedStoreNames(
    market: MarketContext,
    limit: number,
  ): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    if (this.failReads) return Promise.reject(new Error('store profiles down'));
    const prefix = `${market.marketId}|`;
    const names: [Id<'Seller'>, string][] = [];
    for (const [key, profile] of this.stored) {
      if (key.startsWith(prefix) && profile.approved && profile.publicStoreName) {
        names.push([key.slice(prefix.length) as Id<'Seller'>, profile.publicStoreName]);
      }
    }
    return Promise.resolve(new Map(names.sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, limit)));
  }

  approvedHandledAllergens(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly string[]>> {
    if (this.failReads) return Promise.reject(new Error('store profiles down'));
    const found = new Map<Id<'Seller'>, readonly string[]>();
    for (const sellerId of sellerIds) {
      const profile = this.at(market, sellerId);
      if (profile?.approved === true) found.set(sellerId, [...profile.handledAllergens]);
    }
    return Promise.resolve(found);
  }

  find(market: MarketContext, sellerId: Id<'Seller'>): Promise<StoreSettings | null> {
    const profile = this.at(market, sellerId);
    return Promise.resolve(profile === undefined ? null : { ...profile });
  }

  saveMinimumOrder(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: { expectedVersion: number; minimumOrder: Money | null },
  ): Promise<number | null> {
    const profile = this.at(market, sellerId);
    if (profile === undefined || profile.version !== change.expectedVersion) {
      return Promise.resolve(null);
    }
    this.saves += 1;
    profile.version += 1;
    profile.minimumOrder = change.minimumOrder;
    return Promise.resolve(profile.version);
  }

  saveHandledAllergens(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    change: { expectedVersion: number; handledAllergens: readonly string[] },
  ): Promise<number | null> {
    const profile = this.at(market, sellerId);
    if (profile === undefined || profile.version !== change.expectedVersion) {
      return Promise.resolve(null);
    }
    this.saves += 1;
    profile.version += 1;
    profile.handledAllergens = [...change.handledAllergens];
    return Promise.resolve(profile.version);
  }
}
