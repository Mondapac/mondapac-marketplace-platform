import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  backfillNetRevenue,
  type NetRevenueBackfillDependencies,
  type NetRevenueBackfillCounts,
} from '../order-net-revenue-backfill';
import type { SourceUnavailable } from '../ports/report-sources';

/**
 * `reporting.backfill-net-revenue` (net revenue, PR 2.2): writes the next pages of the net revenue history,
 * orders and credits. Rule `system`.
 */
export class BackfillNetRevenue extends UseCase<
  Record<string, never>,
  NetRevenueBackfillCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.backfill-net-revenue',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: NetRevenueBackfillDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<NetRevenueBackfillCounts, SourceUnavailable>> {
    return backfillNetRevenue(this.deps, context);
  }
}
