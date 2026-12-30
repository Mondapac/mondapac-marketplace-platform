import { money, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LedgerPage,
  LedgerRepository,
  PlatformBorneRefund,
} from '../application/ports/ledger.repository';
import {
  isCredit,
  LEDGER_KINDS,
  savingsOf,
  type LedgerEntry,
  type LedgerKind,
} from '../domain/ledger';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

export interface Row {
  readonly id: string;
  readonly sellerId: string;
  readonly orderId: string;
  readonly sellerOrderId: string;
  readonly orderLineId: string | null;
  readonly kind: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly rateBps: number | null;
  readonly baseAmount: bigint | null;
  readonly standardRateBps?: number | null;
  readonly categoryDifferenceBps?: number | null;
  readonly savedAmount?: bigint | null;
  readonly rewardAmount?: bigint | null;
  readonly sourceId: string | null;
  readonly occurredAt: Date;
  readonly recordedAt: Date;
}

/** A stored ledger row as the domain reads it (also used by the list reader). */
export const toEntry = (row: Row): LedgerEntry => ({
  id: row.id as Id<'LedgerEntry'>,
  sellerId: row.sellerId as Id<'Seller'>,
  orderId: row.orderId as Id<'Order'>,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  orderLineId: row.orderLineId as Id<'OrderLine'> | null,
  kind: row.kind as LedgerKind,
  amount: money(row.amount, row.currency),
  rateBps: row.rateBps,
  baseAmount: row.baseAmount,
  ...(row.savedAmount === undefined || row.savedAmount === null
    ? {}
    : { standardRateBps: row.standardRateBps ?? null, savedAmount: row.savedAmount }),
  ...(row.categoryDifferenceBps == null
    ? {}
    : { categoryDifferenceBps: row.categoryDifferenceBps }),
  ...(row.rewardAmount == null ? {} : { rewardAmount: row.rewardAmount }),
  sourceId: row.sourceId as Id<'Refund'> | Id<'Dispute'> | null,
  occurredAt: toInstant(row.occurredAt),
  recordedAt: toInstant(row.recordedAt),
});

/** Rows recorded before the cursor, newest first: `(recorded_at, id) < (cursor)`. */
const afterCursor = (page: LedgerPage) =>
  page.after === null
    ? {}
    : {
        OR: [
          { recordedAt: { lt: toDate(page.after.recordedAt) } },
          { recordedAt: toDate(page.after.recordedAt), id: { lt: page.after.id } },
        ],
      };

/**
 * {@link LedgerRepository} on `commission_payouts.ledger_entries`, scoped by `marketId` in every
 * `where`. It only reads and inserts; the table refuses anything else.
 */
export class PrismaLedgerRepository implements LedgerRepository {
  constructor(private readonly prisma: PrismaService) {}

  async sellerOfSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findFirst({
      where: { marketId: market.marketId, sellerOrderId },
      select: { sellerId: true },
    });
    return row === null ? null : (row.sellerId as Id<'Seller'>);
  }

  async hasSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const row = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findFirst({
      where: { marketId: market.marketId, sellerOrderId },
      select: { id: true },
    });
    return row !== null;
  }

  async listSellerOrder(market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: { marketId: market.marketId, sellerOrderId },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toEntry);
  }

  async recordPlatformBorne(market: MarketContext, refund: PlatformBorneRefund): Promise<void> {
    await this.prisma.tx(market).commissionPayoutsPlatformBorneRefund.createMany({
      data: [
        {
          marketId: market.marketId,
          refundId: refund.refundId,
          tenantId: market.tenantId,
          sellerId: refund.sellerId,
          orderId: refund.orderId,
          sellerOrderId: refund.sellerOrderId,
          goodsAmount: refund.goods.amount,
          currency: refund.goods.currency,
          settledAt: toDate(refund.settledAt),
          recordedAt: toDate(refund.recordedAt),
        },
      ],
      skipDuplicates: true,
    });
  }

  async append(market: MarketContext, entries: readonly LedgerEntry[]): Promise<number> {
    if (entries.length === 0) return 0;
    const created = await this.prisma.tx(market).commissionPayoutsLedgerEntry.createMany({
      data: entries.map((entry) => ({
        id: entry.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: entry.sellerId,
        orderId: entry.orderId,
        sellerOrderId: entry.sellerOrderId,
        orderLineId: entry.orderLineId,
        kind: entry.kind,
        amount: entry.amount.amount,
        currency: entry.amount.currency,
        rateBps: entry.rateBps,
        baseAmount: entry.baseAmount,
        standardRateBps: entry.standardRateBps ?? null,
        categoryDifferenceBps: entry.categoryDifferenceBps ?? null,
        savedAmount: entry.savedAmount ?? null,
        rewardAmount: entry.rewardAmount ?? null,
        sourceId: entry.sourceId,
        occurredAt: toDate(entry.occurredAt),
        recordedAt: toDate(entry.recordedAt),
      })),
      skipDuplicates: true,
    });
    return created.count;
  }

  async list(market: MarketContext, sellerId: Id<'Seller'>, page: LedgerPage) {
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: { marketId: market.marketId, sellerId, ...afterCursor(page) },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
    });
    return rows.map(toEntry);
  }

  async savingsBetween(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    // One grouped sum per window on the partial index of the rows that carry a saving, one after
    // the other: a read-only unit opens no transaction, so parallel sums would hold one pool
    // connection each (Mojtaba).
    const tx = this.prisma.tx(market);
    const answers: (readonly { readonly currency: string; readonly saved: bigint }[])[] = [];
    for (const { from, to } of windows) {
      const groups = await tx.commissionPayoutsLedgerEntry.groupBy({
        by: ['currency', 'kind'],
        where: {
          marketId: market.marketId,
          sellerId,
          savedAmount: { not: null },
          occurredAt: { gte: toDate(from), lt: toDate(to) },
        },
        _sum: { savedAmount: true },
      });
      answers.push(
        savingsOf(
          groups.map((group) => ({
            currency: group.currency,
            kind: group.kind,
            saved: group._sum.savedAmount ?? 0n,
          })),
        ),
      );
    }
    return answers;
  }

  async sums(market: MarketContext, sellerId: Id<'Seller'>) {
    const groups = await this.prisma.tx(market).commissionPayoutsLedgerEntry.groupBy({
      by: ['currency', 'kind'],
      where: { marketId: market.marketId, sellerId },
      _sum: { amount: true },
    });
    return groups
      .filter((group) => (LEDGER_KINDS as readonly string[]).includes(group.kind))
      .map((group) => ({
        currency: group.currency,
        kind: group.kind as LedgerKind,
        amount: group._sum.amount ?? 0n,
      }));
  }

  async netBySellerOrder(market: MarketContext, sellerId: Id<'Seller'>, currency: string) {
    const groups = await this.prisma.tx(market).commissionPayoutsLedgerEntry.groupBy({
      by: ['sellerOrderId', 'kind'],
      where: { marketId: market.marketId, sellerId, currency },
      _sum: { amount: true },
    });
    const nets = new Map<Id<'SellerOrder'>, bigint>();
    for (const group of groups) {
      if (!(LEDGER_KINDS as readonly string[]).includes(group.kind)) continue;
      const amount = group._sum.amount ?? 0n;
      const signed = isCredit(group.kind as LedgerKind) ? amount : -amount;
      const key = group.sellerOrderId as Id<'SellerOrder'>;
      nets.set(key, (nets.get(key) ?? 0n) + signed);
    }
    return [...nets].map(([sellerOrderId, net]) => ({ sellerOrderId, net }));
  }
}
