import type { Availability } from './stock';

// The cross-account cap on unpaid holds of a low-stock sell unit (gap 5, option 5A; anti-hoarding
// design 2026-11-29, register row FE-20261129-reserve-cross-account-item-cap). Many accounts can
// each stay inside their own cap (CustomerCapPolicy) and still hold every unit of a scarce item
// without paying. While the sell unit is `low`, the units held by ACTIVE (not yet authorised)
// reservations of every holder may reach at most a share of the stock not yet paid for. A hold
// counts only in its first minutes (a hold waiting on 3D Secure), so an abandoned hold stops
// blocking others long before it expires. The refusal carries no number: the status and
// `onlyLeft` are already public, and the answer says only "held" (Hassan, design 5A).

export interface UnpaidHoldCapInput {
  /** The sell unit's public status before this reservation (the same one the per-customer cap reads). */
  readonly availability: Availability;
  /**
   * Units of the sell unit not yet paid for: on hand minus COMMITTED, never below 0. Live ACTIVE
   * holds are part of it, so the cap does not shrink as unpaid holds grow.
   */
  readonly unpaidBase: number;
  /** Units of ACTIVE lines of every holder placed within the counting window. */
  readonly countedUnpaid: number;
  /** The quantity this line asks for. */
  readonly requested: number;
  /** The Market's share, 1 to 100 percent (AU 50). */
  readonly sharePercent: number;
}

export const UnpaidHoldCapPolicy = {
  /**
   * The most units unpaid holds may reach: the share of the base, rounded up so the last unit of a
   * sell unit can still be held.
   */
  limitOf(unpaidBase: number, sharePercent: number): number {
    return Math.ceil((Math.max(0, unpaidBase) * sharePercent) / 100);
  },

  /**
   * True when the line may be held: always unless the sell unit is `low` and another unpaid hold
   * is in the counting window. A lone buyer is bounded by the per-customer cap only (a seller's
   * own purchase limit may exceed the share), so "try again in a few minutes" is never told to a
   * buyer whom nobody else is blocking.
   */
  allows(input: UnpaidHoldCapInput): boolean {
    // The use case asks for every line; the `low` gate lives here only, as the rule's invariant.
    if (input.availability.status !== 'low' || input.countedUnpaid === 0) return true;
    const limit = UnpaidHoldCapPolicy.limitOf(input.unpaidBase, input.sharePercent);
    return input.countedUnpaid + input.requested <= limit;
  },
} as const;
