import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { TermsAcceptancePolicy } from '../application/ports/terms-requests';
import type { TermsAcceptanceRule } from '../domain/terms-request';

const NOT_ASKED: TermsAcceptanceRule = { whenNew: 'not-asked', acceptDays: 30, reminderDays: 7 };

/** {@link TermsAcceptancePolicy} on the law and tax rule `seller-terms-acceptance` (ADR-0076). */
export class FacadeTermsAcceptancePolicy implements TermsAcceptancePolicy {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async rule(context: CallContext): Promise<TermsAcceptanceRule> {
    const rule = await this.settings.lawRule(context, 'seller-terms-acceptance');
    if (!rule.ok) throw new Error('the rule seller-terms-acceptance cannot be read');
    return rule.value?.values ?? NOT_ASKED;
  }
}
