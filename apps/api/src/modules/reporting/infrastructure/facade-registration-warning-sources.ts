import type { CallContext, Clock, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import type { SellerTaxRegistrationReader } from '../../sellers/contracts/seller-tax-registration.contract';
import type { SettingsFacade } from '../../settings';
import type { RegistrationWarningSources } from '../application/ports/registration-warning-sources';
import type { RegistrationWarningRule } from '../domain/registration-warning';

/**
 * {@link RegistrationWarningSources} on the owners' contracts. It is the one reader of a registration
 * outside `tax` (ADR-0073 decision 2.1, as amended by PR 4.2): it learns the acting seller's own answer,
 * for the seller's own page, and works out no tax with it.
 */
export class FacadeRegistrationWarningSources implements RegistrationWarningSources {
  constructor(
    private readonly settings: Pick<SettingsFacade, 'lawRule'>,
    private readonly registrations: SellerTaxRegistrationReader,
    private readonly sellers: Pick<SellersFacade, 'operatingZones'>,
    private readonly clock: Clock,
  ) {}

  async rule(context: CallContext): Promise<RegistrationWarningRule | null> {
    const rule = await this.settings.lawRule(context, 'seller-registration-warning');
    if (!rule.ok) throw new Error('the seller registration warning rule cannot be read');
    return rule.value?.values ?? null;
  }

  async registered(context: CallContext, sellerId: Id<'Seller'>): Promise<boolean | null> {
    const read = await this.registrations.taxRegistrationOf(context, [sellerId], this.clock.now());
    const answer = read.ok ? read.value.get(sellerId) : undefined;
    if (answer === undefined) throw new Error('the seller registration cannot be read');
    return answer.registered;
  }

  async zoneOf(context: CallContext, sellerId: Id<'Seller'>): Promise<string | null> {
    const zones = await this.sellers.operatingZones(context, [sellerId]);
    if (!zones.ok) throw new Error('the seller zone cannot be read');
    return zones.value.get(sellerId) ?? null;
  }
}
