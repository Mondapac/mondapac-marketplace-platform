import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  blockReasonOfRefusal,
  leavesSlotOpen,
  type BlockReason,
  type Payout,
} from '../domain/payout';
import { listedState, type ListedState } from '../domain/admin-payout-list';
import { sellerVisibleHoldReason, type SellerVisibleHoldReason } from '../domain/payout-hold';
import { isKnownZone, nextDatedSlot, UnusablePayoutTermsError } from '../domain/payout-schedule';
import type { DatedPayoutTerms } from '../domain/payout-settings';
import type { PayoutTerms } from '../domain/payout-terms';
import type { PayoutCursor } from './ports/payout-cursor.repository';
import type { MoneyView } from './payout-admin-flow';
import type { PayoutDependencies } from './payout-dependencies';
import { planSeller } from './payout-planning';
import { reopenedSlot, waitingSlot } from './payout-slot';
import { stillToGo } from './split-flow';
import { sellerIdOf } from './rate-flow';

// What a seller sees of its payouts (package 6d; design 5.4): the estimated next payout with a
// reason when it is not on its way, its history, and the money on hold. Own resources only: the
// seller is the acting seller's. No admin note, actor or internal code reaches a body.

export type SellerPayoutFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'commission-payouts.terms-unavailable' }
  | { readonly code: 'commission-payouts.unavailable' };

const sellerOf = (context: CallContext): Id<'Seller'> | null => {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'seller'
    ? sellerIdOf(actor.sellerId)
    : null;
};

const moneyOf = (amountMinor: bigint, currency: string): MoneyView => ({ amountMinor, currency });

// ---------------------------------------------------------------------------------------------
// The next payout

export interface NextPayoutView {
  /** When the next payout is looked at, in the seller's zone; null while the zone is missing or payouts are not open. */
  readonly slotAt: Temporal.Instant | null;
  readonly zone: string | null;
  /** What would be transferred; null when nothing would. */
  readonly estimatedAmount: MoneyView | null;
  /** Why the payout is not on its way; null when nothing blocks it. */
  readonly blockReason: BlockReason | null;
}

/** The reasons a past evaluation may have left that are still true until the next one. */
const LASTING_REASONS: readonly BlockReason[] = [
  'account-not-ready',
  'cooling-off',
  'payouts-paused',
  'account-under-review',
  'second-factor-required',
  'business-id-recheck',
];

/** When the next payout is looked at, and its terms; null: no usable schedule or terms. */
function slotsOf(
  dated: DatedPayoutTerms,
  zone: string,
  cursor: PayoutCursor | null,
  reopened: Temporal.Instant | null,
  now: Temporal.Instant,
): { readonly slotAt: Temporal.Instant; readonly terms: PayoutTerms } | null {
  try {
    const waiting = cursor === null ? null : waitingSlot(dated, zone, cursor, reopened, now);
    if (waiting === null) {
      const slotAt = nextDatedSlot(dated, zone, now);
      const terms = dated.at(slotAt);
      return terms === null ? null : { slotAt, terms };
    }
    const terms = dated.atWaited(waiting.place, waiting.slot);
    if (terms === null) return null;
    // A slot that has come and waits (for money, say, or again after a refusal) is looked at from now on.
    const at = cursor?.nextSlotAt ?? now;
    return { slotAt: Temporal.Instant.compare(at, now) > 0 ? at : now, terms };
  } catch (error) {
    if (error instanceof UnusablePayoutTermsError) return null;
    throw error;
  }
}

/** The signed-in seller's estimated next payout. An estimate, not a promise. */
export async function viewNextPayout(
  deps: PayoutDependencies,
  context: CallContext,
): Promise<Result<NextPayoutView, SellerPayoutFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const market = context.market;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  const now = deps.clock.now();

  const zones = await deps.access.zones(context, [sellerId]);
  if (zones === 'unavailable') return err({ code: 'commission-payouts.unavailable' });
  const found = zones.get(sellerId);
  const zone =
    found === undefined || found.provisional || !isKnownZone(found.zone) ? null : found.zone;

  return deps.unitOfWork.run<NextPayoutView, SellerPayoutFailure>(
    market,
    async () => {
      const dated = await deps.terms.read(market, sellerId);
      if (dated === null) return err({ code: 'commission-payouts.terms-unavailable' } as const);
      const [live, cursor] = [
        await deps.payouts.findLive(market, sellerId),
        await deps.cursors.find(market, sellerId),
      ];
      if (zone === null) {
        return ok({ slotAt: null, zone: null, estimatedAmount: null, blockReason: 'zone-missing' });
      }
      const reopened = cursor === null ? null : await reopenedSlot(deps, market, cursor);
      const slots = slotsOf(dated, zone, cursor, reopened, now);
      if (slots === null) return err({ code: 'commission-payouts.terms-unavailable' } as const);
      const { slotAt, terms } = slots;
      if (live !== null) {
        // A payout in several transfers: what is still to come of it, and never how it is cut.
        const { payouts } = await stillToGo(deps, market, live, []);
        const coming = payouts.reduce((sum, part) => sum + part.transfer, 0n);
        const waits = live.state === 'awaiting-approval' || live.state === 'approved';
        const closed = waits && deps.prerequisites.notOpen();
        return ok({
          slotAt: closed ? null : slotAt,
          zone,
          estimatedAmount: coming > 0n ? moneyOf(coming, live.currency) : null,
          blockReason: closed
            ? 'payouts-not-open'
            : live.state === 'awaiting-approval'
              ? 'awaiting-approval'
              : null,
        });
      }
      const plan = await planSeller(
        deps,
        market,
        sellerId,
        settings.currency,
        terms.minimumMinor,
        Temporal.Instant.compare(slotAt, now) > 0 ? slotAt : now,
      );
      const stored = cursor?.blockReason ?? null;
      const lasting = stored !== null && LASTING_REASONS.includes(stored) ? stored : null;
      const notOpen = deps.prerequisites.notOpen();
      const blockReason: BlockReason | null = plan.plan.sellerHeld
        ? 'payouts-paused'
        : notOpen
          ? // What the seller can put right comes first; it is needed once payouts open.
            (lasting ?? 'payouts-not-open')
          : plan.plan.transfer > 0n && plan.plan.belowMinimum
            ? 'below-minimum'
            : lasting;
      return ok({
        // No day is promised while nobody can be paid.
        slotAt: notOpen ? null : slotAt,
        zone,
        estimatedAmount:
          plan.plan.transfer > 0n ? moneyOf(plan.plan.transfer, settings.currency) : null,
        blockReason,
      });
    },
    { readOnly: true },
  );
}

// ---------------------------------------------------------------------------------------------
// History

export type SellerPayoutState =
  'scheduled' | 'awaiting-approval' | 'on-its-way' | 'paid' | 'not-sent' | 'failed' | 'settled';

export interface OwnPayoutView {
  readonly payoutId: Id<'Payout'>;
  readonly status: SellerPayoutState;
  readonly gross: MoneyView;
  readonly netted: MoneyView;
  readonly transfer: MoneyView;
  readonly slotAt: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  /** For a payout that did not arrive: what the seller can act on, else a pause. */
  readonly reason: BlockReason | null;
}

export const SELLER_STATUS: Readonly<Record<ListedState, SellerPayoutState | null>> = {
  pending: 'scheduled',
  'awaiting-approval': 'awaiting-approval',
  // A later part of a payout in several transfers waits for our check with the first one.
  queued: 'awaiting-approval',
  'queued-approved': 'scheduled',
  approved: 'scheduled',
  instructing: 'on-its-way',
  instructed: 'on-its-way',
  paid: 'paid',
  failed: 'failed',
  'not-sent': 'not-sent',
  // A voided payout never happened: the seller does not see it.
  voided: null,
  'settled-by-netting': 'settled',
};

export const ownView = (payout: Payout): OwnPayoutView => ({
  payoutId: payout.id,
  status: SELLER_STATUS[listedState(payout)] ?? 'scheduled',
  gross: moneyOf(payout.gross, payout.currency),
  netted: moneyOf(payout.netted, payout.currency),
  transfer: moneyOf(payout.transfer, payout.currency),
  slotAt: payout.slotAt,
  createdAt: payout.createdAt,
  updatedAt: payout.stateChangedAt,
  // No reason where the slot is paid again by itself: the platform's balance is not for the seller
  // to know, and a reason missing for that one only would tell.
  reason:
    payout.state === 'not-sent' && payout.outcomeCode !== null && !leavesSlotOpen(payout)
      ? blockReasonOfRefusal(payout.outcomeCode)
      : null,
});

/** One payout for the page its orders are on. */
export interface OwnPayoutDetailView extends OwnPayoutView {
  /** The seller orders in it. */
  readonly orderCount: number;
  /** Mondapac's tax invoice for its commission can be opened. */
  readonly hasTaxInvoice: boolean;
}

// ---------------------------------------------------------------------------------------------
// Money on hold

export type HeldReason = SellerVisibleHoldReason | 'holding-period' | 'awaiting-delivery';

export interface OwnHeldView {
  /** The seller order whose money waits; null for a hold on the whole seller. */
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly amount: MoneyView | null;
  readonly reason: HeldReason;
  /** When the money becomes available for a payout, if that is known. */
  readonly availableFrom: Temporal.Instant | null;
}

const HELD_LIMIT = 200;

/**
 * The signed-in seller's money that is not yet payable, per seller order: held (a refund pending,
 * or generically on hold), waiting for the holding period, or waiting for the delivery. No admin
 * note, hold id, actor or exact internal reason.
 */
export async function listOwnPayoutHolds(
  deps: PayoutDependencies,
  context: CallContext,
): Promise<Result<readonly OwnHeldView[], SellerPayoutFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  const now = deps.clock.now();
  const market = context.market;
  return deps.unitOfWork.run<readonly OwnHeldView[], SellerPayoutFailure>(
    market,
    async () => {
      const nets = await deps.ledger.netBySellerOrder(market, sellerId, settings.currency);
      const position = await deps.payouts.position(market, sellerId);
      const holds = await deps.holds.listForSeller(market, sellerId, {
        activeOnly: true,
        limit: 1000,
      });
      const open = nets.filter(
        ({ sellerOrderId, net }) => net > 0n && !position.itemAmounts.has(sellerOrderId),
      );
      const anchors = await deps.anchors.findMany(
        market,
        open.map((row) => row.sellerOrderId),
      );
      const eligibleAt = new Map(
        anchors.map((anchor) => [anchor.sellerOrderId, anchor.eligibleAt]),
      );
      const wholeSeller = holds.find((hold) => hold.sellerOrderId === null);
      const out: OwnHeldView[] = [];
      for (const { sellerOrderId, net } of open) {
        const own = holds.find((hold) => hold.sellerOrderId === sellerOrderId) ?? wholeSeller;
        const eligible = eligibleAt.get(sellerOrderId);
        const amount = moneyOf(net, settings.currency);
        if (own !== undefined) {
          out.push({
            sellerOrderId,
            amount,
            reason: sellerVisibleHoldReason(own.reason),
            availableFrom: null,
          });
        } else if (eligible === undefined) {
          out.push({ sellerOrderId, amount, reason: 'awaiting-delivery', availableFrom: null });
        } else if (Temporal.Instant.compare(eligible, now) > 0) {
          out.push({ sellerOrderId, amount, reason: 'holding-period', availableFrom: eligible });
        }
      }
      // A hold on a seller order that has no open money (or on the whole seller with none) still
      // tells the seller something is held.
      if (wholeSeller !== undefined && out.length === 0) {
        out.push({
          sellerOrderId: null,
          amount: null,
          reason: sellerVisibleHoldReason(wholeSeller.reason),
          availableFrom: null,
        });
      }
      out.sort(
        (a, b) =>
          (a.availableFrom?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER) -
          (b.availableFrom?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER),
      );
      return ok(out.slice(0, HELD_LIMIT));
    },
    { readOnly: true },
  );
}
