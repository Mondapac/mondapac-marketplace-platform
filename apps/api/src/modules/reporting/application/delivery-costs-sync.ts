import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { DeliveryCostRecorder, DeliveryRead } from './delivery-cost-recorder';
import {
  DELIVERY_COSTS_BACKFILL_KIND,
  type BackfillProgress,
  type BackfillProgressStore,
} from './ports/backfill-progress-store';
import {
  DELIVERY_BATCH,
  DELIVERY_CHANGE_LISTS,
  type ClosedWindow,
  type DeliveryCostSources,
  type DeliveryIdPage,
} from './ports/delivery-cost-sources';
import type { DeliveryCostStore } from './ports/delivery-cost-store';
import type { SourceUnavailable } from './ports/report-sources';
import { isFactRefusal } from './report-facts-sync';

const logger = new Logger('DeliveryCostsSync');

export interface DeliveryCostsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sources: DeliveryCostSources;
  readonly store: DeliveryCostStore;
  readonly recorder: DeliveryCostRecorder;
  readonly clock: Clock;
}

export interface DeliveryBackfillDependencies extends DeliveryCostsDependencies {
  readonly progress: BackfillProgressStore;
}

/** What one event asks reporting to read again: the seller orders it names, or a whole order. */
export type DeliveryCostsRequest =
  { readonly sellerOrderIds: readonly string[] } | { readonly orderId: string };

export type DeliveryCostsFailure = SourceUnavailable | { readonly code: 'validation.failed' };

/** The most facts one reconcile or backfill unit writes. */
const WRITE_BATCH = 25;
/** Rounds of a unit that keeps conflicting (each round is the unit of work's own retries). */
const CONFLICT_ROUNDS = 3;
const CONFLICT_PAUSE_MS = 200;
/** A reconcile or backfill unit's timeout (the unit of work allows up to 30 s). */
const PAGE_UNIT_MS = 15_000;
/** The most pages the reconcile reads per list: far above a week's volume. */
const MAX_PAGES = 10_000;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

/**
 * Reads the deliveries among the seller orders again from their owners, outside any unit (a facade
 * opens its own read-only unit). The time of a read is taken before its first owner is asked, so it
 * never claims to be newer than what it holds.
 */
async function readDeliveries(
  deps: DeliveryCostsDependencies,
  context: CallContext,
  sellerOrderIds: readonly string[],
): Promise<Result<readonly DeliveryRead[], SourceUnavailable>> {
  const ids = [...new Set(sellerOrderIds)];
  const reads: DeliveryRead[] = [];
  for (let start = 0; start < ids.length; start += DELIVERY_BATCH) {
    const readAt = deps.clock.now();
    const batch = await deps.sources.deliveries(context, ids.slice(start, start + DELIVERY_BATCH));
    if (!batch.ok) return batch;
    reads.push(...batch.value.map((source) => ({ source, readAt })));
  }
  return ok(reads);
}

/** The seller orders an event asks for, checked whole; an order's are those already recorded. */
async function requestedIds(
  deps: DeliveryCostsDependencies,
  context: CallContext,
  request: DeliveryCostsRequest,
): Promise<Result<readonly string[], DeliveryCostsFailure>> {
  if ('orderId' in request) {
    const orderId = parseId<'Order'>(typeof request.orderId === 'string' ? request.orderId : '');
    if (!orderId.ok) return err({ code: 'validation.failed' });
    // An order with nothing recorded was never paid, or its payment is still to be recorded: that
    // read then sees the cancellation.
    return deps.unitOfWork.run<readonly string[], DeliveryCostsFailure>(
      context.market,
      async () => ok(await deps.store.ofOrder(context.market, orderId.value)),
      { readOnly: true },
    );
  }
  const asked: unknown = request?.sellerOrderIds;
  if (!Array.isArray(asked)) return err({ code: 'validation.failed' });
  const ids: string[] = [];
  for (const value of asked as readonly unknown[]) {
    const id = parseId<'SellerOrder'>(typeof value === 'string' ? value : '');
    if (!id.ok) return err({ code: 'validation.failed' });
    ids.push(id.value);
  }
  return ok(ids);
}

/**
 * The event worker: reads the deliveries the event names again from their owners, then records them
 * once per delivery of the event (the inbox row in the same unit). A failed read is a failure
 * (retried); a delivery the recorder refuses throws (retried, then dead-lettered with an alert).
 */
export async function recordDeliveryCostsFromEvent(
  deps: DeliveryCostsDependencies,
  context: CallContext,
  delivery: EventDelivery,
  request: DeliveryCostsRequest,
): Promise<
  Result<{ readonly handled: boolean; readonly deliveries: number }, DeliveryCostsFailure>
> {
  const ids = await requestedIds(deps, context, request);
  if (!ids.ok) return ids;
  const reads = await readDeliveries(deps, context, ids.value);
  if (!reads.ok) return reads;
  const done = await deps.unitOfWork.runOnce(context.market, delivery, async () =>
    ok(await deps.recorder.record(context.market, reads.value)),
  );
  if (!done.ok) return done;
  return ok(
    done.value.handled
      ? { handled: true, deliveries: done.value.value }
      : { handled: false, deliveries: 0 },
  );
}

export interface PageCounts {
  readonly deliveries: number;
  /** Deliveries the recorder or the database refused: logged by id and passed over. */
  readonly refused: number;
  /** Deliveries that failed for a reason that may pass (a conflict, a timeout, a lost connection). */
  readonly transient: number;
}

const NO_PAGE: PageCounts = { deliveries: 0, refused: 0, transient: 0 };
const addPages = (a: PageCounts, b: PageCounts): PageCounts => ({
  deliveries: a.deliveries + b.deliveries,
  refused: a.refused + b.refused,
  transient: a.transient + b.transient,
});

interface Attempt {
  readonly written: boolean;
  readonly refused: boolean;
  readonly error: string;
}

/** One unit; a conflict is tried again after a pause. */
async function attempt(
  deps: DeliveryCostsDependencies,
  context: CallContext,
  reads: readonly DeliveryRead[],
): Promise<Attempt> {
  for (let round = 1; ; round += 1) {
    try {
      await deps.unitOfWork.run(
        context.market,
        async () => ok(await deps.recorder.record(context.market, reads)),
        { timeoutMs: PAGE_UNIT_MS },
      );
      return { written: true, refused: false, error: '' };
    } catch (error) {
      if (error instanceof TransactionConflictError && round < CONFLICT_ROUNDS) {
        await pause(CONFLICT_PAUSE_MS * round);
        continue;
      }
      return {
        written: false,
        refused: isFactRefusal(error),
        error: error instanceof Error ? error.name : 'unknown',
      };
    }
  }
}

/**
 * Reads the deliveries of one page of ids again and records them in units of at most
 * {@link WRITE_BATCH}. A batch that fails is written again one by one, so a refused delivery does
 * not hold the good ones back; what still fails is logged by id and counted.
 */
export async function recordPage(
  deps: DeliveryCostsDependencies,
  context: CallContext,
  sellerOrderIds: readonly string[],
  job: string,
): Promise<Result<PageCounts, SourceUnavailable>> {
  const read = await readDeliveries(deps, context, sellerOrderIds);
  if (!read.ok) return read;
  let counts = NO_PAGE;
  for (let start = 0; start < read.value.length; start += WRITE_BATCH) {
    const batch = read.value.slice(start, start + WRITE_BATCH);
    const whole = await attempt(deps, context, batch);
    if (whole.written) {
      counts = addPages(counts, { ...NO_PAGE, deliveries: batch.length });
      continue;
    }
    for (const single of batch) {
      const one = batch.length === 1 ? whole : await attempt(deps, context, [single]);
      if (one.written) {
        counts = addPages(counts, { ...NO_PAGE, deliveries: 1 });
        continue;
      }
      counts = addPages(counts, {
        ...NO_PAGE,
        refused: one.refused ? 1 : 0,
        transient: one.refused ? 0 : 1,
      });
      logger.error({
        msg: 'reporting.fact-write-failed',
        job,
        kind: DELIVERY_COSTS_BACKFILL_KIND,
        refused: one.refused,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        sellerOrderIds: [single.source.sellerOrderId],
        error: one.error,
      });
    }
  }
  return ok(counts);
}

/** Whether a page's cursor moves on from `after`: one that does not would never end. */
export const movesOn = (next: string | null, after: string | null): boolean =>
  next === null || after === null || next > after;

/** The names the logs carry (the jobs' names). */
const RECONCILE_JOB = 'reporting.reconcile-delivery-costs';
const BACKFILL_JOB = 'reporting.backfill-delivery-costs';

export interface DeliveryReconcileCounts {
  readonly deliveries: number;
  /** Deliveries that could not be written; logged and left to the next run. */
  readonly failedFacts: number;
}

/**
 * The nightly reconcile: reads again every delivery that an owner changed in the window
 * ({@link DELIVERY_CHANGE_LISTS}), then every one whose cost is still not settled, whatever its age:
 * a courier found weeks later, or a problem an admin closed in ordering, has no event of its own.
 * Safe to run twice or to overlap the worker, since an older read never replaces a newer one. A
 * failed read, a cursor that does not move on, or more than {@link MAX_PAGES} pages stops the run,
 * which the next run repeats.
 */
export async function reconcileDeliveryCosts(
  deps: DeliveryCostsDependencies,
  context: CallContext,
  window: ClosedWindow,
): Promise<Result<DeliveryReconcileCounts, SourceUnavailable>> {
  const { market } = context;
  const unsettled = async (
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>> => {
    const read = await deps.unitOfWork.run<readonly string[], SourceUnavailable>(
      market,
      async () => ok(await deps.store.unsettled(market, after, DELIVERY_BATCH)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const last = read.value[read.value.length - 1] ?? null;
    return ok({ items: read.value, next: read.value.length < DELIVERY_BATCH ? null : last });
  };
  const lists = [
    ...DELIVERY_CHANGE_LISTS.map((list) => ({
      name: list,
      page: (after: string | null) => deps.sources.changed(context, list, window, after),
    })),
    { name: 'unsettled', page: unsettled },
  ];
  let total = NO_PAGE;
  for (const list of lists) {
    let after: string | null = null;
    for (let pages = 1; ; pages += 1) {
      const page: Result<DeliveryIdPage, SourceUnavailable> = await list.page(after);
      if (!page.ok) return page;
      if (!movesOn(page.value.next, after)) return err(unavailable(`${list.name} cursor`));
      const written = await recordPage(deps, context, page.value.items, RECONCILE_JOB);
      if (!written.ok) return written;
      total = addPages(total, written.value);
      if (page.value.next === null) break;
      if (pages >= MAX_PAGES) return err(unavailable(`${list.name} cursor`));
      after = page.value.next;
    }
  }
  return ok({ deliveries: total.deliveries, failedFacts: total.refused + total.transient });
}

/** The most pages one backfill run writes: 2,000 seller orders. */
export const DELIVERY_BACKFILL_PAGES_PER_RUN = 20;
/** A run starts no new page after this long, on the injected clock (as the other backfills). */
export const DELIVERY_BACKFILL_BUDGET_MS = 60_000;

export interface DeliveryBackfillLimits {
  readonly maxPages: number;
  readonly budgetMs: number;
}

const DEFAULT_LIMITS: DeliveryBackfillLimits = {
  maxPages: DELIVERY_BACKFILL_PAGES_PER_RUN,
  budgetMs: DELIVERY_BACKFILL_BUDGET_MS,
};

export interface DeliveryBackfillCounts {
  readonly deliveries: number;
  readonly failedFacts: number;
  readonly pages: number;
  readonly finished: boolean;
}

/**
 * The history backfill of the delivery costs: every seller order that changed before the moment it
 * first started (its own `until` on the `delivery-costs` row of `reporting.backfill_progress`), by
 * seller order id, pages of {@link DELIVERY_BATCH}. The cursor is saved after each page in its own
 * unit, so a run that stops, fails or times out goes on from the last page saved; what is paid after
 * `until` comes from the event worker. An order placed before quotes were kept is recorded as
 * `not-recorded`: its cost is never guessed.
 *
 * Idempotent, and an overlapping run writes one page again at most and then stops (`advance`). A
 * failed read, a cursor that does not move on, or a delivery that failed for a reason that may pass
 * stops the run before the cursor moves. A refused delivery is counted on the progress and passed
 * over; deleting the progress row after the fix brings it in.
 */
export async function backfillDeliveryCosts(
  deps: DeliveryBackfillDependencies,
  context: CallContext,
  limits: DeliveryBackfillLimits = DEFAULT_LIMITS,
): Promise<Result<DeliveryBackfillCounts, SourceUnavailable>> {
  const { market } = context;
  const startedAt = deps.clock.now();
  const started = await deps.unitOfWork.run(market, async () =>
    ok(await deps.progress.startOwn(market, DELIVERY_COSTS_BACKFILL_KIND, startedAt)),
  );
  if (!started.ok) return started;
  let progress: BackfillProgress<typeof DELIVERY_COSTS_BACKFILL_KIND> = started.value;
  let total = NO_PAGE;
  let pages = 0;
  const outOfBudget = () =>
    pages >= limits.maxPages ||
    deps.clock.now().since(startedAt).total({ unit: 'milliseconds' }) >= limits.budgetMs;
  const counts = (finished: boolean): DeliveryBackfillCounts => ({
    deliveries: total.deliveries,
    failedFacts: total.refused,
    pages,
    finished,
  });
  while (progress.finishedAt === null && !outOfBudget()) {
    const from = progress;
    const page = await deps.sources.history(context, from.until, from.after);
    if (!page.ok) return page;
    const { items, next } = page.value;
    if (!movesOn(next, from.after)) return err(unavailable('history cursor'));
    const written = await recordPage(deps, context, items, BACKFILL_JOB);
    if (!written.ok) return written;
    if (written.value.transient > 0) return err(unavailable('delivery cost write'));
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
