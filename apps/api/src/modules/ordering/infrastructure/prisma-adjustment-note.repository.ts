import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdjustmentNoteRepository } from '../application/ports/adjustment-notes';
import type { AdjustmentNote } from '../domain/adjustment-note';
import { ADJUSTMENT_SERIES } from '../domain/invoice';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** The rest follows a minute later. A seller order never has this many refunds. */
const MAX_NEW_TASKS = 500;

const INCLUDE = { lines: { orderBy: { invoiceLine: { position: 'asc' } } } } as const;
type NoteRow = Prisma.OrderingAdjustmentNoteGetPayload<{ include: typeof INCLUDE }>;

function toNote(row: NoteRow): AdjustmentNote {
  return {
    id: row.id as Id<'AdjustmentNote'>,
    invoiceId: row.invoiceId as Id<'Invoice'>,
    refundId: row.refundId as Id<'Refund'>,
    sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
    sellerId: row.sellerId as Id<'Seller'>,
    sequenceNumber: row.sequenceNumber,
    documentNumber: row.documentNumber,
    issuedAt: toInstant(row.issuedAt),
    issuedOn: toInstant(row.issuedOn).toZonedDateTimeISO('UTC').toPlainDate(),
    zone: row.issueZone,
    gross: row.grossAmount,
    tax: row.taxAmount,
    platformPaid: row.platformPaidAmount,
    delivery: row.deliveryAmount,
    lines: row.lines.map((line) => ({
      orderLineId: line.orderLineId as Id<'OrderLine'>,
      quantity: line.quantity,
      gross: line.grossAmount,
      tax: line.taxAmount,
      platformPaid: line.platformPaidAmount,
    })),
  };
}

export class PrismaAdjustmentNoteRepository implements AdjustmentNoteRepository {
  constructor(private readonly prisma: PrismaService) {}

  addTasks(market: MarketContext, sellerOrderId: Id<'SellerOrder'>, now: Temporal.Instant) {
    return this.addTasksOf(market, { sellerOrderId }, now);
  }

  addMissedTasks(market: MarketContext, since: Temporal.Instant, now: Temporal.Instant) {
    return this.addTasksOf(market, { requestedAt: { gte: toDate(since) } }, now);
  }

  private async addTasksOf(
    market: MarketContext,
    which: Prisma.OrderingRefundWhereInput,
    now: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const refunds = await tx.orderingRefund.findMany({
      where: {
        ...which,
        marketId: market.marketId,
        state: 'succeeded',
        lines: { some: {} },
        adjustmentNoteTask: { is: null },
        sellerOrder: { invoiceTask: { is: { state: { not: 'not-needed' } } } },
      },
      select: { id: true, sellerOrderId: true },
      orderBy: { id: 'asc' },
      take: MAX_NEW_TASKS,
    });
    if (refunds.length === 0) return 0;
    const written = await tx.orderingAdjustmentNoteTask.createMany({
      data: refunds.map(({ id, sellerOrderId }) => ({
        refundId: id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerOrderId,
        state: 'pending',
        nextAttemptAt: toDate(now),
        createdAt: toDate(now),
      })),
      skipDuplicates: true,
    });
    return written.count;
  }

  async findDueTasks(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).orderingAdjustmentNoteTask.findMany({
      where: {
        marketId: market.marketId,
        state: 'pending',
        nextAttemptAt: { lte: toDate(now) },
        refund: { sellerOrder: { invoiceTask: { is: { state: { not: 'pending' } } } } },
      },
      select: {
        refundId: true,
        sellerOrderId: true,
        attempts: true,
        refund: { select: { sellerId: true } },
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { refundId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      refundId: row.refundId as Id<'Refund'>,
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      sellerId: row.refund.sellerId as Id<'Seller'>,
      attempts: row.attempts,
    }));
  }

  async claimTask(market: MarketContext, refundId: Id<'Refund'>) {
    // Changes nothing: the update takes the row's lock, and a task issued meanwhile no longer matches.
    const claimed = await this.prisma.tx(market).orderingAdjustmentNoteTask.updateMany({
      where: { marketId: market.marketId, refundId, state: 'pending' },
      data: { attempts: { increment: 0 } },
    });
    return claimed.count === 1;
  }

  async dropTask(market: MarketContext, refundId: Id<'Refund'>) {
    await this.prisma.tx(market).orderingAdjustmentNoteTask.updateMany({
      where: { marketId: market.marketId, refundId, state: 'pending' },
      data: { state: 'not-needed' },
    });
  }

  async countRefusal(
    market: MarketContext,
    refundId: Id<'Refund'>,
    nextAttemptAt: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, refundId, state: 'pending' };
    const counted = await tx.orderingAdjustmentNoteTask.updateMany({
      where,
      data: { attempts: { increment: 1 }, nextAttemptAt: toDate(nextAttemptAt) },
    });
    if (counted.count === 0) return 0;
    // The increment holds the row's lock until the unit ends, so this reads our own count.
    const row = await tx.orderingAdjustmentNoteTask.findFirst({
      where,
      select: { attempts: true },
    });
    return row?.attempts ?? 0;
  }

  async issue(market: MarketContext, note: AdjustmentNote) {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.orderingAdjustmentNote.create({
      data: {
        ...scope,
        id: note.id,
        invoiceId: note.invoiceId,
        refundId: note.refundId,
        sellerOrderId: note.sellerOrderId,
        sellerId: note.sellerId,
        series: ADJUSTMENT_SERIES,
        sequenceNumber: note.sequenceNumber,
        documentNumber: note.documentNumber,
        issuedAt: toDate(note.issuedAt),
        issuedOn: new Date(`${note.issuedOn.toString()}T00:00:00Z`),
        issueZone: note.zone,
        grossAmount: note.gross,
        taxAmount: note.tax,
        platformPaidAmount: note.platformPaid,
        deliveryAmount: note.delivery,
      },
    });
    await tx.orderingAdjustmentNoteLine.createMany({
      data: note.lines.map((line) => ({
        ...scope,
        noteId: note.id,
        refundId: note.refundId,
        orderLineId: line.orderLineId,
        quantity: line.quantity,
        grossAmount: line.gross,
        taxAmount: line.tax,
        platformPaidAmount: line.platformPaid,
      })),
    });
    const closed = await tx.orderingAdjustmentNoteTask.updateMany({
      where: { ...scope, refundId: note.refundId, state: 'pending' },
      data: { state: 'issued' },
    });
    if (closed.count !== 1) throw new Error('ordering: a note without its open task');
  }

  async listOfInvoices(market: MarketContext, invoiceIds: readonly Id<'Invoice'>[]) {
    if (invoiceIds.length === 0) return [];
    const rows = await this.prisma.tx(market).orderingAdjustmentNote.findMany({
      where: { marketId: market.marketId, invoiceId: { in: [...invoiceIds] } },
      include: INCLUDE,
      orderBy: { sequenceNumber: 'asc' },
    });
    return rows.map(toNote);
  }
}
