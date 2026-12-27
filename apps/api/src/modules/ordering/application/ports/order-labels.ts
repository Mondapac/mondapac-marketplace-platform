import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderCustomerView, SellerOrderCustomerView } from '../../domain/order-views';

// Display-only lookups for the panel order pages (frontend batch 3 gaps). Every lookup is
// advisory: a failure or an absent key never fails the read; the field shows null.

/** One (Offer, Variant) of an order line. */
export interface OrderUnitKey {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
}

/** The published product name and Variant label of an order line (seller text; escape it). */
export interface OrderUnitLabel {
  readonly productName: string;
  readonly variantLabel: string | null;
  /** The product's primary category (published), for the line's picture only; null if none. */
  readonly categoryId: Id<'Category'> | null;
  /** The product and its first clean published photo, for the line's thumbnail only. */
  readonly productId: Id<'Product'>;
  readonly primaryImageId: Id<'ProductImage'> | null;
}

/** Who placed an order, for an admin entitled to see it. PERSONAL DATA: never logged. */
export type OrderCustomer = OrderCustomerView;

/** The map key of one (Offer, Variant) in the answer of {@link OrderLabels.unitLabelsOf}. */
export function orderUnitKey(key: OrderUnitKey): string {
  return `${key.offerId}:${key.variantId}`;
}

/**
 * The names an order page shows, read through the owning modules' facades with the caller's
 * `CallContext` unchanged. Each method throws when the owner refuses or fails; an unknown key and
 * another Market's key are absent.
 */
export interface OrderLabels {
  /** catalog's `sellUnitLabels`: published content only. */
  unitLabelsOf(
    context: CallContext,
    keys: readonly OrderUnitKey[],
  ): Promise<ReadonlyMap<string, OrderUnitLabel>>;
  /** sellers' `sellerSummaries`: the public store name of the approved revision only. */
  storeNamesOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>>;
  /**
   * identity's `customerAccountSummaries` (`identity.customer-account.view`). An admin without
   * the key gets an empty map, not an error: the page shows no customer.
   */
  customersOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, OrderCustomer>>;
  /**
   * Whether the caller may see customers (`identity.customer-account.view`), also when this account was
   * erased: the same lookup, whose refusal differs from an answer without the account.
   */
  maySeeCustomer(context: CallContext, accountId: Id<'Account'>): Promise<boolean>;
  /**
   * identity's `searchCustomerAccounts` (`identity.customer-account.view`): the customer accounts
   * whose name contains `term`. An admin without the key gets no accounts and `capped: false`
   * (the search then reaches store names only), not an error. PERSONAL DATA: the term is never
   * logged.
   */
  customerAccountsMatching(
    context: CallContext,
    term: string,
  ): Promise<{
    readonly accountIds: readonly Id<'Account'>[];
    readonly capped: boolean;
    /** False when the caller may not search customer names, so only stores could match. */
    readonly searched: boolean;
  }>;
  /** sellers' `searchStoreNames`: the sellers whose approved public store name contains `term`. */
  sellersMatching(
    context: CallContext,
    term: string,
  ): Promise<{ readonly sellerIds: readonly Id<'Seller'>[]; readonly capped: boolean }>;
  /**
   * identity's `customerShortNames` (`identity.customer-short-name.view`), for a seller's own
   * order notices. A seller member without the key gets an empty map, not an error.
   */
  customerShortNamesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, string>>;
  /**
   * customers' `sellerOrderCustomers`: the calling shop's code and first name of each customer
   * account, never more. An account the shop has no customer row for yet is absent.
   */
  sellerCustomersOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, SellerOrderCustomerView>>;
  /**
   * identity's `changeActors`: the names of the admins who wrote notes, as the asking admin may
   * see them (identity decides who is named). An account without a name is absent.
   */
  staffNamesOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, string>>;
}

export const ORDER_LABELS = Symbol('ORDER_LABELS');
