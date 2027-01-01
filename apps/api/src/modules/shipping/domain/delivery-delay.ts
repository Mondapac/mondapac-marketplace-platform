import type { Id, Temporal } from '@mondapac/shared-kernel';

// What a fleet tells about a delivery beside its status: that it will be late, with the new time,
// and how it was handed over. Pure shapes only. Neither holds personal data: never the PIN, the
// photo, a signature or a name (those stay with the fleet).

/** A delivery the fleet predicts late. */
export interface DeliveryDelay {
  /** When it was due. */
  readonly dueAt: Temporal.Instant;
  /** When the fleet now expects it at the door. */
  readonly estimatedArrivalAt: Temporal.Instant;
  readonly lateMinutes: number;
  /** The fleet's own time of the prediction: a later one replaces an earlier one, never back. */
  readonly reportedAt: Temporal.Instant;
}

export const PROOF_METHODS = ['pin', 'photo'] as const;
export type ProofMethod = (typeof PROOF_METHODS)[number];

/** How a delivery was handed over; `method` null: delivered without a PIN or a photo. */
export interface HandoverProof {
  readonly method: ProofMethod | null;
  /** The attempt that succeeded, from 1. */
  readonly attempt: number;
  /** The reading at the door of chilled or frozen goods; null when none was taken. */
  readonly temperatureCelsius: number | null;
}

/** The delay as a page shows it, with the zone its times are read in. */
export interface DeliveryDelayView {
  readonly dueAt: Temporal.Instant;
  readonly estimatedArrivalAt: Temporal.Instant;
  readonly lateMinutes: number;
  /** The delivery's IANA zone: its seller's operating zone, else the Market's. */
  readonly zone: string;
}

/** The zone of a seller's deliveries. */
export type ZoneOf = (sellerId: Id<'Seller'>) => string;

export const delayView = (delay: DeliveryDelay, zone: string): DeliveryDelayView => ({
  dueAt: delay.dueAt,
  estimatedArrivalAt: delay.estimatedArrivalAt,
  lateMinutes: delay.lateMinutes,
  zone,
});
