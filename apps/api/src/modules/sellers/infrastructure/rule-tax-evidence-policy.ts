import type { CallContext } from '@mondapac/shared-kernel';
import type { RetentionPeriods } from '../../../platform/retention/retention-periods';
import type { TaxEvidencePolicy } from '../application/ports/tax-evidence';

/**
 * {@link TaxEvidencePolicy} on the law and tax rule `tax-status-evidence` (ADR-0076). A Market without the
 * rule, a hold and a rule that cannot be read all keep every file.
 */
export class RuleTaxEvidencePolicy implements TaxEvidencePolicy {
  constructor(private readonly periods: Pick<RetentionPeriods, 'toDeleteBy'>) {}

  async retentionDays(context: CallContext): Promise<number | null> {
    return (await this.periods.toDeleteBy(context, 'tax-status-evidence'))?.retentionDays ?? null;
  }
}
