import { Temporal } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { InvoiceRepository, InvoiceTask } from '../application/ports/invoicing';
import { buyerIsNamed, INVOICE_SERIES, type Invoice, type InvoiceKind } from '../domain/invoice';
import type { InvoiceSeries } from '../domain/invoice';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const INCLUDE = { lines: { orderBy: { position: 'asc' } } } as const;
type InvoiceRow = Prisma.OrderingInvoiceGetPayload<{ include: typeof INCLUDE }>;

function toInvoice(row: InvoiceRow): Invoice {
  return {
    id: row.id as Id<'Invoice'>,
    orderId: row.orderId as Id<'Order'>,
    sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
    sellerId: row.sellerId as Id<'Seller'>,
    kind: row.kind as InvoiceKind,
    sequenceNumber: row.sequenceNumber,
    documentNumber: row.documentNumber,
    issuedAt: toInstant(row.issuedAt),
    issuedOn: toInstant(row.issuedOn).toZonedDateTimeISO('UTC').toPlainDate(),
    zone: row.issueZone,
    currency: row.currency,
    orderTotal: row.orderTotal,
    buyerNamedFrom: row.buyerNamedFrom,
    partiesSealed: row.partiesSealed,
    gross: row.grossAmount,
    tax: row.taxAmount,
    platformPaid: row.platformPaidAmount,
    lines: row.lines.map((line) => ({
      orderLineId: line.orderLineId as Id<'OrderLine'>,
      position: line.position,
      productName: line.productName,
      variantLabel: line.variantLabel,
      quantity: line.quantity,
      unit: line.unitAmount,
      amount: line.lineAmount,
      discount: line.discountAmount,
      taxInclusive: line.taxInclusive,
      taxRateBps: line.taxRateBps,
      tax: line.taxAmount,
      gross: line.grossAmount,
      platformPaid: line.platformPaidAmount,
    })),
  };
}

export class PrismaInvoiceRepository implements InvoiceRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGenerator,
  ) {}

  async hasTasks(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const task = await this.prisma.tx(market).orderingInvoiceTask.findFirst({
      where: { marketId: market.marketId, sellerOrderId: { in: [...sellerOrderIds] } },
      select: { sellerOrderId: true },
    });
    return task !== null;
  }

  async addTasks(
    market: MarketContext,
    tasks: readonly Omit<InvoiceTask, 'attempts'>[],
    now: Temporal.Instant,
  ) {
    await this.prisma.tx(market).orderingInvoiceTask.createMany({
      data: tasks.map((task) => ({
        ...task,
        marketId: market.marketId,
        tenantId: market.tenantId,
        state: 'pending',
        nextAttemptAt: toDate(now),
        createdAt: toDate(now),
      })),
      skipDuplicates: true,
    });
  }

  async findDueTasks(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).orderingInvoiceTask.findMany({
      where: { marketId: market.marketId, state: 'pending', nextAttemptAt: { lte: toDate(now) } },
      select: {
        sellerOrderId: true,
        orderId: true,
        sellerId: true,
        invoiceId: true,
        factsSealed: true,
        attempts: true,
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { sellerOrderId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      orderId: row.orderId as Id<'Order'>,
      sellerId: row.sellerId as Id<'Seller'>,
      invoiceId: row.invoiceId as Id<'Invoice'>,
      // An open task always has them (CHECK).
      factsSealed: row.factsSealed!,
      attempts: row.attempts,
    }));
  }

  async claimTask(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    // Changes nothing: the update takes the row's lock, and a task issued meanwhile no longer matches.
    const claimed = await this.prisma.tx(market).orderingInvoiceTask.updateMany({
      where: { marketId: market.marketId, sellerOrderId, state: 'pending' },
      data: { attempts: { increment: 0 } },
    });
    return claimed.count === 1;
  }

  async dropTask(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    await this.prisma.tx(market).orderingInvoiceTask.updateMany({
      where: { marketId: market.marketId, sellerOrderId, state: 'pending' },
      data: { state: 'not-needed', factsSealed: null },
    });
  }

  async countRefusal(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    nextAttemptAt: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, sellerOrderId, state: 'pending' };
    const counted = await tx.orderingInvoiceTask.updateMany({
      where,
      data: { attempts: { increment: 1 }, nextAttemptAt: toDate(nextAttemptAt) },
    });
    if (counted.count === 0) return 0;
    // The increment holds the row's lock until the unit ends, so this reads our own count.
    const row = await tx.orderingInvoiceTask.findFirst({ where, select: { attempts: true } });
    return row?.attempts ?? 0;
  }

  async nextNumber(market: MarketContext, sellerId: Id<'Seller'>, series: InvoiceSeries) {
    const key = { marketId: market.marketId, sellerId, series };
    // One INSERT ... ON CONFLICT DO UPDATE: the first invoices of a seller cannot race each other.
    const row = await this.prisma.tx(market).orderingInvoiceSequence.upsert({
      where: { marketId: market.marketId, marketId_sellerId_series: key },
      create: { ...key, tenantId: market.tenantId, lastNumber: 1n },
      update: { lastNumber: { increment: 1n } },
      select: { lastNumber: true },
    });
    return row.lastNumber;
  }

  async issue(market: MarketContext, invoice: Invoice) {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.orderingInvoice.create({
      data: {
        ...scope,
        id: invoice.id,
        orderId: invoice.orderId,
        sellerOrderId: invoice.sellerOrderId,
        sellerId: invoice.sellerId,
        kind: invoice.kind,
        series: INVOICE_SERIES,
        sequenceNumber: invoice.sequenceNumber,
        documentNumber: invoice.documentNumber,
        issuedAt: toDate(invoice.issuedAt),
        issuedOn: new Date(`${invoice.issuedOn.toString()}T00:00:00Z`),
        issueZone: invoice.zone,
        currency: invoice.currency,
        grossAmount: invoice.gross,
        taxAmount: invoice.tax,
        platformPaidAmount: invoice.platformPaid,
        orderTotal: invoice.orderTotal,
        buyerNamedFrom: invoice.buyerNamedFrom,
        buyerNamed: buyerIsNamed(invoice),
        partiesSealed: invoice.partiesSealed,
      },
    });
    await tx.orderingInvoiceLine.createMany({
      data: invoice.lines.map((line) => ({
        ...scope,
        id: this.ids.next<'InvoiceLine'>(),
        invoiceId: invoice.id,
        sellerOrderId: invoice.sellerOrderId,
        orderLineId: line.orderLineId,
        position: line.position,
        productName: line.productName,
        variantLabel: line.variantLabel,
        quantity: line.quantity,
        unitAmount: line.unit,
        lineAmount: line.amount,
        discountAmount: line.discount,
        taxInclusive: line.taxInclusive,
        taxRateBps: line.taxRateBps,
        taxAmount: line.tax,
        grossAmount: line.gross,
        platformPaidAmount: line.platformPaid,
      })),
    });
    const closed = await tx.orderingInvoiceTask.updateMany({
      where: { ...scope, sellerOrderId: invoice.sellerOrderId, state: 'pending' },
      data: { state: 'issued', factsSealed: null },
    });
    if (closed.count !== 1) throw new Error('ordering: an invoice without its open task');
  }

  async listOfOrder(market: MarketContext, orderId: Id<'Order'>) {
    const rows = await this.prisma.tx(market).orderingInvoice.findMany({
      where: { marketId: market.marketId, orderId },
      include: INCLUDE,
      orderBy: { sellerOrder: { position: 'asc' } },
    });
    return rows.map(toInvoice);
  }

  async findOfSellerOrder(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    sellerId: Id<'Seller'>,
  ) {
    const row = await this.prisma.tx(market).orderingInvoice.findFirst({
      where: { marketId: market.marketId, sellerOrderId, sellerId },
      include: INCLUDE,
    });
    return row === null ? null : toInvoice(row);
  }
}
