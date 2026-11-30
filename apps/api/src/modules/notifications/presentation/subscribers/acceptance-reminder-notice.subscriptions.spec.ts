import { ok } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import type {
  RecordSellerNotice,
  RecordSellerNoticeInput,
} from '../../application/use-cases/record-seller-notice.use-case';
import {
  acceptanceReminderNoticeSubscriptions,
  SELLER_ORDER_ANSWER_SOON_NOTICE_SUBSCRIBER,
} from './acceptance-reminder-notice.subscriptions';

// The subscription to `ordering.seller-order-acceptance-due-soon.v1`: one "Answer soon" seller
// notice with the seller order id and nothing else. A refusal is thrown, so the delivery is retried.

const delivery = {} as EventDelivery;
const context = {} as SubscriberContext;
const IDS = {
  orderId: '01990000-0000-7000-8000-000000000001',
  sellerOrderId: '01990000-0000-7000-8000-000000000021',
  sellerId: '01990000-0000-7000-8000-000000000051',
};

function subscriptions(
  answer: { ok: true } | { ok: false; error: { code: string } } = { ok: true },
) {
  const notices: RecordSellerNoticeInput[] = [];
  const notice = {
    execute: (_context: unknown, input: RecordSellerNoticeInput) => {
      notices.push(input);
      return Promise.resolve(answer.ok ? ok({ code: 'notices.recorded', notices: 1 }) : answer);
    },
  } as unknown as RecordSellerNotice;
  const [subscription] = acceptanceReminderNoticeSubscriptions(notice);
  return { subscription: subscription!, notices };
}

describe('seller-order-acceptance-due-soon subscription', () => {
  it('is one subscription, under the name of the inbox', () => {
    expect(subscriptions().subscription.name).toBe(SELLER_ORDER_ANSWER_SOON_NOTICE_SUBSCRIBER);
  });

  it('turns the event into a seller notice with the seller order id only', async () => {
    const { subscription, notices } = subscriptions();
    await subscription.handle({ payload: IDS } as never, delivery, context);
    expect(notices.map((n) => n.item)).toEqual([
      {
        kind: 'seller.order-answer-soon',
        owner: { by: 'seller', sellerId: IDS.sellerId },
        params: { sellerOrderId: IDS.sellerOrderId },
      },
    ]);
    expect(JSON.stringify(notices)).not.toContain(IDS.orderId);
  });

  it('throws a refusal, so that the delivery is retried', async () => {
    const { subscription } = subscriptions({ ok: false, error: { code: 'notices.try-again' } });
    await expect(subscription.handle({ payload: IDS } as never, delivery, context)).rejects.toThrow(
      /refused/,
    );
  });
});
