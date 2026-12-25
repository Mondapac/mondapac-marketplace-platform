import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import { SHIPPING_FACADE, ShippingModule, type ShippingFacade } from '../shipping';
import { LATER_ORDER_METHODS } from './application/ports/later-order-methods';
import { STORE_OPEN_ORDERS } from './application/ports/store-open-orders';
import type { LateBoundLaterOrderMethods } from './infrastructure/late-bound-later-order-methods';
import type { LateBoundStoreOpenOrders } from './infrastructure/late-bound-store-open-orders';
import { OrderingStoreOpenOrders } from './infrastructure/ordering-store-open-orders';
import { ShippingLaterOrderMethods } from './infrastructure/shipping-later-order-methods';
import { SellersModule } from './sellers.module';

/**
 * Binds the open orders a store confirms before it closes for days (ADR-0064 decision 9) to
 * ordering, and what a store offers for a later order to shipping. A module of its own because
 * ordering and shipping import sellers, registered beside them in
 * `modules/index.ts` like `SellerHealthModule`. Not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, OrderingModule, ShippingModule] })
export class SellerStoreStatusModule implements OnModuleInit {
  constructor(
    @Inject(STORE_OPEN_ORDERS) private readonly openOrders: LateBoundStoreOpenOrders,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
    @Inject(LATER_ORDER_METHODS) private readonly laterMethods: LateBoundLaterOrderMethods,
    @Inject(SHIPPING_FACADE) private readonly shipping: ShippingFacade,
  ) {}

  onModuleInit(): void {
    this.openOrders.bind(new OrderingStoreOpenOrders(this.ordering));
    this.laterMethods.bind(new ShippingLaterOrderMethods(this.shipping));
  }
}
