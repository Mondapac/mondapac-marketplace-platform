import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { backfillInvoiceTax, type InvoiceTaxBackfillDependencies } from '../courier-invoices-sync';
import {
  backfillDeliveryCosts,
  type DeliveryBackfillCounts,
  type DeliveryBackfillDependencies,
} from '../delivery-costs-sync';
import type { SourceUnavailable } from '../ports/report-sources';

export interface DeliveryCostHistoryCounts extends DeliveryBackfillCounts {
  /** Courier invoices recorded again for their total and tax (tax section, PR 2.2). */
  readonly invoices: number;
}

/**
 * `reporting.backfill-delivery-costs` (delivery cost report, PR 1.3): writes the next pages of the
 * delivery cost history, then of the courier invoices' tax. A failure of the first does not hold the
 * second back. Rule `system`.
 */
export class BackfillDeliveryCosts extends UseCase<
  Record<string, never>,
  DeliveryCostHistoryCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.backfill-delivery-costs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryBackfillDependencies & InvoiceTaxBackfillDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<DeliveryCostHistoryCounts, SourceUnavailable>> {
    const deliveries = await backfillDeliveryCosts(this.deps, context);
    const invoices = await backfillInvoiceTax(this.deps, context);
    if (!deliveries.ok) return deliveries;
    if (!invoices.ok) return invoices;
    return ok({
      ...deliveries.value,
      invoices: invoices.value.invoices,
      pages: deliveries.value.pages + invoices.value.pages,
      finished: deliveries.value.finished && invoices.value.finished,
    });
  }
}
