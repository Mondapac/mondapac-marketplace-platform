import type { Id } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
  type SubscriberContext,
} from '../../../../platform/events/event-subscriptions';
import {
  AccountDisabled,
  AccountOtherSessionsSignedOut,
  AccountPasswordChanged,
  AccountRoleChanged,
  RoleDeleted,
  RoleUpdated,
  SecondFactorChanged,
  SellerAccessRejected,
  SellerAccessSuspended,
  SellerMemberRemoved,
  SellerSessionSignedOut,
} from '../../../identity';
import { OrderPaid, SellerOrderAcceptanceDueSoon } from '../../../ordering';
import type {
  DropPushDevicesWithoutAccess,
  PushAccessScope,
} from '../../application/use-cases/drop-push-devices-without-access.use-case';
import type { SendOrderPush } from '../../application/use-cases/send-order-push.use-case';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const NEW_ORDER_PUSH_SUBSCRIBER = 'notifications.new-order-push';
export const ANSWER_SOON_PUSH_SUBSCRIBER = 'notifications.answer-soon-push';

/**
 * The phone notifications of the sellers (Web Push, panel sound phase 2), apart from the notices
 * and the mails of the same events: a push service that does not answer retries this delivery only.
 * A refusal throws, so the delivery comes due again; the use case itself gives up on an old event.
 */
export function orderPushSubscriptions(push: SendOrderPush): RegisteredSubscription[] {
  return [
    subscription({
      name: NEW_ORDER_PUSH_SUBSCRIBER,
      event: OrderPaid,
      handle: async (event, delivery, context) => {
        const result = await push.execute(context, {
          delivery,
          occurredAt: event.occurredAt,
          alert: { kind: 'new-order', orderId: event.payload.orderId },
        });
        if (!result.ok) throw new Error(`${NEW_ORDER_PUSH_SUBSCRIBER}: ${result.error.code}`);
      },
    }),
    subscription({
      name: ANSWER_SOON_PUSH_SUBSCRIBER,
      event: SellerOrderAcceptanceDueSoon,
      handle: async (event, delivery, context) => {
        const result = await push.execute(context, {
          delivery,
          occurredAt: event.occurredAt,
          alert: { kind: 'answer-soon', sellerId: event.payload.sellerId as Id<'Seller'> },
        });
        if (!result.ok) throw new Error(`${ANSWER_SOON_PUSH_SUBSCRIBER}: ${result.error.code}`);
      },
    }),
  ];
}

/**
 * Every identity event after which a member may no longer be told about orders. Each only says whose
 * devices to look at; {@link DropPushDevicesWithoutAccess} asks identity about them now. That
 * converges, so no inbox row is kept (`inbox: 'none'`). An event about another population finds no
 * device and does nothing. A changed platform default role names no seller: its members' devices
 * leave at the next order, when the send asks the same question.
 */
export function pushAccessSubscriptions(
  drop: DropPushDevicesWithoutAccess,
): RegisteredSubscription[] {
  const check = async (name: string, context: SubscriberContext, scope: PushAccessScope) => {
    const result = await drop.execute(context, { scope });
    if (!result.ok) throw new Error(`${name}: ${result.error.code}`);
  };
  const account = (accountId: string): PushAccessScope => ({
    by: 'account',
    accountId: accountId as Id<'Account'>,
  });
  const seller = (sellerId: string): PushAccessScope => ({
    by: 'seller',
    sellerId: sellerId as Id<'Seller'>,
  });
  const ofAccount = (
    name: string,
    event:
      | typeof SellerSessionSignedOut
      | typeof SellerMemberRemoved
      | typeof AccountRoleChanged
      | typeof AccountPasswordChanged
      | typeof AccountOtherSessionsSignedOut
      | typeof SecondFactorChanged
      | typeof AccountDisabled,
  ) =>
    subscription({
      name,
      event: event,
      inbox: 'none',
      handle: (received, _delivery, context) =>
        check(name, context, account(received.payload.accountId)),
    });
  const ofSeller = (
    name: string,
    event: typeof SellerAccessSuspended | typeof SellerAccessRejected,
  ) =>
    subscription({
      name,
      event: event,
      inbox: 'none',
      handle: (received, _delivery, context) =>
        check(name, context, seller(received.payload.sellerId)),
    });
  const ofRole = (name: string, event: typeof RoleUpdated | typeof RoleDeleted) =>
    subscription({
      name,
      event: event,
      inbox: 'none',
      handle: async (received, _delivery, context) => {
        const { sellerId } = received.payload;
        if (sellerId !== undefined && sellerId !== null) {
          await check(name, context, seller(sellerId));
        }
      },
    });
  return [
    ofAccount('notifications.push-session-signed-out', SellerSessionSignedOut),
    ofAccount('notifications.push-member-removed', SellerMemberRemoved),
    ofAccount('notifications.push-role-changed', AccountRoleChanged),
    ofAccount('notifications.push-password-changed', AccountPasswordChanged),
    ofAccount('notifications.push-other-sessions-signed-out', AccountOtherSessionsSignedOut),
    ofAccount('notifications.push-second-factor-changed', SecondFactorChanged),
    ofAccount('notifications.push-account-disabled', AccountDisabled),
    ofSeller('notifications.push-seller-suspended', SellerAccessSuspended),
    ofSeller('notifications.push-seller-rejected', SellerAccessRejected),
    ofRole('notifications.push-role-updated', RoleUpdated),
    ofRole('notifications.push-role-deleted', RoleDeleted),
  ];
}
