import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BrandMergeFact, TrackedBrandPlace } from '../../domain/brand-references';
import type {
  BrandMergeRecord,
  BrandReferenceOwner,
  BrandReferencePlace,
  BrandReferenceStore,
} from '../ports/brand-reference.store';

/** An in-memory brand reference store for specs, kept per Market like the real tables. */
export class MemoryBrandReferenceStore implements BrandReferenceStore {
  readonly merges = new Map<string, BrandMergeRecord>();
  readonly kept = new Map<string, readonly BrandReferencePlace[]>();

  findMerge(market: MarketContext, runId: string) {
    return Promise.resolve(this.merges.get(`${market.marketId}|${runId}`) ?? null);
  }
  openMerges(market: MarketContext) {
    return Promise.resolve(
      [...this.merges].flatMap(([key, merge]) =>
        key.startsWith(`${market.marketId}|`) && !merge.undone ? [merge] : [],
      ),
    );
  }
  addMerge(market: MarketContext, merge: BrandMergeFact, undoneAt: Temporal.Instant | null) {
    this.merges.set(`${market.marketId}|${merge.runId}`, { ...merge, undone: undoneAt !== null });
    return Promise.resolve();
  }
  markUndone(market: MarketContext, runId: string) {
    const key = `${market.marketId}|${runId}`;
    const merge = this.merges.get(key);
    if (merge !== undefined) this.merges.set(key, { ...merge, undone: true });
    return Promise.resolve();
  }
  places(market: MarketContext) {
    return Promise.resolve(
      [...this.kept].flatMap(([key, places]) =>
        key.startsWith(`${market.marketId}|`) ? places : [],
      ),
    );
  }
  replacePlaces(
    market: MarketContext,
    owner: BrandReferenceOwner,
    ownerId: string,
    places: readonly TrackedBrandPlace[],
  ) {
    this.kept.set(
      `${market.marketId}|${owner}|${ownerId}`,
      places.map((place) => ({ ...place, owner, ownerId })),
    );
    return Promise.resolve();
  }
}
