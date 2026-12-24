import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { REPORTING_DELIVERY_REPORT_VIEW } from '../../contracts/permissions';
import { tallyOf, unplacedGroup, type DeliveryHistory } from '../../domain/delivery-report';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { historyOf, type DeliveryReportDependencies } from '../delivery-report-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

export interface DeliveryResultHighlight {
  readonly result: bigint;
  readonly deliveries: number;
  readonly previousResult: bigint;
  /** 0: there is no previous result to compare with. */
  readonly previousDeliveries: number;
  /** While unfinished, a range before `completeFrom` may miss deliveries. */
  readonly history: DeliveryHistory;
}

export type DeliveryResultAnswer = HighlightAnswer<DeliveryResultHighlight>;

/**
 * `reporting.view-marketplace-delivery-result` (analytics section, PR 1): what the
 * courier deliveries of the period earned or lost, the result of the delivery costs card, without its
 * other totals. No percentage: the result can cross zero. The report's protected key.
 */
export class ViewMarketplaceDeliveryResult extends UseCase<
  KpiInput,
  DeliveryResultAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-delivery-result',
    rule: { kind: 'permissions', allOf: [REPORTING_DELIVERY_REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<DeliveryResultAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('delivery-result', this.deps, context, input, async (period, currency) => {
      const { reader, zone } = this.deps;
      const current = { currency, range: period.current };
      const [now, unplaced, before, backfill] = await Promise.all([
        reader.totals(market, current),
        reader.unplacedCharges(market, current),
        reader.totals(market, { currency, range: period.previous }),
        reader.backfill(market),
      ]);
      const { figures } = tallyOf([
        ...now,
        ...unplaced.map(({ billed }) => unplacedGroup(null, billed)),
      ]);
      const previous = tallyOf(before).figures;
      return {
        result: figures.result,
        deliveries: figures.deliveries,
        previousResult: previous.result,
        previousDeliveries: previous.deliveries,
        history: historyOf(backfill, zone.zoneOf(market)),
      };
    });
  }
}
