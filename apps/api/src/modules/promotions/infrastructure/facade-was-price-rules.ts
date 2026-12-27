import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { WasPriceRules } from '../application/ports/was-price-rules';
import type { WasPriceRule } from '../domain/was-price';

/** {@link WasPriceRules} on the law and tax rule `was-price` (ADR-0076). */
export class FacadeWasPriceRules implements WasPriceRules {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async inForce(context: CallContext): Promise<WasPriceRule | null> {
    const rule = await this.settings.lawRule(context, 'was-price');
    return rule.ok ? (rule.value?.values ?? null) : null;
  }
}
