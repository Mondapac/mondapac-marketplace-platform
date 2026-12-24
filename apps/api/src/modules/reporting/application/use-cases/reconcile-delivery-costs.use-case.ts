import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  reconcileDeliveryCosts,
  type DeliveryCostsDependencies,
  type DeliveryReconcileCounts,
} from '../delivery-costs-sync';
import type { SourceUnavailable } from '../ports/report-sources';
import { RECONCILE_DAYS } from '../report-facts-sync';

/**
 * `reporting.reconcile-delivery-costs` (delivery cost report, PR 1.3): the nightly reconcile of the
 * delivery costs. Rule `system`. Reads again what ordering, shipping and the refunds changed in the
 * last seven days, and every delivery whose cost is still open: a fleet fee, a booking whose note
 * failed and a problem an admin closed reach reporting only here.
 */
export class ReconcileDeliveryCosts extends UseCase<
  Record<string, never>,
  DeliveryReconcileCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.reconcile-delivery-costs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryCostsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<DeliveryReconcileCounts, SourceUnavailable>> {
    const to = this.deps.clock.now();
    const from = to.subtract(Temporal.Duration.from({ hours: 24 * RECONCILE_DAYS }));
    return reconcileDeliveryCosts(this.deps, context, { from, to });
  }
}
