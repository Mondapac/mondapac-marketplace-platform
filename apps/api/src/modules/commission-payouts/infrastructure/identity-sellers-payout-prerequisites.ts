import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellerOwnerSecondFactorReader } from '../../identity/contracts/seller-owner-second-factor.contract';
import type { SellerBusinessRecheckReader } from '../../sellers/contracts/seller-business-recheck.contract';
import type { PayoutPrerequisites, PrerequisiteAnswer } from '../application/ports/payout-gateways';

/**
 * {@link PayoutPrerequisites} on the restricted contracts of `identity` and `sellers`. Only a clear yes of
 * both is `ok`. A Market without a business register cannot have its sellers checked again: with a live
 * Stripe key that holds the payout; with a test key, where no money moves, it does not. A refused call or
 * an answer without the seller is `unavailable`, logged with ids only; a read that fails throws, and the
 * run alerts for the seller (design 4.7).
 */
export class IdentitySellersPayoutPrerequisites implements PayoutPrerequisites {
  readonly #logger = new Logger('CommissionPayoutsPrerequisites');

  constructor(
    private readonly owners: SellerOwnerSecondFactorReader,
    private readonly businesses: SellerBusinessRecheckReader,
    /** Asked at each check: the key can change while the process runs. */
    private readonly providerLive: () => boolean,
  ) {}

  async check(context: CallContext, sellerId: Id<'Seller'>): Promise<PrerequisiteAnswer> {
    const owners = await this.owners.ownersSecured(context, [sellerId]);
    if (!owners.ok) return this.#unavailable(context, sellerId, owners.error.code);
    const secured = owners.value.get(sellerId);
    if (secured === undefined) return this.#unavailable(context, sellerId, 'owner-missing');
    if (!secured) return 'second-factor-required';

    const businesses = await this.businesses.businessRechecksOf(context, [sellerId]);
    if (!businesses.ok) return this.#unavailable(context, sellerId, businesses.error.code);
    const recheck = businesses.value.get(sellerId);
    switch (recheck) {
      case 'done':
        return 'ok';
      case 'not-done':
        return 'business-id-recheck';
      case 'no-register':
        return this.providerLive() ? 'business-id-recheck' : 'ok';
      default:
        return this.#unavailable(context, sellerId, 'business-missing');
    }
  }

  #unavailable(context: CallContext, sellerId: Id<'Seller'>, reason: string): 'unavailable' {
    this.#logger.error({
      msg: 'commission-payouts.prerequisites-unavailable',
      reason,
      sellerId,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return 'unavailable';
  }
}
