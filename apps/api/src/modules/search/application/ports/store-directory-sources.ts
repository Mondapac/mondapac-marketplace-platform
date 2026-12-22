import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';
import type { DirectoryDeliveryMethod, DirectoryRating } from '../../domain/store-directory';

/** A public store as sellers' directory answers it: public fields only (sellers' AC 25). */
export interface DirectorySourceStore {
  readonly sellerId: Id<'Seller'>;
  readonly slug: string;
  readonly name: string;
  readonly serviceAreaCode: string;
  readonly serviceAreaName: string | null;
  readonly sellingSince: number;
  readonly firstApprovedAt: Temporal.Instant;
  readonly minimumOrder?: Money | null;
  readonly logo: { readonly id: string; readonly width: number; readonly height: number } | null;
  /** Main activity first. */
  readonly activityIds: readonly Id<'BusinessActivity'>[];
}

/** What the store directory (storefront sellers page) reads from other modules, each through its facade. */
export interface StoreDirectorySources {
  /** Every store that may sell now (sellers). `null`: sellers could not answer; the read fails. */
  stores(context: CallContext): Promise<readonly DirectorySourceStore[] | null>;

  /** The code and public name of each activity (catalog). `null`: no names, the stores show none. */
  activityNames(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<ReadonlyMap<
    Id<'BusinessActivity'>,
    { readonly code: string; readonly name: string }
  > | null>;

  /**
   * The active certification types each seller holds a valid certificate of now (certification's
   * one canonical measure). `null`: certification could not answer, no store shows a type.
   */
  certifications(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<
    Id<'Seller'>,
    readonly { readonly code: string; readonly name: string }[]
  > | null>;

  /** The delivery methods each seller offers (shipping). `null`: shipping could not answer. */
  delivery(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly DirectoryDeliveryMethod[]> | null>;

  /**
   * The public rating of each seller that has the Market's minimum of ratings (reviews); a seller
   * under it is absent. `'off'`: reviews are switched off in the Market (`reviews.disabled`).
   * `null`: reviews could not answer now (degraded: no store shows a rating, ratings stay on).
   */
  ratings(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, DirectoryRating> | 'off' | null>;
}

export const STORE_DIRECTORY_SOURCES = Symbol('STORE_DIRECTORY_SOURCES');
