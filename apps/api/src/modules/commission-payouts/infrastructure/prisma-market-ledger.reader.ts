import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MarketLedgerReader } from '../application/ports/market-ledger.reader';
import type { MarketLedgerFilter } from '../domain/market-ledger-list';
import type { LedgerListCursor, LedgerSort } from '../domain/seller-page-lists';
import { toEntry } from './prisma-ledger.repository';
import { afterLedgerCursor, ledgerConditions, ledgerOrder } from './prisma-seller-page-list.reader';

/** The WHERE of the filter: the Market's rows, of the chosen sellers when there are any. */
const where = (market: MarketContext, filter: MarketLedgerFilter) => ({
  marketId: market.marketId,
  ...(filter.sellerIds === null ? {} : { sellerId: { in: [...filter.sellerIds] } }),
  ...ledgerConditions(filter),
});

/**
 * {@link MarketLedgerReader} on `commission_payouts.ledger_entries`, scoped by `marketId` in every
 * `where`. Newest recorded first walks `ledger_entries_market_id_recorded_at_id_idx`. Read-only.
 */
export class PrismaMarketLedgerReader implements MarketLedgerReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    filter: MarketLedgerFilter,
    sort: LedgerSort,
    offset: number,
    limit: number,
    after: LedgerListCursor | null = null,
  ) {
    const base = where(market, filter);
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: after === null ? base : { ...base, AND: [...base.AND, ...afterLedgerCursor(after)] },
      orderBy: ledgerOrder(sort),
      skip: offset,
      take: limit,
    });
    return rows.map(toEntry);
  }

  async ids(market: MarketContext, filter: MarketLedgerFilter, sort: LedgerSort, limit: number) {
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: where(market, filter),
      orderBy: ledgerOrder(sort),
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'LedgerEntry'>);
  }

  count(market: MarketContext, filter: MarketLedgerFilter) {
    return this.prisma
      .tx(market)
      .commissionPayoutsLedgerEntry.count({ where: where(market, filter) });
  }

  async byIds(market: MarketContext, ids: readonly Id<'LedgerEntry'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).commissionPayoutsLedgerEntry.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toEntry);
  }
}
