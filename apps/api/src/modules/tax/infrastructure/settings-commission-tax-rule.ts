import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { CommissionTaxRule } from '../application/ports/commission-tax-rule';
import type { CommissionTaxMethod } from '../domain/commission-tax';

/** {@link CommissionTaxRule} on the law and tax rule `commission-tax` (ADR-0076). */
export class SettingsCommissionTaxRule implements CommissionTaxRule {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async inForce(context: CallContext): Promise<CommissionTaxMethod> {
    const rule = await this.settings.lawRule(context, 'commission-tax');
    if (!rule.ok) throw new Error('the commission tax rule cannot be read');
    if (rule.value === null) throw new Error('the Market has no commission tax rule');
    return rule.value.values.commissionTax;
  }
}
