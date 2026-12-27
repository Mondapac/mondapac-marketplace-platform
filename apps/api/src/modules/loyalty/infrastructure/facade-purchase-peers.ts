import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { CatalogFacade, CatalogIndexFacade } from '../../catalog';
import type { CommissionPayoutsFacade } from '../../commission-payouts';
import type { CustomersReadFacade } from '../../customers';
import type { IdentityFacade } from '../../identity';
import type { MembershipsFacade } from '../../memberships';
import type { OrderingPurchasesFacade } from '../../ordering';
import type { PurchasePeers, ShopChargeRequest, Window } from '../application/ports/purchase-peers';

// Imported only by `LoyaltyOrderEventsModule`: nothing else of loyalty may reach these modules.

/** Ids asked for at a time. */
const PAGE = 500;

/** Catalog answers for at most this many ids. */
const CATALOG_BATCH = 200;

const batches = <T>(ids: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(ids.length / CATALOG_BATCH) }, (_, index) =>
    ids.slice(index * CATALOG_BATCH, (index + 1) * CATALOG_BATCH),
  );

/** The answer of a peer, or a fault that names what was asked and why there is none. */
async function answerOf<T>(
  asked: string,
  answer: Promise<Result<T, { readonly code: string }>>,
): Promise<T> {
  const result = await answer;
  if (!result.ok) throw new Error(`loyalty: no answer to ${asked}: ${result.error.code}`);
  return result.value;
}

/** {@link PurchasePeers} on the facades of the modules that know. */
export class FacadePurchasePeers implements PurchasePeers {
  constructor(
    private readonly ordering: Omit<OrderingPurchasesFacade, 'moneyOnItsWayBack'>,
    private readonly payouts: Pick<
      CommissionPayoutsFacade,
      'sellerOrderRelease' | 'sellerOrdersLostToDisputes' | 'recordSellerPoints'
    >,
    private readonly identity: Pick<
      IdentityFacade,
      'customerAccountExists' | 'customerOwnSellers' | 'contactEmailOf' | 'customerAccountReturned'
    >,
    private readonly memberships: Pick<MembershipsFacade, 'buyerPlanAt'>,
    private readonly catalog: Pick<CatalogFacade, 'offerPrimaryCategories' | 'offerSellUnits'> &
      Pick<CatalogIndexFacade, 'categoryTree'>,
    private readonly customers: Pick<CustomersReadFacade, 'hasDeliveryAddress'>,
  ) {}

  purchase(context: CallContext, orderId: Id<'Order'>) {
    return answerOf('the purchase', this.ordering.purchase(context, { orderId }));
  }

  history(context: CallContext, orderId: Id<'Order'>) {
    return answerOf('the orders before', this.ordering.purchaseHistory(context, { orderId }));
  }

  async mainCategories(context: CallContext, offerIds: readonly Id<'Offer'>[]) {
    const primary = new Map<Id<'Offer'>, Id<'Category'>>();
    for (const ids of batches(offerIds)) {
      const answer = this.catalog.offerPrimaryCategories(context, ids);
      for (const [offerId, categoryId] of await answerOf('the categories', answer)) {
        primary.set(offerId, categoryId);
      }
    }
    const main = new Map<Id<'Offer'>, Id<'Category'>>();
    if (primary.size === 0) return main;
    const tree = await answerOf('the category tree', this.catalog.categoryTree(context));
    const parentOf = new Map(tree.map(({ id, parentId }) => [id, parentId]));
    for (const [offerId, categoryId] of primary) {
      let top = categoryId;
      for (let up = parentOf.get(top); up !== undefined && up !== null; up = parentOf.get(top)) {
        top = up;
      }
      if (parentOf.has(top)) main.set(offerId, top);
    }
    return main;
  }

  async productsOf(context: CallContext, offerIds: readonly Id<'Offer'>[]) {
    const products = new Map<Id<'Offer'>, Id<'Product'>>();
    for (const ids of batches(offerIds)) {
      const answer = this.catalog.offerSellUnits(context, ids);
      for (const [offerId, { productId }] of await answerOf('the products', answer)) {
        products.set(offerId, productId);
      }
    }
    return products;
  }

  async chargeShop(context: CallContext, { chargeId, kind, ...charge }: ShopChargeRequest) {
    const answer = this.payouts.recordSellerPoints(context, {
      ...charge,
      entryId: chargeId,
      kind: kind === 'CHARGE' ? 'charge' : 'return',
    });
    await answerOf('the charge of the shop', answer);
  }

  async accountComplete(context: CallContext, accountId: Id<'Account'>) {
    // Only whether there is one: the address itself is not kept.
    const email = await answerOf(
      'the proven email',
      this.identity.contactEmailOf(context, { kind: 'customer', accountId }),
    );
    if (email === null) return false;
    return answerOf('the address book', this.customers.hasDeliveryAddress(context, accountId));
  }

  accountReturned(context: CallContext, accountId: Id<'Account'>) {
    return answerOf(
      'the returned account',
      this.identity.customerAccountReturned(context, accountId),
    );
  }

  release(context: CallContext, sellerOrderId: Id<'SellerOrder'>) {
    return answerOf('the release', this.payouts.sellerOrderRelease(context, sellerOrderId));
  }

  async accountExists(context: CallContext, accountId: Id<'Account'>) {
    const answer = this.identity.customerAccountExists(context, accountId);
    return (await answerOf('the account', answer)).exists;
  }

  ownShops(context: CallContext, accountId: Id<'Account'>, sellerIds: readonly Id<'Seller'>[]) {
    return answerOf(
      'the own shops',
      this.identity.customerOwnSellers(context, accountId, sellerIds),
    );
  }

  async planAt(context: CallContext, accountId: Id<'Account'>, at: Temporal.Instant) {
    const answer = await this.memberships.buyerPlanAt(context, accountId, at);
    if (answer.state === 'unknown') throw new Error('loyalty: no answer to the plan yet');
    return answer.plan;
  }

  orders(context: CallContext, window: Window, after: string | null) {
    return answerOf(
      'the paid orders',
      this.ordering.purchaseIds(context, { ...window, after, limit: PAGE }),
    );
  }

  refunded(context: CallContext, window: Window, after: string | null) {
    return answerOf(
      'the refunds',
      this.ordering.refundedSellerOrderIds(context, { ...window, after, limit: PAGE }),
    );
  }

  lostSince(context: CallContext, since: Temporal.Instant) {
    return answerOf('the lost disputes', this.payouts.sellerOrdersLostToDisputes(context, since));
  }
}
