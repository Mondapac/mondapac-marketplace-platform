import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import {
  commissionDeltaOf,
  commissionOf,
  type RangeCommission,
} from '../../domain/net-revenue-figure';
import type { Delta } from '../../domain/period';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import {
  readNetRevenuePeriod,
  type NetRevenueKpiDependencies,
  type NetRevenuePeriod,
} from '../net-revenue-kpi-flow';

export interface MarketplaceCommissionAnswer extends NetRevenuePeriod {
  readonly current: RangeCommission;
  readonly previous: RangeCommission;
  readonly change: Delta;
}

/**
 * `reporting.view-marketplace-commission` (net revenue, PR 3.1): Mondapac's commission on the orders
 * paid in a period, after what refunds gave back, for an admin who does not hold every key of
 * `reporting.view-marketplace-net-revenue-breakdown`. It answers nothing of the other parts: no
 * amount, no reason an order is left out, no name of what is missing. Key
 * `commission-payouts.settlement.view`, only a platform admin acting as themselves.
 */
export class ViewMarketplaceCommission extends UseCase<
  KpiInput,
  MarketplaceCommissionAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-commission',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: NetRevenueKpiDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<MarketplaceCommissionAnswer, KpiFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const read = await readNetRevenuePeriod(this.deps, context, input, (facts) => {
      const current = commissionOf(facts.current, facts.gate);
      const previous = commissionOf(facts.previous, facts.gate);
      return { current, previous, change: commissionDeltaOf(current.figure, previous.figure) };
    });
    if (!read.ok) return read;
    const { answer, ...period } = read.value;
    return ok({ ...period, ...answer });
  }
}
