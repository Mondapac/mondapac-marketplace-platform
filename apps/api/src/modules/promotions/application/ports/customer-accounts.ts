import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Whether an id is a customer a coupon can be given to (identity's answer to an admin). */
export interface CustomerAccounts {
  /** `unknown` when it cannot be read: the caller gives nothing. */
  isActiveCustomer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'active' | 'not-found' | 'unknown'>;
  /** The same as {@link isStillThere}, for the admin who has just given the customer something. */
  isStillThereForAdmin(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'there' | 'erased' | 'unknown'>;
  /** Whether the account is still there (not erased; a closed one is); asked by the platform itself. */
  isStillThere(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'there' | 'erased' | 'unknown'>;
  /**
   * Whether the customer is the admin who asks (the same sign-in address). `unknown` when it cannot
   * be read: the caller gives nothing.
   */
  isOwnAccount(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'own' | 'other' | 'unknown'>;
  /**
   * Whether the signed-in customer is new here: not somebody whose earlier account was erased
   * (R22). False also when it cannot be told: no welcome or friend reward is given, and the
   * customer is not told why.
   */
  isNewPerson(context: CallContext): Promise<boolean>;
  /** {@link isNewPerson} of one customer, for the system actor (the automatic welcome email). */
  isNewAccount(context: CallContext, accountId: Id<'Account'>): Promise<boolean>;
}

export const CUSTOMER_ACCOUNTS = Symbol('PROMOTIONS_CUSTOMER_ACCOUNTS');
