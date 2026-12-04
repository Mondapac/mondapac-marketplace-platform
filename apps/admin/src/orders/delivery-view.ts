// What the delivery section of a seller part says (design "Shipments and Orders", section 4):
// whether the part needs a courier, its one-line status, whether it has a problem (the section is
// then open), and the courier steps. Pure rules over the part and the courier detail.

import type { PartDelivery, SellerPart } from './types.ts';

export const PROGRESS = ['booked', 'picked-up', 'delivered', 'exception', 'cancelled'] as const;
export type CourierProgress = (typeof PROGRESS)[number];

export const FLEETS = [
  'mondapac_drive',
  'uber_direct',
  'zoom2u',
  'doordash_drive',
  'auspost',
  'fake_test',
] as const;

export type DeliveryKind =
  /** An in-person pickup, a part nobody paid or a cancelled part: no courier section. */
  | 'none'
  /** The courier detail could not be read (no key or shipping failed). */
  | 'unavailable'
  /** Paid and delivering, but no courier holds it (yet). */
  | 'no-booking'
  | 'booked';

export function deliveryKindOf(
  part: Pick<SellerPart, 'deliveryMethod' | 'cancelledAt'>,
  paid: boolean,
  available: boolean,
  detail: PartDelivery | null,
): DeliveryKind {
  if (!paid || part.cancelledAt !== null || part.deliveryMethod === 'pickup') return 'none';
  if (detail !== null) return 'booked';
  return available ? 'no-booking' : 'unavailable';
}

export function progressOf(detail: PartDelivery): CourierProgress {
  return PROGRESS.find((value) => value === detail.progress) ?? 'booked';
}

/** A courier problem: a flagged part, a failed or cancelled delivery, or a cost over the cap. */
export function hasProblem(
  part: Pick<SellerPart, 'deliveryAttention'>,
  detail: PartDelivery | null,
): boolean {
  if (part.deliveryAttention !== null) return true;
  if (detail === null) return false;
  const progress = progressOf(detail);
  return progress === 'exception' || progress === 'cancelled' || detail.fleetCost?.overCap === true;
}

/** The id the card carries so that /orders/:id#part-N opens it. N counts from 1. */
export const partAnchor = (index: number): string => `part-${index}`;

export function isOpenedByHash(hash: string, index: number): boolean {
  return hash === `#${partAnchor(index)}`;
}

export type StepState = 'done' | 'current' | 'pending' | 'failed';
export interface CourierStep {
  readonly key: 'booked' | 'picked-up' | 'delivered' | 'exception' | 'cancelled';
  readonly state: StepState;
  /** The instant the platform knows for the step; only the booking and the last change have one. */
  readonly at: string | null;
}

/**
 * Courier booked, Picked up, then Delivered (or the way it ended instead). The platform records
 * only when the booking was made and when it last changed, so only those steps carry a time.
 */
export function courierSteps(detail: PartDelivery): readonly CourierStep[] {
  const progress = progressOf(detail);
  const booked: CourierStep = { key: 'booked', state: 'done', at: detail.bookedAt };
  switch (progress) {
    case 'booked':
      return [
        { ...booked, state: 'current' },
        { key: 'picked-up', state: 'pending', at: null },
        { key: 'delivered', state: 'pending', at: null },
      ];
    case 'picked-up':
      return [
        booked,
        { key: 'picked-up', state: 'current', at: detail.updatedAt },
        { key: 'delivered', state: 'pending', at: null },
      ];
    case 'delivered':
      return [
        booked,
        { key: 'picked-up', state: 'done', at: null },
        { key: 'delivered', state: 'done', at: detail.updatedAt },
      ];
    case 'exception':
    case 'cancelled':
      return [booked, { key: progress, state: 'failed', at: detail.updatedAt }];
  }
}

/** Only a plain https link is ever rendered as one. */
export const safeTrackingUrl = (value: string | null): string | null =>
  value !== null && /^https:\/\/\S+$/.test(value) ? value : null;
