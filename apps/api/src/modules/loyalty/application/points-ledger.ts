import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { closeAccount, giveOrderPoints, settleOrderPoints, type PartFacts } from '../domain/ledger';
import type { GivenAt, OrderPoints } from '../domain/order-points';
import { keepPoints } from '../domain/points-life';
import { giveShops, settleShop, type ShopGift } from './shop-points';
import { giveActivities, settleActivities, type ActivityOffer } from './activity-points';
import type { LedgerDependencies, LoyaltyDependencies } from './loyalty-dependencies';
import type { ActivityRepository } from './ports/activity.repository';
import type { CorrectionsRepository } from './ports/corrections.repository';
import type { NothingReason } from './ports/points.repository';
import type { RedemptionRepository } from './ports/redemption.repository';
import type { ShopPointsRepository } from './ports/shop-points.repository';

// The writes of the points ledger, each in one unit that locks the buyer's account first. Every one
// is safe to repeat.

async function unit<T>(
  deps: LoyaltyDependencies,
  market: MarketContext,
  work: (now: Temporal.Instant) => Promise<T>,
): Promise<T> {
  const result: Result<T, never> = await deps.unitOfWork.run<T, never>(market, async () =>
    ok(await work(deps.clock.now())),
  );
  if (!result.ok) throw new Error('unreachable: the unit has no failure');
  return result.value;
}

/** What a paid order gives, already worked out. */
export interface OrderGift extends GivenAt {
  readonly orderId: Id<'Order'>;
  readonly accountId: Id<'Account'>;
  readonly currency: string;
  readonly placedAt: Temporal.Instant;
  /** The Market's month of `placedAt`: its first day. */
  readonly month: string;
  /** What it can bring beside its points; null: nothing. */
  readonly activities: ActivityOffer | null;
  /** The extra points of its shops, of parts that have points of their own only. */
  readonly shops?: readonly ShopGift[];
  readonly parts: readonly {
    readonly sellerId: Id<'Seller'>;
    readonly sellerOrderId: Id<'SellerOrder'>;
    readonly goods: bigint;
    readonly points: bigint;
  }[];
}

export type GiveOutcome = 'given' | 'nothing' | 'decided-before';

/** The buyer of an order that gives nothing: it counts as a purchase all the same. */
export type Bought = Pick<OrderGift, 'accountId' | 'placedAt'>;

async function nothingFor(
  deps: LoyaltyDependencies,
  market: MarketContext,
  orderId: Id<'Order'>,
  reason: NothingReason,
  now: Temporal.Instant,
): Promise<GiveOutcome> {
  const first = await deps.points.decide(market, orderId, { outcome: 'NOTHING', reason }, now);
  return first ? 'nothing' : 'decided-before';
}

/**
 * Remembers that an order gives no points, so nothing makes up for it later. With `bought` the buyer's
 * unused points stay for their months from this order on; without, whoever bought has no points.
 */
export function decideNothing(
  deps: LoyaltyDependencies,
  market: MarketContext,
  orderId: Id<'Order'>,
  reason: NothingReason,
  bought: Bought | null,
): Promise<GiveOutcome> {
  return unit(deps, market, async (now) => {
    const account = bought && (await deps.points.lockAccount(market, bought.accountId, null));
    const outcome = await nothingFor(deps, market, orderId, reason, now);
    if (bought !== null && account !== null) {
      const kept = keepPoints(account, bought.placedAt);
      if (kept !== account) await deps.points.saveMovement(market, kept, [], now);
    }
    return outcome;
  });
}

/** Puts the points of an order in as pending: all of its parts, or none. */
export function giveForOrder(
  deps: LedgerDependencies,
  market: MarketContext,
  gift: OrderGift,
): Promise<GiveOutcome> {
  return unit(deps, market, async (now) => {
    const { orderId, accountId, currency, placedAt, programVersion, plan, rate, month } = gift;
    const parts = gift.parts
      .filter((part) => part.points > 0n)
      .map(({ sellerOrderId, sellerId, goods, points }): OrderPoints => ({
        sellerOrderId,
        orderId,
        accountId,
        currency,
        goods,
        given: points,
        reversed: 0n,
        programVersion,
        plan,
        rate,
        state: 'WAITING',
        // At once: a refund may have come in while the order was being read.
        checkAt: now,
        placedAt,
        shop: { sellerId, month },
        settledAt: null,
      }));
    if (parts.length === 0) throw new Error('loyalty: an order under one point gives nothing');
    // The account before the decision: only it tells whether the buyer was erased meanwhile.
    const account = await deps.points.lockAccount(market, accountId, { at: now });
    if (account === null) throw new Error('unreachable: the account was just made');
    if (account.closedAt !== null) {
      return nothingFor(deps, market, orderId, 'ACCOUNT_GONE', now);
    }
    if (!(await deps.points.decide(market, orderId, { outcome: 'EARNED' }, now))) {
      return 'decided-before';
    }
    const earned = giveOrderPoints(keepPoints(account, placedAt), parts);
    await deps.points.addParts(market, parts);
    const given =
      gift.activities === null
        ? earned
        : await giveActivities(
            deps,
            market,
            gift.activities,
            { orderId, accountId, programVersion, month, parts },
            earned,
            now,
          );
    const all = await giveShops(deps, market, gift.shops ?? [], given, now);
    await deps.points.saveMovement(market, all.account, all.entries, now);
    return 'given';
  });
}

export type SettleOutcome = 'unknown-part' | 'account-closed' | 'waiting' | 'final' | 'ended';

/**
 * Brings one part's points in line with its refunds, its dispute and its refund window, and with it the
 * points of what rests on the part. `shopRefundedGoods`: of the goods the shop's extra points are for.
 */
export function settlePart(
  deps: LedgerDependencies,
  market: MarketContext,
  sellerOrderId: Id<'SellerOrder'>,
  facts: PartFacts,
  shopRefundedGoods = facts.refundedGoods,
): Promise<SettleOutcome> {
  return unit(deps, market, async (now) => {
    // Read once without the lock, to know whose account to lock; then again under it.
    const seen = await deps.points.findPart(market, sellerOrderId);
    if (seen === null) return 'unknown-part';
    const account = await deps.points.lockAccount(market, seen.accountId, null);
    const part = await deps.points.findPart(market, sellerOrderId);
    if (account === null || part === null) throw new Error('loyalty: a part without an account');
    if (account.closedAt !== null) return 'account-closed';
    const settled = settleOrderPoints(account, part, facts, now);
    if (settled.part !== part) await deps.points.savePart(market, settled.part);
    const active =
      settled.entries.length === 0
        ? settled
        : await settleActivities(deps, market, settled.part, settled, now);
    const { disputeLost } = facts;
    const shopFacts = { disputeLost, refundedGoods: shopRefundedGoods };
    const moved = await settleShop(deps, market, settled.part, shopFacts, active, now);
    if (moved.entries.length > 0) {
      await deps.points.saveMovement(market, moved.account, moved.entries, now);
    }
    return settled.part.state === 'WAITING'
      ? 'waiting'
      : settled.part.state === 'FINAL'
        ? 'final'
        : 'ended';
  });
}

export interface ForgetBuyerDependencies extends LoyaltyDependencies {
  readonly redemptions: Pick<RedemptionRepository, 'endHeld'>;
  readonly activities: Pick<ActivityRepository, 'endWaiting' | 'returnBudget'>;
  readonly corrections: Pick<CorrectionsRepository, 'forgetNotes'>;
  readonly shopPoints: Pick<ShopPointsRepository, 'endWaiting'>;
}

/**
 * The buyer was erased: what is left of the points ends and the account closes, also when there was
 * none, so that an order event that comes late writes nothing. A reward that is being made ends too, and
 * the admins' notes on corrections go. The rows stay, with ids only.
 */
export function forgetBuyer(
  deps: ForgetBuyerDependencies,
  market: MarketContext,
  accountId: Id<'Account'>,
): Promise<{ readonly closed: boolean }> {
  return unit(deps, market, async (now) => {
    const account = await deps.points.lockAccount(market, accountId, { at: now });
    if (account === null) throw new Error('unreachable: the account was just made');
    if (account.closedAt !== null) return { closed: false };
    const { account: closed, entries } = closeAccount(account, now);
    await deps.corrections.forgetNotes(market, accountId);
    await deps.points.endWaitingParts(market, accountId, now);
    await deps.shopPoints.endWaiting(market, accountId, now);
    const ended = await deps.activities.endWaiting(market, accountId, now);
    await deps.redemptions.endHeld(market, accountId, now);
    await deps.points.saveMovement(market, closed, entries, now);
    // The months last and in order: all buyers share their rows.
    for (const month of [...new Set(ended.map((award) => award.month))].sort()) {
      const back = ended.filter((award) => award.month === month);
      const points = back.reduce((sum, award) => sum + award.points, 0);
      await deps.activities.returnBudget(market, month, points);
    }
    return { closed: true };
  });
}
