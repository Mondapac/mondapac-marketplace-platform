import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { PayoutPartReleased, PayoutSplitStopped } from '../domain/audit';
import {
  BALANCE_TOO_LOW,
  FREEING_STATES,
  isSettled,
  leavesSlotOpen,
  moveTo,
  openPayout,
  openSplit,
  type Payout,
  type PayoutItem,
} from '../domain/payout';
import type { PayoutTerms } from '../domain/payout-terms';
import type { PayoutDependencies } from './payout-dependencies';
import type { SellerPlan } from './payout-planning';

// Payouts above the limit of one transfer (accounting 0.4; design 4.13). The seller's money goes in
// parts: payouts of one split, one after the other. This file makes them, and moves the split on
// when one of its parts has moved. Everything here runs in the caller's unit, under the seller's
// cursor lock.

/** A unit found the world changed since the read: nothing was written, the next run decides. */
export type Stale = { readonly code: 'stale' };
const stale = (): Result<never, Stale> => err({ code: 'stale' });

/** The Market's limit per transfer in this currency; null when it cannot be read: decide nothing. */
export function transferLimit(
  deps: Pick<PayoutDependencies, 'payoutPolicy'>,
  market: MarketContext,
  currency: string,
): bigint | null {
  const limits = deps.payoutPolicy.limits(market);
  return limits === null || limits.currency !== currency ? null : limits.maxTransferMinor;
}

const later = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;

export interface PayoutToMake {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly plan: SellerPlan;
  readonly terms: Pick<PayoutTerms, 'approvalMode' | 'firstPayoutManual' | 'minimumMinor'>;
  readonly slotAt: Temporal.Instant;
  readonly now: Temporal.Instant;
  /** Null only when nothing is transferred (settled by netting). */
  readonly limit: bigint | null;
  /** Whether the platform's balance covers a transfer the terms let go at once. */
  readonly covers: (transfer: bigint) => boolean;
  /** An admin decides, whatever the terms say. */
  readonly byAdmin?: boolean;
}

/**
 * Writes the payout of a plan, or its parts when it is above the limit, and answers the one that
 * goes first. Null, and nothing is written, when it would go at once and the platform's balance does
 * not cover it: the plan waits, and is worked out again in the next run.
 */
export async function makePayout(
  deps: PayoutDependencies,
  market: MarketContext,
  make: PayoutToMake,
): Promise<Payout | null> {
  const { sellerId, currency, plan, terms, slotAt, now, limit } = make;
  const wanted = {
    sellerId,
    currency,
    items: plan.items,
    netted: plan.plan.netted,
    approvalMode: terms.approvalMode,
    firstPayout: terms.firstPayoutManual && !plan.hasPaid,
    afterStoppedSplit:
      make.byAdmin === true || (await deps.payouts.hasStoppedSplit(market, sellerId)),
    minimum: terms.minimumMinor,
    slotAt,
    now,
  };
  if (limit === null || plan.plan.transfer <= limit) {
    const payout = openPayout({ ...wanted, id: deps.ids.next<'Payout'>() });
    if (payout.state === 'instructing' && !make.covers(payout.transfer)) return null;
    await deps.payouts.insert(market, payout, plan.items);
    if (isSettled(payout.state)) await deps.documents.oweInvoice(market, payout, now);
    return payout;
  }
  const parts = openSplit({
    ...wanted,
    splitId: deps.ids.next<'PayoutSplit'>(),
    limit,
    nextId: () => deps.ids.next<'Payout'>(),
  });
  for (const part of parts) await deps.payouts.insert(market, part.payout, part.items);
  return parts[0]!.payout;
}

/**
 * Moves a split on after `payout`, one of its parts, was written in a new state; for any other
 * payout it does nothing. Call it in the same unit as that write.
 *
 * - The last part is on its way: the slot is answered, so the schedule moves past it.
 * - A part is paid: the next one is approved already, so it starts at the next run.
 * - A part ended without paying: the later parts are voided and an admin decides about the rest.
 *   When it was sent and refused the slot is answered as well, so an admin is asked again at the
 *   next slot and not every hour; when it was voided before, the slot stays open.
 */
export async function followSplit(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  now: Temporal.Instant,
): Promise<Result<void, Stale>> {
  const split = payout.split;
  if (split === null) return ok(undefined);
  const { market } = context;

  if (payout.state === 'instructing' && split.partNo === split.partCount) {
    return answerSlot(deps, market, payout, now, true);
  }
  if (payout.state === 'paid' && split.partNo < split.partCount) {
    const next = (await deps.payouts.findSplit(market, split.id)).find(
      ({ payout: part }) => part.split?.partNo === split.partNo + 1,
    )?.payout;
    if (next === undefined || next.state !== 'queued') return stale();
    const released = moveTo(next, 'approved', now);
    if (!(await deps.payouts.change(market, next, released))) return stale();
    await deps.audit.record(
      context,
      PayoutPartReleased.entry(next.id, {
        after: {
          sellerId: next.sellerId,
          splitId: split.id,
          partNo: split.partNo + 1,
          afterPayoutId: payout.id,
        },
      }),
    );
    return ok(undefined);
  }
  if (!FREEING_STATES.includes(payout.state)) return ok(undefined);

  const queued = (await deps.payouts.findSplit(market, split.id))
    .map(({ payout: part }) => part)
    .filter((part) => part.state === 'queued');
  for (const part of queued) {
    const stopped = moveTo(part, 'voided', now, { outcomeCode: 'voided.split-stopped' });
    if (!(await deps.payouts.change(market, part, stopped))) return stale();
  }
  await deps.audit.record(
    context,
    PayoutSplitStopped.entry(payout.id, {
      after: {
        sellerId: payout.sellerId,
        splitId: split.id,
        partNo: split.partNo,
        state: payout.state as 'voided' | 'not-sent' | 'failed',
        partsVoided: queued.length,
      },
    }),
  );
  return answerSlot(deps, market, payout, now, payout.state !== 'voided');
}

/**
 * The seller is looked at again in the next run. An `answered` split has answered every slot that had
 * come when it was planned.
 */
async function answerSlot(
  deps: PayoutDependencies,
  market: MarketContext,
  payout: Payout,
  now: Temporal.Instant,
  answered: boolean,
): Promise<Result<void, Stale>> {
  const cursor = await deps.cursors.find(market, payout.sellerId);
  if (cursor === null) return stale();
  await deps.cursors.save(
    market,
    payout.sellerId,
    {
      lastSlotAt: answered ? later(cursor.lastSlotAt, payout.createdAt) : cursor.lastSlotAt,
      nextSlotAt: now,
      zone: cursor.zone,
      blockReason: cursor.blockReason === 'awaiting-approval' ? null : cursor.blockReason,
      evaluatedAt: now,
    },
    now,
  );
  return ok(undefined);
}

/**
 * After a payout ended unpaid: when its slot still waits for a payout, the seller keeps its place
 * in the queue and is worked out again in the next run. Call it in the same unit as the write. A
 * refusal for lack of balance is noted, so that the next runs pause.
 */
export async function reopenSlot(
  deps: PayoutDependencies,
  market: MarketContext,
  payout: Payout,
  now: Temporal.Instant,
): Promise<void> {
  if (payout.outcomeCode === BALANCE_TOO_LOW) {
    await deps.funding.noteRefusal(market, payout.currency, now);
  }
  if (!leavesSlotOpen(payout)) return;
  const cursor = await deps.cursors.find(market, payout.sellerId);
  if (cursor === null) return;
  await deps.cursors.save(
    market,
    payout.sellerId,
    {
      lastSlotAt: cursor.lastSlotAt,
      nextSlotAt: payout.slotAt,
      zone: cursor.zone,
      blockReason: cursor.blockReason === 'awaiting-approval' ? null : cursor.blockReason,
      evaluatedAt: now,
    },
    now,
  );
}

/** What is still to go of a payout and the parts after it: their seller orders and amounts. */
export async function stillToGo(
  deps: PayoutDependencies,
  market: MarketContext,
  payout: Payout,
  items: readonly PayoutItem[],
): Promise<{
  readonly payouts: readonly Payout[];
  readonly items: readonly PayoutItem[];
}> {
  const split = payout.split;
  if (split === null) return { payouts: [payout], items };
  const parts = (await deps.payouts.findSplit(market, split.id)).filter(
    (part) => part.payout.split!.partNo >= split.partNo,
  );
  return {
    payouts: parts.map((part) => part.payout),
    items: parts.flatMap((part) => part.items),
  };
}
