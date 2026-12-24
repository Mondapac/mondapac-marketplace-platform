import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ChargeKey,
  CourierInvoiceRepository,
  InvoiceBooking,
  InvoiceFallback,
} from '../application/ports/courier-invoice.repository';
import {
  ONCE_PER_DELIVERY,
  type CourierInvoice,
  type CourierInvoiceLine,
} from '../domain/courier-invoice';
import type { FleetCode } from '../domain/fleet';

/** Keys per read and rows per insert: a file of 5,000 lines is ten statements of each kind. */
const CHUNK = 500;

function* chunks<T>(items: readonly T[]): Generator<T[]> {
  for (let at = 0; at < items.length; at += CHUNK) yield items.slice(at, at + CHUNK);
}

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** A calendar day as the DATE column takes it. */
const dayOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const dayOrNull = (day: string | null) => (day === null ? null : dayOf(day));

/** {@link CourierInvoiceRepository}, scoped by `marketId` in every `where`. */
export class PrismaCourierInvoiceRepository implements CourierInvoiceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockFleet(market: MarketContext, fleet: FleetCode): Promise<void> {
    await this.prisma.namedQuery(market, 'shipping.lock-courier-invoices', { fleet });
  }

  async numberTaken(market: MarketContext, fleet: FleetCode, number: string): Promise<boolean> {
    const found = await this.prisma.tx(market).shippingCourierInvoice.findFirst({
      where: {
        marketId: market.marketId,
        fleet,
        number: { equals: number.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' },
        status: { not: 'voided' },
      },
      select: { id: true },
    });
    return found !== null;
  }

  async bookingsOf(
    market: MarketContext,
    fleet: FleetCode,
    by: {
      readonly carrierReferences?: readonly string[];
      readonly sellerOrderIds?: readonly Id<'SellerOrder'>[];
    },
  ): Promise<readonly InvoiceBooking[]> {
    const found = new Map<string, InvoiceBooking>();
    const read = async (where: object) => {
      const rows = await this.prisma.tx(market).shippingCarrierBooking.findMany({
        where: { marketId: market.marketId, fleet, ...where },
        select: {
          id: true,
          sellerOrderId: true,
          carrierReference: true,
          progress: true,
          supersededAt: true,
          createdAt: true,
        },
      });
      for (const row of rows) {
        found.set(row.id, {
          id: row.id as Id<'CarrierBooking'>,
          sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
          carrierReference: row.carrierReference,
          live: row.supersededAt === null && row.progress !== 'cancelled',
          bookedAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
        });
      }
    };
    for (const part of chunks(by.carrierReferences ?? [])) {
      await read({ carrierReference: { in: part } });
    }
    for (const part of chunks(by.sellerOrderIds ?? [])) await read({ sellerOrderId: { in: part } });
    return [...found.values()];
  }

  async fallbacksOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, InvoiceFallback>> {
    const found = new Map<Id<'SellerOrder'>, InvoiceFallback>();
    for (const part of chunks(sellerOrderIds)) {
      const rows = await this.prisma.tx(market).shippingDeliveryFallback.findMany({
        where: { marketId: market.marketId, sellerOrderId: { in: part } },
        select: { sellerOrderId: true, bookedFleet: true, bookedPrice: true, currency: true },
      });
      for (const row of rows) {
        found.set(row.sellerOrderId as Id<'SellerOrder'>, {
          fleet: row.bookedFleet as FleetCode,
          price: row.bookedPrice === null ? null : money(row.bookedPrice, row.currency),
        });
      }
    }
    return found;
  }

  async chargesOf(
    market: MarketContext,
    bookingIds: readonly Id<'CarrierBooking'>[],
  ): Promise<ReadonlySet<ChargeKey>> {
    const found = new Set<ChargeKey>();
    for (const part of chunks(bookingIds)) {
      const rows = await this.prisma.tx(market).shippingCourierInvoiceLine.findMany({
        where: {
          marketId: market.marketId,
          bookingId: { in: part },
          kind: { in: [...ONCE_PER_DELIVERY] },
          OR: [{ decision: null }, { decision: { not: 'disputed' } }],
          invoice: { marketId: market.marketId, status: { not: 'voided' } },
        },
        select: { bookingId: true, kind: true },
      });
      for (const row of rows) found.add(`${row.bookingId ?? ''}|${row.kind}`);
    }
    return found;
  }

  async insert(
    market: MarketContext,
    invoice: CourierInvoice,
    lines: readonly CourierInvoiceLine[],
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.shippingCourierInvoice.create({
      data: {
        ...invoice,
        ...scope,
        issuedOn: dayOf(invoice.issuedOn),
        differenceMinor: invoice.totalMinor - invoice.estimateMinor,
        periodFrom: dayOrNull(invoice.periodFrom),
        periodTo: dayOrNull(invoice.periodTo),
        createdAt: toDate(invoice.createdAt),
        updatedAt: toDate(invoice.updatedAt),
      },
    });
    for (const part of chunks(lines)) {
      await tx.shippingCourierInvoiceLine.createMany({
        data: part.map((line) => ({
          ...line,
          ...scope,
          invoiceId: invoice.id,
          currency: invoice.currency,
          chargedOn: dayOrNull(line.chargedOn),
          counts: false,
        })),
      });
    }
  }
}
