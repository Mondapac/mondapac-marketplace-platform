import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { SellerOrderDisputeDecided } from '../../commission-payouts';
import { OrderPaid, RefundSucceeded } from '../../ordering';
import type { EarnOrderPoints } from '../application/use-cases/earn-order-points.use-case';
import type { SettleOrderPoints } from '../application/use-cases/settle-order-points.use-case';
import { purchasePointsSubscriptions } from '../presentation/subscribers/purchase-points.subscriptions';
import { FacadePurchasePeers } from './facade-purchase-peers';

// The two edges of the points of a purchase: what the other modules answer, and their events.

const AT = Temporal.Instant.from('2027-03-01T09:00:00Z');
const id = <K extends string>(n: number): Id<K> => {
  const parsed = parseId<K>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const [ORDER, PART, BUYER] = [id<'Order'>(1), id<'SellerOrder'>(2), id<'Account'>(3)];

describe.each(['AU', 'ZZ'])('the edges of the points of a purchase in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');

  it('takes no refusal and no unknown for an answer', async () => {
    const refused = () => Promise.resolve(err({ code: 'access.denied' as const }));
    const peers = new FacadePurchasePeers(
      { purchase: refused, purchaseIds: refused, refundedSellerOrderIds: refused },
      { sellerOrderRelease: refused, sellerOrdersLostToDisputes: refused },
      { customerAccountExists: refused, customerOwnSellers: refused },
      { buyerPlanAt: () => Promise.resolve({ state: 'unknown' }) },
    );
    const window = { from: AT, to: AT.add({ hours: 1 }) };
    for (const ask of [
      () => peers.purchase(context, ORDER),
      () => peers.release(context, PART),
      () => peers.accountExists(context, BUYER),
      () => peers.ownShops(context, BUYER, []),
      () => peers.planAt(context, BUYER, AT),
      () => peers.orders(context, window, null),
      () => peers.refunded(context, window, null),
      () => peers.lostSince(context, AT),
    ]) {
      await expect(ask()).rejects.toThrow(/^loyalty: no answer to /);
    }
  });

  it('looks at the order or the part each event names, and fails a delivery that was refused', async () => {
    const asked: unknown[] = [];
    let answer: unknown = ok({ outcome: 'given' });
    const useCase = {
      execute: (_context: unknown, input: unknown) => {
        asked.push(input);
        return Promise.resolve(answer);
      },
    };
    const subscriptions = purchasePointsSubscriptions(
      useCase as unknown as EarnOrderPoints,
      useCase as unknown as SettleOrderPoints,
    );
    expect(subscriptions.map(({ event }) => event.type)).toEqual([
      OrderPaid.type,
      RefundSucceeded.type,
      SellerOrderDisputeDecided.type,
    ]);
    const deliver = () =>
      Promise.all(
        subscriptions.map((subscription) =>
          subscription.handle(
            { payload: { orderId: ORDER, sellerOrderId: PART } } as never,
            {} as never,
            context as never,
          ),
        ),
      );
    await deliver();
    expect(asked).toEqual([{ orderId: ORDER }, { sellerOrderId: PART }, { sellerOrderId: PART }]);
    answer = err({ code: 'validation.failed' });
    await expect(deliver()).rejects.toThrow('refused: validation.failed');
  });
});
