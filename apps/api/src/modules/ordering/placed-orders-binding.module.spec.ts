import { err, ok, Temporal } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { LateBoundPlacedOrders } from '../tax';
import type { OrdersPlacedIn } from './application/use-cases/orders-placed-in.use-case';
import { OrderingPlacedOrdersModule } from './placed-orders-binding.module';

describe('the number of placed orders given to tax', () => {
  const context = testCallContext(testMarketContext('AU', 'default'), 'system', 'placed-in-abcd');
  const spans = [
    {
      from: Temporal.Instant.from('2026-12-01T00:00:00Z'),
      to: Temporal.Instant.from('2026-12-02T00:00:00Z'),
    },
  ];

  it('is empty until it is bound, then the count, and empty when that is refused', async () => {
    const orders = new LateBoundPlacedOrders();
    expect(await orders.countIn(context, spans)).toBeNull();
    const execute = jest.fn();
    new OrderingPlacedOrdersModule(orders, { execute } as unknown as OrdersPlacedIn).onModuleInit();
    execute.mockResolvedValueOnce(ok(3));
    expect(await orders.countIn(context, spans)).toBe(3);
    expect(execute).toHaveBeenCalledWith(context, { spans });
    execute.mockResolvedValueOnce(err({ code: 'access.denied' }));
    expect(await orders.countIn(context, spans)).toBeNull();
  });
});
