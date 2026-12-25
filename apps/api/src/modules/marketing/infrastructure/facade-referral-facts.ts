import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CommissionPayoutsReleasedSalesFacade } from '../../commission-payouts';
import {
  readAdminStoreNames,
  type SellersBusinessMatchFacade,
  type SellersFacade,
} from '../../sellers';
import type {
  ReferralBankAccounts,
  ReferralSales,
  ReferralShops,
} from '../application/ports/referral-facts';

/** {@link ReferralShops} over sellers' facades, called with the caller's context. */
export class FacadeReferralShops implements ReferralShops {
  constructor(
    private readonly sellers: SellersFacade,
    private readonly businesses: SellersBusinessMatchFacade,
  ) {}

  namesOf(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return readAdminStoreNames(this.sellers, context, sellerIds);
  }

  async named(context: CallContext, term: string) {
    const read = await this.sellers.searchStoreNames(context, term);
    return read.ok ? read.value.sellerIds : ('unavailable' as const);
  }

  async storeOf(context: CallContext, sellerId: Id<'Seller'>) {
    const read = await this.sellers.publishedStoreCards(context, [sellerId]);
    if (!read.ok) return 'unavailable' as const;
    const card = read.value.get(sellerId);
    return card === undefined ? null : { slug: card.slug, name: card.name };
  }

  async approvedAt(context: CallContext, sellerId: Id<'Seller'>) {
    const read = await this.sellers.activeSinceOf(context, sellerId);
    return read.ok ? read.value : ('unavailable' as const);
  }

  async selling(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const read = await this.sellers.sellingEligibility(context, sellerIds);
    if (!read.ok) return 'unavailable' as const;
    return new Set(sellerIds.filter((id) => read.value.get(id)?.eligible === true));
  }

  async sameBusiness(context: CallContext, first: Id<'Seller'>, second: Id<'Seller'>) {
    const read = await this.businesses.sameBusiness(context, first, second);
    return read.ok ? read.value : ('unavailable' as const);
  }

  async sameOwner(context: CallContext, first: Id<'Seller'>, second: Id<'Seller'>) {
    const read = await this.businesses.sameOwner(context, first, second);
    return read.ok ? read.value : ('unavailable' as const);
  }
}

/** {@link ReferralSales} over the seller ledger of commission-payouts. */
export class FacadeReferralSales implements ReferralSales {
  constructor(private readonly ledger: CommissionPayoutsReleasedSalesFacade) {}

  async releasedIn(
    context: CallContext,
    query: {
      readonly sellerId: Id<'Seller'>;
      readonly from: Temporal.Instant;
      readonly before: Temporal.Instant;
      readonly currency: string;
    },
  ) {
    const read = await this.ledger.releasedSales(context, {
      sellerId: query.sellerId,
      deliveredFrom: query.from,
      deliveredBefore: query.before,
      currency: query.currency,
    });
    return read.ok ? read.value : ('unavailable' as const);
  }
}

/**
 * {@link ReferralBankAccounts} bound late: payments imports ordering, which imports marketing, so
 * marketing cannot import payments. Until `MarketingPaymentsModule` binds it at start, every answer
 * is "unavailable" and nothing is decided.
 */
export class LateBoundReferralBankAccounts implements ReferralBankAccounts {
  #bound: ReferralBankAccounts | null = null;

  bind(accounts: ReferralBankAccounts): void {
    this.#bound = accounts;
  }

  async same(context: CallContext, first: Id<'Seller'>, second: Id<'Seller'>) {
    return this.#bound === null
      ? ('unavailable' as const)
      : this.#bound.same(context, first, second);
  }

  async change(context: CallContext, sellerId: Id<'Seller'>, since: Temporal.Instant) {
    return this.#bound === null
      ? ('unavailable' as const)
      : this.#bound.change(context, sellerId, since);
  }
}
