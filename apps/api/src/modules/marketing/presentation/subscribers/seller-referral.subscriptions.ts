import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { CloseReferralRewards } from '../../application/use-cases/close-referral-rewards.use-case';
import { SellerReferralRejected } from '../../domain/events';

/** The subscriber name. It needs no inbox row: a repeat finds the referral's rewards closed. */
export const CLOSE_REFERRAL_REWARDS_SUBSCRIBER = 'marketing.close-referral-rewards';

/**
 * Marketing's subscription to its own `marketing.seller-referral-rejected.v1` (marketing plan PR
 * 3.6): a closed referral loses what is left of its rewards at once, not at the next hourly check.
 * A refusal throws, so the delivery is retried.
 */
export function sellerReferralSubscriptions(close: CloseReferralRewards): RegisteredSubscription[] {
  return [
    subscription({
      name: CLOSE_REFERRAL_REWARDS_SUBSCRIBER,
      event: SellerReferralRejected,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await close.execute(context, { referralId: event.payload.referralId });
        if (!result.ok) {
          throw new Error(`${CLOSE_REFERRAL_REWARDS_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
