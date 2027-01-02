import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DeliveryCostFact, DeliveryCostStore } from '../application/ports/delivery-cost-store';
import { ReportingFactConflict } from '../application/ports/fact-store';
import { UNSETTLED_COST_STATUSES } from '../domain/delivery-cost';
import { dayToDate } from './prisma-fact-store';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** What a later read may change: every column but the key, the delivery's identity and its day. */
const measuresOf = ({ source, cost, readAt }: DeliveryCostFact, deliveryState: string | null) => ({
  deliveryState,
  stage: source.stage,
  quotedFleet: source.quote?.fleet ?? null,
  bookedFleet: cost.bookedFleet,
  priceAmount: source.price,
  discountAmount: source.discount,
  freeDeliveryReason: source.freeDeliveryReason,
  refundedAmount: source.refunded,
  buyerPaidAmount: cost.buyerPaid,
  quoteAmount: source.quote?.amount ?? null,
  marginAmount: source.quote?.margin ?? null,
  bookedPriceAmount: cost.bookedPrice,
  courierEstimateAmount: cost.courierEstimate,
  courierPriceAmount: cost.courierPrice,
  priceSource: cost.priceSource,
  feesAmount: cost.fees,
  invoiceOtherAmount: cost.invoiceOther,
  disputedCharges: cost.disputedCharges,
  disputedAmount: cost.disputedAmount,
  creditedByMistakeAmount: cost.creditedByMistake,
  costStatus: cost.status,
  costAmount: cost.cost,
  resultAmount: cost.result,
  readAt: toDate(readAt),
});

/**
 * {@link DeliveryCostStore} on `reporting.delivery_costs`, through `PrismaService.tx(market)` with
 * `marketId` in every `where`. The delivery's identity, method and payment are insert-only (no
 * UPDATE grant); the measures are written again only over a read that is not newer.
 */
export class PrismaDeliveryCostStore implements DeliveryCostStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Temporal.Instant,
  ) {}

  async put(market: MarketContext, facts: readonly DeliveryCostFact[]): Promise<void> {
    if (facts.length === 0) return;
    const client = this.prisma.tx(market);
    // Seller order id order, so two units write in one order.
    const sorted = [...facts].sort((a, b) =>
      a.source.sellerOrderId < b.source.sellerOrderId ? -1 : 1,
    );
    const where = {
      marketId: market.marketId,
      sellerOrderId: { in: sorted.map((fact) => fact.source.sellerOrderId) },
    };
    const known = await client.reportingSellerOrder.findMany({
      where: { ...where, deliveryState: { not: null } },
      select: { sellerOrderId: true, deliveryState: true },
    });
    const regionOf = new Map(known.map((row) => [row.sellerOrderId, row.deliveryState]));
    const read = () =>
      client.reportingDeliveryCost.findMany({
        where,
        select: {
          sellerOrderId: true,
          orderId: true,
          sellerId: true,
          currency: true,
          paidAt: true,
          deliveryState: true,
        },
      });
    let stored = await read();
    const there = new Set(stored.map((row) => row.sellerOrderId));
    const missing = sorted.filter((fact) => !there.has(fact.source.sellerOrderId));
    if (missing.length > 0) {
      const recordedAt = toDate(this.now());
      const created = await client.reportingDeliveryCost.createMany({
        data: missing.map((fact) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerOrderId: fact.source.sellerOrderId,
          orderId: fact.source.orderId,
          sellerId: fact.source.sellerId,
          currency: fact.source.currency,
          paidAt: toDate(fact.source.paidAt),
          paidDay: dayToDate(fact.paidDay),
          deliveryMethod: fact.source.deliveryMethod,
          ...measuresOf(
            fact,
            fact.source.deliveryState ?? regionOf.get(fact.source.sellerOrderId) ?? null,
          ),
          recordedAt,
        })),
        skipDuplicates: true,
      });
      // Another unit wrote one of them first (and has committed, since the insert waited for it):
      // read again, so that the later of the two reads wins below.
      if (created.count < missing.length) stored = await read();
    }
    const byId = new Map(stored.map((row) => [row.sellerOrderId, row]));
    for (const fact of sorted) {
      const { source } = fact;
      const row = byId.get(source.sellerOrderId);
      if (row === undefined) continue;
      if (
        row.orderId !== source.orderId ||
        row.sellerId !== source.sellerId ||
        row.currency !== source.currency ||
        row.paidAt.getTime() !== source.paidAt.epochMilliseconds
      ) {
        throw new ReportingFactConflict('delivery-cost', source.sellerOrderId);
      }
      // Nothing to do when a later read is stored: count 0 is not an error.
      await client.reportingDeliveryCost.updateMany({
        where: {
          marketId: market.marketId,
          sellerOrderId: source.sellerOrderId,
          readAt: { lte: toDate(fact.readAt) },
        },
        data: measuresOf(
          fact,
          row.deliveryState ?? source.deliveryState ?? regionOf.get(source.sellerOrderId) ?? null,
        ),
      });
    }
  }

  async ofOrder(
    market: MarketContext,
    orderId: Id<'Order'>,
  ): Promise<readonly Id<'SellerOrder'>[]> {
    const rows = await this.prisma.tx(market).reportingDeliveryCost.findMany({
      where: { marketId: market.marketId, orderId },
      select: { sellerOrderId: true },
      orderBy: { sellerOrderId: 'asc' },
    });
    return rows.map((row) => row.sellerOrderId as Id<'SellerOrder'>);
  }

  async unsettled(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]> {
    const rows = await this.prisma.tx(market).reportingDeliveryCost.findMany({
      where: {
        marketId: market.marketId,
        costStatus: { in: [...UNSETTLED_COST_STATUSES] },
        ...(after === null ? {} : { sellerOrderId: { gt: after } }),
      },
      select: { sellerOrderId: true },
      orderBy: { sellerOrderId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.sellerOrderId as Id<'SellerOrder'>);
  }
}
