import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { topCategoryHighlightOf, type TopCategoryHighlight } from '../../domain/highlights';
import type { AdminKpiDependencies, KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

export type TopCategoryAnswer = HighlightAnswer<TopCategoryHighlight>;

/**
 * `reporting.view-marketplace-top-category` (analytics section, PR 1): the category
 * with the most goods sold and its share of the sales, against the share it had in the period before.
 * Money, so the ledger's key. The dashboard joins the name through `catalog`.
 */
export class ViewMarketplaceTopCategory extends UseCase<KpiInput, TopCategoryAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-top-category',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminKpiDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<TopCategoryAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('top-category', this.deps, context, input, async (period, currency) => {
      const { reader } = this.deps;
      const [[top], total, previousTotal] = await Promise.all([
        reader.topCategories(market, currency, period.current, 1),
        reader.categorySales(market, currency, period.current, null),
        reader.categorySales(market, currency, period.previous, null),
      ]);
      const previousOfTop =
        top === undefined
          ? { salesAmount: 0n, orders: 0 }
          : await reader.categorySales(market, currency, period.previous, top.categoryId);
      return topCategoryHighlightOf(top ?? null, total, previousOfTop, previousTotal);
    });
  }
}
