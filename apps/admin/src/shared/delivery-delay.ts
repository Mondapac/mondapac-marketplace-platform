/** A delivery its courier will bring late, as the API tells it. */
export interface DeliveryDelay {
  readonly dueAt: string;
  readonly estimatedArrivalAt: string;
  readonly lateMinutes: number;
  /** The delivery's own IANA zone: both times are shown on its clock, with the zone's name. */
  readonly zone: string;
}
