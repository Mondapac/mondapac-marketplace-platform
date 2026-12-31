import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  LookAgainAnswer,
  MoneyCheckAnswer,
  MoneyCheckDay,
  MoneyCheckSource,
} from '../../src/modules/commission-payouts/application/ports/money-check-source';
import type {
  MoneyCheckRepository,
  MoneyCheckRun,
} from '../../src/modules/commission-payouts/application/ports/money-check.repository';
import {
  coverageKey,
  subjectKey,
  valuesKey,
  type FoundDifference,
  type MoneyCheckName,
  type StoredDifference,
} from '../../src/modules/commission-payouts/domain/money-check';

type Row = StoredDifference & { readonly firstDay: Temporal.PlainDate };

/** The two tables, with their unique indexes: one row per values until gone, one live per subject. */
export class MemoryMoneyChecks implements MoneyCheckRepository {
  readonly runs: (MoneyCheckRun & { readonly marketId: string })[] = [];
  readonly rows = new Map<string, Row & { readonly marketId: string }>();
  /** The check whose next run cannot be written. */
  failNext: MoneyCheckName | null = null;

  ofMarket(market: MarketContext) {
    return [...this.rows.values()].filter(({ marketId }) => marketId === market.marketId);
  }
  live(market: MarketContext) {
    return this.ofMarket(market).filter((row) => row.goneAt === null && row.closedAt === null);
  }
  private runsOf(market: MarketContext) {
    return this.runs.filter(({ marketId }) => marketId === market.marketId);
  }

  firstDays(market: MarketContext) {
    const days = new Map<MoneyCheckName, Temporal.PlainDate>();
    for (const { check, day } of this.runsOf(market)) {
      const first = days.get(check);
      if (first === undefined || Temporal.PlainDate.compare(day, first) < 0) days.set(check, day);
    }
    return Promise.resolve(days);
  }
  coverage(market: MarketContext) {
    const covered = new Map<string, Temporal.Instant>();
    for (const run of this.runsOf(market)) {
      if (run.outcome.state !== 'done') continue;
      const key = coverageKey(run.check, run.day);
      const before = covered.get(key);
      if (before === undefined || Temporal.Instant.compare(before, run.startedAt) < 0) {
        covered.set(key, run.startedAt);
      }
    }
    return Promise.resolve(covered);
  }
  hasFailedSince(market: MarketContext, check: MoneyCheckName, since: Temporal.Instant) {
    return Promise.resolve(
      this.runsOf(market).some(
        (run) =>
          run.check === check &&
          run.outcome.state === 'not-run' &&
          Temporal.Instant.compare(run.startedAt, since) >= 0,
      ),
    );
  }
  insertRun(market: MarketContext, run: MoneyCheckRun) {
    if (this.failNext === run.check) {
      this.failNext = null;
      return Promise.reject(new Error('money_check_runs: connection lost'));
    }
    this.runs.push({ ...run, marketId: market.marketId });
    return Promise.resolve();
  }
  differencesOf(market: MarketContext, check: MoneyCheckName, subjectRefs: readonly string[]) {
    return Promise.resolve(
      this.ofMarket(market).filter(
        (row) => row.check === check && subjectRefs.includes(row.subjectRef) && row.goneAt === null,
      ),
    );
  }
  insertDifferences(
    market: MarketContext,
    differences: readonly (FoundDifference & { readonly id: Id<'MoneyDifference'> })[],
    day: Temporal.PlainDate,
    at: Temporal.Instant,
  ) {
    for (const difference of differences) {
      this.write({
        ...difference,
        marketId: market.marketId,
        sellerIds: difference.sellerIds.slice(0, 1),
        firstDay: day,
        lastDay: day,
        lastFoundAt: at,
        goneAt: null,
        closedAt: null,
      });
    }
    return Promise.resolve();
  }
  foundAgain(
    _market: MarketContext,
    differences: readonly StoredDifference[],
    day: Temporal.PlainDate,
    at: Temporal.Instant,
  ) {
    for (const { id } of differences) {
      const row = this.rows.get(id)!;
      this.write({
        ...row,
        lastDay: Temporal.PlainDate.compare(row.lastDay, day) < 0 ? day : row.lastDay,
        lastFoundAt: at,
      });
    }
    return Promise.resolve();
  }
  markGone(_market: MarketContext, differences: readonly StoredDifference[], at: Temporal.Instant) {
    for (const { id, lastFoundAt } of differences) {
      const row = this.rows.get(id)!;
      const seenSince = !row.lastFoundAt.equals(lastFoundAt);
      if (row.goneAt !== null || row.closedAt !== null || seenSince) continue;
      this.rows.set(id, { ...row, goneAt: at });
    }
    return Promise.resolve();
  }
  liveNotSeenSince(
    market: MarketContext,
    checks: readonly MoneyCheckName[],
    before: Temporal.Instant,
    limit: number,
  ) {
    return Promise.resolve(
      this.live(market)
        .filter((row) => checks.includes(row.check))
        .filter((row) => Temporal.Instant.compare(row.lastFoundAt, before) < 0)
        .sort((a, b) => Temporal.Instant.compare(a.lastFoundAt, b.lastFoundAt))
        .slice(0, limit),
    );
  }

  private write(row: Row & { readonly marketId: string }) {
    for (const other of this.rows.values()) {
      if (other.id === row.id || other.marketId !== row.marketId) continue;
      const bothThere = other.goneAt === null && row.goneAt === null;
      if (bothThere && valuesKey(other) === valuesKey(row))
        throw new Error('money_check_differences_found_key');
      const bothLive =
        other.goneAt === null &&
        other.closedAt === null &&
        row.goneAt === null &&
        row.closedAt === null;
      if (bothLive && subjectKey(other) === subjectKey(row)) {
        throw new Error('money_check_differences_live_key');
      }
    }
    this.rows.set(row.id, row);
  }
}

/** payments' comparison as the nightly check sees it: agreeing unless the test says otherwise. */
export class ScriptedMoneySource implements MoneyCheckSource {
  /** What the test wants a check to answer, on every day or on one (its start). */
  readonly answers = new Map<string, MoneyCheckAnswer>();
  readonly moved = new Map<string, readonly string[]>();
  readonly asked: Parameters<MoneyCheckSource['checkDay']>[1][] = [];
  /** What a second look finds, by subject; a subject that is not named is `unknown`. */
  readonly again = new Map<string, readonly FoundDifference[]>();
  readonly lookedAgain: string[] = [];
  /** Transfers whose event never came, by the start of the day that shows them. */
  readonly learnable = new Map<string, readonly string[]>();
  readonly recorded: string[] = [];
  unavailable = false;
  /** Runs in each call: a test moves the clock, or sees that no unit is open. */
  onCall: (() => void) | null = null;

  answer(check: MoneyCheckName, answer: MoneyCheckAnswer, dayStart = '*') {
    this.answers.set(`${check}|${dayStart}`, answer);
  }
  found(check: MoneyCheckName, differences: readonly FoundDifference[], dayStart = '*') {
    this.answer(check, { state: 'done', compared: 10, differences }, dayStart);
  }

  checkDay(_context: CallContext, request: Parameters<MoneyCheckSource['checkDay']>[1]) {
    this.onCall?.();
    this.asked.push(request);
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    const start = request.from.toString();
    const of = (check: MoneyCheckName): MoneyCheckAnswer =>
      this.answers.get(`${check}|${start}`) ??
      this.answers.get(`${check}|*`) ?? { state: 'done', compared: 1, differences: [] };
    const day: MoneyCheckDay = {
      checks: Object.fromEntries(request.checks.map((check) => [check, of(check)])),
      movedTransferKeys: this.moved.get(start) ?? this.moved.get('*') ?? [],
      learnableTransfers: this.learnable.get(start) ?? [],
    };
    return Promise.resolve(day);
  }
  lookAgain(_context: CallContext, differences: readonly FoundDifference[]) {
    this.onCall?.();
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    this.lookedAgain.push(...differences.map(({ subjectRef }) => subjectRef));
    return Promise.resolve(
      differences.map(({ subjectRef, providerRef }): LookAgainAnswer => {
        const now = this.again.get(subjectRef);
        if (now === undefined) return 'unknown';
        const learnable = this.learnable.get('again')?.includes(providerRef ?? '') === true;
        return { differences: now, learnableTransfer: learnable ? providerRef : null };
      }),
    );
  }
  recordTransfers(_context: CallContext, transfers: readonly string[]) {
    this.onCall?.();
    if (this.unavailable) return Promise.resolve('unavailable' as const);
    this.recorded.push(...transfers);
    return Promise.resolve(transfers.length);
  }
}
