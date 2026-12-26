import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type {
  ConsumedEnvelope,
  SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import { AdminCreditGiven, PointsCreditGiven } from '../../../wallet';
import type { RecordNetRevenue } from '../../application/use-cases/record-net-revenue.use-case';
import { netRevenueSubscriptions } from './net-revenue.subscriptions';

// A credit asked of the wrong source is answered with nothing and the event counts as handled, so
// only the nightly check would notice: the source each event names is held here.
describe('the credits of the wallet', () => {
  it.each([
    ['given by an admin', AdminCreditGiven.type, 'wallet'],
    ['given for points', PointsCreditGiven.type, 'wallet-points'],
  ])('%s are read again from their own source', async (_name, type, source) => {
    const execute = jest.fn().mockResolvedValue({ ok: true, value: undefined });
    const delivery = {} as EventDelivery;
    const context = {} as SubscriberContext;
    const subscribed = netRevenueSubscriptions({ execute } as unknown as RecordNetRevenue).filter(
      ({ event }) => event.type === type,
    );
    expect(subscribed).toHaveLength(1);

    const event = { payload: { creditId: 'credit-1' } } as unknown as ConsumedEnvelope;
    await subscribed[0]!.handle(event, delivery, context);
    expect(execute.mock.calls).toEqual([
      [context, { delivery, request: { source, creditId: 'credit-1' } }],
    ]);
  });
});
