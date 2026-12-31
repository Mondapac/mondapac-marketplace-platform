import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { signedBalance } from '../domain/owed-to-sellers';
import { planPayout, type PlannerItem, type PlannerResult } from '../domain/payout-planner';
import type { BlockReason, PayoutItem } from '../domain/payout';
import type { PayoutDependencies } from './payout-dependencies';
import type { SellerOrderNet } from './ports/ledger.repository';
import type { SellerPayoutPosition } from './ports/payout.repository';

// Working out what one seller would be paid (package 6d; G2 4.5, 4.7 step 2). The items are the
// seller's delivered seller orders that are worth something now and are in no payout that has not
// ended without paying; the receivable is what the seller owes the platform. Both come from this
// module's own tables: the ledger (what each seller order is worth), the payouts (what was taken),
// the journal (transfers that arrived late) and the eligibility anchors (when each becomes eligible).

export const HOLDS_READ_LIMIT = 1000;

/** The part of a seller's position the planner needs, read through the caller's open unit. */
export interface SellerPlan {
  readonly plan: PlannerResult;
  /** The seller orders counted in `plan.eligible`, with what each is worth; the oldest first. */
  readonly items: readonly PayoutItem[];
  /** Whether the seller has ever been paid (a PAID payout). */
  readonly hasPaid: boolean;
  /** What the seller owes the platform now, minor units. */
  readonly receivable: bigint;
  /** What the platform owes the seller now and no hold stops, minor units. */
  readonly credit: bigint;
}

/**
 * Who owes whom beside the seller orders still to be paid, as one signed figure over all payouts. The
 * seller owes for seller orders paid for more than they are worth now and for late transfers; the
 * platform owes for paid ones that are worth more now. What payouts kept back so far comes off; what
 * they gave back (a payout's `netted` below zero) comes on.
 */
export interface Settlement {
  /**
   * What the seller owes; below zero, what the platform owes the seller. What paid seller orders with
   * a hold are worth more now is not in it: it waits for the release and pays no debt meanwhile
   * (`signedBalance`).
   */
  readonly balance: bigint;
  readonly receivable: bigint;
  /** What the next payout gives back. At most one of the two is above zero. */
  readonly credit: bigint;
  /** What paid seller orders with a hold are worth more now: a debt may wait beside it. */
  readonly heldGains: bigint;
}

export function settlementOf(
  nets: readonly SellerOrderNet[],
  position: Pick<
    SellerPayoutPosition,
    'takenAmounts' | 'nettedTotal' | 'givenBack' | 'lateTransfers'
  >,
  currency: string,
  heldOrders: ReadonlySet<string>,
): Settlement {
  let owes = (position.lateTransfers.get(currency) ?? 0n) - position.nettedTotal;
  let gains = 0n;
  let heldGains = 0n;
  const known = new Set(nets.map(({ sellerOrderId }) => sellerOrderId));
  // A paid seller order the ledger does not know is worth nothing: money is given back only for what
  // the ledger shows. (A Market keeps one currency; the netted total is not split by it either.)
  for (const [sellerOrderId, amount] of position.takenAmounts) {
    if (!known.has(sellerOrderId)) owes += amount;
  }
  for (const { sellerOrderId, net } of nets) {
    const taken = position.takenAmounts.get(sellerOrderId);
    const over = (taken ?? 0n) - net;
    if (over > 0n) owes += over;
    else if (taken !== undefined) {
      gains -= over;
      if (heldOrders.has(sellerOrderId)) heldGains -= over;
    }
  }
  const balance = signedBalance({ owes, gains, heldGains, givenBack: position.givenBack });
  return {
    balance,
    receivable: balance > 0n ? balance : 0n,
    credit: balance < 0n ? -balance : 0n,
    heldGains,
  };
}

/** The seller orders with an active hold of their own. */
export const heldOrdersOf = (
  holds: readonly { readonly sellerOrderId: string | null }[],
): ReadonlySet<string> =>
  new Set(holds.flatMap(({ sellerOrderId }) => (sellerOrderId === null ? [] : [sellerOrderId])));

/**
 * Plans the seller's payout as of `at`. Reads only; call it inside a unit (a read-only one for a
 * look, the seller's own unit after it holds the cursor lock for a decision).
 */
export async function planSeller(
  deps: PayoutDependencies,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  currency: string,
  minimumMinor: bigint,
  at: Temporal.Instant,
): Promise<SellerPlan> {
  const nets = await deps.ledger.netBySellerOrder(market, sellerId, currency);
  const position = await deps.payouts.position(market, sellerId);

  const candidates = nets.filter(
    ({ sellerOrderId, net }) => net > 0n && !position.itemAmounts.has(sellerOrderId),
  );
  const anchors = await deps.anchors.findMany(
    market,
    candidates.map((candidate) => candidate.sellerOrderId),
  );
  const eligibleAt = new Map(anchors.map((anchor) => [anchor.sellerOrderId, anchor.eligibleAt]));
  const items: PlannerItem[] = candidates.map(({ sellerOrderId, net }) => ({
    id: sellerOrderId,
    sellerOrderId,
    amount: net,
    eligibleAt: eligibleAt.get(sellerOrderId) ?? null,
  }));
  const holds = await deps.holds.listForSeller(market, sellerId, {
    activeOnly: true,
    limit: HOLDS_READ_LIMIT,
  });
  const { receivable, credit } = settlementOf(nets, position, currency, heldOrdersOf(holds));
  const plan = planPayout({
    items,
    holds: holds.map((hold) => ({ sellerOrderId: hold.sellerOrderId })),
    receivable,
    credit,
    minimumMinor,
    now: at,
  });
  const counted = new Set(plan.eligibleItemIds);
  return {
    plan,
    items: candidates
      .filter(({ sellerOrderId }) => counted.has(sellerOrderId))
      .sort(
        (a, b) =>
          eligibleAt.get(a.sellerOrderId)!.epochMilliseconds -
            eligibleAt.get(b.sellerOrderId)!.epochMilliseconds ||
          (a.sellerOrderId < b.sellerOrderId ? -1 : 1),
      )
      .map(({ sellerOrderId, net }) => ({ sellerOrderId, amount: net })),
    hasPaid: position.hasPaid,
    receivable,
    credit,
  };
}

export type GateAnswer =
  | { readonly kind: 'open' }
  | { readonly kind: 'blocked'; readonly reason: BlockReason }
  /** Real payouts are not open on this server: nothing is wrong with the seller. */
  | { readonly kind: 'not-open' }
  | { readonly kind: 'unavailable' };

/**
 * The checks that must pass before money goes to the seller (design 4.6): the seller may sell
 * (approved, not suspended), Stripe can pay the seller's account, the seller owner is protected by a
 * second factor, and the register confirms the business number. Every answer comes from another
 * module, so none of this runs inside a unit; an answer that is not a clear one is `unavailable` and
 * nothing is decided on it.
 */
export async function gateSeller(
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<GateAnswer> {
  const eligible = await deps.access.eligible(context, [sellerId]);
  if (eligible === 'unavailable') return { kind: 'unavailable' };
  if (eligible.get(sellerId) !== true) return { kind: 'blocked', reason: 'payouts-paused' };

  const ready = await deps.payments.readiness(context, [sellerId]);
  if (ready === 'unavailable') return { kind: 'unavailable' };
  if (ready.get(sellerId) !== true) return { kind: 'blocked', reason: 'account-not-ready' };

  const prerequisites = await deps.prerequisites.check(context, sellerId);
  switch (prerequisites) {
    case 'ok':
      return { kind: 'open' };
    case 'second-factor-required':
    case 'business-id-recheck':
      return { kind: 'blocked', reason: prerequisites };
    case 'not-open':
      return { kind: 'not-open' };
    default:
      // `unavailable`, and any answer this code does not know: only a clear `ok` opens the gate.
      return { kind: 'unavailable' };
  }
}

/** The start of "today" in the Market's zone, for the day's total against the alert level. */
export function startOfMarketDay(zone: string, now: Temporal.Instant): Temporal.Instant {
  return now.toZonedDateTimeISO(zone).startOfDay().toInstant();
}
