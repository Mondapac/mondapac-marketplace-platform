import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CouponRecord, CouponSource } from '../../domain/coupon';
import type { PromotionRecord } from '../../domain/promotion';
import type { UsageRecord } from './promotion.repository';

/** One of the platform's own promotions that is used with a code, with its use. */
export interface CodePromotion {
  readonly record: Pick<
    PromotionRecord,
    | 'id'
    | 'name'
    | 'code'
    | 'type'
    | 'status'
    | 'testMode'
    | 'reward'
    | 'currency'
    | 'segmentKind'
    | 'segmentGroupId'
    | 'systemPurpose'
    | 'maxTotalUses'
    | 'budgetMinor'
    | 'startsAt'
    | 'endsAt'
    | 'createdAt'
  >;
  readonly usage: UsageRecord;
}

/** The generated codes of one promotion that anybody may use; personal coupons are not in it. */
export interface GeneratedCodes {
  readonly codes: number;
  readonly uses: number;
  /** What all of them may be used in all. */
  readonly maxUses: number;
  /** What one code may be used: the least and the most, as batches of one promotion may differ. */
  readonly minUsesPerCode: number;
  readonly maxUsesPerCode: number;
}

/**
 * The state of a coupon as the list shows it. Of a personal coupon that is open it is its
 * promotion's: a coupon of a paused promotion cannot be used now.
 */
export const COUPON_LIST_STATUSES = [
  'ACTIVE',
  'SCHEDULED',
  'PAUSED',
  'USED_UP',
  'EXPIRED',
  'CANCELLED',
] as const;
export type CouponListStatus = (typeof COUPON_LIST_STATUSES)[number];
/** What a promotion itself can be; only a personal coupon is ever cancelled. */
export type CodePromotionStatus = Exclude<CouponListStatus, 'CANCELLED'>;

/** Which personal coupons a search is about; null and empty are no restriction. */
export interface CouponGrantFilter {
  readonly promotionIds: readonly Id<'Promotion'>[] | null;
  readonly couponIds: readonly Id<'Coupon'>[] | null;
  readonly customerAccountId: Id<'Account'> | null;
  readonly sources: readonly CouponSource[];
  readonly testMode: boolean | null;
  readonly status: CouponListStatus | null;
  /** What each promotion with codes is at `now`: an open coupon is what its promotion is. */
  readonly promotionStatus: ReadonlyMap<Id<'Promotion'>, CodePromotionStatus>;
}

export interface CouponGrantWindow {
  /** By the time given (the ids are in time order) or by the uses taken; the id breaks ties. */
  readonly sort: 'CREATED' | 'USES';
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
}

/** The reads of the admin list of coupons. */
export interface CouponListReader {
  /** Every CART_CODE and BATCH_CODE promotion of the platform itself, whatever its state. */
  codePromotions(market: MarketContext): Promise<readonly CodePromotion[]>;
  /** The generated codes of these promotions; a promotion without any is not in the answer. */
  generatedCodes(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<Id<'Promotion'>, GeneratedCodes>>;
  grants(
    market: MarketContext,
    filter: CouponGrantFilter,
    window: CouponGrantWindow,
    now: Temporal.Instant,
  ): Promise<readonly CouponRecord[]>;
  countGrants(
    market: MarketContext,
    filter: CouponGrantFilter,
    now: Temporal.Instant,
  ): Promise<number>;
  /** What the platform paid for the uses of each of these coupons that hold now; 0 is left out. */
  costOf(
    market: MarketContext,
    codeHashes: readonly string[],
  ): Promise<ReadonlyMap<string, bigint>>;
}

export const COUPON_LIST_READER = Symbol('PROMOTIONS_COUPON_LIST_READER');
