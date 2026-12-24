import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  reconcileCourierInvoices,
  type CourierInvoicesDependencies,
} from '../courier-invoices-sync';
import { reconcileDeliveryCosts, type DeliveryReconcileCounts } from '../delivery-costs-sync';
import type { SourceUnavailable } from '../ports/report-sources';
import { RECONCILE_DAYS } from '../report-facts-sync';

type ReconcileCounts = DeliveryReconcileCounts & { readonly invoices: number };

/**
 * `reporting.reconcile-delivery-costs` (delivery cost report, PR 1.3): the nightly reconcile of the
 * delivery costs. Rule `system`. Reads again what ordering, shipping and the refunds changed in the
 * last seven days, and every delivery whose cost is still open: a fleet fee, a booking whose note
 * failed and a problem an admin closed reach reporting only here. Then the courier invoices that
 * changed in those days.
 */
export class ReconcileDeliveryCosts extends UseCase<
  Record<string, never>,
  ReconcileCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.reconcile-delivery-costs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoicesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ReconcileCounts, SourceUnavailable>> {
    const to = this.deps.clock.now();
    const from = to.subtract(Temporal.Duration.from({ hours: 24 * RECONCILE_DAYS }));
    const window = { from, to };
    const deliveries = await reconcileDeliveryCosts(this.deps, context, window);
    if (!deliveries.ok) return deliveries;
    const invoices = await reconcileCourierInvoices(this.deps, context, window);
    return invoices.ok ? ok({ ...deliveries.value, invoices: invoices.value }) : invoices;
  }
}
