import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { PointsCouponGift, PromotionsPointsFacade } from '../../promotions';
import type { BenefitOf, RewardMaker, RewardOrder } from '../application/ports/reward-makers';

type CouponKind = 'COUPON' | 'FREE_DELIVERY';

const giftOf = (benefit: BenefitOf<CouponKind>): PointsCouponGift =>
  benefit.kind === 'COUPON'
    ? {
        kind: 'AMOUNT',
        amountMinor: benefit.amountMinor,
        minSpendMinor: benefit.minSpendMinor,
      }
    : { kind: 'FREE_DELIVERY', minSpendMinor: benefit.minSpendMinor };

/** A coupon, or one free delivery, as a reward: a personal coupon on `promotions`' public facade. */
export class FacadeCouponRewardMaker<K extends CouponKind> implements RewardMaker<K> {
  constructor(private readonly promotions: PromotionsPointsFacade) {}

  async offered(context: CallContext, benefits: readonly BenefitOf<K>[]) {
    const answer = await this.promotions.canGive(context, benefits.map(giftOf)).catch(() => null);
    return answer !== null && answer.ok ? answer.value : benefits.map(() => false);
  }

  /** Only `refused` proves that there is no coupon; after any other answer it is asked again. */
  async make(context: CallContext, order: RewardOrder<K>) {
    const { redemptionId, accountId, currency, requestedAt } = order;
    const benefit: BenefitOf<CouponKind> = order.benefit;
    const made = await this.promotions.makeCoupon(context, {
      redemptionId,
      accountId,
      currency,
      gift: giftOf(benefit),
      days: benefit.days,
      requestedAt,
    });
    if (!made.ok) return err({ retry: true, code: made.error.code });
    return made.value.outcome === 'made'
      ? ok({ madeId: made.value.couponId })
      : err({ retry: false, code: made.value.reason });
  }
}
