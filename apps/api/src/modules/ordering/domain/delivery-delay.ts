import type { Temporal } from '@mondapac/shared-kernel';

/** A part its courier will bring late, as shipping tells it. */
export interface DeliveryDelayView {
  readonly dueAt: Temporal.Instant;
  /** When the courier now expects it at the door. */
  readonly estimatedArrivalAt: Temporal.Instant;
  readonly lateMinutes: number;
  /** The IANA zone the times are read in: the delivery's own. */
  readonly zone: string;
}
