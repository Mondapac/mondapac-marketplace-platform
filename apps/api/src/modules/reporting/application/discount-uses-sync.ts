import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { discountUseRowsOf } from '../domain/discount-use';
import { marketDayOf } from '../domain/facts';
import { movesOn } from './delivery-costs-sync';
import {
  DISCOUNT_USES_BACKFILL_KIND,
  type BackfillProgress,
  type BackfillProgressStore,
} from './ports/backfill-progress-store';
import { DISCOUNT_CHANGE_LISTS, type DiscountUseSources } from './ports/discount-use-sources';
import type { DiscountUseFact, DiscountUseStore } from './ports/discount-use-store';
import type { MarketZone } from './ports/market-zone';
import type { SourceUnavailable, SourceWindow } from './ports/report-sources';
import { isFactRefusal } from './report-facts-sync';

const logger = new Logger('DiscountUsesSync');

export interface DiscountUsesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sources: DiscountUseSources;
  readonly store: DiscountUseStore;
  readonly progress: BackfillProgressStore;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

/** The most orders one unit writes. */
const WRITE_BATCH = 25;
const CONFLICT_ROUNDS = 3;
const CONFLICT_PAUSE_MS = 200;
/** A unit's timeout (the unit of work allows up to 30 s). */
const PAGE_UNIT_MS = 15_000;
/** The most pages a sync reads per list: far above a week's volume. */
const MAX_PAGES = 10_000;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

interface PageCounts {
  readonly orders: number;
  /** Orders whose facts do not fit or that the database refused: logged by id and passed over. */
  readonly refused: number;
  /** Orders that failed for a reason that may pass (a conflict, a timeout, a lost connection). */
  readonly transient: number;
}

const NO_PAGE: PageCounts = { orders: 0, refused: 0, transient: 0 };
const addPages = (a: PageCounts, b: PageCounts): PageCounts => ({
  orders: a.orders + b.orders,
  refused: a.refused + b.refused,
  transient: a.transient + b.transient,
});

/** One unit; a conflict is tried again after a pause. Null when written, else what stopped it. */
async function write(
  deps: DiscountUsesDependencies,
  context: CallContext,
  facts: readonly DiscountUseFact[],
): Promise<unknown> {
  for (let round = 1; ; round += 1) {
    try {
      await deps.unitOfWork.run(
        context.market,
        async () => ok(await deps.store.put(context.market, facts)),
        { timeoutMs: PAGE_UNIT_MS },
      );
      return null;
    } catch (error) {
      if (!(error instanceof TransactionConflictError) || round >= CONFLICT_ROUNDS) return error;
      await pause(CONFLICT_PAUSE_MS * round);
    }
  }
}

/**
 * Reads the discounts of one page of orders again and records them, at most {@link WRITE_BATCH}
 * orders a unit. A batch that fails is written again one by one, so an order that is refused does
 * not hold the others back; what still fails is logged by id and counted. The time of the read is
 * taken before the first owner is asked, so it never claims to be newer than what it holds.
 */
async function recordPage(
  deps: DiscountUsesDependencies,
  context: CallContext,
  orderIds: readonly string[],
  job: string,
): Promise<Result<PageCounts, SourceUnavailable>> {
  const readAt = deps.clock.now();
  const read = await deps.sources.orders(context, orderIds);
  if (!read.ok) return read;
  const zone = deps.zone.zoneOf(context.market);
  let counts = NO_PAGE;
  const failed = (orderId: string, error: unknown): void => {
    const refused = isFactRefusal(error);
    counts = addPages(counts, {
      ...NO_PAGE,
      refused: refused ? 1 : 0,
      transient: refused ? 0 : 1,
    });
    logger.error({
      msg: 'reporting.fact-write-failed',
      job,
      kind: DISCOUNT_USES_BACKFILL_KIND,
      refused,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      orderIds: [orderId],
      error: error instanceof Error ? error.name : 'unknown',
    });
  };
  const facts: DiscountUseFact[] = [];
  for (const order of read.value) {
    try {
      const rows = discountUseRowsOf(order);
      const first = rows[0];
      if (first === undefined) continue;
      const confirmedDay = marketDayOf(first.confirmedAt, zone);
      facts.push({ orderId: order.orderId, rows, confirmedDay, readAt });
    } catch (error) {
      failed(order.orderId, error);
    }
  }
  for (let start = 0; start < facts.length; start += WRITE_BATCH) {
    const batch = facts.slice(start, start + WRITE_BATCH);
    const whole = await write(deps, context, batch);
    if (whole === null) {
      counts = addPages(counts, { ...NO_PAGE, orders: batch.length });
      continue;
    }
    for (const single of batch) {
      const error = batch.length === 1 ? whole : await write(deps, context, [single]);
      if (error === null) counts = addPages(counts, { ...NO_PAGE, orders: 1 });
      else failed(single.orderId, error);
    }
  }
  return ok(counts);
}

export interface DiscountSyncCounts {
  readonly orders: number;
  /** Orders that could not be written; logged and left to the next run. */
  readonly failedFacts: number;
}

/**
 * Reads again every order whose discounts changed in the last `hours`: paid, cancelled after it, or
 * refunded. There is no event to follow, because promotions confirms a use from the same event a
 * worker here would get, so the windows overlap instead. Safe to repeat: a row is written once and
 * an older read never replaces a newer one. A failed read, or a cursor that does not move on, stops
 * the run, which the next one repeats.
 */
export async function syncDiscountUses(
  deps: DiscountUsesDependencies,
  context: CallContext,
  hours: number,
  job: string,
): Promise<Result<DiscountSyncCounts, SourceUnavailable>> {
  const to = deps.clock.now();
  const window: SourceWindow = { from: to.subtract(Temporal.Duration.from({ hours })), to };
  let total = NO_PAGE;
  for (const list of DISCOUNT_CHANGE_LISTS) {
    let after: string | null = null;
    for (let pages = 1; ; pages += 1) {
      const page = await deps.sources.changed(context, list, window, after);
      if (!page.ok) return page;
      const next: string | null = page.value.next;
      if (!movesOn(next, after)) return err(unavailable(`${list} cursor`));
      const written = await recordPage(deps, context, page.value.items, job);
      if (!written.ok) return written;
      total = addPages(total, written.value);
      if (next === null) break;
      if (pages >= MAX_PAGES) return err(unavailable(`${list} cursor`));
      after = next;
    }
  }
  return ok({ orders: total.orders, failedFacts: total.refused + total.transient });
}

/** The most pages one backfill run writes (100 orders each), and how long it starts new ones. */
export const DISCOUNT_BACKFILL_PAGES_PER_RUN = 20;
export const DISCOUNT_BACKFILL_BUDGET_MS = 60_000;

const BACKFILL_JOB = 'reporting.backfill-discount-uses';

export interface DiscountBackfillCounts extends DiscountSyncCounts {
  readonly pages: number;
  readonly finished: boolean;
}

/**
 * The history backfill: every discounted order paid before the moment it first started (its own
 * `until` on the `discount-uses` row of `reporting.backfill_progress`), by order id. The cursor is
 * saved after each page in its own unit, so a run that stops goes on from the last page saved; what
 * is paid later comes from the sync. An order that failed for a reason that may pass stops the run
 * before the cursor moves. A refused one is counted on the progress and passed over: deleting the
 * progress row after the fix brings it in.
 */
export async function backfillDiscountUses(
  deps: DiscountUsesDependencies,
  context: CallContext,
  limits = { maxPages: DISCOUNT_BACKFILL_PAGES_PER_RUN, budgetMs: DISCOUNT_BACKFILL_BUDGET_MS },
): Promise<Result<DiscountBackfillCounts, SourceUnavailable>> {
  const { market } = context;
  const startedAt = deps.clock.now();
  const started = await deps.unitOfWork.run(market, async () =>
    ok(await deps.progress.startOwn(market, DISCOUNT_USES_BACKFILL_KIND, startedAt)),
  );
  if (!started.ok) return started;
  let progress: BackfillProgress<typeof DISCOUNT_USES_BACKFILL_KIND> = started.value;
  let total = NO_PAGE;
  let pages = 0;
  const outOfBudget = () =>
    pages >= limits.maxPages ||
    deps.clock.now().since(startedAt).total({ unit: 'milliseconds' }) >= limits.budgetMs;
  const counts = (finished: boolean): DiscountBackfillCounts => ({
    orders: total.orders,
    failedFacts: total.refused,
    pages,
    finished,
  });
  while (progress.finishedAt === null && !outOfBudget()) {
    const from = progress;
    const window: SourceWindow = { from: null, to: from.until };
    const page = await deps.sources.changed(context, 'orders', window, from.after);
    if (!page.ok) return page;
    const { items, next } = page.value;
    if (!movesOn(next, from.after)) return err(unavailable('history cursor'));
    const written = await recordPage(deps, context, items, BACKFILL_JOB);
    if (!written.ok) return written;
    if (written.value.transient > 0) return err(unavailable('discount use write'));
    total = addPages(total, written.value);
    const saved = await deps.unitOfWork.run(market, async () =>
      ok(
        await deps.progress.advance(market, from, {
          after: next ?? items[items.length - 1] ?? from.after,
          pages: from.pages + 1,
          failedFacts: from.failedFacts + written.value.refused,
          finished: next === null,
        }),
      ),
    );
    if (!saved.ok) return saved;
    // Null: another run moved the cursor on meanwhile; it carries on from there.
    if (saved.value === null) return ok(counts(false));
    pages += 1;
    progress = saved.value;
  }
  return ok(counts(progress.finishedAt !== null));
}
