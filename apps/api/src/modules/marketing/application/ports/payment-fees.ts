import type { CallContext } from '@mondapac/shared-kernel';
import type { OrderMargin } from '../../domain/referral-cost';

/** What the card payment of an order costs, as an admin set it for the cost checks (`promotions`). */
export interface PaymentFees {
  /** Null: the Market sets none. `unavailable` when it cannot be read or the admin may not see it. */
  now(
    context: CallContext,
  ): Promise<Pick<OrderMargin, 'paymentFeeBps' | 'paymentFeeFixedMinor'> | null | 'unavailable'>;
}

export const PAYMENT_FEES = Symbol('PAYMENT_FEES');
