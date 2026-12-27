import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { LedgerEntry } from '../../domain/ledger';
import type { MarketLedgerFilter } from '../../domain/market-ledger-list';
import type { LedgerListCursor, LedgerSort } from '../../domain/seller-page-lists';

export const MARKET_LEDGER_READER = Symbol('COMMISSION_PAYOUTS_MARKET_LEDGER_READER');

/**
 * The read side of the Market-wide Ledger page: the ledger rows of every seller of one Market.
 * Every method runs in the open read unit of the use case. The caller keeps a count, a sort other
 * than newest recorded first and a selective filter to a bounded list (market-ledger-flow.ts).
 * It writes nothing.
 */
export interface MarketLedgerReader {
  /** One page in the sort's order (ties by id); `after` (newest recorded first only) starts after that row. */
  page(
    market: MarketContext,
    filter: MarketLedgerFilter,
    sort: LedgerSort,
    offset: number,
    limit: number,
    after?: LedgerListCursor | null,
  ): Promise<readonly LedgerEntry[]>;

  /** Only the ids of {@link page} from the first row (the export's selector). */
  ids(
    market: MarketContext,
    filter: MarketLedgerFilter,
    sort: LedgerSort,
    limit: number,
  ): Promise<readonly Id<'LedgerEntry'>[]>;

  count(market: MarketContext, filter: MarketLedgerFilter): Promise<number>;

  /** The rows of these ids that are in the Market. */
  byIds(market: MarketContext, ids: readonly Id<'LedgerEntry'>[]): Promise<readonly LedgerEntry[]>;
}
