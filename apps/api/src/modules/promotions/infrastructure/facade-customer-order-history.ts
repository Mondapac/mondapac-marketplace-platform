import type { CallContext, Id } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { CustomersCheckoutFacade, CustomersReadFacade } from '../../customers';
import { checkoutCustomerOf } from '../application/caller';
import type {
  CustomerGroupMembership,
  CustomerOrderHistory,
  ExclusiveCustomers,
} from '../application/ports/customer-facts';

/**
 * {@link CustomerOrderHistory} on `customers`' public read facade (customers phase 1, package B1).
 * The caller's `CallContext` goes unchanged to the facade, which has a read for each caller that
 * asks: the system actor (the quote) asks `lastOrderAt`, a customer asking about their own account
 * (the referral check) asks `ownLastOrderAt`. Anyone else (an admin's preview) gets "unknown", so
 * the returning-customer discount is not previewed. A customer the read model does not know, and
 * any refusal, is "unknown": the discount is not offered and a referral is refused (fail closed).
 */
export class FacadeCustomerOrderHistory implements CustomerOrderHistory {
  constructor(private readonly customers: CustomersReadFacade) {}

  async lastOrderAt(
    ...[context, accountId]: Parameters<CustomerOrderHistory['lastOrderAt']>
  ): ReturnType<CustomerOrderHistory['lastOrderAt']> {
    const actor = context.actor;
    let read;
    if (actor.kind === 'system') {
      read = await this.customers.lastOrderAt(context, accountId);
    } else if (
      actor.kind === 'authenticated' &&
      actor.population === 'customer' &&
      actor.accountId === accountId
    ) {
      read = await this.customers.ownLastOrderAt(context);
    } else {
      return { known: false };
    }
    if (!read.ok) return { known: false };
    return { known: true, value: read.value.lastOrderAt };
  }

  /** The quote asks as the system actor, or at checkout as the buyer about their own orders. */
  async lastOrdersWith(
    ...[context, accountId, sellerIds]: Parameters<CustomerOrderHistory['lastOrdersWith']>
  ): ReturnType<CustomerOrderHistory['lastOrdersWith']> {
    let read;
    if (context.actor.kind === 'system') {
      read = await this.customers.lastOrdersWithSellers(context, accountId, sellerIds);
    } else if (asksAboutSelf(context, accountId)) {
      read = await this.customers.ownLastOrdersWithSellers(context, sellerIds);
    } else {
      return { known: false };
    }
    return read.ok ? { known: true, value: read.value } : { known: false };
  }
}

/**
 * Whether the caller is the customer the question is about. Checkout quotes and redeems under the
 * buyer's own context (package T2), so the buyer's facts are asked with `customers`' own-account
 * reads; a buyer can never ask about somebody else, nor can an acting-as session.
 */
const asksAboutSelf = (context: CallContext, accountId: Id<'Account'>): boolean =>
  checkoutCustomerOf(context) === accountId;

/**
 * {@link CustomerGroupMembership} on `customers`' read facade (customers phase 2), which has a read
 * for each caller that asks: the system actor `isGroupMember`, the buyer at checkout
 * `isOwnGroupMember`. Any other caller (an admin's preview) and any failure is "unknown", so the
 * manual-group discount is not offered.
 */
export class FacadeCustomerGroupMembership implements CustomerGroupMembership {
  constructor(private readonly customers: CustomersReadFacade) {}

  async isMember(
    ...[context, groupId, accountId]: Parameters<CustomerGroupMembership['isMember']>
  ): ReturnType<CustomerGroupMembership['isMember']> {
    let read;
    if (context.actor.kind === 'system') {
      read = await this.customers.isGroupMember(context, groupId, accountId);
    } else if (asksAboutSelf(context, accountId)) {
      read = await this.customers.isOwnGroupMember(context, groupId);
    } else {
      return { known: false };
    }
    if (!read.ok) return { known: false };
    return { known: true, value: read.value.member };
  }
}

/**
 * {@link ExclusiveCustomers} on `customers`' facades (customers phase 4a): the system actor asks the
 * read facade, the buyer at checkout asks the checkout facade about their own account (the read
 * ordering takes the lower commission from). Any other caller (an admin's preview) and any failure
 * is "unknown", so the seller's exclusive-customer discount is not offered.
 */
export class FacadeExclusiveCustomers implements ExclusiveCustomers {
  constructor(
    private readonly customers: CustomersReadFacade,
    private readonly checkout: CustomersCheckoutFacade,
  ) {}

  async exclusiveSellerOf(
    ...[context, accountId, at]: Parameters<ExclusiveCustomers['exclusiveSellerOf']>
  ): ReturnType<ExclusiveCustomers['exclusiveSellerOf']> {
    let read;
    if (context.actor.kind === 'system') {
      read = await this.customers.exclusiveSellerOf(context, accountId, at);
    } else if (asksAboutSelf(context, accountId)) {
      read = await this.checkout.ownExclusiveSeller(context);
    } else {
      return { known: false };
    }
    if (!read.ok) return { known: false };
    // The buyer's own read answers for now, which may be a moment after `at`.
    if (read.value === null || Temporal.Instant.compare(read.value.since, at) > 0) {
      return { known: true, value: null };
    }
    return { known: true, value: read.value.sellerId };
  }
}
