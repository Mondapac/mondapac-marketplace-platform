import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ReferralHoldReason,
  ReferralRecord,
  ReferralRejectReason,
  ReferralStatus,
} from '../../domain/credit';

export interface ReferralListFilter {
  /**
   * What the referral is at `now`: one whose time ran out is EXPIRED, also while its row still says
   * PENDING. Null: any.
   */
  readonly status: ReferralStatus | null;
  /** One referral or order, or an account on either side when `accounts` allows it. */
  readonly search: { readonly id: string; readonly accounts: boolean } | null;
  readonly ids: readonly Id<'Referral'>[] | null;
  /** Held for any of these; empty: any. */
  readonly holdReasons: readonly ReferralHoldReason[];
  readonly rejectReasons: readonly ReferralRejectReason[];
  /** An account on either side. */
  readonly customerAccountId: Id<'Account'> | null;
}

export interface ReferralListWindow {
  /** By the day joined (the ids are in time order) or the day held, with never held ones last. */
  readonly sort: 'CREATED' | 'HELD';
  readonly descending: boolean;
  readonly offset: number;
  readonly limit: number;
}

/** The reads of the admin list of referrals. */
export interface ReferralListReader {
  list(
    market: MarketContext,
    filter: ReferralListFilter,
    window: ReferralListWindow,
    now: Temporal.Instant,
  ): Promise<readonly ReferralRecord[]>;
  count(market: MarketContext, filter: ReferralListFilter, now: Temporal.Instant): Promise<number>;
}

export const REFERRAL_LIST_READER = Symbol('PROMOTIONS_REFERRAL_LIST_READER');
