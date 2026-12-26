import type { Id } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import { ReferralPointsEarned } from '../../../promotions';
import type { GiveInvitePoints } from '../../application/use-cases/give-invite-points.use-case';

export const INVITE_POINTS_SUBSCRIBER = 'loyalty.give-points-for-invite';

const SIDE = { referrer: 'referrer', referee: 'friend' } as const;

/**
 * Promotions rewarded a referral with points (marketing PR 6.7). A repeated event is harmless: a side's
 * points are in the ledger once.
 */
export const invitePointsSubscriptions = (give: GiveInvitePoints): RegisteredSubscription[] => [
  subscription({
    name: INVITE_POINTS_SUBSCRIBER,
    event: ReferralPointsEarned,
    inbox: 'none',
    handle: async ({ payload }, _delivery, context) => {
      const result = await give.execute(context, {
        referralId: payload.referralId as Id<'Referral'>,
        side: SIDE[payload.side],
        accountId: payload.accountId as Id<'Account'>,
        points: payload.points,
      });
      if (!result.ok) throw new Error(`${INVITE_POINTS_SUBSCRIBER} refused: ${result.error.code}`);
    },
  }),
];
