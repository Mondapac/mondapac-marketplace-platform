import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { Logger } from '@nestjs/common';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { topCategoriesOf, type OtherCategories, type TopCategoryRow } from '../../domain/admin-kpi';
import type { ResolvedPeriod } from '../../domain/period';
import {
  resolveKpiPeriod,
  type AdminKpiDependencies,
  type KpiFailure,
  type KpiInput,
} from '../admin-kpi-flow';

/** The dashboard table never shows more than five rows (design section 6). */
export const TOP_CATEGORIES_LIMIT = 5;

export interface TopCategoriesAnswer {
  readonly period: ResolvedPeriod;
  readonly currency: string;
  readonly generatedAt: Temporal.Instant;
  /** Biggest sales first, at most {@link TOP_CATEGORIES_LIMIT}; empty when nothing sold. */
  readonly rows: readonly TopCategoryRow[];
  /** Every other category together; null when neither period sold anything outside the rows. */
  readonly other: OtherCategories | null;
}

const logger = new Logger('ViewMarketplaceTopCategories');

/**
 * `reporting.view-marketplace-top-categories` (dashboards upgrade phase 5): the five categories
 * with the most goods sold in a period (gross, with GST), each beside its own sales in the period before, and
 * every other category as one figure. Money, so the key is the ledger's
 * `commission-payouts.settlement.view` like the GMV card, and only a platform admin acting as
 * themselves. Category ids only: the dashboard joins the names through `catalog`. The nil UUID is
 * goods whose category could not be read.
 */
export class ViewMarketplaceTopCategories extends UseCase<
  KpiInput,
  TopCategoriesAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-top-categories',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminKpiDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<TopCategoriesAnswer, KpiFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { deps } = this;
    const now = deps.clock.now();
    const resolved = resolveKpiPeriod(deps, context, input.period, now);
    if (!resolved.ok) return resolved;
    const period = resolved.value;
    const currency = deps.zone.currencyOf(context.market);
    try {
      const unit = await deps.unitOfWork.run(
        context.market,
        async () => {
          const { market } = context;
          const { reader } = deps;
          const soldIn = async (range: typeof period.current): Promise<bigint> =>
            (await reader.categorySales(market, currency, range, null)).salesAmount;
          const top = await reader.topCategories(
            market,
            currency,
            period.current,
            TOP_CATEGORIES_LIMIT,
          );
          return ok(
            topCategoriesOf({
              top,
              total: await soldIn(period.current),
              // The same categories, not that period's own top five.
              previousOfTop: await reader.categorySalesOf(
                market,
                currency,
                period.previous,
                top.map((row) => row.categoryId),
              ),
              previousTotal: await soldIn(period.previous),
            }),
          );
        },
        { readOnly: true },
      );
      if (!unit.ok) return err({ code: 'access.unavailable' });
      return ok({ period, currency, generatedAt: now, ...unit.value });
    } catch (error) {
      logger.warn({
        msg: 'reporting.top-categories.read-failed',
        thrown:
          error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
            ? error.constructor.name
            : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
