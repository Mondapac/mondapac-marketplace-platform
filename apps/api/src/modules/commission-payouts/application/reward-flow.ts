import { Logger } from '@nestjs/common';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import type {
  CommissionRewardGrant,
  CommissionRewardsRequest,
  HeldCommissionRewards,
  RewardedSellerOrder,
} from '../contracts/commission-payouts-rewards.facade';
import {
  CommissionRewardGranted,
  CommissionRewardsClosed,
  REWARD_CLOSE_CODES,
  REWARD_PART_CODES,
} from '../domain/audit';
import { isRateBps, lineCommission, lineTaxBps, taxRateFits } from '../domain/commission';
import {
  applyRewards,
  heldParts,
  monthsAfter,
  overLimit,
  returnedParts,
  REWARD_CLOSE_REASONS,
  usableRewards,
  type CommissionReward,
  type HeldPart,
  type RewardCloseReason,
  type RewardEntry,
  type RewardEntryKind,
} from '../domain/commission-reward';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import {
  RATE_PERIOD_CONSTRAINT,
  type RewardHold,
  type RewardSource,
} from './ports/commission-reward.repository';
import { isActingAs } from './step-up';

// Commission rewards (marketing plan PR 3.6): given and cancelled by the module that decides who
// earned them, held for an order at checkout, used when the order is in the ledger, given back when
// it is cancelled or refunded. Whether the tax on them is settled (`rewardsAllowed`) is asked when
// one is given, quoted and held; what an order holds already is always finished.

const logger = new Logger('CommissionRewards');

const MAX_SELLER_ORDERS = 100;
const MAX_LINES = 500;
const MAX_MONTHS = 24;
const MAX_AMOUNT = 9_000_000_000_000_000n;
/** Units tried when another source takes the seller's next lower-rate period at the same moment. */
const GRANT_ATTEMPTS = 3;
/** Checkout never waits long for another order of the same shop. */
const HOLD_LOCK_TIMEOUT_MS = 1000;

export type RewardFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed' }
  | { readonly code: 'commission-payouts.rate-unavailable' }
  /** The Market's tax answer is still open: nobody is given a reward. */
  | { readonly code: 'commission-payouts.rewards-off' }
  /** The source was closed, for good. */
  | { readonly code: 'commission-payouts.reward-source-closed' };

const isId = (value: unknown): value is string => typeof value === 'string' && parseId(value).ok;

const sourceOf = (value: unknown): RewardSource | null => {
  const { kind, id } = (value ?? {}) as { kind?: unknown; id?: unknown };
  return kind === 'SELLER_REFERRAL' && isId(id) ? { kind, id: id as Id } : null;
};

const isMonths = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_MONTHS;
const isAmount = (value: unknown): value is bigint =>
  typeof value === 'bigint' && value >= 1n && value <= MAX_AMOUNT;

const isGrant = (value: unknown): value is CommissionRewardGrant => {
  const grant = (value ?? {}) as Partial<Record<string, unknown>>;
  if (!isId(grant.sellerId) || !isMonths(grant.months)) return false;
  if (grant.part === 'REFERRER_RATE' || grant.part === 'SHOP_RATE') {
    return isRateBps(grant.rateBps) && (grant.capMinor === null || isAmount(grant.capMinor));
  }
  return (
    (grant.part === 'REFERRER_AMOUNT' || grant.part === 'SHOP_AMOUNT') &&
    isAmount(grant.amountMinor)
  );
};

/**
 * Gives the rewards of one source, in one unit. Safe to repeat: a part given before stays as it is,
 * cancelled or not, and only a missing part is added. The time starts now; a lower rate waits for the
 * end of the seller's last one.
 */
export async function grantRewards(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly source?: unknown; readonly grants?: unknown },
): Promise<Result<'granted', RewardFailure>> {
  const source = sourceOf(input?.source);
  const grants = input?.grants;
  if (
    source === null ||
    !Array.isArray(grants) ||
    grants.length === 0 ||
    !grants.every(isGrant) ||
    new Set(grants.map((grant) => grant.part)).size !== grants.length ||
    // Two lower rates of one source for the same shop would want the same time.
    new Set(grants.map((grant) => `${'rateBps' in grant}/${grant.sellerId}`)).size !== grants.length
  ) {
    return err({ code: 'validation.failed' });
  }
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const { market } = context;
  const now = deps.clock.now();
  const once = () =>
    deps.unitOfWork.run<'granted', RewardFailure>(market, async () => {
      const { closed } = await deps.rewards.lockSource(market, source, now);
      const given = new Set((await deps.rewards.bySource(market, source)).map((r) => r.sourcePart));
      const missing = grants.filter((grant) => !given.has(grant.part));
      if (closed) return err({ code: 'commission-payouts.reward-source-closed' });
      if (missing.length === 0) return ok('granted' as const);
      if (!settings.rewardsAllowed) return err({ code: 'commission-payouts.rewards-off' });
      const rewards: CommissionReward[] = [];
      for (const grant of missing) {
        const rate = 'rateBps' in grant;
        const last = rate ? await deps.rewards.lastRateEnd(market, grant.sellerId) : null;
        const startsAt =
          last !== null && last.epochMilliseconds > now.epochMilliseconds ? last : now;
        rewards.push({
          id: deps.ids.next<'CommissionReward'>(),
          sellerId: grant.sellerId,
          sourceKind: source.kind,
          sourceId: source.id,
          sourcePart: grant.part,
          kind: rate ? 'RATE' : 'AMOUNT',
          rateBps: rate ? grant.rateBps : null,
          capMinor: rate ? grant.capMinor : grant.amountMinor,
          currency: settings.currency,
          startsAt,
          endsAt: monthsAfter(startsAt, grant.months),
          takenMinor: 0n,
          grantedAt: now,
          cancelledAt: null,
        });
      }
      await deps.rewards.insert(market, rewards);
      for (const reward of rewards) {
        await deps.audit.record(
          context,
          CommissionRewardGranted.entry(reward.id, {
            after: {
              sellerId: reward.sellerId,
              sourceId: reward.sourceId,
              part: REWARD_PART_CODES[reward.sourcePart],
              rateBps: reward.rateBps,
              cap: reward.capMinor === null ? null : money(reward.capMinor, reward.currency),
              startsAt: reward.startsAt,
              endsAt: reward.endsAt,
            },
          }),
        );
      }
      return ok('granted' as const);
    });
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await once();
    } catch (error) {
      const taken = reduceDatabaseError(error)?.constraint === RATE_PERIOD_CONSTRAINT;
      if (!taken || attempt === GRANT_ATTEMPTS) throw error;
    }
  }
}

/**
 * Closes a source for good and cancels what is left of its rewards, also when nothing was given yet:
 * a grant that comes later is refused. What orders hold or used already stays theirs. Never asks for
 * the tax answer.
 */
export async function closeRewardSource(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly source?: unknown; readonly reason?: unknown },
): Promise<Result<'closed', RewardFailure>> {
  const source = sourceOf(input?.source);
  const reason: RewardCloseReason | undefined = REWARD_CLOSE_REASONS.find(
    (one) => one === input?.reason,
  );
  if (source === null || reason === undefined) return err({ code: 'validation.failed' });
  const { market } = context;
  const now = deps.clock.now();
  return deps.unitOfWork.run<'closed', RewardFailure>(market, async () => {
    if ((await deps.rewards.lockSource(market, source, now)).closed) return ok('closed' as const);
    const rewards = await deps.rewards.bySource(market, source);
    await deps.rewards.cancel(
      market,
      rewards.map((reward) => reward.id),
      now,
    );
    await deps.rewards.closeSource(market, source, reason, now);
    await deps.audit.record(
      context,
      CommissionRewardsClosed.entry(source.id, {
        after: { reason: REWARD_CLOSE_CODES[reason], cancelled: rewards.length },
      }),
    );
    return ok('closed' as const);
  });
}

// ---------------------------------------------------------------------------------------------
// An order: hold, use, release, return

const isSellerOrder = (value: RewardedSellerOrder): boolean =>
  isId(value?.sellerOrderId) &&
  isId(value.sellerId) &&
  Array.isArray(value.lines) &&
  value.lines.length <= MAX_LINES &&
  (value.lines as RewardedSellerOrder['lines']).every(
    (line) =>
      isId(line?.orderLineId) &&
      typeof line.lineAmount === 'bigint' &&
      line.lineAmount >= 0n &&
      line.lineAmount <= MAX_AMOUNT &&
      typeof line.taxInclusive === 'boolean' &&
      taxRateFits(line.taxRateBps) &&
      isRateBps(line.commissionRateBps) &&
      typeof line.quotedReward === 'bigint' &&
      line.quotedReward >= 0n,
  );

/**
 * Holds, for a stored order that is about to be paid, the rewards its quote counted with: on each
 * line at most what the quote said, so the discounts Mondapac pays never pass the commission that is
 * left. Another order may have used a part since; then less is held. Repeated, it answers what is
 * held. A seller order already in the ledger holds nothing any more.
 */
export async function holdRewards(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: CommissionRewardsRequest,
): Promise<Result<HeldCommissionRewards, RewardFailure>> {
  // Only checkout calls this, as the signed-in customer; every other actor is refused.
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'customer' || isActingAs(context)) {
    return err({ code: 'access.denied' });
  }
  const { orderId, sellerOrders } = input ?? {};
  if (
    !isId(orderId) ||
    !Array.isArray(sellerOrders) ||
    sellerOrders.length > MAX_SELLER_ORDERS ||
    !(sellerOrders as readonly RewardedSellerOrder[]).every(isSellerOrder)
  ) {
    return err({ code: 'validation.failed' });
  }
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const wanted = (sellerOrders as readonly RewardedSellerOrder[]).filter((one) =>
    one.lines.some((line) => line.quotedReward > 0n),
  );
  if (wanted.length === 0 || !settings.rewardsAllowed) return ok({ heldMinor: 0n });
  const now = deps.clock.now();
  const ids = wanted.map((one) => one.sellerOrderId);
  return deps.unitOfWork.run<HeldCommissionRewards, RewardFailure>(
    market,
    async () => {
      if (
        !(await deps.rewards.openHolds(
          market,
          wanted.map((one) => ({ ...one, orderId })),
          now,
        ))
      ) {
        const held = heldParts(await deps.rewards.entriesOf(market, ids));
        return ok({ heldMinor: held.reduce((sum, part) => sum + part.amount, 0n) });
      }
      const live = await deps.rewards.liveOf(
        market,
        [...new Set(wanted.map((o) => o.sellerId))],
        now,
      );
      const locked = await deps.rewards.lock(
        market,
        live.map((reward) => reward.id),
      );
      const entries: RewardEntry[] = [];
      for (const sellerOrder of wanted) {
        const { sellerId, sellerOrderId } = sellerOrder;
        if (await deps.ledger.hasSellerOrder(market, sellerOrderId)) {
          await deps.rewards.settleHold(market, sellerOrderId, 'RELEASED', now);
          continue;
        }
        const parts = applyRewards(
          sellerOrder.lines.map((line) => ({
            key: line.orderLineId,
            max: line.quotedReward,
            ...lineCommission({
              amount: line.lineAmount,
              taxInclusive: line.taxInclusive,
              taxBps: lineTaxBps(line.taxRateBps, settings.provisionalTaxRateBps),
              rateBps: line.commissionRateBps,
            }),
          })),
          usableRewards(
            locked.filter((reward) => reward.sellerId === sellerId),
            now,
          ),
        );
        if (parts.length === 0)
          await deps.rewards.settleHold(market, sellerOrderId, 'RELEASED', now);
        for (const [position, part] of parts.entries()) {
          entries.push({
            id: deps.ids.next<'CommissionRewardEntry'>(),
            rewardId: part.rewardId,
            sellerId,
            sellerOrderId,
            orderLineId: part.key as Id<'OrderLine'>,
            kind: 'HOLD',
            amount: part.amount,
            position,
            refundId: null,
            recordedAt: now,
          });
        }
      }
      await deps.rewards.move(market, entries);
      return ok({ heldMinor: entries.reduce((sum, entry) => sum + entry.amount, 0n) });
    },
    { lockTimeoutMs: HOLD_LOCK_TIMEOUT_MS },
  );
}

/** Locks what a seller order holds: its hold, then the rewards of it, and only then reads. */
async function lockHeld(
  deps: CommissionPayoutsDependencies,
  market: MarketContext,
  sellerOrderIds: readonly Id<'SellerOrder'>[],
): Promise<{ readonly holds: readonly RewardHold[]; readonly entries: readonly RewardEntry[] }> {
  const holds = await deps.rewards.lockHolds(market, sellerOrderIds);
  if (holds.length === 0) return { holds, entries: [] };
  const ids = holds.map((hold) => hold.sellerOrderId);
  // The holds are locked, so which rewards they name cannot change any more.
  const named = await deps.rewards.entriesOf(market, ids);
  await deps.rewards.lock(
    market,
    named.map((entry) => entry.rewardId),
  );
  return { holds, entries: named };
}

const givenBack = (
  deps: CommissionPayoutsDependencies,
  hold: Pick<RewardHold, 'sellerId' | 'sellerOrderId'>,
  kind: Exclude<RewardEntryKind, 'HOLD'>,
  parts: readonly HeldPart[],
  now: Temporal.Instant,
  refundId: Id<'Refund'> | null = null,
): RewardEntry[] =>
  parts.map((part) => ({
    ...part,
    id: deps.ids.next<'CommissionRewardEntry'>(),
    sellerId: hold.sellerId,
    sellerOrderId: hold.sellerOrderId,
    kind,
    refundId,
    recordedAt: now,
  }));

const linesOf = (parts: readonly HeldPart[]): ReadonlyMap<Id<'OrderLine'>, readonly HeldPart[]> => {
  const lines = new Map<Id<'OrderLine'>, HeldPart[]>();
  for (const part of parts) {
    lines.set(part.orderLineId, [...(lines.get(part.orderLineId) ?? []), part]);
  }
  return lines;
};

/**
 * In the unit that writes a paid seller order into the ledger, before it reads the ledger: locks what
 * the order holds. `use` then marks it used and answers what each line's commission is lowered by,
 * never more than the commission itself: what is over it goes back, so the ledger never refuses the
 * seller order.
 */
export async function lockRewardsToUse(
  deps: CommissionPayoutsDependencies,
  market: MarketContext,
  order: { readonly sellerOrderId: Id<'SellerOrder'>; readonly sellerId: Id<'Seller'> },
): Promise<{
  use(
    commissions: ReadonlyMap<Id<'OrderLine'>, bigint>,
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<Id<'OrderLine'>, bigint>>;
}> {
  const { holds, entries } = await lockHeld(deps, market, [order.sellerOrderId]);
  const hold = holds.find((one) => one.status === 'HELD' && one.sellerId === order.sellerId);
  return {
    async use(commissions, now) {
      const used = new Map<Id<'OrderLine'>, bigint>();
      if (hold === undefined) return used;
      const back: RewardEntry[] = [];
      for (const [lineId, parts] of linesOf(heldParts(entries))) {
        const over = overLimit(parts, commissions.get(lineId) ?? 0n);
        back.push(...givenBack(deps, hold, 'RELEASE', over, now));
        const amount =
          parts.reduce((sum, part) => sum + part.amount, 0n) -
          over.reduce((sum, part) => sum + part.amount, 0n);
        if (amount > 0n) used.set(lineId, amount);
      }
      await deps.rewards.move(market, back);
      await deps.rewards.settleHold(market, hold.sellerOrderId, 'USED', now);
      return used;
    },
  };
}

/**
 * In the unit that writes a refund the seller bears, before it reads the ledger: locks what the
 * seller order used. `giveBack` is called only when the refund's rows were written now.
 */
export async function lockRewardsToReturn(
  deps: CommissionPayoutsDependencies,
  market: MarketContext,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<{
  giveBack(
    refundId: Id<'Refund'>,
    lines: readonly {
      readonly orderLineId: Id<'OrderLine'>;
      readonly unitsBefore: number;
      readonly units: number;
      readonly lineQuantity: number;
    }[],
    now: Temporal.Instant,
  ): Promise<void>;
}> {
  const { holds, entries } = await lockHeld(deps, market, [sellerOrderId]);
  const hold = holds.find((one) => one.status === 'USED');
  return {
    async giveBack(refundId, lines, now) {
      if (hold === undefined) return;
      const held = linesOf(heldParts(entries));
      await deps.rewards.move(
        market,
        lines.flatMap((line) =>
          givenBack(
            deps,
            hold,
            'RETURN',
            returnedParts(
              held.get(line.orderLineId) ?? [],
              line.unitsBefore,
              line.units,
              line.lineQuantity,
            ),
            now,
            refundId,
          ),
        ),
      );
    },
  };
}

/**
 * Gives back what an order still holds. `cancelled`: all of it. `confirmed`: only what came too late
 * for a seller order that is in the ledger already; the rest waits for the ledger. How many seller
 * orders were settled.
 */
async function releaseInUnit(
  deps: CommissionPayoutsDependencies,
  market: MarketContext,
  orderId: Id<'Order'>,
  outcome: 'cancelled' | 'confirmed',
  now: Temporal.Instant,
): Promise<number> {
  const known = await deps.rewards.holdsOf(market, orderId);
  const { holds, entries } = await lockHeld(
    deps,
    market,
    known.map((hold) => hold.sellerOrderId),
  );
  let released = 0;
  const back: RewardEntry[] = [];
  for (const hold of holds) {
    if (hold.status !== 'HELD') continue;
    if (
      outcome === 'confirmed' &&
      !(await deps.ledger.hasSellerOrder(market, hold.sellerOrderId))
    ) {
      continue;
    }
    const own = entries.filter((entry) => entry.sellerOrderId === hold.sellerOrderId);
    back.push(...givenBack(deps, hold, 'RELEASE', heldParts(own), now));
    await deps.rewards.settleHold(market, hold.sellerOrderId, 'RELEASED', now);
    released += 1;
  }
  await deps.rewards.move(market, back);
  return released;
}

/** The handler of `ordering.order-cancelled.v1`: once per event, and nothing twice in any case. */
export async function releaseCancelledRewards(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly delivery: EventDelivery; readonly orderId: string },
): Promise<Result<'released' | 'nothing', RewardFailure>> {
  const { orderId } = input;
  if (!isId(orderId)) return err({ code: 'validation.failed' });
  const now = deps.clock.now();
  const done = await deps.unitOfWork.runOnce<number, RewardFailure>(
    context.market,
    input.delivery,
    async () =>
      ok(await releaseInUnit(deps, context.market, orderId as Id<'Order'>, 'cancelled', now)),
  );
  if (!done.ok) return done;
  return ok(done.value.handled && done.value.value > 0 ? 'released' : 'nothing');
}

/** The sweep's call for one order whose hold is older than its payment window. */
export async function settleRewardHolds(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly orderId?: unknown; readonly outcome?: unknown },
): Promise<Result<'released' | 'nothing', RewardFailure>> {
  const { orderId, outcome } = input ?? {};
  if (!isId(orderId) || (outcome !== 'cancelled' && outcome !== 'confirmed')) {
    return err({ code: 'validation.failed' });
  }
  const now = deps.clock.now();
  const done = await deps.unitOfWork.run<number, RewardFailure>(context.market, async () =>
    ok(await releaseInUnit(deps, context.market, orderId as Id<'Order'>, outcome, now)),
  );
  if (!done.ok) return done;
  if (done.value > 0)
    logger.log({ msg: 'commission-payouts.reward-holds-released', orderId, outcome });
  return ok(done.value > 0 ? 'released' : 'nothing');
}

export async function staleRewardHolds(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly before?: unknown; readonly limit?: unknown; readonly after?: unknown },
): Promise<Result<readonly Id<'Order'>[], RewardFailure>> {
  const { before, limit, after } = input ?? {};
  if (
    !(before instanceof Temporal.Instant) ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !(after === undefined || isId(after))
  ) {
    return err({ code: 'validation.failed' });
  }
  return deps.unitOfWork.run<readonly Id<'Order'>[], RewardFailure>(
    context.market,
    async () =>
      ok(
        await deps.rewards.ordersStillHeld(context.market, {
          before,
          limit,
          after: after === undefined ? null : (after as Id<'Order'>),
        }),
      ),
    { readOnly: true },
  );
}
