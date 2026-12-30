import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { PayoutAccountPolicy } from '../application/ports/payout-account-cases';
import type { PayoutAccountRule } from '../domain/payout-account-case';

const NOTHING: PayoutAccountRule = {
  whenMissing: 'nothing',
  stopDays: 30,
  reminderDays: 7,
  reviewDays: 60,
};

/** {@link PayoutAccountPolicy} on the law and tax rule `seller-payout-account` (ADR-0076). */
export class FacadePayoutAccountPolicy implements PayoutAccountPolicy {
  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async rule(context: CallContext): Promise<PayoutAccountRule> {
    const rule = await this.settings.lawRule(context, 'seller-payout-account');
    if (!rule.ok) throw new Error('the rule seller-payout-account cannot be read');
    return rule.value?.values ?? NOTHING;
  }
}
