import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import { BOUGHT_TOGETHER_MIN_BUYERS } from '../domain/offer-pairs';
import {
  MAX_SALES_RANKS_PER_PERIOD,
  SALES_RANK_MIN_BUYERS,
  SALES_RANK_PERIODS,
  type SalesRankPeriod,
} from '../domain/offer-sales-ranks';
import type { SellerPopularityTier } from '../domain/seller-popularity';

export { BOUGHT_TOGETHER_MIN_BUYERS };
export { MAX_SALES_RANKS_PER_PERIOD, SALES_RANK_MIN_BUYERS, SALES_RANK_PERIODS };
export type { SalesRankPeriod, SellerPopularityTier };

/** The window the best sellers are counted over, ending now (storefront reads package). */
export const BESTSELLER_WINDOW_DAYS = 30;
/** The window "bought together" pairs are counted over, ending now (personalization 1d-2). */
export const BOUGHT_TOGETHER_WINDOW_DAYS = 90;
/** The most Offers one `boughtTogether` call answers; a larger `limit` is refused. */
export const MAX_BOUGHT_TOGETHER = 24;
/** The most products one `productsBoughtTogether` call answers; a larger `limit` is refused. */
export const MAX_PRODUCTS_BOUGHT_TOGETHER = 24;
/** The most Offers one ranking call answers; a larger `limit` is refused. */
export const MAX_RANKED_OFFERS = 200;
/** The most Offers one {@link OrderingRankingFacade.salesRankedOffers} page answers. */
export const MAX_SALES_RANKED_PAGE = 1000;

/** The most sellers one {@link OrderingRankingFacade.sellerPopularity} call asks about. */
export const MAX_POPULARITY_SELLERS = 1000;

/** One page of a period's sales ranking (showcases phase 1). */
export interface SalesRankedOffers {
  /** Offer ids in rank order, best first. */
  readonly offerIds: readonly Id<'Offer'>[];
  /** Pass as `afterRank` for the next page; null when there is no more. */
  readonly nextAfterRank: number | null;
}

export type RankingFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

/**
 * What a storefront shelf may know of sales (storefront reads package). Ids in rank order, and a
 * store's coarse popularity tier, only: no count, amount, customer or seller figure leaves ordering. Advisory: the caller re-checks
 * that each Offer is still sellable before showing it. Not exposed over HTTP.
 */
export interface OrderingRankingFacade {
  /**
   * The Offers of the context's Market with the most paid order lines in the last
   * {@link BESTSELLER_WINDOW_DAYS} days (an order counts once it is confirmed, by its
   * confirmation time), most first, ties by Offer id; at most `limit` (1 to
   * {@link MAX_RANKED_OFFERS}). Rule `anonymous`.
   */
  bestSellingOffers(
    context: CallContext,
    request: { readonly limit: number },
  ): Promise<Result<readonly Id<'Offer'>[], RankingFailure>>;

  /**
   * The Offers most often on the same paid order as `offerId` in the context's Market, most
   * distinct buyers first, ties by Offer id; at most `limit` (1 to {@link MAX_BOUGHT_TOGETHER}).
   * Only pairs that at least {@link BOUGHT_TOGETHER_MIN_BUYERS} distinct buyer accounts bought
   * together (in one order each) over the last
   * {@link BOUGHT_TOGETHER_WINDOW_DAYS} days exist, as of the last nightly rebuild. Offer ids
   * only: no count leaves ordering. Rule `anonymous`.
   */
  boughtTogether(
    context: CallContext,
    request: { readonly offerId: Id<'Offer'>; readonly limit: number },
  ): Promise<Result<readonly Id<'Offer'>[], RankingFailure>>;

  /**
   * The products most often on the same paid order as `productId` in the context's Market (related
   * products phase 1, the showcase source `bought-together`), most distinct buyers first, ties by
   * product id; at most `limit` (1 to {@link MAX_PRODUCTS_BOUGHT_TOGETHER}). Counted per product
   * (all its Offers together) over the last {@link BOUGHT_TOGETHER_WINDOW_DAYS} days, as of the
   * last nightly rebuild: only pairs that at least {@link BOUGHT_TOGETHER_MIN_BUYERS} distinct buyer
   * accounts bought together (in one order each) exist; purchases by a seller's own team (of that
   * seller's lines) and by platform staff, and lines of cancelled seller orders, are not counted.
   * `productId` itself is never in the answer. An unknown product, or one without pairs, answers
   * an empty list; a malformed id or `limit` is `validation.failed`. Product ids only: no count
   * leaves ordering. Advisory: the caller picks and re-checks a sellable Offer of each product.
   * Rule `anonymous`.
   */
  productsBoughtTogether(
    context: CallContext,
    request: { readonly productId: Id<'Product'>; readonly limit: number },
  ): Promise<Result<readonly Id<'Product'>[], RankingFailure>>;

  /**
   * The sales ranking of one period (`24h`, `7d` or `30d`, ending at the last rebuild) of the
   * context's Market, for showcases' ranked lists (showcases phase 1): Offer ids in rank order,
   * from rank `afterRank + 1` (0: the top; a whole number up to {@link MAX_SALES_RANKS_PER_PERIOD}),
   * at most `limit` (1 to {@link MAX_SALES_RANKED_PAGE}). Rebuilt every 15 minutes from paid
   * orders; an Offer is ranked by its distinct buyer accounts (at least
   * {@link SALES_RANK_MIN_BUYERS}; purchases by the seller's own team and by platform staff are not
   * counted), ties by paid order lines, then Offer id. Only Offers that really sold are ranked: a
   * short list is never filled. Ids only: no count leaves ordering. Advisory: the caller re-checks
   * that each Offer is still sellable. Rule `anonymous`.
   */
  salesRankedOffers(
    context: CallContext,
    request: {
      readonly period: SalesRankPeriod;
      readonly afterRank: number;
      readonly limit: number;
    },
  ): Promise<Result<SalesRankedOffers, RankingFailure>>;

  /**
   * How popular each asked store is with buyers, for the order of the buyer site's store list
   * (storefront sellers page, phase 3): a tier from 1 (some sales) to 4 (the most) by the paid
   * orders of the last 30 days, at most a few per buyer account, as of the last 15-minute rebuild; a
   * store with too few distinct buyers is absent. Purchases by the seller's own team and by platform
   * staff are not counted. Never a count: only order stores by it, and never show or answer the
   * tier. At most {@link MAX_POPULARITY_SELLERS} sellers. Rule `anonymous`.
   */
  sellerPopularity(
    context: CallContext,
    request: { readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerPopularityTier>, RankingFailure>>;
}

/** Nest token of the {@link OrderingRankingFacade}, provided and exported by `OrderingModule`. */
export const ORDERING_RANKING_FACADE = Symbol('ORDERING_RANKING_FACADE');
