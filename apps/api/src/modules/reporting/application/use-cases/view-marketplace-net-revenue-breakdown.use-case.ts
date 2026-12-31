import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../../promotions';
import { REPORTING_DELIVERY_REPORT_VIEW } from '../../contracts/permissions';
import {
  coverageOf,
  netRevenueDeltasOf,
  netRevenueFigureOf,
  type NetRevenueCoverage,
  type NetRevenueDeltas,
  type NetRevenueFigure,
  type NetRevenueSums,
  type Withheld,
} from '../../domain/net-revenue-figure';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import {
  accountFeesBeside,
  readNetRevenuePeriod,
  type AccountFeesBeside,
  type NetRevenueKpiDependencies,
  type NetRevenuePeriod,
} from '../net-revenue-kpi-flow';

/** Net revenue of one of the two ranges, with how much of the range is in it. */
export interface RangeNetRevenue {
  readonly figure: NetRevenueFigure;
  /** Also there while the figure is withheld: "3 of 40 orders have all their costs". */
  readonly coverage: NetRevenueCoverage;
}

export interface NetRevenueBreakdownAnswer extends NetRevenuePeriod {
  readonly current: RangeNetRevenue;
  readonly previous: RangeNetRevenue;
  readonly deltas: NetRevenueDeltas;
  /**
   * How many courier deliveries behind the current delivery result still have an estimated cost;
   * null while the figure is withheld.
   */
  readonly estimatedDeliveries: number | null;
  /** Stripe's bills of the current range that no order carries, not in the figure; null: not known. */
  readonly accountFees: AccountFeesBeside | null;
}

const rangeOf = (sums: NetRevenueSums, gate: Withheld | null): RangeNetRevenue => ({
  figure: netRevenueFigureOf(sums, gate),
  coverage: coverageOf(sums.groups),
});

/**
 * `reporting.view-marketplace-net-revenue-breakdown` (net revenue, PR 3.1): Mondapac's net revenue of
 * the orders paid in a period, its seven parts, the take rate and which orders are left out and why.
 * The parts, their total and the reasons come from the seller ledger, the delivery costs and the
 * promotion spend, so the read needs the keys of all three together: with one missing nothing of it
 * is answered, and `reporting.view-marketplace-commission` is what is left. Only a platform admin
 * acting as themselves.
 */
export class ViewMarketplaceNetRevenueBreakdown extends UseCase<
  KpiInput,
  NetRevenueBreakdownAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-net-revenue-breakdown',
    rule: {
      kind: 'permissions',
      allOf: [
        COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
        REPORTING_DELIVERY_REPORT_VIEW.key,
        PROMOTIONS_PROMOTION_MANAGE.key,
      ],
    },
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
  ): Promise<Result<NetRevenueBreakdownAnswer, KpiFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const read = await readNetRevenuePeriod(this.deps, context, input, async (facts) => {
      const current = rangeOf(facts.current, facts.gate);
      const previous = rangeOf(facts.previous, facts.gate);
      return {
        current,
        previous,
        deltas: netRevenueDeltasOf(current.figure, previous.figure),
        estimatedDeliveries:
          current.figure.status === 'complete' ? await facts.estimatedDeliveries() : null,
      };
    });
    if (!read.ok) return read;
    const { answer, ...period } = read.value;
    const accountFees = await accountFeesBeside(
      this.deps,
      context,
      period.period.current,
      period.generatedAt,
    );
    return ok({ ...period, ...answer, accountFees });
  }
}
