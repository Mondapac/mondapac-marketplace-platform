import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { LedgerReportReader } from '../application/ports/ledger-report.reader';
import {
  LEDGER_NET_REVENUE_KINDS,
  LEDGER_REPORT_KINDS,
  type DeliveryCredit,
  type LedgerNetRevenueEntry,
  type LedgerNetRevenueKind,
  type LedgerReportEntry,
  type LedgerReportKind,
  type LedgerReportPage,
  type LedgerReportWindow,
} from '../contracts/commission-payouts-reporting.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** Seller orders whose returned rewards are read at once. */
const REWARD_PAGE = 500;

/** Only the columns reporting may see: ids and money (no order, line, rate or source). */
const SELECT = {
  id: true,
  sellerOrderId: true,
  sellerId: true,
  kind: true,
  amount: true,
  baseAmount: true,
  currency: true,
  occurredAt: true,
} as const;

interface Row {
  readonly id: string;
  readonly sellerOrderId: string;
  readonly sellerId: string;
  readonly kind: string;
  readonly amount: bigint;
  readonly baseAmount: bigint | null;
  readonly currency: string;
  readonly occurredAt: Date;
}

const toEntry = (row: Row): LedgerReportEntry => ({
  entryId: row.id as Id<'LedgerEntry'>,
  sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
  sellerId: row.sellerId as Id<'Seller'>,
  kind: row.kind as LedgerReportKind,
  amount: row.amount,
  // A cashback row never has a base; a commission row always has one (CHECK).
  baseAmount: row.kind === 'commission' || row.kind === 'refund-commission' ? row.baseAmount : null,
  currency: row.currency,
  occurredAt: Temporal.Instant.fromEpochMilliseconds(row.occurredAt.getTime()),
});

/**
 * {@link LedgerReportReader} on `commission_payouts.ledger_entries`, with `marketId` in every
 * `where`. The seller orders' rows come by the `(market_id, seller_order_id)` index; the recorded
 * page walks the primary key in id order and filters the record time, which suits the one-off
 * history backfill (no index answers `recorded_at` across sellers).
 */
export class PrismaLedgerReportReader implements LedgerReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async entriesOf(market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
        kind: { in: [...LEDGER_REPORT_KINDS] },
      },
      select: SELECT,
      orderBy: { id: 'asc' },
    });
    return rows.map(toEntry);
  }

  async deliveryCreditsOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly DeliveryCredit[]> {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.groupBy({
      by: ['sellerOrderId', 'kind', 'currency'],
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
        kind: { in: ['shipping', 'refund-shipping'] },
      },
      _sum: { amount: true },
      orderBy: { sellerOrderId: 'asc' },
    });
    const credits = new Map<string, DeliveryCredit>();
    for (const row of rows) {
      const known = credits.get(row.sellerOrderId) ?? {
        sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
        credited: 0n,
        returned: 0n,
        currency: row.currency,
      };
      if (known.currency !== row.currency) {
        throw new Error('commission-payouts: one seller order with ledger rows in two currencies');
      }
      const key = row.kind === 'shipping' ? 'credited' : 'returned';
      credits.set(row.sellerOrderId, { ...known, [key]: known[key] + (row._sum.amount ?? 0n) });
    }
    return [...credits.values()];
  }

  async netRevenueEntriesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<readonly LedgerNetRevenueEntry[]> {
    if (sellerOrderIds.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: {
        marketId: market.marketId,
        sellerOrderId: { in: [...sellerOrderIds] },
        kind: { in: [...LEDGER_NET_REVENUE_KINDS] },
      },
      select: {
        sellerOrderId: true,
        kind: true,
        orderLineId: true,
        sourceId: true,
        amount: true,
        currency: true,
      },
      orderBy: [{ sellerOrderId: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => {
      // The CHECK gives every row of these kinds its refund or dispute.
      if (row.sourceId === null) {
        throw new Error('commission-payouts: a reversal row without its source');
      }
      return {
        sellerOrderId: row.sellerOrderId as Id<'SellerOrder'>,
        kind: row.kind as LedgerNetRevenueKind,
        orderLineId: row.orderLineId as Id<'OrderLine'> | null,
        sourceId: row.sourceId as Id<'Refund'> | Id<'Dispute'>,
        amount: row.amount,
        currency: row.currency,
      };
    });
  }

  async entriesRecorded(
    market: MarketContext,
    window: LedgerReportWindow,
    after: Id<'LedgerEntry'> | null,
    limit: number,
  ): Promise<LedgerReportPage> {
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: {
        marketId: market.marketId,
        kind: { in: [...LEDGER_REPORT_KINDS] },
        recordedAt: {
          ...(window.from === null ? {} : { gte: toDate(window.from) }),
          lt: toDate(window.to),
        },
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const entries = rows.slice(0, limit).map(toEntry);
    const last = entries[entries.length - 1];
    return { entries, next: rows.length > limit && last !== undefined ? last.entryId : null };
  }

  async rewardCost(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    currency: string,
  ) {
    const ledger = this.prisma.tx(market).commissionPayoutsLedgerEntry;
    // The partial index on the rows with a reward serves it; there is one row per line.
    const paid = await ledger.groupBy({
      by: ['orderId', 'sellerOrderId'],
      where: {
        marketId: market.marketId,
        kind: 'commission',
        currency,
        rewardAmount: { not: null },
        occurredAt: { gte: toDate(window.from), lt: toDate(window.to) },
      },
      _sum: { rewardAmount: true },
    });
    const orders = new Set<string>();
    let uses = 0;
    let amount = 0n;
    for (let start = 0; start < paid.length; start += REWARD_PAGE) {
      const page = paid.slice(start, start + REWARD_PAGE);
      const returned = await ledger.groupBy({
        by: ['sellerOrderId'],
        where: {
          marketId: market.marketId,
          kind: 'refund-commission',
          currency,
          rewardAmount: { not: null },
          sellerOrderId: { in: page.map((row) => row.sellerOrderId) },
        },
        _sum: { rewardAmount: true },
      });
      const back = new Map(returned.map((row) => [row.sellerOrderId, row._sum.rewardAmount ?? 0n]));
      for (const row of page) {
        const net = (row._sum.rewardAmount ?? 0n) - (back.get(row.sellerOrderId) ?? 0n);
        if (net <= 0n) continue;
        orders.add(row.orderId);
        uses += 1;
        amount += net;
      }
    }
    return { orders: orders.size, uses, amount };
  }
}
