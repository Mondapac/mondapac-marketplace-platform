import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../../marketing';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import { shopReferralsOf, type ShopReferrals } from '../../domain/referrals';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { marketingSection, type MarketingDependencies } from '../marketing-flow';
import type { CampaignSources } from '../ports/campaign-sources';
import type { DiscountSources } from '../ports/discount-sources';

export interface ShopReferralsDependencies extends Pick<MarketingDependencies, 'zone' | 'clock'> {
  readonly sources: Pick<CampaignSources, 'shopReferrals'>;
  readonly rewards: Pick<DiscountSources, 'rewardsOf'>;
}

export interface ShopReferralsAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly shops: ShopReferrals;
}

/**
 * `reporting.view-marketplace-shop-referrals` (marketing plan PR 3.10): the shops that shops brought
 * in the period, those that reached their goal, and those held now, as marketing tells them; the
 * commission not taken is the one of the marketing cost, from the seller ledger. Keys
 * `commission-payouts.settlement.view`, `promotions.promotion.manage` and
 * `marketing.seller-referral.view`, a platform admin acting as themselves.
 */
export class ViewMarketplaceShopReferrals extends UseCase<
  KpiInput,
  ShopReferralsAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-shop-referrals',
    rule: {
      kind: 'permissions',
      allOf: [
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
        MARKETING_SELLER_REFERRAL_VIEW.key,
      ],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShopReferralsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<ShopReferralsAnswer, KpiFailure>> {
    return marketingSection('shop-referrals', this.deps, context, input, async (scope) => {
      const { period, currency, zone, generatedAt } = scope;
      const window = windowOf(period.current, zone);
      const [figures, rewards] = await Promise.all([
        this.deps.sources.shopReferrals(context, window),
        this.deps.rewards.rewardsOf(context, currency, window),
      ]);
      if (!figures.ok) return err(figures.error);
      if (!rewards.ok) return err(rewards.error);
      return ok({
        period,
        generatedAt,
        currency,
        shops: shopReferralsOf(figures.value, rewards.value),
      });
    });
  }
}
