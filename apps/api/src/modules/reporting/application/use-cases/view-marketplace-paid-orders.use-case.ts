import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import type { PaidOrdersOfRange } from '../../domain/highlights';
import { windowOf } from '../../domain/period';
import type { AdminKpiDependencies, KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

export interface PaidOrdersHighlight {
  readonly current: PaidOrdersOfRange;
  readonly previous: PaidOrdersOfRange;
}

export type PaidOrdersAnswer = HighlightAnswer<PaidOrdersHighlight>;

/**
 * `reporting.view-marketplace-paid-orders` (analytics section, PR 1): the paid
 * seller orders of the period and of the one before, each with the instants its days cover. What the
 * dashboard divides the chargebacks by; the same count as the orders-by-status card.
 */
export class ViewMarketplacePaidOrders extends UseCase<KpiInput, PaidOrdersAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-paid-orders',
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
  ): Promise<Result<PaidOrdersAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('paid-orders', this.deps, context, input, async (period, currency) => {
      const { reader, zone } = this.deps;
      const [paid, previousPaid] = await Promise.all([
        reader.paidSellerOrders(market, currency, period.current),
        reader.paidSellerOrders(market, currency, period.previous),
      ]);
      const timeZone = zone.zoneOf(market);
      return {
        current: { window: windowOf(period.current, timeZone), paid },
        previous: { window: windowOf(period.previous, timeZone), paid: previousPaid },
      };
    });
  }
}
