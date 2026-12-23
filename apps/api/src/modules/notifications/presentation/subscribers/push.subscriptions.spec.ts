import { err, ok, Temporal } from '@mondapac/shared-kernel';
import {
  isDeliveredWithoutInbox,
  type EventDelivery,
} from '../../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../../platform/events/event-subscriptions';
import { orderPushSubscriptions, pushAccessSubscriptions } from './push.subscriptions';

// Which event leads to which use case: two to a send, and every identity event after which a member
// may no longer see orders to a check of whose phones stay.

const context = {} as SubscriberContext;
const ACCOUNT = '01990000-0000-7000-8000-0000000000a1';
const SELLER = '01990000-0000-7000-8000-00000000005a';
const occurredAt = Temporal.Instant.from('2026-12-23T10:00:00Z');

function rig(answer: { ok: boolean } = ok({ removed: 0 })) {
  const calls: unknown[] = [];
  const useCase = {
    execute: (_context: unknown, input: unknown) => {
      calls.push(input);
      return Promise.resolve(answer);
    },
  } as never;
  const all = [...orderPushSubscriptions(useCase), ...pushAccessSubscriptions(useCase)];
  const run = async (type: string, payload: object) => {
    const found = all.filter((one) => one.event.type === type);
    expect(found).toHaveLength(1);
    const delivery = {} as EventDelivery;
    await found[0]!.handle({ occurredAt, payload } as never, delivery, context);
    return delivery;
  };
  return { all, calls, run };
}

describe('the phone notification subscriptions', () => {
  it('sends for a paid order and for a near deadline', async () => {
    const { calls, run } = rig();
    await run('ordering.order-paid.v1', { orderId: 'order-1' });
    await run('ordering.seller-order-acceptance-due-soon.v1', { sellerId: SELLER });
    expect(calls).toEqual([
      { delivery: {}, occurredAt, alert: { kind: 'new-order', orderId: 'order-1' } },
      { delivery: {}, occurredAt, alert: { kind: 'answer-soon', sellerId: SELLER } },
    ]);
  });

  it.each([
    'identity.seller-session-signed-out.v1',
    'identity.seller-member-removed.v1',
    'identity.account-role-changed.v1',
    'identity.account-password-changed.v1',
    'identity.account-other-sessions-signed-out.v1',
    'identity.second-factor-changed.v1',
    'identity.account-disabled.v1',
  ])('checks the devices of the account of %s', async (type) => {
    const { calls, run } = rig();
    const delivery = await run(type, { accountId: ACCOUNT, sellerId: SELLER });
    expect(calls).toEqual([{ scope: { by: 'account', accountId: ACCOUNT } }]);
    expect(isDeliveredWithoutInbox(delivery)).toBe(true);
  });

  it.each([
    'identity.seller-access-suspended.v1',
    'identity.seller-access-rejected.v1',
    'identity.role-updated.v1',
    'identity.role-deleted.v1',
  ])('checks the devices of the seller of %s', async (type) => {
    const { calls, run } = rig();
    await run(type, { sellerId: SELLER });
    expect(calls).toEqual([{ scope: { by: 'seller', sellerId: SELLER } }]);
  });

  it('leaves a role of no seller to the check of the next send', async () => {
    const { calls, run } = rig();
    await run('identity.role-updated.v1', {});
    expect(calls).toEqual([]);
  });

  it('throws every refusal, so the delivery is retried', async () => {
    const { all } = rig(err({ code: 'access.unavailable' }));
    for (const one of all) {
      const event = { occurredAt, payload: { accountId: ACCOUNT, sellerId: SELLER } } as never;
      const delivery = {} as EventDelivery;
      await expect(one.handle(event, delivery, context)).rejects.toThrow(/access\.unavailable/);
      expect(isDeliveredWithoutInbox(delivery)).toBe(false);
    }
  });
});
