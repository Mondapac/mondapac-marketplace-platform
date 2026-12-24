import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Who a buyer is, for the admin who asks. PERSONAL DATA: never stored, logged or audited here. */
export interface BuyerName {
  /** Null when the customer gave none. */
  readonly displayName: string | null;
  readonly email: string;
}

export interface FoundMembers<T extends string> {
  readonly ids: readonly Id<T>[];
  /** More matched than are answered. */
  readonly capped: boolean;
}

/**
 * The buyers of the Market by identity's own rule (`identity.customer-account.view`): `'denied'` when
 * the admin does not hold it, `'unavailable'` when identity cannot say. Declared here because
 * memberships never imports identity; `MembershipsOrderEventsModule` binds it. Called outside a unit.
 */
export interface BuyerDirectory {
  /** The accounts among `ids` that exist. */
  names(
    context: CallContext,
    ids: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, BuyerName> | 'denied' | 'unavailable'>;
  /** By a part of the display name, 2 to 80 characters. The term is never logged. */
  search(
    context: CallContext,
    term: string,
  ): Promise<FoundMembers<'Account'> | 'denied' | 'unavailable'>;
}
export const BUYER_DIRECTORY = Symbol('BUYER_DIRECTORY');

/** The sellers whose public store name contains `term` (sellers facade). Called outside a unit. */
export interface StoreSearch {
  search(context: CallContext, term: string): Promise<FoundMembers<'Seller'> | 'unavailable'>;
}
export const STORE_SEARCH = Symbol('STORE_SEARCH');
