import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import {
  awardsOf,
  standingOf,
  waysOn,
  type ActivityAward,
  type ActivityFacts,
  type ActivityTerms,
} from '../domain/activities';
import { giveActivityPoints, moveActivityPoints, type Movement } from '../domain/ledger';
import type { OrderPoints } from '../domain/order-points';
import type { LedgerDependencies, PurchasePointsDependencies } from './loyalty-dependencies';
import type { Purchase } from './ports/purchase-peers';

// The points of activities and missions (marketing PR 6.5). They come with an order that earns points,
// in the unit that gives those, and follow the parts they rest on: taken back with them, final with
// them.

/** What an order can bring beside its own points. */
export interface ActivityOffer {
  readonly terms: ActivityTerms;
  readonly facts: ActivityFacts;
}

/** Asks the other modules, outside any unit, only for what a way that is on needs. Null: none is. */
export async function activityOffer(
  { peers }: PurchasePointsDependencies,
  context: CallContext,
  terms: ActivityTerms | null,
  { orderId, accountId }: Pick<Purchase, 'orderId' | 'accountId'>,
): Promise<ActivityOffer | null> {
  const on = new Set(waysOn(terms).map(({ kind }) => kind));
  if (terms === null || on.size === 0) return null;
  const asksPast = on.has('FIRST_ORDER') || on.has('NEW_SHOP') || on.has('NEW_CATEGORY');
  const asksAccount = on.has('FIRST_ORDER') || on.has('ACCOUNT_COMPLETE');
  const { parts, before } = asksPast
    ? await peers.history(context, orderId)
    : { parts: [], before: [] };
  // Whoever comes back after an erasure does not get what is given once a second time (R22).
  const returned = asksAccount && (await peers.accountReturned(context, accountId));
  const complete =
    on.has('ACCOUNT_COMPLETE') && !returned && (await peers.accountComplete(context, accountId));
  const shops = new Set(before.map(({ sellerId }) => sellerId));
  const newCategories: ActivityFacts['newCategories'][number][] = [];
  if (on.has('NEW_CATEGORY')) {
    const offers = [...parts, ...before].flatMap(({ offerIds }) => offerIds);
    const categories = await peers.mainCategories(context, [...new Set(offers)]);
    const of = (offerId: Id<'Offer'>) => categories.get(offerId) ?? [];
    const seen = new Set(before.flatMap(({ offerIds }) => offerIds.flatMap(of)));
    for (const { sellerOrderId, offerIds } of parts) {
      for (const categoryId of new Set(offerIds.flatMap(of))) {
        if (!seen.has(categoryId)) newCategories.push({ categoryId, sellerOrderId });
      }
    }
  }
  return {
    terms,
    facts: {
      firstOrder: !returned && before.length === 0,
      accountComplete: complete,
      newShops: parts
        .filter(({ sellerId }) => !shops.has(sellerId))
        .map(({ sellerOrderId }) => sellerOrderId),
      newCategories,
    },
  };
}

/** Inside the unit, under the account's lock, after the parts of the order were written. */
export async function giveActivities(
  deps: LedgerDependencies,
  market: MarketContext,
  { terms, facts }: ActivityOffer,
  order: Pick<OrderPoints, 'orderId' | 'accountId' | 'programVersion'> & {
    readonly month: string;
    readonly parts: readonly OrderPoints[];
  },
  before: Movement,
  now: Temporal.Instant,
): Promise<Movement> {
  const { orderId, accountId, programVersion, month } = order;
  const bought = await deps.points.partsOf(market, accountId, { orderId, month });
  const live = await deps.activities.live(market, accountId, month, [
    'once',
    ...order.parts.flatMap(({ shop }) => (shop === null ? [] : [shop.sellerId])),
    ...facts.newCategories.map(({ categoryId }) => categoryId),
  ]);
  const awards: ActivityAward[] = [];
  for (const award of awardsOf(order, terms, facts, bought, live)) {
    const { points } = award;
    if (!(await deps.activities.takeBudget(market, month, points, terms.monthBudget))) continue;
    awards.push({
      ...award,
      id: deps.ids.next<'LoyaltyActivityAward'>(),
      accountId,
      month,
      programVersion,
      orderId,
      state: 'WAITING',
      createdAt: now,
      settledAt: null,
    });
  }
  if (awards.length === 0) return before;
  await deps.activities.add(market, awards);
  return giveActivityPoints(before, awards);
}

/** Inside the unit, after a part changed: brings what rests on it in line. */
export async function settleActivities(
  deps: LedgerDependencies,
  market: MarketContext,
  { accountId, orderId, shop }: OrderPoints,
  before: Movement,
  now: Temporal.Instant,
): Promise<Movement> {
  const month = shop?.month ?? null;
  const awards = await deps.activities.restingOn(market, accountId, orderId, month);
  if (awards.length === 0) return before;
  const bought = await deps.points.partsOf(market, accountId, { orderId, month });
  let movement = before;
  for (const award of awards) {
    const moved = moveActivityPoints(movement, award, standingOf(award, bought), now);
    if (moved.award === award) continue;
    movement = { account: moved.account, entries: moved.entries };
    await deps.activities.save(market, moved.award);
    if (moved.award.state === 'ENDED') {
      await deps.activities.returnBudget(market, award.month, award.points);
    }
  }
  return movement;
}
