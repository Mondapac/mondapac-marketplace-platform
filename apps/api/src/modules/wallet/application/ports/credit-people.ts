import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Who a customer is, for the admin who asks. PERSONAL DATA: never stored, logged or audited. */
export interface CreditCustomerName {
  /** Null when the customer gave none. */
  readonly displayName: string | null;
  readonly email: string;
}

/**
 * What the credit pages ask identity about people, by the calling admin's own rights: `'denied'`
 * when they may not see customers, `'unavailable'` when identity cannot say. Called outside a unit.
 */
export interface CreditPeople {
  /** The customer accounts among `ids` that exist. */
  customers(
    context: CallContext,
    ids: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, CreditCustomerName> | 'denied' | 'unavailable'>;
  /** The customers whose display name holds `term` (2 to 80 characters). It is never logged. */
  search(
    context: CallContext,
    term: string,
  ): Promise<
    | { readonly accountIds: readonly Id<'Account'>[]; readonly capped: boolean }
    | 'denied'
    | 'unavailable'
  >;
  /** The display names of admins; one that cannot be read is left out. */
  admins(context: CallContext, ids: readonly Id<'Account'>[]): Promise<ReadonlyMap<string, string>>;
}

/** Whether customers could be named; without it, a missing name says nothing about the customer. */
export type CustomerNamesState = 'shown' | 'hidden' | 'unavailable';

export const customerNamesState = (
  answer: Awaited<ReturnType<CreditPeople['customers']>>,
): CustomerNamesState =>
  answer === 'denied' ? 'hidden' : answer === 'unavailable' ? 'unavailable' : 'shown';

export const CREDIT_PEOPLE = Symbol('WALLET_CREDIT_PEOPLE');
