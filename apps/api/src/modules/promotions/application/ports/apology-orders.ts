import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { Known } from './customer-facts';

/** What an apology needs to know about an order: whose it is and whether it was paid. */
export interface ApologyOrderFacts {
  readonly customerAccountId: Id<'Account'>;
  readonly paid: boolean;
}

/**
 * The order behind an apology, read from ordering as the admin who gives it (so it needs their key
 * for orders). `value: null` is no order of this Market; not known is a failed or refused read, and
 * nothing is given then. Called before any unit opens.
 */
export interface ApologyOrders {
  read(context: CallContext, orderId: Id<'Order'>): Promise<Known<ApologyOrderFacts | null>>;
}

export const APOLOGY_ORDERS = Symbol('PROMOTIONS_APOLOGY_ORDERS');
