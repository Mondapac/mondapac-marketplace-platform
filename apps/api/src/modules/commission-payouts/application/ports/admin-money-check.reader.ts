import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ListedDifference,
  MoneyDifferenceCursor,
  MoneyDifferenceFilter,
  MoneyDifferenceSort,
  MoneyDifferenceStatus,
} from '../../domain/admin-money-check-list';
import type { MoneyCheckName, MoneyCloseReason, NotRunReason } from '../../domain/money-check';

/** The runs of one check on one day that ended the same way, put together. */
export interface RunGroup {
  readonly check: MoneyCheckName;
  readonly day: Temporal.PlainDate;
  /** Null: it had an answer. */
  readonly notRun: NotRunReason | null;
  readonly truncated: boolean;
  /** Of the latest one. */
  readonly startedAt: Temporal.Instant;
  readonly finishedAt: Temporal.Instant;
}

/**
 * The read side of the page Money checks, and the one write an admin makes. Every method runs in the
 * open unit of the use case and only ever sees the Market's own rows.
 */
export interface AdminMoneyCheckReader {
  /** All runs, put together: a few rows for each day since the first night. */
  runs(market: MarketContext): Promise<readonly RunGroup[]>;

  /** The open differences, at most `limit`. */
  open(market: MarketContext, limit: number): Promise<readonly ListedDifference[]>;

  countOpenByCheck(market: MarketContext): Promise<ReadonlyMap<MoneyCheckName, number>>;

  countByStatus(market: MarketContext): Promise<Readonly<Record<MoneyDifferenceStatus, number>>>;

  /** One page in the sort's order; `after` (newest found first only) starts after that row. */
  page(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
    offset: number,
    limit: number,
    after?: MoneyDifferenceCursor | null,
  ): Promise<readonly ListedDifference[]>;

  idsPage(
    market: MarketContext,
    filter: MoneyDifferenceFilter,
    sort: MoneyDifferenceSort,
    limit: number,
  ): Promise<readonly Id<'MoneyDifference'>[]>;

  count(market: MarketContext, filter: MoneyDifferenceFilter): Promise<number>;

  byIds(
    market: MarketContext,
    ids: readonly Id<'MoneyDifference'>[],
  ): Promise<readonly ListedDifference[]>;

  /** Closes an open difference; false when it is not open (any more). */
  close(
    market: MarketContext,
    id: Id<'MoneyDifference'>,
    closed: {
      readonly at: Temporal.Instant;
      readonly by: Id<'Account'>;
      readonly reason: MoneyCloseReason;
    },
  ): Promise<boolean>;
}

export const ADMIN_MONEY_CHECK_READER = Symbol('COMMISSION_PAYOUTS_ADMIN_MONEY_CHECK_READER');
