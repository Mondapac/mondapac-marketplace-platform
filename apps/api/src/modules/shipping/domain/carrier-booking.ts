import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { DeliveryDelay, HandoverProof } from './delivery-delay';
import type { FleetCode, FleetDeliveryStatus } from './fleet';

// A seller order handed to a real-time carrier (SHP-02/03, Mondapac Drive first): the
// `real_time_delivery` FulfillmentStrategy. Pure rules only; the carrier's wire format lives in
// the adapter. A booking never holds a name, an address or a phone number: the carrier has them.

/**
 * Where a carrier delivery stands, as the marketplace sees it. `booked`: the carrier holds it
 * (scheduled, dispatching, assigned, at pickup);
 * `picked-up`: on the way (the seller order is shipped); `delivered`: handed over (the seller
 * order is delivered); `exception`: failed or returned, an admin follows up; `cancelled`: the
 * carrier will not deliver it.
 */
export const CARRIER_PROGRESS = [
  'booked',
  'picked-up',
  'delivered',
  'exception',
  'cancelled',
] as const;
export type CarrierProgress = (typeof CARRIER_PROGRESS)[number];

export interface CarrierBooking {
  readonly id: Id<'CarrierBooking'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  /** The fleet that booked it. */
  readonly fleet: FleetCode;
  /** The carrier's own id of the delivery. */
  readonly carrierReference: string;
  readonly progress: CarrierProgress;
  /** The carrier's last status code as received (`PICKED_UP`), for an admin. */
  readonly carrierStatus: string;
  /** Raised by each change; the version of the event that announces it. */
  readonly version: number;
  /** The fleet's tracking link for the buyer: https only ({@link safeTrackingUrl}), else null. */
  readonly trackingUrl: string | null;
  /**
   * When the fleet reported that a proof of delivery exists. Only the instant is kept: never the
   * photo, the signature image or the recipient's name (personal data stays with the fleet).
   */
  readonly podRecordedAt: Temporal.Instant | null;
  /** When the status poll last asked the fleet; null if never. Not a business change. */
  readonly polledAt: Temporal.Instant | null;
  /** When it was first reported picked up and delivered (set once, by its progress). */
  readonly pickedUpAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** The fleet's last word that it will be late; kept once the delivery is over. */
  readonly delay: DeliveryDelay | null;
  /** How it was handed over, when the fleet says so; set with `delivered`. */
  readonly proof: HandoverProof | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** The order in which progress may move; the three final states share the last rank. */
const RANK: Readonly<Record<CarrierProgress, number>> = {
  booked: 0,
  'picked-up': 1,
  delivered: 2,
  exception: 2,
  cancelled: 2,
};

/**
 * A tracking link as it may be stored and shown: a plain `https` URL, no credentials, at most 500
 * characters, re-serialised. Anything else (another scheme, `javascript:`, a relative path) is
 * null. Adapters check their own host allow-list first; this is the scheme check every reader
 * repeats.
 */
export function safeTrackingUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
    const text = url.toString();
    return text.length <= 500 && !/\s/u.test(text) ? text : null;
  } catch {
    return null;
  }
}

export const isFinalProgress = (progress: CarrierProgress): boolean => RANK[progress] === 2;

/**
 * A fleet's common status as marketplace progress: pending and assigned are still `booked`;
 * picked up is shipped; delivered is delivered; failed and returned are an exception (an admin
 * follows up); cancelled is cancelled. Every adapter maps its own words to the common status
 * first (`toFleetStatus`), so nothing here knows a fleet.
 */
export function progressOfFleetStatus(status: FleetDeliveryStatus): CarrierProgress {
  switch (status) {
    case 'pending':
    case 'assigned':
      return 'booked';
    case 'picked_up':
      return 'picked-up';
    case 'delivered':
      return 'delivered';
    case 'failed':
    case 'returned':
      return 'exception';
    case 'cancelled':
      return 'cancelled';
  }
}

/**
 * The booking after the carrier reported `progress` (and its raw status): null when nothing
 * changes. Progress only moves forward, because webhooks arrive at least once and in no order: an
 * older status after a newer one is ignored, and a final state is never left (but see
 * `triesAgain`). A cancellation after pickup is not possible at the carrier, so it is ignored too. A
 * repeat of the same status changes nothing.
 */
export function advanceBooking(
  booking: CarrierBooking,
  report: {
    readonly progress: CarrierProgress;
    readonly carrierStatus: string;
    /** The fleet says a proof of delivery exists (the flag only, never its content). */
    readonly proofOfDelivery?: boolean;
    /** How and when it was handed over, from a fleet that tells it. */
    readonly proof?: HandoverProof & { readonly deliveredAt: Temporal.Instant };
    /**
     * Only of a fleet that can go back to the door after a failed attempt: when the status happened
     * there (null: not known). A failed delivery can then go on; see {@link afterFailure}.
     */
    readonly triesAgain?: { readonly occurredAt: Temporal.Instant | null };
  },
  now: Temporal.Instant,
): CarrierBooking | null {
  const from = booking.progress;
  const to = report.progress;
  const goesOn =
    from === 'exception' &&
    report.triesAgain !== undefined &&
    afterFailure(booking, to, report.triesAgain.occurredAt);
  if (isFinalProgress(from) && !goesOn) return null;
  if (!goesOn && RANK[to] < RANK[from]) return null;
  if (to === 'cancelled' && RANK[from] >= RANK['picked-up']) return null;
  if (to === from && report.carrierStatus === booking.carrierStatus && !goesOn) return null;
  const proof = to === 'delivered' ? (report.proof ?? null) : null;
  // A handover without a PIN or a photo is delivered, but it is no proof.
  const provedAt =
    proof !== null && proof.method !== null
      ? proof.deliveredAt
      : to === 'delivered' && report.proofOfDelivery === true
        ? now
        : null;
  return {
    ...booking,
    progress: to,
    carrierStatus: report.carrierStatus,
    podRecordedAt: booking.podRecordedAt ?? provedAt,
    proof:
      proof === null
        ? booking.proof
        : {
            method: proof.method,
            attempt: proof.attempt,
            temperatureCelsius: proof.temperatureCelsius,
          },
    pickedUpAt: booking.pickedUpAt ?? (to === 'picked-up' ? now : null),
    deliveredAt: booking.deliveredAt ?? (to === 'delivered' ? now : null),
    // What was said about the failed attempt is no news about the next one.
    delay: goesOn && to === 'picked-up' ? null : booking.delay,
    version: booking.version + 1,
    updatedAt: now,
  };
}

/**
 * Whether a failed delivery goes on with this status. Delivered always does: a fleet that tries again
 * has no failure after it. Any other status must have happened after we heard of the last failure
 * (`updatedAt`), so the late copy of an older one never reopens it. A newer failure or return is
 * taken too, which moves that line; a cancellation is not.
 */
function afterFailure(
  booking: CarrierBooking,
  to: CarrierProgress,
  occurredAt: Temporal.Instant | null,
): boolean {
  if (to === 'delivered') return true;
  if (to !== 'picked-up' && to !== 'exception') return false;
  return occurredAt !== null && occurredAt.epochMilliseconds > booking.updatedAt.epochMilliseconds;
}

/**
 * The booking after the fleet said it will be late: null when nothing changes. A delivery that is
 * over (delivered, failed, cancelled) is never late any more, and a prediction not newer than the
 * stored one is ignored, because webhooks arrive in no order. Progress, status and `updatedAt`
 * stay: a delay is no change of status.
 */
export function delayBooking(booking: CarrierBooking, delay: DeliveryDelay): CarrierBooking | null {
  if (isFinalProgress(booking.progress)) return null;
  const known = booking.delay?.reportedAt.epochMilliseconds;
  if (known !== undefined && delay.reportedAt.epochMilliseconds <= known) return null;
  return { ...booking, delay, version: booking.version + 1 };
}

/** The delay of a delivery still on its way; null once it is over. */
export const openDelay = (
  booking: Pick<CarrierBooking, 'progress' | 'delay'>,
): DeliveryDelay | null => (isFinalProgress(booking.progress) ? null : booking.delay);

/** A booking the carrier has just confirmed, at version 1, `booked`. */
export function newBooking(input: {
  readonly id: Id<'CarrierBooking'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly sellerId: Id<'Seller'>;
  readonly fleet: FleetCode;
  readonly carrierReference: string;
  readonly carrierStatus: string;
  readonly trackingUrl?: string | null;
  readonly now: Temporal.Instant;
}): CarrierBooking {
  return {
    id: input.id,
    sellerOrderId: input.sellerOrderId,
    orderId: input.orderId,
    sellerId: input.sellerId,
    fleet: input.fleet,
    carrierReference: input.carrierReference,
    progress: 'booked',
    carrierStatus: input.carrierStatus,
    version: 1,
    trackingUrl: safeTrackingUrl(input.trackingUrl),
    podRecordedAt: null,
    polledAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    delay: null,
    proof: null,
    createdAt: input.now,
    updatedAt: input.now,
  };
}
