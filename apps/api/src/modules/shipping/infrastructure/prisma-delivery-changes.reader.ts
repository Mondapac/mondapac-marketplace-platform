import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DeliveryChangesReader } from '../application/ports/delivery-changes.reader';
import type { DeliveryChangesWindow } from '../contracts/shipping-reporting.facade';

/**
 * {@link DeliveryChangesReader} on `shipping.carrier_bookings` (every change stamps `updated_at`),
 * `shipping.delivery_fallbacks`, `shipping.fleet_fees` and `shipping.carrier_charges` (`recorded_at`), and the lines of the
 * courier invoices ever confirmed (each later change stamps the invoice), `market_id` in every
 * statement. Each table answers its first `limit` ids, so the first `limit` of them all are among
 * them. A rebook writes the new booking in the unit that closes the old one, so it is seen here.
 */
export class PrismaDeliveryChangesReader implements DeliveryChangesReader {
  constructor(private readonly prisma: PrismaService) {}

  async changedIn(
    market: MarketContext,
    window: DeliveryChangesWindow,
    after: Id<'SellerOrder'> | null,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]> {
    const tx = this.prisma.tx(market);
    const within = {
      gte: new Date(window.from.epochMilliseconds),
      lt: new Date(window.to.epochMilliseconds),
    };
    const scope = {
      marketId: market.marketId,
      ...(after === null ? {} : { sellerOrderId: { gt: after } }),
    };
    const [bookings, fallbacks, fees, charges, billed] = await Promise.all([
      tx.shippingCarrierBooking.groupBy({
        by: ['sellerOrderId'],
        where: { ...scope, updatedAt: within },
        orderBy: { sellerOrderId: 'asc' },
        take: limit,
      }),
      tx.shippingDeliveryFallback.findMany({
        where: { ...scope, recordedAt: within },
        select: { sellerOrderId: true },
        orderBy: { sellerOrderId: 'asc' },
        take: limit,
      }),
      tx.shippingFleetFee.groupBy({
        by: ['sellerOrderId'],
        where: { ...scope, recordedAt: within },
        orderBy: { sellerOrderId: 'asc' },
        take: limit,
      }),
      tx.shippingCarrierCharge.groupBy({
        by: ['sellerOrderId'],
        where: { ...scope, recordedAt: within },
        orderBy: { sellerOrderId: 'asc' },
        take: limit,
      }),
      tx.shippingCourierInvoiceLine.groupBy({
        by: ['sellerOrderId'],
        where: {
          marketId: market.marketId,
          sellerOrderId: after === null ? { not: null } : { gt: after },
          invoice: { marketId: market.marketId, confirmedAt: { not: null }, updatedAt: within },
        },
        orderBy: { sellerOrderId: 'asc' },
        take: limit,
      }),
    ]);
    const ids = new Set(
      [...bookings, ...fallbacks, ...fees, ...charges, ...billed].map(
        (row) => row.sellerOrderId as Id<'SellerOrder'>,
      ),
    );
    // The canonical text of a uuid sorts as PostgreSQL sorts the uuid.
    return [...ids].sort().slice(0, limit);
  }
}
