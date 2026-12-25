import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Money, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  compareCounted,
  countedOrderOf,
  type CountedOrder,
  type DeliveredPurchase,
} from '../../domain/counting/counted-order';
import {
  purchaseTotals,
  type CountingWindow,
  type PurchaseTotals,
} from '../../domain/counting/purchase-totals';
import { evaluateBuyers } from '../member-evaluation';
import type { CountedOrdersRepository, CountingSweep } from '../ports/counted-orders.repository';
import type { CountingDependencies } from './counting-dependencies';

// Order counting of the buyer club (membership plan v5.2 section 6; PR 1.1). It runs while the club
// is off (owner decision: count from the first order). The events keep the rows fresh; the sweep
// fills the days before this code and compares the rows with the orders once a day. Both read the
// orders outside any unit and write what they read, so every step is safe to repeat. Logs hold ids
// and counts only, never an amount or an account.

const logger = new Logger('MembershipsOrderCounting');

export type CountingFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed' }
  /** Orders or identity could not answer: the event is retried, the sweep goes on next run. */
  | { readonly code: 'memberships.unavailable' };

/** How far back a sweep looks: the last 90 days with room for any zone and clock change. */
export const SWEEP_LOOKBACK_DAYS = 92;
/** A new sweep starts a day after the last one started. */
export const SWEEP_EVERY_HOURS = 24;
export const SWEEP_PAGE = 100;
/** One run stops after this many pages; the next run goes on from there. */
export const SWEEP_MAX_PAGES = 100;

interface RecordCounts {
  readonly added: number;
  readonly raised: number;
  readonly mismatched: number;
  /** Buyers whose plan could not be evaluated after it. */
  readonly unevaluated: number;
}

/** Every row that says something of these buyers: what they bought and the plans they are on. */
export async function removeBuyers(
  deps: CountingDependencies,
  market: MarketContext,
  accountIds: readonly Id<'Account'>[],
): Promise<number> {
  for (const accountId of accountIds) await deps.members.removeAllOf(market, accountId);
  return deps.counted.removeAllOf(market, accountIds);
}

/**
 * Writes the rows of these purchases, then evaluates the plans of their buyers. Accounts that no
 * longer exist get none and lose the ones they have; an erasure that commits between the first look
 * and the writes is caught by the second.
 */
async function recordPurchases(
  deps: CountingDependencies,
  context: CallContext,
  purchases: readonly DeliveredPurchase[],
): Promise<Result<RecordCounts, CountingFailure>> {
  const nothing: RecordCounts = { added: 0, raised: 0, mismatched: 0, unevaluated: 0 };
  if (purchases.length === 0) return ok(nothing);
  const { market } = context;
  const accountIds = [...new Set(purchases.map((purchase) => purchase.accountId))];
  const existing = await deps.peers.accounts.existing(context, accountIds);
  if (existing === 'unavailable') return err({ code: 'memberships.unavailable' });
  const rows = purchases.filter((p) => existing.has(p.accountId)).map(countedOrderOf);

  const written = await deps.unitOfWork.run<RecordCounts, never>(market, async () => {
    const now = deps.clock.now();
    const erased = accountIds.filter((id) => !existing.has(id));
    if (erased.length > 0) await removeBuyers(deps, market, erased);
    if (rows.length === 0) return ok(nothing);
    const stored = new Map(
      (
        await deps.counted.findMany(
          market,
          rows.map((row) => row.sellerOrderId),
        )
      ).map((row) => [row.sellerOrderId, row]),
    );
    const missing = rows.filter((row) => !stored.has(row.sellerOrderId));
    const added = missing.length === 0 ? 0 : await deps.counted.addMissing(market, missing, now);
    // A row another handler added since the read may hold fewer refunds than this one.
    const behind: CountedOrder[] = added === missing.length ? [] : [...missing];
    const mismatched: string[] = [];
    for (const row of rows) {
      const old = stored.get(row.sellerOrderId);
      if (old === undefined) continue;
      const verdict = compareCounted(old, row);
      if (verdict === 'behind') behind.push(row);
      if (verdict === 'mismatch') mismatched.push(row.sellerOrderId);
    }
    let raised = 0;
    for (const row of behind) {
      if (await deps.counted.raiseRefunds(market, row, now)) raised += 1;
    }
    if (mismatched.length > 0) {
      logger.error({
        msg: 'memberships.order-counting.mismatch',
        sellerOrderIds: mismatched,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ added, raised, mismatched: mismatched.length, unevaluated: 0 });
  });
  if (!written.ok || rows.length === 0) return written;

  // Also when no row changed: an earlier try may have written the row and stopped here.
  const buyers = [...new Set(rows.map((row) => row.accountId))];
  const unevaluated = await evaluateBuyers(deps, market, buyers);
  const still = await deps.peers.accounts.existing(context, buyers);
  // Not known: fail, so the caller repeats the step and looks again.
  if (still === 'unavailable') return err({ code: 'memberships.unavailable' });
  const gone = buyers.filter((id) => !still.has(id));
  if (gone.length > 0) {
    await deps.unitOfWork.run(market, async () => ok(await removeBuyers(deps, market, gone)));
  }
  return ok({ ...written.value, unevaluated });
}

/**
 * A delivery or a succeeded refund of one seller order: its row is written from the orders, and the
 * buyer's plans are evaluated. An evaluation that failed is retried with the event.
 */
export async function countSellerOrder(
  deps: CountingDependencies,
  context: CallContext,
  input: { readonly orderId: string; readonly sellerOrderId: string },
): Promise<Result<{ readonly outcome: 'counted' | 'not-countable' }, CountingFailure>> {
  const purchase = await deps.peers.purchases.one(context, input);
  if (purchase === 'unavailable') return err({ code: 'memberships.unavailable' });
  // A refund before the delivery: the delivery event will read it with the rest.
  if (purchase === 'not-countable') return ok({ outcome: 'not-countable' });
  const recorded = await recordPurchases(deps, context, [purchase]);
  if (!recorded.ok) return recorded;
  return recorded.value.unevaluated > 0
    ? err({ code: 'memberships.unavailable' })
    : ok({ outcome: 'counted' });
}

export interface SweepOutput {
  /** `idle`: the last sweep is less than a day old. `partial`: the next run goes on. */
  readonly state: 'idle' | 'partial' | 'finished';
  readonly checked: number;
  readonly added: number;
  readonly raised: number;
  readonly mismatched: number;
  readonly uncountable: number;
  /** Buyers left as they were; the hourly review or the next walk looks at them again. */
  readonly unevaluated: number;
}

/**
 * The backfill and the nightly compare in one: walks the delivered seller orders of the last days
 * in pages, oldest first, writes what is missing or behind and remembers the place after each page.
 * A run that stops (a restart, the page limit, orders not answering) is picked up by the next one.
 */
export async function sweepCountedOrders(
  deps: CountingDependencies,
  context: CallContext,
): Promise<Result<SweepOutput, CountingFailure>> {
  const { market } = context;
  const totals = { checked: 0, added: 0, raised: 0, mismatched: 0, uncountable: 0, unevaluated: 0 };
  const begun = await deps.unitOfWork.run<CountingSweep | null, never>(market, async () => {
    const now = deps.clock.now();
    const last = await deps.counted.sweep(market);
    if (last !== null && last.finishedAt === null) return ok(last);
    const due = last?.startedAt.add({ hours: SWEEP_EVERY_HOURS });
    if (due !== undefined && due.epochMilliseconds > now.epochMilliseconds) return ok(null);
    const next: CountingSweep = {
      startedAt: now,
      from: now.subtract({ hours: SWEEP_LOOKBACK_DAYS * 24 }),
      to: now,
      after: null,
      finishedAt: null,
    };
    return ok((await deps.counted.startSweep(market, next, last)) ? next : null);
  });
  if (!begun.ok) return begun;
  let sweep = begun.value;
  if (sweep === null) return ok({ state: 'idle', ...totals });

  for (let page = 0; page < SWEEP_MAX_PAGES; page += 1) {
    const read = await deps.peers.purchases.page(context, {
      from: sweep.from,
      to: sweep.to,
      after: sweep.after,
      limit: SWEEP_PAGE,
    });
    if (read === 'unavailable') return err({ code: 'memberships.unavailable' });
    const recorded = await recordPurchases(deps, context, read.items);
    if (!recorded.ok) return recorded;
    totals.checked += read.items.length;
    totals.uncountable += read.uncountable;
    totals.added += recorded.value.added;
    totals.raised += recorded.value.raised;
    totals.mismatched += recorded.value.mismatched;
    totals.unevaluated += recorded.value.unevaluated;
    const moved: CountingSweep = {
      ...sweep,
      after: read.next ?? sweep.after,
      finishedAt: read.next === null ? deps.clock.now() : null,
    };
    const kept = await deps.unitOfWork.run<boolean, never>(market, async () =>
      ok(await deps.counted.advanceSweep(market, moved)),
    );
    if (!kept.ok) return kept;
    if (moved.finishedAt !== null) return ok({ state: 'finished', ...totals });
    // A newer sweep took over: it covers the rest.
    if (!kept.value) break;
    sweep = moved;
  }
  return ok({ state: 'partial', ...totals });
}

/** Account erasure: every counted order and every plan of the buyer goes. Safe to run twice. */
export function forgetBuyer(
  deps: CountingDependencies,
  market: MarketContext,
  accountId: Id<'Account'>,
): Promise<Result<{ readonly orders: number }, never>> {
  return deps.unitOfWork.run(market, async () =>
    ok({ orders: await removeBuyers(deps, market, [accountId]) }),
  );
}

/**
 * What a buyer bought in a window (`countingWindow`), for the condition evaluator of PR 0.2. The
 * window's length, the zone and the smallest order that counts are the plan's data. The caller
 * checks who may ask; not a use case of its own.
 */
export async function readPurchaseTotals(
  deps: {
    readonly unitOfWork: UnitOfWork;
    readonly counted: Pick<CountedOrdersRepository, 'ofOrdersInWindow'>;
  },
  market: MarketContext,
  accountId: Id<'Account'>,
  window: CountingWindow,
  minimumOrder: Money,
): Promise<PurchaseTotals> {
  const rows = await deps.unitOfWork.run<readonly CountedOrder[], never>(
    market,
    async () => ok(await deps.counted.ofOrdersInWindow(market, accountId, window)),
    { readOnly: true },
  );
  if (!rows.ok) throw new Error('unreachable: the unit has no failure');
  return purchaseTotals(rows.value, window, minimumOrder);
}
