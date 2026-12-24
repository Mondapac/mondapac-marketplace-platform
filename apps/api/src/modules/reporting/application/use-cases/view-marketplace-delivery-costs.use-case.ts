import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_DELIVERY_REPORT_VIEW } from '../../contracts/permissions';
import { freeDeliveryRows, tallyOf, unplacedGroup } from '../../domain/delivery-report';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import {
  historyOf,
  readDeliveryPeriod,
  summaryOf,
  type DeliveryPeriod,
  type DeliveryReportDependencies,
  type DeliverySummary,
} from '../delivery-report-flow';

export interface DeliveryCostsAnswer extends DeliveryPeriod {
  readonly summary: DeliverySummary;
}

/**
 * `reporting.view-marketplace-delivery-costs` (delivery cost report, PR 1.4): the dashboard card's
 * figures, the totals of `reporting.view-delivery-report` for the same period without its days,
 * breakdowns and losses. The same key and actor rule.
 */
export class ViewMarketplaceDeliveryCosts extends UseCase<
  KpiInput,
  DeliveryCostsAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-delivery-costs',
    rule: { kind: 'permissions', allOf: [REPORTING_DELIVERY_REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryReportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<DeliveryCostsAnswer, KpiFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { reader } = this.deps;
    const { market } = context;
    const read = await readDeliveryPeriod(
      this.deps,
      context,
      input,
      async (current, previous, zone) => {
        const [now, unplaced, before, free, backfill] = await Promise.all([
          reader.totals(market, current),
          reader.unplacedCharges(market, current),
          reader.totals(market, previous),
          reader.freeDelivery(market, current),
          reader.backfill(market),
        ]);
        return summaryOf(
          tallyOf([...now, ...unplaced.map(({ billed }) => unplacedGroup(null, billed))]),
          tallyOf(before).figures,
          freeDeliveryRows(free),
          historyOf(backfill, zone),
        );
      },
    );
    if (!read.ok) return read;
    const { answer, ...period } = read.value;
    return ok({ ...period, summary: answer });
  }
}
