import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { COUPON_ENDS_SOON_DAYS, PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { couponUseOf, type CouponUse } from '../../domain/coupons';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { costTotals, couponUseTotals, type CostTotalsDependencies } from '../cost-totals';
import { marketingSection, type MarketingDependencies } from '../marketing-flow';

export interface CouponsDependencies extends Omit<MarketingDependencies, 'sources'> {
  readonly sources: CostTotalsDependencies['sources'];
  readonly coupons: Pick<MarketingDependencies['sources'], 'couponFigures'>;
}

export interface CouponsAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  /** What "ends soon" means, in days. */
  readonly endsSoonDays: number;
  readonly coupons: CouponUse;
}

/**
 * `reporting.view-marketplace-coupons` (marketing plan PR 1.6): how codes and coupons did in the
 * period. Their uses and cost are the coupons row of `reporting.view-marketplace-discount-cost`,
 * from the same totals; what ended unused, what is ready now and which uses were an apology come
 * from promotions. Keys `commission-payouts.settlement.view` and `promotions.promotion.manage`, a
 * platform admin acting as themselves; promotions leaves the apologies out for a caller without
 * `promotions.promotion.view`.
 */
export class ViewMarketplaceCoupons extends UseCase<KpiInput, CouponsAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-coupons',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<CouponsAnswer, KpiFailure>> {
    return marketingSection('coupons', this.deps, context, input, async (scope) => {
      const { period, currency, zone } = scope;
      const [totals, figures] = await Promise.all([
        costTotals(this.deps, context, scope),
        this.deps.coupons.couponFigures(context, currency, windowOf(period.current, zone)),
      ]);
      if (!totals.ok) return err(totals.error);
      if (!figures.ok) return err(figures.error);
      const { current, previous, recorded } = totals.value;
      const { apologyUses, ...counts } = figures.value;
      return ok({
        period,
        generatedAt: scope.generatedAt,
        currency,
        endsSoonDays: COUPON_ENDS_SOON_DAYS,
        coupons: couponUseOf({
          current: current.codes,
          previous: previous.codes,
          counts,
          apology:
            apologyUses === null
              ? null
              : await couponUseTotals(this.deps, context, scope, apologyUses, recorded),
          refundsCounted: recorded,
        }),
      });
    });
  }
}
