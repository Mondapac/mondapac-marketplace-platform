import type { Id, Money } from '@mondapac/shared-kernel';
import type { ChargedDelivery } from './courier-invoice-cost';

// What the platform paid fleets beyond the buyer's delivery quote for one seller order, for the
// admin Delivery costs list (Fulfilment phase 5). Pure rules only. The buyer's quote, margin and
// charge are ordering's (frozen on the seller order); this is shipping's side of the same delivery.

/** The fallback booking and the fleet fees of one seller order. */
export interface DeliveryCostView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The fleet that holds the booking after a fallback; null when the charged fleet kept it. */
  readonly fallbackFleet: string | null;
  /** The fallback fleet's price; null with no fallback, or when it could not be read. */
  readonly bookedPrice: Money | null;
  /** What the platform absorbed in the fallback (never below zero); null as `bookedPrice` is. */
  readonly absorbed: Money | null;
  /** The Market's cap at the time of the fallback, in minor units; null with no fallback. */
  readonly capMinor: number | null;
  /** The fallback passed the cap (or its price could not be read): an admin looks. */
  readonly overCap: boolean;
  /** The fees fleets charged the platform (cancel, waiting, return, other); null when none. */
  readonly feesPaid: Money | null;
  /** The trip as the courier itself says it charged it; null while it charged none. */
  readonly chargedPrice: Money | null;
  /** Its credits (below zero) and the trip of a replaced courier; null while it charged nothing. */
  readonly chargedOther: Money | null;
}

export function deliveryCostView(
  sellerOrderId: Id<'SellerOrder'>,
  fallback: {
    readonly bookedFleet: string;
    readonly bookedPrice: Money | null;
    readonly difference: Money | null;
    readonly capMinor: number;
    readonly overCap: boolean;
  } | null,
  feesPaid: Money | null,
  charged: ChargedDelivery | null = null,
): DeliveryCostView {
  return {
    sellerOrderId,
    fallbackFleet: fallback === null ? null : fallback.bookedFleet,
    bookedPrice: fallback === null ? null : fallback.bookedPrice,
    absorbed: fallback === null ? null : fallback.difference,
    capMinor: fallback === null ? null : fallback.capMinor,
    overCap: fallback !== null && fallback.overCap,
    feesPaid,
    chargedPrice: charged?.price ?? null,
    chargedOther: charged?.other ?? null,
  };
}
