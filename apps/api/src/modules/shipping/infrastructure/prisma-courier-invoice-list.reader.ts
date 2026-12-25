import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CourierInvoiceListReader,
  ListOrder,
  ListWindow,
} from '../application/ports/courier-invoice-list.reader';
import type {
  CourierInvoice,
  CourierInvoiceLine,
  EnteredGst,
  InvoiceLineGst,
  InvoiceStatus,
} from '../domain/courier-invoice';
import type {
  InvoiceLineFilter,
  InvoiceLineSort,
  InvoiceLineTally,
  InvoiceListFilter,
  InvoiceSort,
} from '../domain/courier-invoice-list';
import type { FleetCode } from '../domain/fleet';

const instantOf = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());
const dayText = (date: Date | null) => (date === null ? null : date.toISOString().slice(0, 10));
const dayOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
const toDate = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);
/** `%` and `_` in a search are letters, not wildcards. */
const contains = (text: string) => ({
  contains: text.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
});

type InvoiceRow = Prisma.ShippingCourierInvoiceGetPayload<object>;
type LineRow = Prisma.ShippingCourierInvoiceLineGetPayload<object>;

/** The four columns are set together (CHECK). */
const enteredGstOf = (row: InvoiceRow): EnteredGst | null =>
  row.gstEnteredMinor === null || row.gstEnteredAt === null
    ? null
    : {
        minor: row.gstEnteredMinor,
        at: instantOf(row.gstEnteredAt),
        by: row.gstEnteredBy as Id<'Account'>,
        reason: row.gstEnteredReason ?? '',
      };

const toInvoice = (row: InvoiceRow): CourierInvoice => ({
  id: row.id as Id<'CourierInvoice'>,
  fleet: row.fleet as FleetCode,
  number: row.number,
  issuedOn: dayText(row.issuedOn) ?? '',
  status: row.status as InvoiceStatus,
  currency: row.currency,
  totalMinor: row.totalMinor,
  fileTotalMinor: row.fileTotalMinor,
  estimateMinor: row.estimateMinor,
  estimatedCount: row.estimatedCount,
  unknownEstimateCount: row.unknownEstimateCount,
  lineCount: row.lineCount,
  undecidedCount: row.undecidedCount,
  periodFrom: dayText(row.periodFrom),
  periodTo: dayText(row.periodTo),
  amountsIncludedGst: row.amountsIncludedGst,
  noGst: row.noGst,
  enteredGst: enteredGstOf(row),
  version: row.version,
  createdAt: instantOf(row.createdAt),
  createdBy: row.createdBy as Id<'Account'>,
  updatedAt: instantOf(row.updatedAt),
  updatedBy: row.updatedBy as Id<'Account'>,
  confirmedAt: row.confirmedAt === null ? null : instantOf(row.confirmedAt),
  confirmedBy: row.confirmedBy as Id<'Account'> | null,
  voidedAt: row.voidedAt === null ? null : instantOf(row.voidedAt),
  voidedBy: row.voidedBy as Id<'Account'> | null,
  voidReason: row.voidReason,
});

const toLine = (row: LineRow): CourierInvoiceLine => ({
  id: row.id as Id<'CourierInvoiceLine'>,
  rowNumber: row.rowNumber,
  courierReference: row.courierReference,
  orderReference: row.orderReference,
  kind: row.kind as CourierInvoiceLine['kind'],
  billedMinor: row.billedMinor,
  gstMinor: row.gstMinor,
  chargedOn: dayText(row.chargedOn),
  result: row.result as CourierInvoiceLine['result'],
  bookingId: row.bookingId as Id<'CarrierBooking'> | null,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'> | null,
  sellerOrderReference: row.sellerOrderReference,
  estimateMinor: row.estimateMinor,
  decision: row.decision as CourierInvoiceLine['decision'],
  decidedAt: row.decidedAt === null ? null : instantOf(row.decidedAt),
  decidedBy: row.decidedBy as Id<'Account'> | null,
  fileKind: row.fileKind as CourierInvoiceLine['fileKind'],
});

const STATUS_OF = { 'not-finished': 'open', confirmed: 'confirmed', voided: 'voided' } as const;

function invoiceWhere(market: MarketContext, filter: InvoiceListFilter) {
  const { view, fleet, issuedFrom, issuedTo, difference, text, namedFleets } = filter;
  return {
    marketId: market.marketId,
    ...(view === 'all' ? {} : { status: STATUS_OF[view] }),
    ...(fleet === null ? {} : { fleet }),
    ...(issuedFrom === null && issuedTo === null
      ? {}
      : {
          issuedOn: {
            ...(issuedFrom === null ? {} : { gte: dayOf(issuedFrom) }),
            ...(issuedTo === null ? {} : { lte: dayOf(issuedTo) }),
          },
        }),
    ...(difference === null
      ? {}
      : { differenceMinor: { over: { gt: 0 }, under: { lt: 0 }, none: 0 }[difference] }),
    ...(text === null
      ? {}
      : { OR: [{ number: contains(text) }, { fleet: { in: [...namedFleets] } }] }),
  };
}

const INVOICE_COLUMN = {
  issued: 'issuedOn',
  added: 'createdAt',
  number: 'number',
  total: 'totalMinor',
  difference: 'differenceMinor',
} as const;

function lineWhere(market: MarketContext, invoiceId: string, filter: InvoiceLineFilter) {
  const { view, text, kind, decision } = filter;
  return {
    marketId: market.marketId,
    invoiceId,
    ...(view === 'all' ? {} : { result: view === 'problems' ? { not: 'matched' } : view }),
    ...(kind === null ? {} : { kind }),
    ...(decision === null ? {} : { decision: decision === 'none' ? null : decision }),
    ...(text === null
      ? {}
      : {
          OR: [
            { courierReference: contains(text) },
            { orderReference: contains(text) },
            { sellerOrderReference: contains(text) },
          ],
        }),
  };
}

function lineOrder({ sort, direction }: ListOrder<InvoiceLineSort>) {
  const tie = { rowNumber: 'asc' as const };
  // An unknown estimate and a line without a date stand last either way.
  const nullable = { sort: direction, nulls: 'last' as const };
  switch (sort) {
    case 'billed':
      return [{ billedMinor: direction }, tie];
    case 'estimate':
      return [{ estimateMinor: nullable }, tie];
    case 'charged':
      return [{ chargedOn: nullable }, tie];
    case 'row':
      return [{ rowNumber: direction }];
  }
}

/** {@link CourierInvoiceListReader}, scoped by `marketId` in every `where`. Read-only. */
export class PrismaCourierInvoiceListReader implements CourierInvoiceListReader {
  constructor(private readonly prisma: PrismaService) {}

  async invoices(
    market: MarketContext,
    filter: InvoiceListFilter,
    { sort, direction }: ListOrder<InvoiceSort>,
    { offset, limit }: ListWindow,
  ): Promise<readonly CourierInvoice[]> {
    const rows = await this.prisma.tx(market).shippingCourierInvoice.findMany({
      where: invoiceWhere(market, filter),
      orderBy: [{ [INVOICE_COLUMN[sort]]: direction }, { id: direction }],
      skip: offset,
      take: limit,
    });
    return rows.map(toInvoice);
  }

  countInvoices(market: MarketContext, filter: InvoiceListFilter): Promise<number> {
    return this.prisma
      .tx(market)
      .shippingCourierInvoice.count({ where: invoiceWhere(market, filter) });
  }

  async countByStatus(market: MarketContext): Promise<ReadonlyMap<InvoiceStatus, number>> {
    const groups = await this.prisma.tx(market).shippingCourierInvoice.groupBy({
      by: ['status'],
      where: { marketId: market.marketId },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.status as InvoiceStatus, group._count._all]));
  }

  async invoicesByIds(
    market: MarketContext,
    ids: readonly Id<'CourierInvoice'>[],
  ): Promise<readonly CourierInvoice[]> {
    const rows = await this.prisma.tx(market).shippingCourierInvoice.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toInvoice);
  }

  async lines(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    filter: InvoiceLineFilter,
    order: ListOrder<InvoiceLineSort>,
    { offset, limit }: ListWindow,
  ): Promise<readonly CourierInvoiceLine[]> {
    const rows = await this.prisma.tx(market).shippingCourierInvoiceLine.findMany({
      where: lineWhere(market, invoiceId, filter),
      orderBy: lineOrder(order),
      skip: offset,
      take: limit,
    });
    return rows.map(toLine);
  }

  countLines(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    filter: InvoiceLineFilter,
  ): Promise<number> {
    return this.prisma
      .tx(market)
      .shippingCourierInvoiceLine.count({ where: lineWhere(market, invoiceId, filter) });
  }

  async tally(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
  ): Promise<readonly InvoiceLineTally[]> {
    const groups = await this.prisma.tx(market).shippingCourierInvoiceLine.groupBy({
      by: ['result', 'decision'],
      where: { marketId: market.marketId, invoiceId },
      _count: { _all: true },
    });
    return groups.map((group) => ({
      result: group.result as InvoiceLineTally['result'],
      decision: group.decision as InvoiceLineTally['decision'],
      lines: group._count._all,
    }));
  }

  async lineGst(market: MarketContext, invoiceId: Id<'CourierInvoice'>): Promise<InvoiceLineGst> {
    const lines = this.prisma.tx(market).shippingCourierInvoiceLine;
    const where = { marketId: market.marketId, invoiceId };
    const { _sum, _count } = await lines.aggregate({
      where,
      _sum: { gstMinor: true },
      _count: { _all: true, gstMinor: true },
    });
    const unknown = async (billedMinor: { gt: number } | { lt: number }) =>
      (
        await lines.aggregate({
          where: { ...where, gstMinor: null, billedMinor },
          _sum: { billedMinor: true },
        })
      )._sum.billedMinor ?? 0n;
    return {
      knownMinor: _sum.gstMinor ?? 0n,
      unknownCount: _count._all - _count.gstMinor,
      unknownChargesMinor: await unknown({ gt: 0 }),
      unknownCreditsMinor: await unknown({ lt: 0 }),
    };
  }

  async linesByIds(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    ids: readonly Id<'CourierInvoiceLine'>[],
  ): Promise<readonly CourierInvoiceLine[]> {
    const rows = await this.prisma.tx(market).shippingCourierInvoiceLine.findMany({
      where: { marketId: market.marketId, invoiceId, id: { in: [...ids] } },
      orderBy: { rowNumber: 'asc' },
    });
    return rows.map(toLine);
  }

  countUnbilled(
    market: MarketContext,
    fleet: FleetCode,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<number> {
    return this.prisma.tx(market).shippingCarrierBooking.count({
      where: {
        marketId: market.marketId,
        fleet,
        supersededAt: null,
        progress: { not: 'cancelled' },
        createdAt: { gte: toDate(from), lt: toDate(to) },
        invoiceLines: {
          none: {
            marketId: market.marketId,
            invoice: { marketId: market.marketId, status: { not: 'voided' } },
          },
        },
      },
    });
  }
}
