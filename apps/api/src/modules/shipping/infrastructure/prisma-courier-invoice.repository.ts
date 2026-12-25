import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ChargeKey,
  CourierInvoiceRepository,
  DecidedLine,
  InvoiceBooking,
  InvoiceFallback,
} from '../application/ports/courier-invoice.repository';
import {
  ONCE_PER_DELIVERY,
  type CourierInvoice,
  type CourierInvoiceLine,
  type EnteredGst,
} from '../domain/courier-invoice';
import type { FleetCode } from '../domain/fleet';

/** Keys per read and rows per insert: a file of 5,000 lines is ten statements of each kind. */
const CHUNK = 500;

function* chunks<T>(items: readonly T[]): Generator<T[]> {
  for (let at = 0; at < items.length; at += CHUNK) yield items.slice(at, at + CHUNK);
}

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toDateOrNull = (instant: Temporal.Instant | null) =>
  instant === null ? null : toDate(instant);
/** A calendar day as the DATE column takes it. */
const dayOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
const dayOrNull = (day: string | null) => (day === null ? null : dayOf(day));

const enteredGstColumns = (gst: EnteredGst | null) => ({
  gstEnteredMinor: gst?.minor ?? null,
  gstEnteredAt: toDateOrNull(gst?.at ?? null),
  gstEnteredBy: gst?.by ?? null,
  gstEnteredReason: gst?.reason ?? null,
});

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
          result: { not: 'already-billed' },
          OR: [{ decision: null }, { decision: 'accepted' }],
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
    const { enteredGst, ...columns } = invoice;
    await tx.shippingCourierInvoice.create({
      data: {
        ...columns,
        ...scope,
        ...enteredGstColumns(enteredGst),
        issuedOn: dayOf(invoice.issuedOn),
        differenceMinor: invoice.totalMinor - invoice.estimateMinor,
        periodFrom: dayOrNull(invoice.periodFrom),
        periodTo: dayOrNull(invoice.periodTo),
        createdAt: toDate(invoice.createdAt),
        updatedAt: toDate(invoice.updatedAt),
        confirmedAt: toDateOrNull(invoice.confirmedAt),
        voidedAt: toDateOrNull(invoice.voidedAt),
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
          decidedAt: toDateOrNull(line.decidedAt),
          counts: false,
        })),
      });
    }
  }

  async saveDecisions(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    lines: readonly DecidedLine[],
  ): Promise<void> {
    // One decision leaves few different states, so a bulk of thousands is a handful of updates.
    const groups = new Map<string, DecidedLine[]>();
    for (const line of lines) {
      const { kind, fileKind, result, decision, counts } = line;
      const key = [kind, fileKind, result, decision, counts, line.decidedAt, line.decidedBy].join();
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [line]);
      else group.push(line);
    }
    for (const group of groups.values()) {
      const { kind, fileKind, result, decision, counts, decidedAt, decidedBy } = group[0]!;
      for (const part of chunks(group)) {
        await this.prisma.tx(market).shippingCourierInvoiceLine.updateMany({
          where: { marketId: market.marketId, invoiceId, id: { in: part.map(({ id }) => id) } },
          data: {
            kind,
            fileKind,
            result,
            decision,
            counts,
            decidedAt: toDateOrNull(decidedAt),
            decidedBy,
          },
        });
      }
    }
  }

  async saveState(
    market: MarketContext,
    invoice: CourierInvoice,
    fromVersion: number,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).shippingCourierInvoice.updateMany({
      where: { marketId: market.marketId, id: invoice.id, version: fromVersion },
      data: {
        status: invoice.status,
        undecidedCount: invoice.undecidedCount,
        version: invoice.version,
        updatedAt: toDate(invoice.updatedAt),
        updatedBy: invoice.updatedBy,
        confirmedAt: toDateOrNull(invoice.confirmedAt),
        confirmedBy: invoice.confirmedBy,
        voidedAt: toDateOrNull(invoice.voidedAt),
        voidedBy: invoice.voidedBy,
        voidReason: invoice.voidReason,
        ...enteredGstColumns(invoice.enteredGst),
      },
    });
    return count === 1;
  }

  async startCounting(market: MarketContext, invoiceId: Id<'CourierInvoice'>): Promise<void> {
    await this.prisma.tx(market).shippingCourierInvoiceLine.updateMany({
      where: {
        marketId: market.marketId,
        invoiceId,
        bookingId: { not: null },
        OR: [{ result: 'matched' }, { decision: 'accepted' }],
      },
      data: { counts: true },
    });
  }

  async stopCounting(market: MarketContext, invoiceId: Id<'CourierInvoice'>): Promise<void> {
    await this.prisma.tx(market).shippingCourierInvoiceLine.updateMany({
      where: { marketId: market.marketId, invoiceId, counts: true },
      data: { counts: false },
    });
  }

  async countedElsewhere(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    bookingIds: readonly Id<'CarrierBooking'>[],
  ): Promise<ReadonlySet<ChargeKey>> {
    const found = new Set<ChargeKey>();
    for (const part of chunks(bookingIds)) {
      const rows = await this.prisma.tx(market).shippingCourierInvoiceLine.findMany({
        where: {
          marketId: market.marketId,
          bookingId: { in: part },
          kind: { in: [...ONCE_PER_DELIVERY] },
          counts: true,
          invoiceId: { not: invoiceId },
        },
        select: { bookingId: true, kind: true },
      });
      for (const row of rows) found.add(`${row.bookingId ?? ''}|${row.kind}`);
    }
    return found;
  }
}
