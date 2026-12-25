import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncDiscountUses,
  type DiscountSyncCounts,
  type DiscountUsesDependencies,
} from '../discount-uses-sync';
import type { SourceUnavailable } from '../ports/report-sources';
import { RECONCILE_DAYS } from '../report-facts-sync';

/** `recent` overlaps the runs before it widely; `week` is the nightly repair. */
export const DISCOUNT_SYNC_HOURS = { recent: 3, week: 24 * RECONCILE_DAYS } as const;
export type DiscountSyncSpan = keyof typeof DISCOUNT_SYNC_HOURS;

interface Input {
  readonly span: DiscountSyncSpan;
  /** The job's name, for the logs. */
  readonly job: string;
}

/**
 * `reporting.sync-discount-uses` (marketing plan PR 0.8): records the discounts of the orders paid,
 * cancelled or refunded in the last hours, or in the last seven days. Rule `system`.
 */
export class SyncDiscountUses extends UseCase<Input, DiscountSyncCounts, SourceUnavailable> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.sync-discount-uses',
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
    input: Input,
  ): Promise<Result<DiscountSyncCounts, SourceUnavailable>> {
    return syncDiscountUses(this.deps, context, DISCOUNT_SYNC_HOURS[input.span], input.job);
  }
}
