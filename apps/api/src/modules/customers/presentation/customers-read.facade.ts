import { err } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CheckDeliveryAddressSaved } from '../application/use-cases/check-delivery-address-saved.use-case';
import type { ReadCustomerLastOrder } from '../application/use-cases/read-customer-last-order.use-case';
import type { ReadCustomerGroupMembership } from '../application/use-cases/read-customer-group-membership.use-case';
import type { ReadOwnCustomerGroupMembership } from '../application/use-cases/read-own-customer-group-membership.use-case';
import type { ReadExclusiveSeller } from '../application/use-cases/read-exclusive-seller.use-case';
import type { ReadOwnFoodPreferences } from '../application/use-cases/read-own-food-preferences.use-case';
import type { ReadOwnLastOrder } from '../application/use-cases/read-own-last-order.use-case';
import type { ReadCustomerSellerLastOrders } from '../application/use-cases/read-customer-seller-last-orders.use-case';
import type { ReadOwnSellerLastOrders } from '../application/use-cases/read-own-seller-last-orders.use-case';
import type { SellerOrderCustomers } from '../application/use-cases/seller-order-customers.use-case';
import type { CustomersReadFacade } from '../contracts';
import type { FoodProfilePurpose } from '../domain/food-preferences';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class CustomersReadFacadeImplementation implements CustomersReadFacade {
  constructor(
    private readonly lastOrder: ReadCustomerLastOrder,
    private readonly ownLastOrder: ReadOwnLastOrder,
    private readonly membership: ReadCustomerGroupMembership,
    private readonly exclusive: ReadExclusiveSeller,
    private readonly orderCustomers: SellerOrderCustomers,
    private readonly ownMembership?: ReadOwnCustomerGroupMembership,
    private readonly ownFood?: ReadOwnFoodPreferences,
    private readonly sellerLastOrders?: ReadCustomerSellerLastOrders,
    private readonly ownSellerLastOrders?: ReadOwnSellerLastOrders,
    private readonly addressSaved?: CheckDeliveryAddressSaved,
  ) {}

  async ownFoodPreferences(context: CallContext, purpose: FoodProfilePurpose) {
    if (this.ownFood === undefined) return err({ code: 'access.unavailable' } as const);
    try {
      return await this.ownFood.execute(context, { purpose });
    } catch {
      // Never a rejected promise a caller could miss: it cannot check, and says so.
      return err({ code: 'customers.unavailable' } as const);
    }
  }

  async isOwnGroupMember(context: CallContext, groupId: string) {
    if (this.ownMembership === undefined) return err({ code: 'access.unavailable' } as const);
    return this.ownMembership.execute(context, { groupId });
  }

  lastOrderAt(context: CallContext, accountId: Id<'Account'>) {
    return this.lastOrder.execute(context, { accountId });
  }

  ownLastOrderAt(context: CallContext) {
    return this.ownLastOrder.execute(context, {});
  }

  async lastOrdersWithSellers(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ) {
    if (this.sellerLastOrders === undefined) return err({ code: 'access.unavailable' } as const);
    return this.sellerLastOrders.execute(context, { accountId, sellerIds });
  }

  async ownLastOrdersWithSellers(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    if (this.ownSellerLastOrders === undefined) return err({ code: 'access.unavailable' } as const);
    return this.ownSellerLastOrders.execute(context, { sellerIds });
  }

  async hasDeliveryAddress(context: CallContext, accountId: Id<'Account'>) {
    if (this.addressSaved === undefined) return err({ code: 'access.unavailable' } as const);
    return this.addressSaved.execute(context, { accountId });
  }

  isGroupMember(context: CallContext, groupId: string, accountId: Id<'Account'>) {
    return this.membership.execute(context, { groupId, accountId });
  }

  exclusiveSellerOf(context: CallContext, accountId: Id<'Account'>, at: Temporal.Instant) {
    return this.exclusive.execute(context, { accountId, at });
  }

  sellerOrderCustomers(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.orderCustomers.execute(context, { accountIds });
  }
}
