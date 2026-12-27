import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { MAX_UNIT_TIMEOUT_MS } from '../../../platform/unit-of-work/unit-of-work';
import {
  dueBooks,
  nightOf,
  type BookCheckName,
  type Coverage,
  type FoundDifference,
  type Night,
  type StoredDifference,
} from '../domain/money-check';
import { alertMoneyCheck, writeRun } from './money-check-writer';
import type { MoneyBooksDependencies } from './payout-dependencies';
import type { BookAnswer, BookPage } from './ports/money-books';

// The nightly checks of our own books (accounting 1.4; docs/design/domain/commission-payouts.md
// 4.9b): the seller ledger with the journal of payout money, the store credit balances with the credit
// book, and what each commission reward has given with its entries. Stripe is not asked, so they are a
// job of their own: a silent Stripe never keeps them from running. They correct and hold nothing.

/** No page is read after this: the job's lock ends at ten minutes. Each check gets its share of it. */
const READ_FOR = Temporal.Duration.from({ minutes: 8 });
/** Rows read by one statement. */
export const BOOK_PAGE = 1000;
/** A check with more differences than this stops: something general is wrong, and it says so. */
export const MOST_FAULTS = 500;
/** Live differences of one check that a complete look can let go. */
const LIVE_AT_ONCE = 1000;

export interface MoneyBooksSummary {
  checksRun: number;
  checksNotRun: number;
  found: number;
  fresh: number;
  /** Results that could not be written: the next pass does those checks again. */
  failed: number;
}

interface Pass {
  readonly deps: MoneyBooksDependencies;
  readonly context: CallContext;
  readonly night: Night;
  readonly zone: string;
  readonly deadline: Temporal.Instant;
  readonly summary: MoneyBooksSummary;
}

const logger = new Logger('CommissionPayoutsMoneyBooks');

const logFailure = ({ context }: Pass, msg: string, check: BookCheckName, failure: unknown) =>
  logger.error({
    msg: `commission-payouts.money-books-${msg}`,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    check,
    err: failure,
  });

/** Reads a whole book page by page, each page in a unit of its own. */
async function readBook(
  { deps, context, deadline }: Pass,
  readPage: (after: string | null, limit: number) => Promise<BookPage>,
): Promise<BookAnswer> {
  const differences: FoundDifference[] = [];
  let compared = 0;
  let after: string | null = null;
  for (;;) {
    if (Temporal.Instant.compare(deps.clock.now(), deadline) >= 0) {
      return differences.length === 0
        ? { state: 'not-run', reason: 'out-of-time' }
        : { state: 'done', compared, differences, complete: false };
    }
    const from: string | null = after;
    const read: Result<BookPage, never> = await deps.unitOfWork.run<BookPage, never>(
      context.market,
      async () => ok(await readPage(from, MOST_FAULTS + 1)),
      { timeoutMs: MAX_UNIT_TIMEOUT_MS },
    );
    if (!read.ok) return { state: 'not-run', reason: 'books-unavailable' };
    const page: BookPage = read.value;
    compared += page.read;
    differences.push(...page.differences);
    if (differences.length > MOST_FAULTS) {
      return {
        state: 'done',
        compared,
        differences: differences.slice(0, MOST_FAULTS),
        complete: false,
      };
    }
    if (page.last === null || page.read < BOOK_PAGE) {
      return { state: 'done', compared, differences, complete: true };
    }
    after = page.last;
  }
}

async function compareBook(pass: Pass, check: BookCheckName): Promise<BookAnswer> {
  const { deps, context } = pass;
  const { market } = context;
  switch (check) {
    case 'seller-ledger':
      return readBook(pass, (after, limit) => deps.books.payouts(market, after, BOOK_PAGE, limit));
    case 'commission-rewards':
      return readBook(pass, (after, limit) => deps.books.rewards(market, after, BOOK_PAGE, limit));
    case 'store-credit': {
      const answer = await deps.credit.compare(context, pass.deadline);
      return answer === 'unavailable' ? { state: 'not-run', reason: 'books-unavailable' } : answer;
    }
  }
}

/** Runs one check and stores its answer. A book that cannot be read is "not run", never "agrees". */
async function checkBook(pass: Pass, check: BookCheckName): Promise<void> {
  const { deps, context, night, zone, summary } = pass;
  const { market } = context;
  const startedAt = deps.clock.now();
  // Read before the book: one that another pass stores meanwhile is not taken for gone.
  const live = await deps.unitOfWork.run<readonly StoredDifference[], never>(
    market,
    async () =>
      ok(await deps.moneyChecks.liveNotSeenSince(market, [check], startedAt, LIVE_AT_ONCE)),
    { readOnly: true },
  );
  if (!live.ok) throw new Error('money books: the stored differences could not be read');
  let answer: BookAnswer;
  try {
    answer = await compareBook(pass, check);
  } catch (failure) {
    logFailure(pass, 'read-failed', check, failure);
    answer = { state: 'not-run', reason: 'books-unavailable' };
  }
  const complete = answer.state === 'done' && answer.complete;
  const written = await writeRun(deps, context, {
    check,
    day: night.newestDay,
    night,
    zone,
    startedAt,
    answer,
    // Only a look at the whole book can say that one is gone.
    gone: complete ? live.value : [],
    stopped: !complete,
  });
  if (written === null) {
    summary.checksNotRun += 1;
    return;
  }
  summary.checksRun += 1;
  summary.found += written.found;
  summary.fresh += written.fresh;
}

/** One pass of the book checks for one Market; what this night already answered is not done again. */
export async function checkBooks(
  deps: MoneyBooksDependencies,
  context: CallContext,
): Promise<Result<MoneyBooksSummary, { readonly code: 'commission-payouts.money-books-failed' }>> {
  const { market } = context;
  const now = deps.clock.now();
  const zone = deps.payoutPolicy.marketTimeZone(market);
  const night = nightOf(now, zone);
  const summary: MoneyBooksSummary = {
    checksRun: 0,
    checksNotRun: 0,
    found: 0,
    fresh: 0,
    failed: 0,
  };
  const end = now.add(READ_FOR);
  const coverage = await deps.unitOfWork.run<Coverage, never>(
    market,
    async () => ok(await deps.moneyChecks.coverage(market)),
    { readOnly: true },
  );
  if (!coverage.ok) return err({ code: 'commission-payouts.money-books-failed' });
  const due = dueBooks(night, coverage.value);
  for (const [index, check] of due.entries()) {
    // One long book never takes the time of the others; what a short one leaves goes to the next.
    const from = deps.clock.now();
    const left = Math.max(0, end.epochMilliseconds - from.epochMilliseconds);
    const deadline = from.add({ milliseconds: Math.floor(left / (due.length - index)) });
    const pass: Pass = { deps, context, night, zone, deadline, summary };
    try {
      await checkBook(pass, check);
    } catch (failure) {
      // Nothing of it is stored: the next pass does it again, and an admin is told.
      summary.failed += 1;
      logFailure(pass, 'write-failed', check, failure);
      try {
        await deps.unitOfWork.run<null, never>(market, async () => {
          await alertMoneyCheck(deps, context, check, 'not-stored');
          return ok(null);
        });
      } catch (alertFailure) {
        logFailure(pass, 'alert-failed', check, alertFailure);
      }
    }
  }
  if (Object.values(summary).some((count) => count > 0)) {
    logger.log({
      msg: 'commission-payouts.money-books',
      marketId: market.marketId,
      correlationId: context.correlationId,
      ...summary,
    });
  }
  return summary.failed > 0 ? err({ code: 'commission-payouts.money-books-failed' }) : ok(summary);
}
