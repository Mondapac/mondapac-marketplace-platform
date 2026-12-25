import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { CommissionPayoutsFacade } from '../../commission-payouts';
import type { IdentityFacade } from '../../identity';
import type { MembershipsFacade } from '../../memberships';
import type { OrderingPurchasesFacade } from '../../ordering';
import type { PurchasePeers, Window } from '../application/ports/purchase-peers';

// Imported only by `LoyaltyOrderEventsModule`: nothing else of loyalty may reach these modules.

/** Ids asked for at a time. */
const PAGE = 500;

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
      'sellerOrderRelease' | 'sellerOrdersLostToDisputes'
    >,
    private readonly identity: Pick<IdentityFacade, 'customerAccountExists' | 'customerOwnSellers'>,
    private readonly memberships: Pick<MembershipsFacade, 'buyerPlanAt'>,
  ) {}

  purchase(context: CallContext, orderId: Id<'Order'>) {
    return answerOf('the purchase', this.ordering.purchase(context, { orderId }));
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
