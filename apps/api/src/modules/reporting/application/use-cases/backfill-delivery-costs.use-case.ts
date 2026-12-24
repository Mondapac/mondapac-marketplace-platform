import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  backfillDeliveryCosts,
  type DeliveryBackfillCounts,
  type DeliveryBackfillDependencies,
} from '../delivery-costs-sync';
import type { SourceUnavailable } from '../ports/report-sources';

/**
 * `reporting.backfill-delivery-costs` (delivery cost report, PR 1.3): writes the next pages of the
 * delivery cost history. Rule `system`.
 */
export class BackfillDeliveryCosts extends UseCase<
  Record<string, never>,
  DeliveryBackfillCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.backfill-delivery-costs',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryBackfillDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<DeliveryBackfillCounts, SourceUnavailable>> {
    return backfillDeliveryCosts(this.deps, context);
  }
}
