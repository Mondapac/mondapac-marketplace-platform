import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  PLATFORM_CREDIT_SOURCES,
  type PlatformCredit,
  type PlatformCreditSource,
} from '../domain/order-net-revenue';
import type {
  OrderNetRevenueRecorder,
  OrdersRecorded,
  PlatformCreditRecorder,
} from './order-net-revenue-recorder';
import {
  NET_REVENUE_BATCH,
  type OrderNetRevenueRead,
  type OrderNetRevenueSources,
} from './ports/order-net-revenue-sources';
import type { ReadOf } from './ports/order-net-revenue-store';
import type { SourceUnavailable } from './ports/report-sources';
import { isFactRefusal } from './report-facts-sync';

const logger = new Logger('OrderNetRevenueSync');

export interface OrderNetRevenueDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sources: OrderNetRevenueSources;
  readonly orders: OrderNetRevenueRecorder;
  readonly credits: PlatformCreditRecorder;
  readonly clock: Clock;
}

/** What one event asks reporting to read again: an order, or a credit given outside an order. */
export type NetRevenueRequest =
  | { readonly orderId: string }
  | { readonly source: PlatformCreditSource; readonly creditId: string };

export type NetRevenueFailure = SourceUnavailable | { readonly code: 'validation.failed' };

/** Orders, or credits, per unit: each holds its row's lock until the unit ends. */
const WRITE_BATCH = 25;
/** Rounds of a unit that keeps conflicting (each round is the unit of work's own retries). */
const CONFLICT_ROUNDS = 3;
const CONFLICT_PAUSE_MS = 200;
/** A batch unit's timeout (the unit of work allows up to 30 s). */
const PAGE_UNIT_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const batchesOf = <T>(items: readonly T[], size: number): T[][] => {
  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
};

/** The write an event asks for, with everything it needs already read outside the unit. */
async function prepared(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  request: NetRevenueRequest,
): Promise<Result<() => Promise<number>, NetRevenueFailure>> {
  const { market } = context;
  const asked: unknown = 'orderId' in request ? request.orderId : request.creditId;
  const id = parseId<'Order' | 'Credit'>(typeof asked === 'string' ? asked : '');
  if (!id.ok) return err({ code: 'validation.failed' });
  if ('orderId' in request) {
    const read = await deps.sources.orders(context, [id.value], () => deps.clock.now());
    if (!read.ok) return read;
    return ok(async () => (await deps.orders.record(market, read.value)).orders);
  }
  if (!PLATFORM_CREDIT_SOURCES.includes(request.source)) return err({ code: 'validation.failed' });
  const readAt = deps.clock.now();
  const read = await deps.sources.credits(context, request.source, [id.value]);
  if (!read.ok) return read;
  const credits = read.value.map((value) => ({ value, readAt }));
  return ok(() => deps.credits.record(market, credits));
}

/**
 * The event worker of net revenue (PR 2.2): reads the order, or the credit, again from every owner,
 * then records it once per delivery of the event (the inbox row in the same unit). Always a whole
 * read, never a difference: no order is promised between two events. An order that is not paid and a
 * credit that is not the platform's record nothing. A failed read is a failure (retried); a refused
 * fact and a conflict throw (retried, then dead-lettered with an alert).
 */
export async function recordNetRevenueFromEvent(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  delivery: EventDelivery,
  request: NetRevenueRequest,
): Promise<Result<{ readonly handled: boolean; readonly recorded: number }, NetRevenueFailure>> {
  const write = await prepared(deps, context, request);
  if (!write.ok) return write;
  const done = await deps.unitOfWork.runOnce(context.market, delivery, async () =>
    ok(await write.value()),
  );
  if (!done.ok) return done;
  return ok(
    done.value.handled
      ? { handled: true, recorded: done.value.value }
      : { handled: false, recorded: 0 },
  );
}

type Attempt<R> =
  | { readonly written: true; readonly value: R }
  | { readonly written: false; readonly refused: boolean; readonly error: string };

/** One unit; a conflict is tried again after a pause. */
async function attempt<R>(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  write: () => Promise<R>,
): Promise<Attempt<R>> {
  for (let round = 1; ; round += 1) {
    try {
      const done = await deps.unitOfWork.run<R, never>(
        context.market,
        async () => ok(await write()),
        { timeoutMs: PAGE_UNIT_MS },
      );
      if (done.ok) return { written: true, value: done.value };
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

export interface WriteFailures {
  /** Facts the recorder or the database refused: logged by id and passed over. */
  readonly refused: number;
  /** Facts that failed for a reason that may pass (a conflict, a timeout, a lost connection). */
  readonly transient: number;
}

/**
 * Records the rows in units of at most {@link WRITE_BATCH}. A batch that fails is written again one
 * by one, so a refused fact does not hold the good ones back; what still fails is logged by its id
 * and counted. Answers what each unit wrote.
 */
async function writeBatches<T, R>(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  rows: readonly T[],
  write: (rows: readonly T[]) => Promise<R>,
  failed: { readonly job: string; readonly ids: (row: T) => Readonly<Record<string, string>> },
): Promise<WriteFailures & { readonly written: readonly R[] }> {
  const written: R[] = [];
  let refused = 0;
  let transient = 0;
  for (const batch of batchesOf(rows, WRITE_BATCH)) {
    const whole = await attempt(deps, context, () => write(batch));
    if (whole.written) {
      written.push(whole.value);
      continue;
    }
    for (const single of batch) {
      const one = batch.length === 1 ? whole : await attempt(deps, context, () => write([single]));
      if (one.written) {
        written.push(one.value);
        continue;
      }
      if (one.refused) refused += 1;
      else transient += 1;
      logger.error({
        msg: 'reporting.fact-write-failed',
        job: failed.job,
        refused: one.refused,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        ...failed.ids(single),
        error: one.error,
      });
    }
  }
  return { written, refused, transient };
}

export type OrderPageCounts = OrdersRecorded & WriteFailures;

/**
 * Reads the orders again from every owner, outside any unit (a facade opens its own), then records
 * them. An order that is not paid is passed over. Safe to repeat and to overlap: an older read
 * never replaces a newer one. The nightly check and the backfill call it under their `job`.
 */
export async function recordOrderNetRevenue(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  orderIds: readonly string[],
  job: string,
): Promise<Result<OrderPageCounts, SourceUnavailable>> {
  const corrected: Id<'Order'>[] = [];
  let orders = 0;
  let settled = 0;
  let open = 0;
  let refused = 0;
  let transient = 0;
  for (const ids of batchesOf([...new Set(orderIds)], NET_REVENUE_BATCH)) {
    const read = await deps.sources.orders(context, ids, () => deps.clock.now());
    if (!read.ok) return read;
    const page = await writeBatches<OrderNetRevenueRead, OrdersRecorded>(
      deps,
      context,
      read.value,
      (rows) => deps.orders.record(context.market, rows),
      { job, ids: (row) => ({ orderId: row.goods.value.orderId }) },
    );
    for (const unit of page.written) {
      orders += unit.orders;
      settled += unit.settled;
      open += unit.open;
      corrected.push(...unit.corrected);
    }
    refused += page.refused;
    transient += page.transient;
  }
  return ok({ orders, corrected, settled, open, refused, transient });
}

/** Records credits given outside an order that their owner just answered. */
export async function recordPlatformCredits(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  credits: readonly ReadOf<PlatformCredit>[],
  job: string,
): Promise<WriteFailures & { readonly credits: number }> {
  const page = await writeBatches(
    deps,
    context,
    credits,
    (rows) => deps.credits.record(context.market, rows),
    { job, ids: ({ value }) => ({ source: value.source, creditId: value.creditId }) },
  );
  return {
    credits: page.written.reduce((total, count) => total + count, 0),
    refused: page.refused,
    transient: page.transient,
  };
}
