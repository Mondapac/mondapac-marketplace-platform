import type { CallContext } from '@mondapac/shared-kernel';

/** What the signed-in buyer did before, asked with the buyer's own context. */
export interface BuyerPast {
  /** Whether the buyer ever paid an order; also true when that cannot be read. */
  hasOrdered(context: CallContext): Promise<boolean>;
  /** Whether the buyer had an account before that was erased; also true when that cannot be told. */
  hasReturned(context: CallContext): Promise<boolean>;
}

export const BUYER_PAST = Symbol('BUYER_PAST');
