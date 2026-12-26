import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../../platform/authz';
import type { InstantWindow } from '../../domain/period';
import type { CouponFigures, ReferralFigures, RunningDiscounts } from '../../../promotions';

/** A refusal of a key passes through; anything else an owner answers is `access.unavailable`. */
export type MarketingSourceFailure = AccessDenied | { readonly code: 'access.unavailable' };

/**
 * What Analytics > Marketing reads of the owners at request time (marketing plan PR 0.8), under the
 * caller's own context: each owner checks its keys again.
 */
export interface MarketingSources {
  /** The discounts running now in promotions, those of `rankedKeys` first, at most `limit`. */
  running(
    context: CallContext,
    rankedKeys: readonly string[],
    limit: number,
  ): Promise<Result<RunningDiscounts, MarketingSourceFailure>>;
  /** What promotions tells of its generated codes and personal coupons in the window and now. */
  couponFigures(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<CouponFigures, MarketingSourceFailure>>;
  /** What promotions tells of the invites of friends in the window and now. */
  referralFigures(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<ReferralFigures, MarketingSourceFailure>>;
  /** Ordering's two totals of a group of new buyers. */
  repeatBuyers(
    context: CallContext,
    window: InstantWindow,
    withinDays: number,
  ): Promise<
    Result<{ readonly buyers: number; readonly boughtAgain: number }, MarketingSourceFailure>
  >;
}

export const MARKETING_SOURCES = Symbol('reporting.MarketingSources');
