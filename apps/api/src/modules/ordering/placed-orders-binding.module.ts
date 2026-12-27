import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { TAX_PLACED_ORDERS, TaxModule, type LateBoundPlacedOrders } from '../tax';
import { OrdersPlacedIn } from './application/use-cases/orders-placed-in.use-case';
import { OrderingModule } from './ordering.module';

/**
 * Gives `tax` the number of orders a change of Mondapac's own registration touches (ADR-0073 decision
 * 6.1). A module of its own, registered beside the two in `modules/index.ts` and not exported from the
 * ordering entry point: ordering imports tax, so tax may not import it back.
 */
@Module({ imports: [OrderingModule, TaxModule] })
export class OrderingPlacedOrdersModule implements OnModuleInit {
  constructor(
    @Inject(TAX_PLACED_ORDERS) private readonly orders: LateBoundPlacedOrders,
    private readonly placedIn: OrdersPlacedIn,
  ) {}

  onModuleInit(): void {
    this.orders.bind({
      countIn: async (context, spans) => {
        const read = await this.placedIn.execute(context, { spans });
        return read.ok ? read.value : null;
      },
    });
  }
}
