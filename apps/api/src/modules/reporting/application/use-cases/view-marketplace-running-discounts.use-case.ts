import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE, type RunningDiscount } from '../../../promotions';
import type { ResolvedPeriod } from '../../domain/period';
import {
  bySales,
  MAX_RUNNING_ROWS,
  mergeFreeDelivery,
  runningFiguresOf,
  type RunningFigures,
} from '../../domain/running-discounts';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { marketingSection, readRows, type MarketingDependencies } from '../marketing-flow';

/** A discount running now, as promotions tells it, with what it did in the period. */
export interface RunningDiscountRow {
  readonly discount: RunningDiscount;
  readonly figures: RunningFigures;
}

export interface RunningDiscountsAnswer {
  readonly period: ResolvedPeriod;
  readonly generatedAt: Temporal.Instant;
  readonly currency: string;
  /** Every discount running now, also those without a row here. */
  readonly running: number;
  /** At most {@link MAX_RUNNING_ROWS}, by their sales of the period, the largest first. */
  readonly rows: readonly RunningDiscountRow[];
}

/**
 * `reporting.view-marketplace-running-discounts` (marketing plan PR 0.8): the discounts running now
 * (promotions) that sold the most in the period (`reporting.discount_uses`). A seller order with two
 * discounts counts for both, so the rows do not add up to the marketplace's sales. Keys
 * `commission-payouts.settlement.view` and `promotions.promotion.manage`, a platform admin acting as
 * themselves.
 */
export class ViewMarketplaceRunningDiscounts extends UseCase<
  KpiInput,
  RunningDiscountsAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-running-discounts',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<RunningDiscountsAnswer, KpiFailure>> {
    const { market } = context;
    return marketingSection('running-discounts', this.deps, context, input, async (scope) => {
      const { period, currency } = scope;
      const [read, historyRead] = await readRows(this.deps, context, (reader) =>
        Promise.all([
          reader.salesByDiscount(market, currency, period.current),
          reader.historyRead(market),
        ]),
      );
      const ranked = bySales(mergeFreeDelivery(read));
      const running = await this.deps.sources.running(
        context,
        ranked.map((row) => row.key),
        MAX_RUNNING_ROWS,
      );
      if (!running.ok) return running;
      const salesOf = new Map(ranked.map((row) => [row.key, row]));
      return ok({
        period,
        generatedAt: scope.generatedAt,
        currency,
        running: running.value.running,
        rows: running.value.items.map((discount) => ({
          discount,
          figures: runningFiguresOf(salesOf.get(discount.key), historyRead),
        })),
      });
    });
  }
}
