import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { discountCostOf, type DiscountCost, type DiscountTotals } from '../../domain/discount-cost';
import { windowOf, type ResolvedPeriod } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { marketingSection, readRows, type MarketingDependencies } from '../marketing-flow';
import type { AdminKpiReader } from '../ports/admin-kpi-reader';
import type { DiscountSources } from '../ports/discount-sources';

export interface DiscountCostDependencies extends Omit<MarketingDependencies, 'sources'> {
  /** promotions' own totals, while the older uses are still being read. */
  readonly sources: DiscountSources;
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
 * not know refunds: the answer then says so. Keys `commission-payouts.settlement.view` and
 * `promotions.promotion.manage` (a promotions Viewer sees no spend), a platform admin acting as
 * themselves. `not-enough-data` below five discounted orders.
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
      const [recorded, sales] = await Promise.all([
        readRows(this.deps, context, async (reader) =>
          (await reader.historyRead(market))
            ? Promise.all([
                reader.discountTotals(market, currency, period.current),
                reader.discountTotals(market, currency, period.previous),
              ])
            : null,
        ),
        readRows({ ...this.deps, reader: this.deps.sales }, context, (reader) =>
          reader.dailyTotals(market, currency, period.current),
        ),
      ]);
      const gmv = sales.days.reduce((sum, day) => sum + day.goodsAmount, 0n);
      const answer = (current: DiscountTotals, previous: DiscountTotals) =>
        ok({
          period,
          generatedAt: scope.generatedAt,
          currency,
          cost: discountCostOf(current, previous, gmv),
        });
      if (recorded !== null) return answer(...recorded);
      const [current, previous] = await Promise.all([
        this.deps.sources.totalsOf(context, currency, windowOf(period.current, zone)),
        this.deps.sources.totalsOf(context, currency, windowOf(period.previous, zone)),
      ]);
      if (!current.ok) return err(current.error);
      if (!previous.ok) return err(previous.error);
      return answer(current.value, previous.value);
    });
  }
}
