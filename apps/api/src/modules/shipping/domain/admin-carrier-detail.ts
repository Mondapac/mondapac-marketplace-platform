import type { Id, Money, Temporal } from '@mondapac/shared-kernel';
import { safeTrackingUrl, type CarrierBooking, type CarrierProgress } from './carrier-booking';
import type { CarrierChargesView } from './carrier-charge';
import { shownCarrierStatus } from './carrier-progress';
import { delayView, type DeliveryDelayView, type HandoverProof } from './delivery-delay';

// What an admin sees of one seller order's carrier delivery on the order page: the courier card
// and the fleet-cost card of the delivery section. Pure rules only. The carrier reference and the
// tracking link are lookup keys at the fleet, so the use case that answers this view needs the
// order-view key as well as the carrier-delivery key.

/** The platform's cost of giving a booking to another fleet than the one the buyer was charged for. */
export interface AdminFleetCost {
  /** The fleet the buyer was quoted and charged for. */
  readonly chargedFleet: string;
  /** The fleet that holds the booking. */
  readonly bookedFleet: string;
  /** What the buyer's delivery quote was (the fleet's price, not the buyer's fee). */
  readonly chargedQuote: Money;
  /** The booked fleet's price; null when it could not be read. */
  readonly bookedPrice: Money | null;
  /** What the platform absorbs; null when `bookedPrice` is. */
  readonly absorbed: Money | null;
  /** The Market's cap at the time, in minor units of the quote's currency. */
  readonly capMinor: number;
  /** The difference passed the cap (or could not be read), so an admin looks. */
  readonly overCap: boolean;
}

/** The fallback row as the ledger stores it, for {@link adminCarrierDetailView}. */
export interface FallbackRecord {
  readonly chargedFleet: string;
  readonly bookedFleet: string;
  readonly chargedQuote: Money;
  readonly bookedPrice: Money | null;
  readonly difference: Money | null;
  readonly capMinor: number;
  readonly overCap: boolean;
}

/** The courier and cost of one seller order's delivery, for the admin order page. */
export interface AdminCarrierDetailView {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly fleet: string;
  readonly progress: CarrierProgress;
  /** The carrier's last raw status code; null when it is not of the shown shape (never exported). */
  readonly carrierStatus: string | null;
  /** The fleet's own id of the delivery. */
  readonly carrierReference: string;
  /** A plain https link, or null when the fleet gave none. */
  readonly trackingUrl: string | null;
  readonly proofOfDelivery: boolean;
  /** How it was handed over, when the fleet says so (never the PIN or the photo itself). */
  readonly proof: (HandoverProof & { readonly recordedAt: Temporal.Instant | null }) | null;
  /** The fleet's last word that it will be (or was) late; kept once the delivery is over. */
  readonly delay: DeliveryDelayView | null;
  /** When the carrier accepted the booking. */
  readonly bookedAt: Temporal.Instant;
  /** When the PLATFORM recorded the last change of progress or status. */
  readonly updatedAt: Temporal.Instant;
  /** When the status poll last asked the fleet; null if never (the fleet pushes by webhook). */
  readonly lastPolledAt: Temporal.Instant | null;
  /** Set when another fleet than the charged one holds the booking; null otherwise. */
  readonly fleetCost: AdminFleetCost | null;
  /** The sum of the fees fleets charged the platform for this delivery; null when none. */
  readonly feesPaid: Money | null;
  /** What the courier says it charged, line by line; null while it told nothing. */
  readonly charges: CarrierChargesView | null;
}

export function adminCarrierDetailView(
  booking: CarrierBooking,
  fallback: FallbackRecord | null,
  feesPaid: Money | null,
  zone: string,
  charges: CarrierChargesView | null = null,
): AdminCarrierDetailView {
  return {
    sellerOrderId: booking.sellerOrderId,
    fleet: booking.fleet,
    progress: booking.progress,
    carrierStatus: shownCarrierStatus(booking.carrierStatus),
    carrierReference: booking.carrierReference,
    // Checked again here: whatever a fleet adapter stored, an admin screen gets a plain https link.
    trackingUrl: safeTrackingUrl(booking.trackingUrl),
    proofOfDelivery: booking.podRecordedAt !== null,
    proof: booking.proof === null ? null : { ...booking.proof, recordedAt: booking.podRecordedAt },
    delay: booking.delay === null ? null : delayView(booking.delay, zone),
    bookedAt: booking.createdAt,
    updatedAt: booking.updatedAt,
    lastPolledAt: booking.polledAt,
    fleetCost:
      fallback === null
        ? null
        : {
            chargedFleet: fallback.chargedFleet,
            bookedFleet: fallback.bookedFleet,
            chargedQuote: fallback.chargedQuote,
            bookedPrice: fallback.bookedPrice,
            absorbed: fallback.difference,
            capMinor: fallback.capMinor,
            overCap: fallback.overCap,
          },
    feesPaid,
    charges,
  };
}
