import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { discountCostOf, type DiscountCost, type OtherCosts } from '../../domain/discount-cost';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { costTotals, type CostTotalsDependencies } from '../cost-totals';
import { marketingSection, readRows, type MarketingDependencies } from '../marketing-flow';
import type { AdminKpiReader } from '../ports/admin-kpi-reader';

export interface DiscountCostDependencies
  extends CostTotalsDependencies, Pick<MarketingDependencies, 'zone' | 'clock'> {
  readonly sales: Pick<AdminKpiReader, 'dailyTotals'>;
}

export interface DiscountCostAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  readonly cost: DiscountCost;
}

/**
 * `reporting.view-marketplace-discount-cost` (dashboards v2, phase 2): what the discounts of the
 * orders paid in the period's Market days cost, who funded them (Mondapac or the sellers), by kind,
 * against the period before and against the period's GMV, less what cancelled orders and the
 * sellers' refunds gave back (marketing plan PR 0.8; `reporting.discount_uses`). Until that table
 * holds the older uses the totals come from promotions (`promotions.sum-discount-cost`), which does
 * not know refunds: the answer then says so. The commission not taken because of a shop referral (PR
 * 3.6) is a kind of its own, read from the seller ledger; so are rewards taken with points (PR 6.3), whose
 * store credits are read from the wallet. Keys `commission-payouts.settlement.view` and
 * `promotions.promotion.manage` (a promotions Viewer sees no spend), a platform admin acting as
 * themselves. `not-enough-data` below five discounted orders; without any, below five orders with a
 * commission reward, and without those below five credits.
 */
export class ViewMarketplaceDiscountCost extends UseCase<KpiInput, DiscountCostAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-discount-cost',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DiscountCostDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<DiscountCostAnswer, KpiFailure>> {
    const { market } = context;
    return marketingSection('discount-cost', this.deps, context, input, async (scope) => {
      const { period, currency, zone } = scope;
      const { sources } = this.deps;
      const otherCosts = async (
        range: typeof period.current,
      ): Promise<Result<OtherCosts, KpiFailure>> => {
        const window = windowOf(range, zone);
        const [rewards, pointsCredits] = await Promise.all([
          sources.rewardsOf(context, currency, window),
          sources.pointsCreditsOf(context, currency, window),
        ]);
        if (!rewards.ok) return err(rewards.error);
        if (!pointsCredits.ok) return err(pointsCredits.error);
        return ok({ rewards: rewards.value, pointsCredits: pointsCredits.value });
      };
      const [totals, current, previous, sales] = await Promise.all([
        costTotals(this.deps, context, scope),
        otherCosts(period.current),
        otherCosts(period.previous),
        readRows({ ...this.deps, reader: this.deps.sales }, context, (reader) =>
          reader.dailyTotals(market, currency, period.current),
        ),
      ]);
      const gmv = sales.days.reduce((sum, day) => sum + day.goodsAmount, 0n);
      if (!totals.ok) return totals;
      // Without them the total would look right and be too low.
      if (!current.ok) return err(current.error);
      if (!previous.ok) return err(previous.error);
      return ok({
        period,
        generatedAt: scope.generatedAt,
        currency,
        cost: discountCostOf(
          totals.value.current,
          totals.value.previous,
          { current: current.value, previous: previous.value },
          gmv,
        ),
      });
    });
  }
}
