import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OwnTaxStatusFacade } from '../../tax/contracts/own-tax-status.contract';
import type { PayoutPrerequisites } from '../application/ports/payout-gateways';

/**
 * No real payout is sent while Mondapac's own tax status is unknown (ADR-0073 decision 6.3): with the
 * live provider that answers `unavailable`, so the run decides nothing and tries again. Payouts of the
 * provider's test mode do not ask and go on. While real payouts are not open at all (ADR-0086 decision 4)
 * the answer is the same: the money stays with the platform and the next run asks again. Whatever checks `others` makes stay as they are.
 */
export class OwnTaxStatusPrerequisite implements PayoutPrerequisites {
  constructor(
    private readonly providerLive: () => boolean,
    private readonly tax: OwnTaxStatusFacade,
    private readonly others: PayoutPrerequisites,
    private readonly livePayoutsOpen: boolean,
  ) {}

  async check(context: CallContext, sellerId: Id<'Seller'>) {
    if (this.providerLive()) {
      if (!this.livePayoutsOpen) return 'unavailable' as const;
      const status = await this.tax.ownTaxStatus(context);
      if (!status.ok || status.value === 'unknown') return 'unavailable' as const;
    }
    return this.others.check(context, sellerId);
  }
}
