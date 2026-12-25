import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE, PROMOTIONS_REFERRAL_VIEW } from '../../../promotions';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import { friendReferralsOf, type FriendReferrals } from '../../domain/referrals';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { couponUseTotals } from '../cost-totals';
import { marketingSection, readRows, type MarketingDependencies } from '../marketing-flow';
import type { MarketingReader } from '../ports/discount-use-store';

export interface FriendReferralsDependencies extends Pick<
  MarketingDependencies,
  'unitOfWork' | 'zone' | 'clock'
> {
  readonly reader: Pick<MarketingReader, 'historyRead' | 'costOfUses'>;
  readonly sources: Pick<MarketingDependencies['sources'], 'referralFigures'>;
}

export interface FriendReferralsAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly friends: FriendReferrals;
}

/**
 * `reporting.view-marketplace-friend-referrals` (marketing plan PR 3.10): the friends that buyers
 * invited in the period, their first orders, the rewards given and those held now. Promotions tells
 * them as the caller; what refunds gave back of an invite's coupon comes from reporting's own rows.
 * Keys `commission-payouts.settlement.view`, `promotions.promotion.manage` and
 * `promotions.referral.view`, a platform admin acting as themselves.
 */
export class ViewMarketplaceFriendReferrals extends UseCase<
  KpiInput,
  FriendReferralsAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-friend-referrals',
    rule: {
      kind: 'permissions',
      allOf: [
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
        PROMOTIONS_REFERRAL_VIEW.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FriendReferralsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<FriendReferralsAnswer, KpiFailure>> {
    return marketingSection('friend-referrals', this.deps, context, input, async (scope) => {
      const { period, currency, zone, generatedAt } = scope;
      const figures = await this.deps.sources.referralFigures(
        context,
        currency,
        windowOf(period.current, zone),
      );
      if (!figures.ok) return err(figures.error);
      const { couponUses, ...counts } = figures.value;
      const recorded =
        couponUses.length > 0 &&
        (await readRows(this.deps, context, (reader) => reader.historyRead(context.market)));
      const coupons = await couponUseTotals(this.deps, context, scope, couponUses, recorded);
      return ok({
        period,
        generatedAt,
        currency,
        friends: friendReferralsOf({ ...counts, coupons }, recorded),
      });
    });
  }
}
