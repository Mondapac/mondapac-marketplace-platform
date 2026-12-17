import { ok } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import { StorefrontSeoIndexingChangedV2Event } from '../../../storefront';
import type {
  SendSeoIndexingChangedMail,
  SeoIndexingMailInput,
} from '../../application/use-cases/send-seo-indexing-changed-mail.use-case';
import {
  SEO_INDEXING_CHANGED_MAIL_SUBSCRIBER,
  seoIndexingMailSubscriptions,
} from './seo-indexing-mail.subscriptions';

// The subscription to `storefront.seo-indexing-changed.v2` (SEO settings phase 3): the new value
// and the version reach the mail use case unchanged, with the delivery and the context. A refusal
// is thrown, so the delivery is retried.

const delivery = {
  eventId: 'e1',
  subscriber: SEO_INDEXING_CHANGED_MAIL_SUBSCRIBER,
} as never as EventDelivery;

function subscriptions(
  answer: { ok: true } | { ok: false; error: { code: string } } = { ok: true },
) {
  const calls: { context: unknown; input: SeoIndexingMailInput }[] = [];
  const mail = {
    execute: (context: unknown, input: SeoIndexingMailInput) => {
      calls.push({ context, input });
      return Promise.resolve(
        answer.ok ? ok({ code: 'seo-indexing-mail.already-handled' }) : answer,
      );
    },
  } as unknown as SendSeoIndexingChangedMail;
  return { all: seoIndexingMailSubscriptions(mail), calls };
}

describe.each([['AU'], ['ZZ']] as const)('SEO indexing mail subscription in market %s', (code) => {
  const context = { market: { marketId: code } } as unknown as SubscriberContext;

  it('subscribes once, to the v2 event, under the name of the inbox', () => {
    const { all } = subscriptions();
    expect(all.map((item) => item.name)).toEqual(['notifications.seo-indexing-changed-mail']);
    expect(all[0]!.event.type).toBe(StorefrontSeoIndexingChangedV2Event.type);
  });

  it('passes the value, the version, the delivery and the context unchanged', async () => {
    const { all, calls } = subscriptions();
    await all[0]!.handle({ payload: { version: 9, indexing: 'off' } } as never, delivery, context);
    expect(calls).toEqual([{ context, input: { delivery, indexing: 'off', version: 9 } }]);
  });

  it('throws a refusal, so the delivery is retried', async () => {
    const { all } = subscriptions({ ok: false, error: { code: 'access.denied' } });
    await expect(
      all[0]!.handle({ payload: { version: 1, indexing: 'on' } } as never, delivery, context),
    ).rejects.toThrow('notifications.seo-indexing-changed-mail refused: access.denied');
  });
});
