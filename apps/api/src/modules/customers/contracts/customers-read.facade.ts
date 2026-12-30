import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { FoodProfilePurpose } from '../domain/food-preferences';

export type CustomerLastOrderFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** No read model row for the customer yet: unknown, and the caller treats it as "no". */
  | { readonly code: 'customers.customer-unknown' };

export type CustomerGroupMembershipFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** No such manual group in the caller's Market: the caller treats it as "not a member". */
  | { readonly code: 'customers.group-not-found' };

export type ExclusiveSellerFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'customers.unavailable' };

/** The seller whose exclusive customer an account is, and since when (customers phase 4a). */
export interface ExclusiveSellerAnswer {
  readonly sellerId: Id<'Seller'>;
  readonly since: Temporal.Instant;
}

export type SellerOrderCustomersFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'access.unavailable' };

/**
 * A customer as one shop may know them on its own order pages: the customer's code for that shop
 * and their first name, nothing else (owner decision 2026-11-17).
 */
export interface SellerOrderCustomer {
  readonly code: string;
  /** The first word of the display name; null when the account has none. */
  readonly firstName: string | null;
}

/**
 * The signed-in buyer's own food preferences (diet and allergen plan, DA5): codes only. An
 * allergen code may be a group of the shared list (`tree-nuts`), which the reader expands with
 * `ALLERGEN_GROUPS`. `allergy`: "Contains" and "May contain" both clash; `preference`: only
 * "Contains".
 */
export type OwnFoodPreferences =
  | { readonly status: 'none' }
  /**
   * A profile is kept, but the buyer agreed to a text that does not name the purpose asked. Never
   * treat it as `none`: plan nothing and ask the buyer to agree again.
   */
  | { readonly status: 'consent-outdated' }
  | {
      readonly status: 'saved';
      readonly allergens: readonly {
        readonly code: string;
        readonly level: 'allergy' | 'preference';
      }[];
      readonly diets: readonly string[];
    };

export type OwnFoodPreferencesFailure =
  | AccessDenied
  | { readonly code: 'customers.unavailable' }
  | { readonly code: 'access.unavailable' };

export type DeliveryAddressSavedFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'access.unavailable' };

/** The answer of `isGroupMember` and `isOwnGroupMember`. */
export interface CustomerGroupMembership {
  readonly member: boolean;
  /** `rule`: the members follow from conditions on their orders, nobody chose them one by one. */
  readonly kind: 'manual' | 'rule';
}

/** What `customers` publishes to other modules about a customer's orders (ids and instants only). */
export interface CustomersReadFacade {
  /**
   * When the customer last had an order confirmed (placed and paid); `null` when they never did.
   * Rule `system`. A customer the read model does not know is `customers.customer-unknown`.
   */
  lastOrderAt(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly lastOrderAt: Temporal.Instant | null }, CustomerLastOrderFailure>>;

  /**
   * The signed-in customer's own last confirmed order, as {@link lastOrderAt}. Rule
   * `own-resources`; a customer session only (any other caller is refused).
   */
  ownLastOrderAt(
    context: CallContext,
  ): Promise<Result<{ readonly lastOrderAt: Temporal.Instant | null }, CustomerLastOrderFailure>>;

  /**
   * When the customer last had an order confirmed with each of these sellers (1 to 100); null for a
   * seller they never ordered from. Rule `system`. `customers.customer-unknown` when their orders
   * per seller are not known yet: the caller fails closed, and never reads it as "never".
   */
  lastOrdersWithSellers(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, Temporal.Instant | null>, CustomerLastOrderFailure>>;

  /**
   * The signed-in customer's own answer, as {@link lastOrdersWithSellers}. Rule `own-resources`; a
   * customer session only. For the server's own decisions at checkout, never shown to the buyer.
   */
  ownLastOrdersWithSellers(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, Temporal.Instant | null>, CustomerLastOrderFailure>>;

  /**
   * Whether the customer is in one of the Market's groups (an archived group has no
   * members for this answer). Rule `system`. An unknown group is `customers.group-not-found`;
   * a caller that gets any failure fails closed.
   */
  isGroupMember(
    context: CallContext,
    groupId: string,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerGroupMembership, CustomerGroupMembershipFailure>>;

  /**
   * Whether the signed-in customer is in one of the Market's groups, as
   * {@link isGroupMember} for their own account. Rule `own-resources`, a customer session only
   * (reviews: is the buyer a team account; promotions: a group discount at the buyer's checkout).
   * Any failure: the caller fails closed. The answer is for the server, never shown to the buyer.
   */
  isOwnGroupMember(
    context: CallContext,
    groupId: string,
  ): Promise<Result<CustomerGroupMembership, CustomerGroupMembershipFailure>>;

  /**
   * The seller whose exclusive customer the account is at `at`: the customer joined through the
   * seller's invite link at or before `at`, and the attribution is active (customers phase 4a).
   * Null otherwise. Rule `system`; ids and an instant only. A caller that gets a failure treats the
   * customer as nobody's exclusive customer (fail closed).
   */
  exclusiveSellerOf(
    context: CallContext,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<Result<ExclusiveSellerAnswer | null, ExclusiveSellerFailure>>;

  /**
   * The calling shop's code and first name of each customer account, for the shop's own order
   * pages. Rule `permissions [ordering.seller-order.view]`, a seller session only (not a Login as
   * Seller session); at most 100 accounts. An account the shop has no customer row for is absent.
   */
  sellerOrderCustomers(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<ReadonlyMap<Id<'Account'>, SellerOrderCustomer>, SellerOrderCustomersFailure>>;

  /**
   * Whether the customer's address book holds an address (marketing PR 6.5). Rule `system`. A yes or
   * no only, never an address.
   */
  hasDeliveryAddress(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, DeliveryAddressSavedFailure>>;

  /**
   * The signed-in buyer's own food preferences (DA5), for the one purpose named: the kept consent
   * must cover it. Rule `own-resources`, a customer session only. The profile is health-related data: use it only for
   * the buyer's own view (never "For you", promotions, analytics, a seller or a log; codes only).
   * Any failure: the caller fails closed (it cannot check, never "no clash").
   */
  ownFoodPreferences(
    context: CallContext,
    purpose: FoodProfilePurpose,
  ): Promise<Result<OwnFoodPreferences, OwnFoodPreferencesFailure>>;
}

/** Nest token of the {@link CustomersReadFacade}, provided and exported by `CustomersModule`. */
export const CUSTOMERS_READ_FACADE = Symbol('CUSTOMERS_READ_FACADE');
