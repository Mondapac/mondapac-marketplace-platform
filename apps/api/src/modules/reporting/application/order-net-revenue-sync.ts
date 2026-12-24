import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PlatformCreditSource } from '../domain/order-net-revenue';
import type { OrderNetRevenueRecorder, PlatformCreditRecorder } from './order-net-revenue-recorder';
import {
  NET_REVENUE_BATCH,
  type OrderNetRevenueRead,
  type OrderNetRevenueSources,
} from './ports/order-net-revenue-sources';
import type { SourceUnavailable } from './ports/report-sources';

export interface OrderNetRevenueDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sources: OrderNetRevenueSources;
  readonly orders: OrderNetRevenueRecorder;
  readonly credits: PlatformCreditRecorder;
  readonly clock: Clock;
}

/** Orders per unit: each holds its row's lock until the unit ends. */
const WRITE_BATCH = 25;

const batchesOf = <T>(items: readonly T[], size: number): T[][] => {
  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
};

/**
 * Reads the orders again from every owner, outside any unit (a facade opens its own), then records
 * them. An order that is not paid is passed over. Safe to repeat and to overlap: an older read
 * never replaces a newer one. The subscribers, the nightly check and the backfill of PR 2.2 call it.
 */
export async function recordOrderNetRevenue(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  orderIds: readonly string[],
): Promise<Result<{ readonly orders: number }, SourceUnavailable>> {
  let orders = 0;
  for (const ids of batchesOf([...new Set(orderIds)], NET_REVENUE_BATCH)) {
    const read = await deps.sources.orders(context, ids, () => deps.clock.now());
    if (!read.ok) return read;
    for (const batch of batchesOf<OrderNetRevenueRead>(read.value, WRITE_BATCH)) {
      const written = await deps.unitOfWork.run<number, never>(context.market, async () =>
        ok(await deps.orders.record(context.market, batch)),
      );
      if (!written.ok) return written;
      orders += written.value;
    }
  }
  return ok({ orders });
}

/** Reads the credits given outside an order again from their owner, then records them. */
export async function recordPlatformCredits(
  deps: OrderNetRevenueDependencies,
  context: CallContext,
  source: PlatformCreditSource,
  creditIds: readonly string[],
): Promise<Result<{ readonly credits: number }, SourceUnavailable>> {
  let credits = 0;
  for (const ids of batchesOf([...new Set(creditIds)], NET_REVENUE_BATCH)) {
    const readAt = deps.clock.now();
    const read = await deps.sources.credits(context, source, ids);
    if (!read.ok) return read;
    const written = await deps.unitOfWork.run<number, never>(context.market, async () =>
      ok(
        await deps.credits.record(
          context.market,
          read.value.map((value) => ({ value, readAt })),
        ),
      ),
    );
    if (!written.ok) return written;
    credits += written.value;
  }
  return ok({ credits });
}
