import { randomInt } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CommissionDocumentRepository,
  CommissionLineGroup,
  CommissionReturnTask,
  StoredCommissionDocument,
} from '../application/ports/commission-documents';
import type {
  CommissionDocumentKind,
  CommissionDocumentLine,
  CommissionLineBasis,
} from '../domain/commission-document';
import type { Payout } from '../domain/payout';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Rows per statement: fifteen values a line, and a statement takes 65,535. */
const CHUNK = 1000;
function* chunksOf<T>(all: readonly T[]): Generator<T[]> {
  for (let start = 0; start < all.length; start += CHUNK) yield all.slice(start, start + CHUNK);
}

/** People type these: no 0, 1, I, L or O (the CHECK holds the same). */
const CODE_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newSeriesCode = (): string =>
  Array.from({ length: 5 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');

type Row = Prisma.CommissionPayoutsDocumentGetPayload<object>;
const toDocument = (row: Row): StoredCommissionDocument => ({
  id: row.id as Id<'CommissionDocument'>,
  sellerId: row.sellerId as Id<'Seller'>,
  currency: row.currency,
  kind: row.kind as CommissionDocumentKind,
  payoutId: row.payoutId as Id<'Payout'> | null,
  refundId: row.refundId as Id<'Refund'> | null,
  invoiceId: row.invoiceId as Id<'CommissionDocument'> | null,
  ruleVersionId: row.ruleVersionId,
  sequenceNumber: row.sequenceNumber,
  documentNumber: row.documentNumber,
  issuedAt: toInstant(row.issuedAt),
  issuedOn: toInstant(row.issuedOn).toZonedDateTimeISO('UTC').toPlainDate(),
  zone: row.issueZone,
  charged: { commission: row.chargedCommission, tax: row.chargedTax },
  returned: { commission: row.returnedCommission, tax: row.returnedTax },
  partiesSealed: row.partiesSealed,
});

/** {@link CommissionDocumentRepository}, scoped by `marketId` in every `where`. */
export class PrismaCommissionDocumentRepository implements CommissionDocumentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async oweInvoice(
    market: MarketContext,
    payout: Pick<Payout, 'id' | 'sellerId' | 'currency'>,
    now: Temporal.Instant,
  ) {
    await this.prisma.tx(market).commissionPayoutsInvoiceTask.create({
      data: {
        payoutId: payout.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: payout.sellerId,
        currency: payout.currency,
        state: 'pending',
        nextAttemptAt: toDate(now),
        createdAt: toDate(now),
      },
    });
  }

  async oweReturn(
    market: MarketContext,
    refund: Omit<CommissionReturnTask, 'attempts'>,
    now: Temporal.Instant,
  ) {
    await this.prisma.tx(market).commissionPayoutsReturnTask.createMany({
      data: [
        {
          refundId: refund.refundId,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: refund.sellerId,
          sellerOrderId: refund.sellerOrderId,
          state: 'pending',
          nextAttemptAt: toDate(now),
          createdAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
  }

  async findDueInvoices(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsInvoiceTask.findMany({
      where: { marketId: market.marketId, state: 'pending', nextAttemptAt: { lte: toDate(now) } },
      select: { payoutId: true, sellerId: true, currency: true, attempts: true },
      orderBy: [{ nextAttemptAt: 'asc' }, { payoutId: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      payoutId: row.payoutId as Id<'Payout'>,
      sellerId: row.sellerId as Id<'Seller'>,
      currency: row.currency,
      attempts: row.attempts,
    }));
  }

  async findDueReturns(
    market: MarketContext,
    due: {
      readonly now: Temporal.Instant;
      readonly createdBefore: Temporal.Instant;
      readonly limit: number;
    },
  ) {
    const rows = await this.prisma.namedQuery(market, 'commission-payouts.due-commission-returns', {
      now: toDate(due.now).toISOString(),
      createdBefore: toDate(due.createdBefore).toISOString(),
      limit: due.limit,
    });
    return rows.map((row) => ({
      refundId: row.refundId as Id<'Refund'>,
      sellerId: row.sellerId as Id<'Seller'>,
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      attempts: row.attempts,
    }));
  }

  async claimInvoice(market: MarketContext, payoutId: Id<'Payout'>) {
    // Changes nothing: the update takes the row's lock, and a task closed meanwhile no longer matches.
    const claimed = await this.prisma.tx(market).commissionPayoutsInvoiceTask.updateMany({
      where: { marketId: market.marketId, payoutId, state: 'pending' },
      data: { attempts: { increment: 0 } },
    });
    return claimed.count === 1;
  }

  async claimReturns(
    market: MarketContext,
    which: { readonly refundId: Id<'Refund'> } | { readonly sellerId: Id<'Seller'> },
    limit: number,
  ) {
    const tasks = this.prisma.tx(market).commissionPayoutsReturnTask;
    const open = { marketId: market.marketId, state: 'pending' };
    const found = await tasks.findMany({
      where: { ...open, ...which },
      select: { refundId: true },
      orderBy: [{ createdAt: 'asc' }, { refundId: 'asc' }],
      take: limit,
    });
    if (found.length === 0) return [];
    const where = { ...open, refundId: { in: found.map(({ refundId }) => refundId) } };
    // As above: locked, then read again, so that one a note answered meanwhile is left out.
    await tasks.updateMany({ where, data: { attempts: { increment: 0 } } });
    const rows = await tasks.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { refundId: 'asc' }],
    });
    return rows.map((row) => ({
      refundId: row.refundId as Id<'Refund'>,
      sellerId: row.sellerId as Id<'Seller'>,
      sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
      attempts: row.attempts,
    }));
  }

  async dropInvoice(market: MarketContext, payoutId: Id<'Payout'>) {
    await this.prisma.tx(market).commissionPayoutsInvoiceTask.updateMany({
      where: { marketId: market.marketId, payoutId, state: 'pending' },
      data: { state: 'not-needed' },
    });
  }

  async dropReturns(market: MarketContext, refundIds: readonly Id<'Refund'>[]) {
    for (const ids of chunksOf(refundIds)) {
      await this.prisma.tx(market).commissionPayoutsReturnTask.updateMany({
        where: { marketId: market.marketId, refundId: { in: ids }, state: 'pending' },
        data: { state: 'not-needed' },
      });
    }
  }

  async countInvoiceRefusal(
    market: MarketContext,
    payoutId: Id<'Payout'>,
    nextAttemptAt: Temporal.Instant,
  ) {
    const tasks = this.prisma.tx(market).commissionPayoutsInvoiceTask;
    const where = { marketId: market.marketId, payoutId, state: 'pending' };
    const data = { attempts: { increment: 1 }, nextAttemptAt: toDate(nextAttemptAt) };
    if ((await tasks.updateMany({ where, data })).count === 0) return 0;
    // The increment holds the row's lock until the unit ends, so this reads our own count.
    return (await tasks.findFirst({ where, select: { attempts: true } }))?.attempts ?? 0;
  }

  async countReturnRefusal(
    market: MarketContext,
    refundId: Id<'Refund'>,
    nextAttemptAt: Temporal.Instant,
  ) {
    const tasks = this.prisma.tx(market).commissionPayoutsReturnTask;
    const where = { marketId: market.marketId, refundId, state: 'pending' };
    const data = { attempts: { increment: 1 }, nextAttemptAt: toDate(nextAttemptAt) };
    if ((await tasks.updateMany({ where, data })).count === 0) return 0;
    return (await tasks.findFirst({ where, select: { attempts: true } }))?.attempts ?? 0;
  }

  async nextNumber(market: MarketContext, sellerId: Id<'Seller'>, series: CommissionDocumentKind) {
    const key = { marketId: market.marketId, sellerId, series };
    // One INSERT ... ON CONFLICT DO UPDATE. A code another seller has fails the unit, and the next pass
    // draws a new one.
    const row = await this.prisma.tx(market).commissionPayoutsDocumentSequence.upsert({
      where: { marketId: market.marketId, marketId_sellerId_series: key },
      create: { ...key, tenantId: market.tenantId, seriesCode: newSeriesCode(), lastNumber: 1n },
      update: { lastNumber: { increment: 1n } },
      select: { lastNumber: true, seriesCode: true },
    });
    return { sequenceNumber: row.lastNumber, seriesCode: row.seriesCode };
  }

  async issue(
    market: MarketContext,
    document: StoredCommissionDocument,
    lines: readonly CommissionDocumentLine[],
  ) {
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const lineCount = lines.length;
    const { id, charged, returned, payoutId } = document;
    await tx.commissionPayoutsDocument.create({
      data: {
        ...scope,
        id,
        sellerId: document.sellerId,
        currency: document.currency,
        kind: document.kind,
        payoutId,
        refundId: document.refundId,
        invoiceId: document.invoiceId,
        ruleVersionId: document.ruleVersionId,
        sequenceNumber: document.sequenceNumber,
        documentNumber: document.documentNumber,
        issuedAt: toDate(document.issuedAt),
        issuedOn: new Date(`${document.issuedOn.toString()}T00:00:00Z`),
        issueZone: document.zone,
        chargedCommission: charged.commission,
        chargedTax: charged.tax,
        returnedCommission: returned.commission,
        returnedTax: returned.tax,
        lineCount,
        partiesSealed: document.partiesSealed,
      },
    });
    let position = 0;
    for (const chunk of chunksOf(lines)) {
      await tx.commissionPayoutsDocumentLine.createMany({
        data: chunk.map((line) => ({
          ...scope,
          documentId: id,
          position: (position += 1),
          lineCount,
          sellerOrderId: line.sellerOrderId,
          orderId: line.orderId,
          refundId: line.refundId,
          basis: line.basis,
          baseAmount: line.base,
          commissionAmount: line.commission,
          taxAmount: line.tax,
          commissionRateBps: line.commissionRateBps,
          taxRateBps: line.taxRateBps,
        })),
      });
    }
    // A refund booked by a node of the release before has no task: the line itself keeps it off any
    // other document.
    const refundIds = lines.flatMap(({ refundId }) => (refundId === null ? [] : [refundId]));
    for (const ids of chunksOf(refundIds)) {
      await tx.commissionPayoutsReturnTask.updateMany({
        where: { marketId: market.marketId, refundId: { in: ids }, state: 'pending' },
        data: { state: 'documented' },
      });
    }
    if (payoutId === null) return;
    const closed = await tx.commissionPayoutsInvoiceTask.updateMany({
      where: { marketId: market.marketId, payoutId, state: 'pending' },
      data: { state: 'issued' },
    });
    if (closed.count !== 1) throw new Error('commission-payouts: an invoice without its open task');
  }

  async invoicesOf(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const found = new Map<string, Id<'CommissionDocument'>>();
    for (const ids of chunksOf(sellerOrderIds)) {
      const rows = await this.prisma.tx(market).commissionPayoutsDocumentLine.findMany({
        where: { marketId: market.marketId, sellerOrderId: { in: ids }, refundId: null },
        select: { sellerOrderId: true, documentId: true },
      });
      for (const row of rows) {
        found.set(row.sellerOrderId, row.documentId as Id<'CommissionDocument'>);
      }
    }
    return found;
  }

  async findInvoiceOf(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).commissionPayoutsDocumentLine.findFirst({
      where: { marketId: market.marketId, sellerOrderId, refundId: null },
      select: { document: { select: { id: true, currency: true } } },
    });
    return row === null
      ? null
      : {
          id: row.document.id as Id<'CommissionDocument'>,
          currency: row.document.currency,
        };
  }

  async findOfPayout(market: MarketContext, payout: Pick<Payout, 'id' | 'sellerId'>) {
    const row = await this.prisma.tx(market).commissionPayoutsDocument.findFirst({
      where: { marketId: market.marketId, payoutId: payout.id, sellerId: payout.sellerId },
    });
    return row === null ? null : toDocument(row);
  }

  async groupsOf(market: MarketContext, documentId: Id<'CommissionDocument'>) {
    const lines = this.prisma.tx(market).commissionPayoutsDocumentLine;
    const groups: CommissionLineGroup[] = [];
    for (const kind of ['charge', 'return'] as const) {
      const rows = await lines.groupBy({
        by: ['basis', 'commissionRateBps', 'taxRateBps'],
        where: {
          ...{ marketId: market.marketId, documentId },
          refundId: kind === 'charge' ? null : { not: null },
        },
        _count: { _all: true },
        _sum: { baseAmount: true, commissionAmount: true, taxAmount: true },
        orderBy: [{ commissionRateBps: 'asc' }, { taxRateBps: 'asc' }],
      });
      groups.push(
        ...rows.map((row) => ({
          kind,
          basis: row.basis as CommissionLineBasis,
          commissionRateBps: row.commissionRateBps,
          taxRateBps: row.taxRateBps,
          postings: row._count._all,
          base: row._sum.baseAmount ?? 0n,
          commission: row._sum.commissionAmount ?? 0n,
          tax: row._sum.taxAmount ?? 0n,
        })),
      );
    }
    return groups;
  }

  async notesOf(market: MarketContext, invoiceId: Id<'CommissionDocument'>, limit: number) {
    const documents = this.prisma.tx(market).commissionPayoutsDocument;
    const where = { marketId: market.marketId, invoiceId };
    const rows = await documents.findMany({
      where,
      include: { lines: { select: { sellerOrderId: true } } },
      orderBy: { sequenceNumber: 'desc' },
      take: limit,
    });
    return {
      notes: rows.map((row) => ({
        ...toDocument(row),
        // A note has one line (CHECK).
        sellerOrderId: row.lines[0]!.sellerOrderId as Id<'SellerOrder'>,
      })),
      count: rows.length < limit ? rows.length : await documents.count({ where }),
    };
  }
}
