import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { PlatformDiscountTaxRule } from '../application/ports/platform-discount-tax-rule';
import type { PlatformDiscountTax } from '../domain/discounts';

/** {@link PlatformDiscountTaxRule} on the law and tax rule `platform-discount-tax` (ADR-0076). */
export class FacadePlatformDiscountTaxRule implements PlatformDiscountTaxRule {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async inForce(context: CallContext): Promise<PlatformDiscountTax> {
    const rule = await this.settings.lawRule(context, 'platform-discount-tax');
    if (!rule.ok) throw new Error('the platform discount tax rule cannot be read');
    if (rule.value === null) throw new Error('the Market has no platform discount tax rule');
    return rule.value.values.taxableAmount;
  }
}
