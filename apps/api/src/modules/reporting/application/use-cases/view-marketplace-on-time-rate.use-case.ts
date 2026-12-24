import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import { operationsOf } from '../../domain/admin-kpi';
import { onTimeHighlightOf, type OnTimeHighlight } from '../../domain/highlights';
import type { AdminKpiDependencies, KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

export type OnTimeRateAnswer = HighlightAnswer<OnTimeHighlight>;

/**
 * `reporting.view-marketplace-on-time-rate` (analytics section, PR 1): the share of the
 * shipped seller orders that left by their promise, the on-time rate of the operations card, without
 * its series. Counts only.
 */
export class ViewMarketplaceOnTimeRate extends UseCase<KpiInput, OnTimeRateAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-on-time-rate',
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
  ): Promise<Result<OnTimeRateAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('on-time-rate', this.deps, context, input, async (period, currency) => {
      const [now, before] = await Promise.all([
        this.deps.reader.dailyTotals(market, currency, period.current),
        this.deps.reader.dailyTotals(market, currency, period.previous),
      ]);
      return onTimeHighlightOf(operationsOf(now.days), operationsOf(before.days));
    });
  }
}
