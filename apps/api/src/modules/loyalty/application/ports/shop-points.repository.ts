import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ShopPoints, ShopPointsCharge, ShopPointsTerms } from '../../domain/shop-points';

/** What shops pay for 100 points, as an admin set it; the highest version is the price now. */
export interface ShopPointsPrice {
  readonly version: number;
  readonly pricePer100: bigint;
  readonly currency: string;
  readonly setAt: Temporal.Instant;
  readonly setBy: Id<'Account'>;
}

/** One charge that is not in the shop's money ledger yet, with whose it is. */
export interface OpenCharge {
  readonly charge: ShopPointsCharge;
  readonly points: ShopPoints;
}

/**
 * The extra points shops give and pay for (marketing PR 6.8), inside the caller's unit and scoped to
 * its Market. Terms, prices and charges are only added; the rows of a buyer's points are written under
 * the lock of the buyer's account, like the parts of the order they come with.
 */
export interface ShopPointsRepository {
  price(market: MarketContext): Promise<ShopPointsPrice | null>;
  /** False when another admin took this number. */
  addPrice(market: MarketContext, price: ShopPointsPrice): Promise<boolean>;
  /** What the shop gives now; null: it never gave any. */
  terms(market: MarketContext, sellerId: Id<'Seller'>): Promise<ShopPointsTerms | null>;
  /** What each of these shops gave at a moment; one that gave none is absent. */
  termsAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    at: Temporal.Instant,
  ): Promise<readonly ShopPointsTerms[]>;
  /** False when another member of the shop took this number. */
  addTerms(market: MarketContext, terms: ShopPointsTerms): Promise<boolean>;
  add(market: MarketContext, all: readonly ShopPoints[]): Promise<void>;
  find(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<ShopPoints | null>;
  /** Writes what a settlement moves: `reversed`, `state` and `settledAt`. */
  save(market: MarketContext, points: ShopPoints): Promise<void>;
  /** Ends the waiting ones of an account that closes. */
  endWaiting(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant): Promise<void>;
  addCharge(market: MarketContext, charge: ShopPointsCharge): Promise<void>;
  /** The charges not posted yet, of one part or of all, by id (the oldest first) from after `after`. */
  openCharges(
    market: MarketContext,
    of: Id<'SellerOrder'> | null,
    after: Id<'LoyaltyShopCharge'> | null,
    limit: number,
  ): Promise<readonly OpenCharge[]>;
  /** The charge is in the shop's money ledger. */
  markPosted(
    market: MarketContext,
    id: Id<'LoyaltyShopCharge'>,
    now: Temporal.Instant,
  ): Promise<void>;
}

export const SHOP_POINTS_REPOSITORY = Symbol('SHOP_POINTS_REPOSITORY');
