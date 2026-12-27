import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { leavesSlotOpen, splitLeavesSlotOpen } from '../domain/payout';
import { latestDatedSlot, nextDatedSlot } from '../domain/payout-schedule';
import type { DatedPayoutTerms } from '../domain/payout-settings';
import type { PayoutDependencies } from './payout-dependencies';
import type { PayoutCursor } from './ports/payout-cursor.repository';

// Which slot of a seller waits for a payout. The run and the seller's own page both ask here, so the
// page shows the terms the run will use. Only the run also asks payments about lost transfers.

/**
 * The slot the seller's newest payout was for, when that payout ended unpaid and left it open
 * ({@link leavesSlotOpen}, {@link splitLeavesSlotOpen}) and no later slot was answered since. In the
 * caller's unit.
 */
export async function reopenedSlot(
  deps: Pick<PayoutDependencies, 'payouts'>,
  market: MarketContext,
  cursor: PayoutCursor,
): Promise<Temporal.Instant | null> {
  const newest = await deps.payouts.findNewest(market, cursor.sellerId);
  if (
    newest === null ||
    Temporal.Instant.compare(newest.slotAt, cursor.lastSlotAt) > 0 ||
    Temporal.Instant.compare(cursor.lastSlotAt, newest.createdAt) > 0
  ) {
    return null;
  }
  const open =
    newest.split === null
      ? leavesSlotOpen(newest)
      : splitLeavesSlotOpen(
          (await deps.payouts.findSplit(market, newest.split.id)).map(({ payout }) => payout),
        );
  return open ? newest.slotAt : null;
}

export interface WaitingSlot {
  /** The slot answered now: the newest one that has come. Its terms count. */
  readonly slot: Temporal.Instant;
  /** Whether a slot has come since the last answered one; if not, `slot` was answered and opened again. */
  readonly isNew: boolean;
  /**
   * The seller's place in the queue for money: the first slot that has not been paid. The payout carries
   * it, so whatever ends it (a refusal, an old approval), nobody overtakes the seller.
   */
  readonly place: Temporal.Instant;
}

/** The slot a payout is due for at `now`, or null when none has come. Throws on an unusable schedule. */
export function waitingSlot(
  dated: DatedPayoutTerms,
  zone: string,
  { lastSlotAt }: Pick<PayoutCursor, 'lastSlotAt'>,
  reopened: Temporal.Instant | null,
  now: Temporal.Instant,
): WaitingSlot | null {
  const latest = latestDatedSlot(dated, zone, lastSlotAt, now);
  if (latest === null) {
    return reopened === null ? null : { slot: lastSlotAt, isNew: false, place: reopened };
  }
  return { slot: latest, isNew: true, place: reopened ?? nextDatedSlot(dated, zone, lastSlotAt) };
}
