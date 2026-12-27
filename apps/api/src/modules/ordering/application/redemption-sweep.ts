import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { MAX_PAYMENT_WINDOW_MINUTES } from '../domain/payment-window';
import type { OrderingDependencies } from './checkout-flow';
import { expireUnpaid } from './payment-flow';

/** How many orders one page of the sweep looks at. */
export const SWEEP_BATCH = 50;

/** At most this many pages of stale redemptions per run; the next run goes on. */
export const SWEEP_PAGES = 10;

/**
 * How long after an order's payment window ended the sweep waits before it acts: a card payment's
 * own events (a hold, a failure) normally settle the order well before this.
 */
export const SWEEP_GRACE = Temporal.Duration.from({ hours: 1 });

/** What one run of the sweep did. */
export interface RedemptionSweep {
  readonly confirmed: number;
  readonly released: number;
  readonly expired: number;
  /** Orders the sweep left alone this run: still waiting for payment, or a payment held. */
  readonly waiting: number;
  /** Orders whose settlement failed; the next run tries them again. */
  readonly failed: number;
}

/**
 * `ordering.settle-stale-redemptions` (package T2): the safety net under the payment events and
 * promotions' event subscriptions. Three passes, each idempotent, so two runs at once are safe:
 *
 * 1. Ordering's own orders still waiting for payment, with no money moved, whose payment window
 *    ended more than {@link SWEEP_GRACE} ago are cancelled as `expired` (stock released,
 *    `OrderCancelled` emitted, so promotions releases their redemptions). This covers an order
 *    that never got a card payment (a crash between the order and the redemption, a failed
 *    abandon). An order with a payment held is never touched here. A card PaymentIntent left
 *    unfinished (3DS) is cancelled at Stripe first; one Stripe reports as holding or taking the
 *    money leaves the order pending and counts as waiting (BUG-045, ADR-0055).
 * 2. promotions lists, page by page in order id order, the orders that still hold RESERVED
 *    redemptions written before the longest payment window plus the grace; ordering reads each: a
 *    confirmed order confirms them, a cancelled or unknown order releases them. One still
 *    waiting is counted and passed over, so it never blocks the orders after it.
 * 3. The same for the commission rewards commission-payouts still holds (marketing 3.6): a
 *    cancelled or unknown order gives them back; for a confirmed one only a hold that came too
 *    late for the ledger is given back.
 *
 * The sweep lives in ordering, not promotions, because ordering already depends on promotions:
 * promotions cannot read ordering without a module cycle.
 */
export async function settleStaleRedemptions(
  deps: OrderingDependencies,
  context: CallContext,
): Promise<Result<RedemptionSweep, never>> {
  const now = deps.clock.now();
  const counts = { confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 0 };

  const expiredBefore = now.subtract(SWEEP_GRACE);
  const unpaid = await read(deps, context, () =>
    deps.orders.findExpiredUnpaid(context.market, expiredBefore, SWEEP_BATCH),
  );
  if (unpaid === undefined) counts.failed += 1;
  for (const orderId of unpaid ?? []) {
    const expired = await expireUnpaid(deps, context, orderId);
    if (!expired.ok) counts.failed += 1;
    else if (expired.value === 'cancelled') counts.expired += 1;
    else if (expired.value === 'waiting') counts.waiting += 1;
  }

  // The longest limit an admin can set, not the one in force: an order placed before the limit was
  // shortened still waits for its own `payBy`.
  const before = now.subtract({ minutes: MAX_PAYMENT_WINDOW_MINUTES }).subtract(SWEEP_GRACE);
  await settleStale(deps, context, counts, {
    page: (query) => deps.promotions.staleRedemptions(context, { ...query, before }),
    settle: async (orderId, paid) => {
      const settled = await deps.promotions.settleRedemptions(context, {
        orderId,
        outcome: paid ? 'paid' : 'cancelled',
      });
      return settled.ok ? settled.value.outcome : 'failed';
    },
  });
  await settleStale(deps, context, counts, {
    page: (query) => deps.commissionRewards.staleRewardHolds(context, { ...query, before }),
    settle: async (orderId, paid) => {
      const settled = await deps.commissionRewards.settleRewardHolds(context, {
        orderId,
        outcome: paid ? 'confirmed' : 'cancelled',
      });
      return settled.ok ? settled.value : 'failed';
    },
  });
  return ok(counts);
}

/** What another module still holds for orders, and how it is told what became of one. */
interface StaleHolds {
  readonly page: (query: {
    readonly limit: number;
    readonly after?: Id<'Order'>;
  }) => Promise<Result<readonly Id<'Order'>[], unknown>>;
  /** `confirmed` and `released` are counted, `failed` is tried again next run, the rest is nothing. */
  readonly settle: (orderId: Id<'Order'>, paid: boolean) => Promise<string>;
}

/** Page by page in order id order: each order's own state decides, one still waiting is passed over. */
async function settleStale(
  deps: OrderingDependencies,
  context: CallContext,
  counts: { confirmed: number; released: number; waiting: number; failed: number },
  holds: StaleHolds,
): Promise<void> {
  let after: Id<'Order'> | undefined;
  for (let page = 0; page < SWEEP_PAGES; page += 1) {
    const stale = await holds.page({
      limit: SWEEP_BATCH,
      ...(after === undefined ? {} : { after }),
    });
    if (!stale.ok) {
      counts.failed += 1;
      break;
    }
    for (const orderId of stale.value) {
      const order = await read(deps, context, () => deps.orders.findById(context.market, orderId));
      if (order === undefined) {
        counts.failed += 1;
        continue;
      }
      if (order !== null && order.status === 'pending-payment') {
        counts.waiting += 1;
        continue;
      }
      const outcome = await holds.settle(orderId, order?.status === 'confirmed');
      if (outcome === 'failed' || outcome === 'confirmed' || outcome === 'released') {
        counts[outcome] += 1;
      }
    }
    if (stale.value.length < SWEEP_BATCH) break;
    after = stale.value[stale.value.length - 1];
  }
}

/** A read in its own read-only unit; undefined when it could not be read. */
async function read<T>(
  deps: OrderingDependencies,
  context: CallContext,
  query: () => Promise<T>,
): Promise<T | undefined> {
  try {
    const result = await deps.unitOfWork.run<T, never>(
      context.market,
      async () => ok(await query()),
      { readOnly: true },
    );
    return result.ok ? result.value : undefined;
  } catch {
    return undefined;
  }
}
