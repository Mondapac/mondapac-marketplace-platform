import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../../platform/authz';
import type {
  CodeKind,
  CreditTotals,
  DiscountTotals,
  RewardTotals,
} from '../../domain/discount-cost';
import type { InstantWindow } from '../../domain/period';

/**
 * What the discount cost reads of promotions, commission-payouts and wallet (dashboards v2, phase 2): the totals of the orders
 * whose payment was confirmed in a window, in one currency, under the caller's own context (the
 * owner checks its key again). Totals only; no order or promotion comes back.
 */
export interface DiscountSources {
  totalsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<DiscountTotals, AccessDenied | { readonly code: 'access.unavailable' }>>;
  /** Which of these promotions are used with a code or a coupon; the others are absent. */
  codeKinds(
    context: CallContext,
    keys: readonly string[],
  ): Promise<
    Result<ReadonlyMap<string, CodeKind>, AccessDenied | { readonly code: 'access.unavailable' }>
  >;
  /** The commission not taken from shops that brought a shop or were brought (PR 3.6). */
  rewardsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<RewardTotals, AccessDenied | { readonly code: 'access.unavailable' }>>;
  /** The store credits given for points in the window (PR 6.3). */
  pointsCreditsOf(
    context: CallContext,
    currency: string,
    window: InstantWindow,
  ): Promise<Result<CreditTotals, AccessDenied | { readonly code: 'access.unavailable' }>>;
}

export const DISCOUNT_SOURCES = Symbol('reporting.DiscountSources');
