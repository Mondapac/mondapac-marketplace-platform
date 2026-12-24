import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BrandMergeFact, TrackedBrandPlace } from '../../domain/brand-references';

/** What holds a brand by id: a slider, a showcase, or a brand page's own mega menu. */
export type BrandReferenceOwner = 'slider' | 'showcase' | 'mega-menu';

export interface BrandReferencePlace extends TrackedBrandPlace {
  readonly owner: BrandReferenceOwner;
  /** The slider or showcase; for a mega menu the brand whose page was given the menu. */
  readonly ownerId: string;
}

/** A merge storefront was told about, and whether its Undo was too. */
export interface BrandMergeRecord extends BrandMergeFact {
  readonly undone: boolean;
}

/**
 * What storefront remembers of the Market's brand merges (`storefront.brand_reference_merges`,
 * `brand_reference_places`; brands upgrade PR 2.2). Every method runs inside the caller's unit,
 * which holds the mega menu settings' lock, so two merges of a Market are worked one after the
 * other.
 */
export interface BrandReferenceStore {
  findMerge(market: MarketContext, runId: string): Promise<BrandMergeRecord | null>;
  /** The merges that are not undone. */
  openMerges(market: MarketContext): Promise<readonly BrandMergeFact[]>;
  /** Notes a merge; one already undone when its Undo was delivered first. */
  addMerge(
    market: MarketContext,
    merge: BrandMergeFact,
    undoneAt: Temporal.Instant | null,
  ): Promise<void>;
  markUndone(market: MarketContext, runId: string, at: Temporal.Instant): Promise<void>;
  places(market: MarketContext): Promise<readonly BrandReferencePlace[]>;
  /** Makes the owner's places exactly `places`. */
  replacePlaces(
    market: MarketContext,
    owner: BrandReferenceOwner,
    ownerId: string,
    places: readonly TrackedBrandPlace[],
  ): Promise<void>;
}

export const BRAND_REFERENCE_STORE = Symbol('STOREFRONT_BRAND_REFERENCE_STORE');
