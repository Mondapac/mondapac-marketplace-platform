import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { OrderingReportingFacade } from '../../ordering';
import type { PromotionsReportingFacade } from '../../promotions';
import {
  DISCOUNT_USE_BATCH,
  type DiscountChangeList,
  type DiscountUseSources,
} from '../application/ports/discount-use-sources';
import type {
  SourcePage,
  SourceUnavailable,
  SourceWindow,
} from '../application/ports/report-sources';
import type { DiscountedOrder, DiscountUseSource } from '../domain/discount-use';
import { DISCOUNT_KIND_OF } from './facade-discount-sources';

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

/** {@link DiscountUseSources} on the reporting facades of promotions and ordering. */
export class FacadeDiscountUseSources implements DiscountUseSources {
  constructor(
    private readonly promotions: Pick<
      PromotionsReportingFacade,
      'discountedOrders' | 'discountUsesOfOrders'
    >,
    private readonly ordering: Pick<
      OrderingReportingFacade,
      'orderDiscountFacts' | 'refundsSucceeded' | 'refundReportFacts'
    >,
  ) {}

  async changed(
    context: CallContext,
    list: DiscountChangeList,
    window: SourceWindow,
    after: string | null,
  ): Promise<Result<SourcePage<string>, SourceUnavailable>> {
    const request = { window, after, limit: DISCOUNT_USE_BATCH };
    if (list === 'orders') {
      const page = await this.promotions.discountedOrders(context, request);
      if (!page.ok) return err(unavailable(`promotions ${page.error.code}`));
      return ok({ items: page.value.orderIds, next: page.value.next });
    }
    const page = await this.ordering.refundsSucceeded(context, request);
    if (!page.ok) return err(unavailable(`ordering ${page.error.code}`));
    if (page.value.items.length === 0) return ok({ items: [], next: page.value.next });
    const refunds = await this.ordering.refundReportFacts(context, { refundIds: page.value.items });
    if (!refunds.ok) return err(unavailable(`ordering ${refunds.error.code}`));
    return ok({
      items: [...new Set(refunds.value.map((refund) => refund.orderId))],
      next: page.value.next,
    });
  }

  async orders(
    context: CallContext,
    orderIds: readonly string[],
  ): Promise<Result<readonly DiscountedOrder[], SourceUnavailable>> {
    if (orderIds.length === 0) return ok([]);
    // The uses first: an order cancelled or refunded between the two reads is read again, since
    // that change is in the next window.
    const uses = await this.promotions.discountUsesOfOrders(context, {
      orderIds: orderIds as readonly Id<'Order'>[],
    });
    if (!uses.ok) return err(unavailable(`promotions ${uses.error.code}`));
    const usesOf = new Map<Id<'Order'>, DiscountUseSource[]>();
    for (const use of uses.value) {
      const source = { ...use, kind: DISCOUNT_KIND_OF[use.kind] };
      const own = usesOf.get(use.orderId);
      if (own === undefined) usesOf.set(use.orderId, [source]);
      else own.push(source);
    }
    if (usesOf.size === 0) return ok([]);
    const facts = await this.ordering.orderDiscountFacts(context, { orderIds: [...usesOf.keys()] });
    if (!facts.ok) return err(unavailable(`ordering ${facts.error.code}`));
    const sellerOrdersOf = new Map(facts.value.map((fact) => [fact.orderId, fact.sellerOrders]));
    return ok(
      [...usesOf].map(([orderId, own]) => ({
        orderId,
        uses: own,
        sellerOrders: sellerOrdersOf.get(orderId) ?? [],
      })),
    );
  }
}
