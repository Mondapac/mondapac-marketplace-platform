import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

export type CreditMonthFailure = AccessDenied | { readonly code: 'validation.failed' };

/** What one kind of movement did on one day to the credit owed to buyers. */
export interface CreditMovement {
  /** `YYYY-MM-DD` in the zone that was asked for. */
  readonly day: string;
  readonly kind: string;
  readonly currency: string;
  readonly entries: number;
  /** Signed: above 0 when more is owed. */
  readonly amount: bigint;
}

/** Minor units owed to all buyers together, in one currency: free to spend and kept for an order. */
export interface CreditOwed {
  readonly currency: string;
  readonly amount: bigint;
}

export interface CreditMonth {
  readonly opening: readonly CreditOwed[];
  readonly movements: readonly CreditMovement[];
  /** By a read of its own: the opening and the movements must add up to it. */
  readonly closing: readonly CreditOwed[];
}

/**
 * What reporting's month end package reads of the store credit (accounting 3.2). Rule `system`: only its
 * worker asks. Totals only, no customer.
 */
export interface WalletMonthEndFacade {
  creditMonth(
    context: CallContext,
    window: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      /** The IANA zone the days are counted in. */
      readonly zone: string;
    },
  ): Promise<Result<CreditMonth, CreditMonthFailure>>;
}

export const WALLET_MONTH_END_FACADE = Symbol('WALLET_MONTH_END_FACADE');
