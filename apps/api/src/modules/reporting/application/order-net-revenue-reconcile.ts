import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { parseMarketDay } from '../domain/facts';
import { PLATFORM_CREDIT_SOURCES } from '../domain/order-net-revenue';
import { movesOn } from './delivery-costs-sync';
import { recordLedgerOf, type LedgerFactsDependencies } from './ledger-facts-sync';
import {
  recordOrderNetRevenue,
  recordPlatformCredits,
  type OrderNetRevenueDependencies,
} from './order-net-revenue-sync';
import type { MarketZone } from './ports/market-zone';
import { NET_REVENUE_BATCH, ORDER_CHANGE_LISTS } from './ports/order-net-revenue-sources';
import type { OrderNetRevenueStore } from './ports/order-net-revenue-store';
import type { SourcePage, SourceUnavailable } from './ports/report-sources';
import { RECONCILE_DAYS } from './report-facts-sync';

const logger = new Logger('OrderNetRevenueReconcile');

export interface NetRevenueReconcileDependencies extends OrderNetRevenueDependencies {
  readonly store: OrderNetRevenueStore;
  readonly zone: MarketZone;
  /** The ledger worker's own dependencies: the check fetches ledger rows a lost event left out. */
  readonly ledger: LedgerFactsDependencies;
}

/** The name the logs carry (the job's name). */
const RECONCILE_JOB = 'reporting.reconcile-net-revenue';

/**
 * The ages, in days since the payment, at which an order is read again even though nothing says it
 * changed. A dispute, its decision, a dispute's fee and a cashback taken back can come long after
 * the order's last own change, and only their event says so: these reads find one that was lost.
 */
export const CHECKPOINT_DAYS = [14, 30, 60, 90, 120, 150, 180] as const;
/**
 * Each age is read on this many nights in a row: a restarted worker runs the job up to a day later,
 * so a single exact day could be skipped.
 */
export const CHECKPOINT_NIGHTS = 3;
/** How far back the credits given are read again: a credit can still fail or be taken back. */
export const CREDIT_LOOKBACK_DAYS = 90;
/** The most pages the check reads per list: far above any volume to come. */
const MAX_PAGES = 10_000;

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

export interface NetRevenueReconcileCounts {
  readonly orders: number;
  /** Orders whose counted figure was wrong: an event was lost or is late. Their ids are logged. */
  readonly corrected: number;
  /** Orders that did not count before this run and now do. */
  readonly settled: number;
  /** Orders among those read that still do not count. */
  readonly open: number;
  readonly credits: number;
  /** Facts that could not be written; logged and left to the next run. */
  readonly failedFacts: number;
}

/** Hands every page of a keyset list to `take`. A cursor that does not move on stops the run. */
async function eachPage<T>(
  name: string,
  read: (after: string | null) => Promise<Result<SourcePage<T>, SourceUnavailable>>,
  take: (items: readonly T[]) => Promise<Result<null, SourceUnavailable>>,
): Promise<Result<null, SourceUnavailable>> {
  let after: string | null = null;
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const page: Result<SourcePage<T>, SourceUnavailable> = await read(after);
    if (!page.ok) return page;
    if (!movesOn(page.value.next, after)) break;
    const taken = await take(page.value.items);
    if (!taken.ok) return taken;
    if (page.value.next === null) return ok(null);
    after = page.value.next;
  }
  return err(unavailable(`${name} cursor`));
}

/**
 * The nightly check of net revenue (PR 2.2). Reads again from every owner:
 *
 * 1. the orders that changed, or had a refund, in the last {@link RECONCILE_DAYS} days;
 * 2. the orders paid {@link CHECKPOINT_DAYS} days ago, each on {@link CHECKPOINT_NIGHTS} nights;
 * 3. every order that does not count yet, whatever its age: a fee of zero, ordering's marks and an
 *    order that waits again have no event of their own. Where only reporting's ledger facts are
 *    behind, the ledger rows are fetched first;
 * 4. the credits given in the last {@link CREDIT_LOOKBACK_DAYS} days.
 *
 * It repairs what it finds and logs the ids of the orders whose counted figure was wrong. Safe to
 * run twice and to overlap the workers. A failed read stops the run, which the next night repeats.
 */
export async function reconcileNetRevenue(
  deps: NetRevenueReconcileDependencies,
  context: CallContext,
): Promise<Result<NetRevenueReconcileCounts, SourceUnavailable>> {
  const { market } = context;
  const now = deps.clock.now();
  const daysAgo = (days: number) => now.subtract(Temporal.Duration.from({ hours: 24 * days }));
  const seen = new Set<string>();
  let orders = 0;
  let corrected = 0;
  let settled = 0;
  let open = 0;
  let credits = 0;
  let failedFacts = 0;

  const check = async (ids: readonly string[]): Promise<Result<null, SourceUnavailable>> => {
    const written = await recordOrderNetRevenue(deps, context, ids, RECONCILE_JOB);
    if (!written.ok) return written;
    for (const id of ids) seen.add(id);
    const page = written.value;
    orders += page.orders;
    corrected += page.corrected.length;
    settled += page.settled;
    open += page.open;
    failedFacts += page.refused + page.transient;
    if (page.corrected.length > 0) {
      logger.warn({
        msg: 'reporting.net-revenue-corrected',
        job: RECONCILE_JOB,
        marketId: market.marketId,
        correlationId: context.correlationId,
        orderIds: page.corrected,
      });
    }
    return ok(null);
  };
  const checkNew = (ids: readonly string[]) => check(ids.filter((id) => !seen.has(id)));
  /** A keyset page of reporting's own rows, in a read-only unit of its own. */
  const ownPage = async <T>(
    read: () => Promise<readonly T[]>,
    idOf: (row: T) => string,
  ): Promise<Result<SourcePage<T>, SourceUnavailable>> => {
    const rows = await deps.unitOfWork.run<readonly T[], SourceUnavailable>(
      market,
      async () => ok(await read()),
      { readOnly: true },
    );
    if (!rows.ok) return rows;
    const last = rows.value[rows.value.length - 1];
    const full = rows.value.length >= NET_REVENUE_BATCH;
    return ok({ items: rows.value, next: full && last !== undefined ? idOf(last) : null });
  };

  const window = { from: daysAgo(RECONCILE_DAYS), to: now };
  for (const list of ORDER_CHANGE_LISTS) {
    const done = await eachPage(
      list,
      (after) => deps.sources.ordersChanged(context, list, window, after),
      checkNew,
    );
    if (!done.ok) return done;
  }

  const today = now.toZonedDateTimeISO(deps.zone.zoneOf(market)).toPlainDate();
  const ages = CHECKPOINT_DAYS.flatMap((days) =>
    Array.from({ length: CHECKPOINT_NIGHTS }, (_, night) => days + night),
  );
  for (const days of ages) {
    const day = parseMarketDay(today.subtract({ days }).toString());
    const done = await eachPage<Id<'Order'>>(
      'checkpoint',
      (after) =>
        ownPage(
          () => deps.store.paidOn(market, day, after, NET_REVENUE_BATCH),
          (id) => id,
        ),
      checkNew,
    );
    if (!done.ok) return done;
  }

  const unsettled = await eachPage(
    'unsettled',
    (after) =>
      ownPage(
        () => deps.store.unsettled(market, after, NET_REVENUE_BATCH),
        (row) => row.orderId,
      ),
    async (rows) => {
      const behind = rows.flatMap((row) => row.ledgerBehind);
      const repaired = await recordLedgerOf(deps.ledger, context, behind, RECONCILE_JOB);
      if (!repaired.ok) return repaired;
      failedFacts += repaired.value.failedFacts;
      return check(
        rows
          .filter((row) => row.ledgerBehind.length > 0 || !seen.has(row.orderId))
          .map((row) => row.orderId),
      );
    },
  );
  if (!unsettled.ok) return unsettled;

  const given = { from: daysAgo(CREDIT_LOOKBACK_DAYS), to: now };
  for (const source of PLATFORM_CREDIT_SOURCES) {
    let readAt = now;
    const done = await eachPage(
      `${source} credits`,
      (after) => {
        readAt = deps.clock.now();
        return deps.sources.creditsGiven(context, source, given, after);
      },
      async (items) => {
        const reads = items.map((value) => ({ value, readAt }));
        const written = await recordPlatformCredits(deps, context, reads, RECONCILE_JOB);
        credits += written.credits;
        failedFacts += written.refused + written.transient;
        return ok(null);
      },
    );
    if (!done.ok) return done;
  }
  return ok({ orders, corrected, settled, open, credits, failedFacts });
}
