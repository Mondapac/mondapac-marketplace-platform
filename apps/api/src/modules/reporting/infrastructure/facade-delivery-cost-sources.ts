import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { CommissionPayoutsReportingFacade, DeliveryCredit } from '../../commission-payouts';
import type { DeliveryReportFacts, OrderingReportingFacade } from '../../ordering';
import type { DeliveryReportCosts, ShippingReportingFacade } from '../../shipping';
import {
  DELIVERY_BATCH,
  type ClosedWindow,
  type DeliveryChangeList,
  type DeliveryCostSources,
  type DeliveryIdPage,
} from '../application/ports/delivery-cost-sources';
import type { SourceUnavailable, SourceWindow } from '../application/ports/report-sources';
import type { DeliveryCostSource } from '../domain/delivery-cost';

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

/**
 * {@link DeliveryCostSources} on the owners' public reporting facades: ordering for the delivery
 * price, its discount and reason, refunds, quote and stage; shipping for the booking, the fallback
 * price, the fees, what confirmed courier invoices billed, what the courier says it charged and the
 * region; commission-payouts for delivery money credited to stores by mistake. The caller's system-actor context goes unchanged to every facade.
 */
export class FacadeDeliveryCostSources implements DeliveryCostSources {
  constructor(
    private readonly ordering: Pick<
      OrderingReportingFacade,
      'deliveryReportFacts' | 'sellerOrdersChanged' | 'refundsSucceeded' | 'refundReportFacts'
    >,
    private readonly shipping: ShippingReportingFacade,
    private readonly ledger: Pick<CommissionPayoutsReportingFacade, 'deliveryCredits'>,
  ) {}

  async deliveries(
    context: CallContext,
    sellerOrderIds: readonly string[],
  ): Promise<Result<readonly DeliveryCostSource[], SourceUnavailable>> {
    const facts = await this.ordering.deliveryReportFacts(context, {
      sellerOrderIds: sellerOrderIds as readonly Id<'SellerOrder'>[],
    });
    if (!facts.ok) return err(unavailable(`ordering ${facts.error.code}`));
    if (facts.value.length === 0) return ok([]);
    const costs = await this.shipping.deliveryReportCosts(context, {
      sellerOrderIds: facts.value.map((fact) => fact.sellerOrderId),
    });
    if (!costs.ok) return err(unavailable(`shipping ${costs.error.code}`));
    // An order without a quote was placed when stores delivered themselves: the delivery money the
    // ledger credited to them was no mistake, so it is not asked for.
    const quoted = facts.value.filter((fact) => fact.quote !== null);
    const regions = await this.shipping.deliveryRegions(context, {
      quoteIds: quoted.flatMap((fact) => (fact.quote === null ? [] : [fact.quote.quoteId])),
      pickupSellerIds: [],
    });
    if (!regions.ok) return err(unavailable(`shipping ${regions.error.code}`));
    // The ledger refuses an empty list.
    const credits =
      quoted.length === 0
        ? ok([])
        : await this.ledger.deliveryCredits(context, {
            sellerOrderIds: quoted.map((fact) => fact.sellerOrderId),
          });
    if (!credits.ok) return err(unavailable(`commission-payouts ${credits.error.code}`));
    const creditOf = new Map(credits.value.map((credit) => [credit.sellerOrderId, credit]));
    return ok(
      facts.value.map((fact) =>
        deliveryCostSource(fact, {
          costs: costs.value.get(fact.sellerOrderId),
          credit: creditOf.get(fact.sellerOrderId),
          region: fact.quote === null ? undefined : regions.value.quotes.get(fact.quote.quoteId),
        }),
      ),
    );
  }

  async changed(
    context: CallContext,
    list: DeliveryChangeList,
    window: ClosedWindow,
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>> {
    if (list === 'orders') return this.sellerOrders(context, window, after);
    if (list === 'couriers') {
      const page = await this.shipping.deliveriesChanged(context, {
        window,
        after,
        limit: DELIVERY_BATCH,
      });
      return page.ok ? ok(page.value) : err(unavailable(`shipping ${page.error.code}`));
    }
    const page = await this.ordering.refundsSucceeded(context, {
      window,
      after,
      limit: DELIVERY_BATCH,
    });
    if (!page.ok) return err(unavailable(`ordering ${page.error.code}`));
    if (page.value.items.length === 0) return ok({ items: [], next: page.value.next });
    const refunds = await this.ordering.refundReportFacts(context, { refundIds: page.value.items });
    if (!refunds.ok) return err(unavailable(`ordering ${refunds.error.code}`));
    return ok({
      items: refunds.value.map((refund) => refund.sellerOrderId),
      next: page.value.next,
    });
  }

  history(
    context: CallContext,
    until: SourceWindow['to'],
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>> {
    return this.sellerOrders(context, { from: null, to: until }, after);
  }

  private async sellerOrders(
    context: CallContext,
    window: SourceWindow,
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>> {
    const page = await this.ordering.sellerOrdersChanged(context, {
      window,
      after,
      limit: DELIVERY_BATCH,
    });
    if (!page.ok) return err(unavailable(`ordering ${page.error.code}`));
    return ok({
      items: page.value.items.map((ref) => ref.sellerOrderId),
      next: page.value.next,
    });
  }
}

/** What the ledger credited for the delivery and has not taken back. */
const heldOf = (credit: DeliveryCredit): Money =>
  money(credit.credited - credit.returned, credit.currency);

/** One delivery from what each owner answered; an owner with nothing to say is absent. */
export function deliveryCostSource(
  fact: DeliveryReportFacts,
  owners: {
    readonly costs?: DeliveryReportCosts | undefined;
    readonly credit?: DeliveryCredit | undefined;
    readonly region?: string | undefined;
  },
): DeliveryCostSource {
  return {
    sellerOrderId: fact.sellerOrderId,
    orderId: fact.orderId,
    sellerId: fact.sellerId,
    currency: fact.currency,
    paidAt: fact.paidAt,
    deliveryMethod: fact.deliveryMethod,
    deliveryState: owners.region ?? null,
    stage: fact.stage,
    closed: fact.cancelledAt !== null || fact.refundedInFull,
    courierBooked: fact.courierBookedAt !== null,
    attention: fact.attention,
    quote:
      fact.quote === null
        ? null
        : { fleet: fact.quote.fleet, amount: fact.quote.amount, margin: fact.quote.margin },
    price: fact.price,
    discount: fact.discount,
    freeDeliveryReason: fact.freeDeliveryReason,
    refunded: fact.refunded,
    booking: owners.costs?.booking ?? null,
    fallback: owners.costs?.fallback ?? null,
    fees: owners.costs?.fees ?? null,
    invoiced: owners.costs?.invoiced ?? null,
    charged: owners.costs?.charged ?? null,
    creditedByMistake: owners.credit === undefined ? null : heldOf(owners.credit),
  };
}
