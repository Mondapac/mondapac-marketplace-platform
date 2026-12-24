import type { Id } from '@mondapac/shared-kernel';
import type { PaidGoodsRefund, OrderingFacade, RefundReason } from '../../../ordering';
import type {
  BuyerAccounts,
  DeliveredPurchases,
} from '../../application/ports/delivered-purchases';
import type { DeliveredPurchase, RefundCause } from '../../domain/counting/counted-order';
import type { IdentityFacade } from '../../../identity';

// Imported only by `MembershipsOrderEventsModule`: nothing else of memberships may reach ordering.

/**
 * What each refund reason means for a level (membership plan v5.2 section 6): goods damaged, wrong,
 * not as described or never arrived, or a seller that cancelled, are not the buyer's doing. The
 * record names every reason, so a new one does not compile until someone decides.
 */
const CAUSE_OF_REASON: Readonly<Record<RefundReason, RefundCause>> = {
  'not-received': 'fault',
  damaged: 'fault',
  'wrong-item': 'fault',
  'not-as-described': 'fault',
  'seller-cancelled': 'fault',
  // Before the goods left the store: they were never counted, so there is nothing to keep.
  'item-unavailable': 'other',
  'seller-rejected': 'other',
  'customer-cancelled': 'other',
  'acceptance-expired': 'other',
  'not-ready-in-time': 'other',
  'not-collected': 'other',
  other: 'other',
};

export const refundCauseOf = (
  refund: Pick<PaidGoodsRefund, 'reason' | 'lossReasonCode'>,
): RefundCause =>
  // The courier lost it, whatever reason the admin chose.
  refund.lossReasonCode === 'carrier-loss' ? 'fault' : CAUSE_OF_REASON[refund.reason];

const refundsOf = (refunds: readonly PaidGoodsRefund[]): DeliveredPurchase['refunds'] =>
  refunds.map((refund) => ({
    amount: refund.amount,
    cause: refundCauseOf(refund),
    requestedAt: refund.requestedAt,
  }));

/** {@link DeliveredPurchases} on ordering's facade. */
export class FacadeDeliveredPurchases implements DeliveredPurchases {
  constructor(
    private readonly ordering: Pick<
      OrderingFacade,
      'deliveredSellerOrderFacts' | 'deliveredPaidGoods'
    >,
  ) {}

  async one(...[context, request]: Parameters<DeliveredPurchases['one']>) {
    const read = await this.ordering.deliveredSellerOrderFacts(context, request).catch(() => null);
    if (read === null) return 'unavailable';
    if (!read.ok) {
      return read.error.code === 'ordering.facts-unavailable' ||
        read.error.code === 'ordering.order-not-found'
        ? 'not-countable'
        : 'unavailable';
    }
    const facts = read.value;
    if (facts.paidGoods === null) return 'not-countable';
    return {
      orderId: facts.orderId,
      sellerOrderId: facts.sellerOrderId,
      accountId: facts.customerAccountId,
      deliveredAt: facts.deliveredAt,
      currency: facts.currency,
      paidGoods: facts.paidGoods,
      refunds: refundsOf(facts.paidGoodsRefunds),
    };
  }

  async page(...[context, request]: Parameters<DeliveredPurchases['page']>) {
    const read = await this.ordering.deliveredPaidGoods(context, request).catch(() => null);
    if (read === null || !read.ok) return 'unavailable';
    const items = read.value.items.flatMap((item): DeliveredPurchase[] =>
      item.paidGoods === null
        ? []
        : [
            {
              orderId: item.orderId,
              sellerOrderId: item.sellerOrderId,
              accountId: item.customerAccountId,
              deliveredAt: item.deliveredAt,
              currency: item.currency,
              paidGoods: item.paidGoods,
              refunds: refundsOf(item.refunds),
            },
          ],
    );
    return { items, uncountable: read.value.items.length - items.length, next: read.value.next };
  }
}

/** {@link BuyerAccounts} on identity's facade: one yes or no per id, no name or email is read. */
export class FacadeBuyerAccounts implements BuyerAccounts {
  constructor(private readonly identity: Pick<IdentityFacade, 'customerAccountExists'>) {}

  async existing(...[context, accountIds]: Parameters<BuyerAccounts['existing']>) {
    const found = new Set<Id<'Account'>>();
    for (const accountId of accountIds) {
      const answer = await this.identity
        .customerAccountExists(context, accountId)
        .catch(() => null);
      if (answer === null || !answer.ok) return 'unavailable';
      if (answer.value.exists) found.add(accountId);
    }
    return found;
  }
}
