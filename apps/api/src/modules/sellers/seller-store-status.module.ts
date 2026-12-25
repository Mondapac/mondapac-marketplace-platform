import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import { STORE_OPEN_ORDERS } from './application/ports/store-open-orders';
import type { LateBoundStoreOpenOrders } from './infrastructure/late-bound-store-open-orders';
import { OrderingStoreOpenOrders } from './infrastructure/ordering-store-open-orders';
import { SellersModule } from './sellers.module';

/**
 * Binds the open orders a store confirms before it closes for days (ADR-0064 decision 9) to
 * ordering. A module of its own because ordering imports sellers, registered beside them in
 * `modules/index.ts` like `SellerHealthModule`. Not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, OrderingModule] })
export class SellerStoreStatusModule implements OnModuleInit {
  constructor(
    @Inject(STORE_OPEN_ORDERS) private readonly openOrders: LateBoundStoreOpenOrders,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
  ) {}

  onModuleInit(): void {
    this.openOrders.bind(new OrderingStoreOpenOrders(this.ordering));
  }
}
