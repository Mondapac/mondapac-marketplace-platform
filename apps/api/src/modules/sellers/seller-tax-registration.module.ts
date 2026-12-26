import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import { SELLER_PLACED_ORDERS } from './application/ports/seller-placed-orders';
import type { LateBoundSellerPlacedOrders } from './infrastructure/late-bound-seller-placed-orders';
import { OrderingSellerPlacedOrders } from './infrastructure/ordering-seller-placed-orders';
import { SellersModule } from './sellers.module';

/**
 * Binds the number of orders a tax registration change touches (tax section PR 0.5) to ordering. A
 * module of its own because ordering imports sellers, registered beside them in `modules/index.ts`
 * like `SellerHealthModule`. Not exported from the sellers entry point.
 */
@Module({ imports: [SellersModule, OrderingModule] })
export class SellerTaxRegistrationModule implements OnModuleInit {
  constructor(
    @Inject(SELLER_PLACED_ORDERS) private readonly orders: LateBoundSellerPlacedOrders,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
  ) {}

  onModuleInit(): void {
    this.orders.bind(new OrderingSellerPlacedOrders(this.ordering));
  }
}
