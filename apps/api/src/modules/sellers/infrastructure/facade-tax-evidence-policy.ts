import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { TaxEvidencePolicy } from '../application/ports/tax-evidence';

/**
 * {@link TaxEvidencePolicy} on the law and tax rule `tax-status-evidence` (ADR-0076). A Market without the rule
 * and a rule that cannot be read both keep every file.
 */
export class FacadeTaxEvidencePolicy implements TaxEvidencePolicy {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async retentionDays(context: CallContext): Promise<number | null> {
    const rule = await this.settings.lawRule(context, 'tax-status-evidence');
    return rule.ok ? (rule.value?.values.retentionDays ?? null) : null;
  }
}
