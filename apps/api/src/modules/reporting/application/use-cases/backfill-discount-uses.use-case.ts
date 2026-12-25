import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  backfillDiscountUses,
  type DiscountBackfillCounts,
  type DiscountUsesDependencies,
} from '../discount-uses-sync';
import type { SourceUnavailable } from '../ports/report-sources';

/**
 * `reporting.backfill-discount-uses` (marketing plan PR 0.8): writes the next pages of the
 * discounts used before reporting recorded them. Rule `system`.
 */
export class BackfillDiscountUses extends UseCase<
  Record<string, never>,
  DiscountBackfillCounts,
  SourceUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.backfill-discount-uses',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DiscountUsesDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<DiscountBackfillCounts, SourceUnavailable>> {
    return backfillDiscountUses(this.deps, context);
  }
}
