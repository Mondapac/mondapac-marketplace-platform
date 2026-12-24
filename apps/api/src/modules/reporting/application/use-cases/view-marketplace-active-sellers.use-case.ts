import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import { activeSellersHighlightOf, type ActiveSellersHighlight } from '../../domain/highlights';
import type { AdminKpiDependencies, KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

export type ActiveSellersAnswer = HighlightAnswer<ActiveSellersHighlight>;

/**
 * `reporting.view-marketplace-active-sellers` (analytics section, PR 1): how many
 * sellers had a paid seller order, now and in the period before. A count, never a seller.
 */
export class ViewMarketplaceActiveSellers extends UseCase<
  KpiInput,
  ActiveSellersAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-active-sellers',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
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
  ): Promise<Result<ActiveSellersAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('active-sellers', this.deps, context, input, async (period, currency) => {
      const [now, before] = await Promise.all([
        this.deps.reader.sellersWithOrders(market, currency, period.current),
        this.deps.reader.sellersWithOrders(market, currency, period.previous),
      ]);
      return activeSellersHighlightOf(now, before);
    });
  }
}
