import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CommissionPayoutsRewardsFacade } from '../../commission-payouts';
import type { OwnReferralReward, ReferralRewards } from '../application/ports/referral-rewards';
import type { ReferralGrant, ReferralRejectReason } from '../domain/seller-referral';

const sourceOf = (id: Id<'SellerReferral'>) => ({ kind: 'SELLER_REFERRAL' as const, id });

/** {@link ReferralRewards} over the commission rewards of commission-payouts. */
export class FacadeReferralRewards implements ReferralRewards {
  constructor(private readonly rewards: CommissionPayoutsRewardsFacade) {}

  async grant(
    context: CallContext,
    referralId: Id<'SellerReferral'>,
    grants: readonly ReferralGrant[],
  ) {
    const given = await this.rewards.grantCommissionRewards(context, {
      source: sourceOf(referralId),
      grants,
    });
    if (given.ok) return 'granted' as const;
    switch (given.error.code) {
      case 'commission-payouts.rewards-off':
        return 'off' as const;
      case 'commission-payouts.reward-source-closed':
        return 'closed' as const;
      case 'commission-payouts.rate-unavailable':
      case 'access.unavailable':
        return 'unavailable' as const;
      default:
        throw new Error(`marketing: commission rewards refused: ${given.error.code}`);
    }
  }

  async close(
    context: CallContext,
    referralId: Id<'SellerReferral'>,
    reason: ReferralRejectReason,
  ) {
    const closed = await this.rewards.closeCommissionRewards(context, {
      source: sourceOf(referralId),
      reason,
    });
    return closed.ok ? ('closed' as const) : ('unavailable' as const);
  }

  async own(context: CallContext, referralIds: readonly Id<'SellerReferral'>[]) {
    const read = await this.rewards.ownCommissionRewards(context, {
      kind: 'SELLER_REFERRAL',
      sourceIds: referralIds,
    });
    if (!read.ok) return 'unavailable' as const;
    const found = new Map<Id<'SellerReferral'>, OwnReferralReward[]>();
    for (const { sourceId, ...reward } of read.value) {
      const id = sourceId as Id<'SellerReferral'>;
      found.set(id, [...(found.get(id) ?? []), reward]);
    }
    return found;
  }
}
