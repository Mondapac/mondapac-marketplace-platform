import type { Id } from '@mondapac/shared-kernel';
import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { MakeRedeemedReward } from '../../application/use-cases/make-redeemed-reward.use-case';
import { RewardRequested } from '../../domain/events';

export const REDEMPTION_SUBSCRIBER = 'loyalty.make-reward-on-request';

/**
 * Loyalty's own event starts the making of a reward within seconds (marketing PR 6.3): the buyer's
 * session may not ask other modules for it, the system may. Repeated and lost events are harmless:
 * the use case works on the row as it is, and `loyalty.finish-redemptions` finds what is left.
 */
export const redemptionSubscriptions = (make: MakeRedeemedReward): RegisteredSubscription[] => [
  subscription({
    name: REDEMPTION_SUBSCRIBER,
    event: RewardRequested,
    inbox: 'none',
    handle: async ({ payload }, _delivery, context) => {
      const redemptionId = payload.redemptionId as Id<'LoyaltyRedemption'>;
      const result = await make.execute(context, { redemptionId });
      if (!result.ok) throw new Error(`${REDEMPTION_SUBSCRIBER} refused: ${result.error.code}`);
    },
  }),
];
