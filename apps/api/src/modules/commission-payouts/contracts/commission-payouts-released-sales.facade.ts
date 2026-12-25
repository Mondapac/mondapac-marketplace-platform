import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

export type ReleasedSalesFailure = AccessDenied | { readonly code: 'validation.failed' };

export interface ReleasedSalesQuery {
  readonly sellerId: Id<'Seller'>;
  /** Seller orders delivered in `[deliveredFrom, deliveredBefore)`. */
  readonly deliveredFrom: Temporal.Instant;
  readonly deliveredBefore: Temporal.Instant;
  readonly currency: string;
}

export interface ReleasedSales {
  /**
   * The goods sold in the released seller orders, less what refunds took back, in minor units. A
   * seller order is released when its refund window is over and no payout hold covers it.
   */
  readonly soldMinor: bigint;
  /** Some seller orders of the window are not released yet, so the amount can still grow. */
  readonly waiting: boolean;
}

/**
 * What a shop really sold in a time, from the seller ledger, for marketing's shop referral
 * (marketing plan PR 3.5). An amount only: no order, line, buyer or rate.
 */
export interface CommissionPayoutsReleasedSalesFacade {
  /** Rule `system`. A seller order lost to a chargeback never counts. Never inside a unit. */
  releasedSales(
    context: CallContext,
    query: ReleasedSalesQuery,
  ): Promise<Result<ReleasedSales, ReleasedSalesFailure>>;
}

/** Nest token of the {@link CommissionPayoutsReleasedSalesFacade}, exported by the module. */
export const COMMISSION_PAYOUTS_RELEASED_SALES_FACADE = Symbol(
  'COMMISSION_PAYOUTS_RELEASED_SALES_FACADE',
);
