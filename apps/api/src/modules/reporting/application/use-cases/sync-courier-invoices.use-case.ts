import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncCourierInvoices,
  type CourierInvoicesDependencies,
  type CourierInvoiceSyncCounts,
} from '../courier-invoices-sync';
import type { SourceUnavailable } from '../ports/report-sources';

/**
 * `reporting.sync-courier-invoices` (delivery cost report, PR 3.3): reads again the cost of the next
 * deliveries on the courier invoices that changed. Rule `system`.
 */
export class SyncCourierInvoices extends UseCase<
  Record<string, never>,
  CourierInvoiceSyncCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.sync-courier-invoices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoicesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<CourierInvoiceSyncCounts, SourceUnavailable>> {
    return syncCourierInvoices(this.deps, context);
  }
}
