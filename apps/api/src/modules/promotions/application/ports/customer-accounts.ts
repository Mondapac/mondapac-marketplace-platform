import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Whether an id is a customer a coupon can be given to (identity's answer to an admin). */
export interface CustomerAccounts {
  /** `unknown` when it cannot be read: the caller gives nothing. */
  isActiveCustomer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'active' | 'not-found' | 'unknown'>;
  /**
   * Whether the customer is the admin who asks (the same sign-in address). `unknown` when it cannot
   * be read: the caller gives nothing.
   */
  isOwnAccount(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'own' | 'other' | 'unknown'>;
}

export const CUSTOMER_ACCOUNTS = Symbol('PROMOTIONS_CUSTOMER_ACCOUNTS');
