import { money } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CourierInvoiceReportReader } from '../application/ports/courier-invoice-report.reader';
import type {
  CourierInvoiceReport,
  DeliveryChangesWindow,
} from '../contracts/shipping-reporting.facade';
import type { CourierChargeKind } from '../domain/courier-invoice';
import type { InvoicedCharge } from '../domain/courier-invoice-cost';
import type { FleetCode } from '../domain/fleet';

/** An invoice that was confirmed once: a void keeps `confirmed_at`. */
const EVER_CONFIRMED = { confirmedAt: { not: null } } as const;

/** {@link CourierInvoiceReportReader}, `market_id` in every `where`. */
export class PrismaCourierInvoiceReportReader implements CourierInvoiceReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async chargesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, readonly InvoicedCharge[]>> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    // The bookings first, replaced ones too: the lines have an index by booking, none by seller order.
    const bookings = await tx.shippingCarrierBooking.findMany({
      where: { marketId, sellerOrderId: { in: [...sellerOrderIds] } },
      select: { id: true, sellerOrderId: true, fleet: true, supersededAt: true },
    });
    const charges = new Map<Id<'SellerOrder'>, InvoicedCharge[]>();
    if (bookings.length === 0) return charges;
    const bookingOf = new Map(bookings.map((booking) => [booking.id, booking]));
    const lines = await tx.shippingCourierInvoiceLine.findMany({
      where: {
        marketId,
        bookingId: { in: [...bookingOf.keys()] },
        invoice: { marketId, status: 'confirmed' },
        OR: [{ counts: true }, { decision: 'disputed' }],
      },
      select: { bookingId: true, kind: true, billedMinor: true, currency: true, counts: true },
    });
    for (const line of lines) {
      const booking = bookingOf.get(line.bookingId ?? '');
      if (booking === undefined) continue;
      const sellerOrderId = booking.sellerOrderId as Id<'SellerOrder'>;
      const charge: InvoicedCharge = {
        // The CHECKs hold both to their closed lists.
        fleet: booking.fleet as FleetCode,
        kind: line.kind as CourierChargeKind,
        amount: money(line.billedMinor, line.currency),
        superseded: booking.supersededAt !== null,
        state: line.counts ? 'counted' : 'disputed',
      };
      const known = charges.get(sellerOrderId);
      if (known === undefined) charges.set(sellerOrderId, [charge]);
      else known.push(charge);
    }
    return charges;
  }

  async invoices(
    market: MarketContext,
    invoiceIds: readonly Id<'CourierInvoice'>[],
  ): Promise<readonly CourierInvoiceReport[]> {
    const { marketId } = market;
    const ids = [...invoiceIds];
    const tx = this.prisma.tx(market);
    const [rows, open, stated, unstated] = await Promise.all([
      tx.shippingCourierInvoice.findMany({
        where: { marketId, id: { in: ids }, ...EVER_CONFIRMED },
        select: {
          id: true,
          fleet: true,
          currency: true,
          issuedOn: true,
          status: true,
          totalMinor: true,
          gstEnteredMinor: true,
        },
        orderBy: { id: 'asc' },
      }),
      tx.shippingCourierInvoiceLine.groupBy({
        by: ['invoiceId'],
        where: {
          marketId,
          invoiceId: { in: ids },
          invoice: { marketId, status: 'confirmed' },
          result: 'not-found',
          decision: 'disputed',
        },
        _count: { _all: true },
        _sum: { billedMinor: true },
      }),
      tx.shippingCourierInvoiceLine.groupBy({
        by: ['invoiceId'],
        where: { marketId, invoiceId: { in: ids } },
        _sum: { gstMinor: true },
      }),
      tx.shippingCourierInvoiceLine.groupBy({
        by: ['invoiceId'],
        where: { marketId, invoiceId: { in: ids }, gstMinor: null },
        _count: { _all: true },
      }),
    ]);
    const statedOf = new Map(stated.map((row) => [row.invoiceId, row._sum.gstMinor ?? 0n]));
    const unknown = new Set(unstated.map((row) => row.invoiceId));
    /** The tax of the paper invoice; null while a line does not state its own and nobody entered it. */
    const taxOf = (row: { id: string; gstEnteredMinor: bigint | null }): bigint | null =>
      row.gstEnteredMinor ?? (unknown.has(row.id) ? null : (statedOf.get(row.id) ?? null));
    const openOf = new Map(open.map((row) => [row.invoiceId, row]));
    return rows.map((row) => {
      const found = openOf.get(row.id);
      const voided = row.status === 'voided';
      const tax = voided ? 0n : taxOf(row);
      return {
        invoiceId: row.id as Id<'CourierInvoice'>,
        fleet: row.fleet,
        issuedOn: row.issuedOn.toISOString().slice(0, 10),
        unplaced: {
          charges: found?._count._all ?? 0,
          amount: money(found?._sum.billedMinor ?? 0n, row.currency),
        },
        billed: {
          amount: money(voided ? 0n : row.totalMinor, row.currency),
          tax: tax === null ? null : money(tax, row.currency),
        },
      };
    });
  }

  async deliveriesOf(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    after: Id<'SellerOrder'> | null,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]> {
    const { marketId } = market;
    const rows = await this.prisma.tx(market).shippingCourierInvoiceLine.groupBy({
      by: ['sellerOrderId'],
      where: {
        marketId,
        invoiceId,
        invoice: { marketId, ...EVER_CONFIRMED },
        sellerOrderId: after === null ? { not: null } : { gt: after },
      },
      orderBy: { sellerOrderId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.sellerOrderId as Id<'SellerOrder'>);
  }

  async changedIn(
    market: MarketContext,
    window: DeliveryChangesWindow,
    after: Id<'CourierInvoice'> | null,
    limit: number,
  ): Promise<readonly Id<'CourierInvoice'>[]> {
    const rows = await this.prisma.tx(market).shippingCourierInvoice.findMany({
      where: {
        marketId: market.marketId,
        ...EVER_CONFIRMED,
        // Confirm, a settled dispute and Void each stamp it.
        updatedAt: {
          gte: new Date(window.from.epochMilliseconds),
          lt: new Date(window.to.epochMilliseconds),
        },
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.id as Id<'CourierInvoice'>);
  }
}
