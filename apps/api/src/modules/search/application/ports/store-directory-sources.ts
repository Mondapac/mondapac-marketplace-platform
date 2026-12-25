import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';
import type {
  DirectoryDeliveryMethod,
  DirectoryOpenTime,
  DirectoryRating,
} from '../../domain/store-directory';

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

/** The public words of a store's own discount, as promotions gives them (it owns the rule). */
export interface StoreOfferWords {
  readonly kind: 'sale' | 'cart' | 'buy-get' | 'multi-buy' | 'bundle';
  /** For `multi-buy` the fixed price of a group; for the rest what is taken off. */
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: Money };
  /** The most it takes off one order. */
  readonly cap: Money | null;
  readonly minSpend: Money | null;
  readonly buyQty: number | null;
  readonly getQty: number | null;
  readonly groupQty: number | null;
  /** What one set of a bundle holds, each product with its quantity; empty for the other kinds. */
  readonly setItems: readonly { readonly productId: Id<'Product'>; readonly quantity: number }[];
  /**
   * The largest share of an item's price it can take off: of a fixed `reward`, and of a percent above
   * it, which a "buy X get Y" gives only over units of one item. Null for no such limit.
   */
  readonly maxShareBps: number | null;
  /** Whether only a number of units is sold at it (a flash sale). */
  readonly limitedUnits: boolean;
  readonly usesPerCustomer: number | null;
  readonly timesPerOrder: number | null;
  /** Whether it can be used together with other discounts. */
  readonly combinable: boolean;
  readonly endsAt: Temporal.Instant | null;
}

/** A discount of one store: for any product, any one of `productIds`, or all of them together. */
export interface DirectoryStoreOffer {
  readonly sellerId: Id<'Seller'>;
  readonly productIds: readonly Id<'Product'>[];
  readonly needsEveryProduct: boolean;
  /** What a page may say of it (marketing plan PR 2.6); null: only that the store has offers. */
  readonly terms: StoreOfferWords | null;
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

  /**
   * How popular each seller is with buyers, a coarse tier from 1 to 4 (ordering); a seller without
   * enough buyers is absent. `null`: ordering could not answer.
   */
  popularity(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, number> | null>;

  /**
   * The goods amount from which each store's delivery is free now, as the checkout's quote would give
   * it in the store's own ServiceArea (promotions); a store without free delivery is absent. `'off'`:
   * the Market gives no free delivery now. `null`: promotions could not answer.
   */
  freeDelivery(
    context: CallContext,
    stores: readonly { readonly sellerId: Id<'Seller'>; readonly serviceAreaCode: string }[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Money> | 'off' | null>;

  /** The Offers with a running special price (pricing). `null`: pricing could not answer. */
  offersOnSpecial(context: CallContext): Promise<ReadonlySet<Id<'Offer'>> | null>;

  /**
   * The stores with an automatic discount of their own any buyer gets now, with the products it is
   * for (promotions; none while promotions are off). `null`: promotions could not answer.
   */
  storeOffers(context: CallContext): Promise<readonly DirectoryStoreOffer[] | null>;

  /**
   * When each seller is open from now until late tomorrow on its own clock (sellers); a seller whose
   * hours are not known is absent. `'off'`: the Market does not use store hours. `null`: they could
   * not be read.
   */
  openTimes(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly DirectoryOpenTime[]> | 'off' | null>;
}

export const STORE_DIRECTORY_SOURCES = Symbol('STORE_DIRECTORY_SOURCES');
