import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  Coverage,
  FoundDifference,
  MoneyCheckName,
  NotRunReason,
  StoredDifference,
} from '../../domain/money-check';

/** One look of one check at one day. */
export interface MoneyCheckRun {
  readonly id: Id<'MoneyCheckRun'>;
  readonly check: MoneyCheckName;
  readonly day: Temporal.PlainDate;
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  readonly outcome:
    | {
        readonly state: 'done';
        readonly compared: number;
        readonly found: number;
        readonly truncated: boolean;
      }
    | { readonly state: 'not-run'; readonly reason: NotRunReason };
  readonly startedAt: Temporal.Instant;
  readonly finishedAt: Temporal.Instant;
}

/** The runs and the differences of the money checks of one Market, inside the caller's unit. */
export interface MoneyCheckRepository {
  /** The oldest day each check ever looked at; a check that never ran is not in it. */
  firstDays(market: MarketContext): Promise<ReadonlyMap<MoneyCheckName, Temporal.PlainDate>>;

  /** For each check and day, when the latest run that had an answer began. */
  coverage(market: MarketContext): Promise<Coverage>;

  /** Whether the check already failed to run since `since`. */
  hasFailedSince(
    market: MarketContext,
    check: MoneyCheckName,
    since: Temporal.Instant,
  ): Promise<boolean>;

  insertRun(market: MarketContext, run: MoneyCheckRun): Promise<void>;

  /** The stored differences about these subjects that are not gone: live, or closed by an admin. */
  differencesOf(
    market: MarketContext,
    check: MoneyCheckName,
    subjectRefs: readonly string[],
  ): Promise<readonly StoredDifference[]>;

  insertDifferences(
    market: MarketContext,
    differences: readonly (FoundDifference & { readonly id: Id<'MoneyDifference'> })[],
    day: Temporal.PlainDate,
    at: Temporal.Instant,
  ): Promise<void>;

  /**
   * Found again with the same values. A row an admin closed stays closed. Throws when one of them is
   * gone since it was read: the caller's unit must not count it as stored.
   */
  foundAgain(
    market: MarketContext,
    differences: readonly StoredDifference[],
    day: Temporal.PlainDate,
    at: Temporal.Instant,
  ): Promise<void>;

  /** No longer so, or so with other values; for ever. One seen again since it was read stays live. */
  markGone(
    market: MarketContext,
    differences: readonly StoredDifference[],
    at: Temporal.Instant,
  ): Promise<void>;

  /** Live differences of these checks not seen since `before`, the longest ago first. */
  liveNotSeenSince(
    market: MarketContext,
    checks: readonly MoneyCheckName[],
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly StoredDifference[]>;
}

export const MONEY_CHECK_REPOSITORY = Symbol('COMMISSION_PAYOUTS_MONEY_CHECK_REPOSITORY');
