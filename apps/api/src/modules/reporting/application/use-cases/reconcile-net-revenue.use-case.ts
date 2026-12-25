import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  reconcileNetRevenue,
  type NetRevenueReconcileDependencies,
  type NetRevenueReconcileCounts,
} from '../order-net-revenue-reconcile';
import type { SourceUnavailable } from '../ports/report-sources';

/**
 * `reporting.reconcile-net-revenue` (net revenue, PR 2.2): the nightly check of net revenue. Reads the
 * orders and credits that may have changed again from their owners and repairs what differs. Rule
 * `system`.
 */
export class ReconcileNetRevenue extends UseCase<
  Record<string, never>,
  NetRevenueReconcileCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.reconcile-net-revenue',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: NetRevenueReconcileDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<NetRevenueReconcileCounts, SourceUnavailable>> {
    return reconcileNetRevenue(this.deps, context);
  }
}
