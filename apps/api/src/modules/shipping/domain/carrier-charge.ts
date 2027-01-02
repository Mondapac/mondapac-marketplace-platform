import { Temporal } from '@mondapac/shared-kernel';
import type { Id, Money } from '@mondapac/shared-kernel';
import type { FleetCode } from './fleet';

// What a fleet itself says it charged for a delivery, line by line. The fleet calculates every one of
// them; the platform only adds them up. Pure rules only.

export const CARRIER_CHARGE_KINDS = [
  'delivery-fee',
  'waiting-fee',
  'cancellation-fee',
  'credit',
] as const;
export type CarrierChargeKind = (typeof CARRIER_CHARGE_KINDS)[number];

/** One line as the fleet tells it. */
export interface CarrierCharge {
  /** The fleet's own id of the line: it is stored once. */
  readonly externalRef: string;
  readonly kind: CarrierChargeKind;
  /** Tax included; below zero only for a credit. */
  readonly amount: Money;
  /** The tax inside `amount`, with the same sign. */
  readonly tax: Money;
  /** The fleet cut a credit down to what was left to give back. */
  readonly capped: boolean;
  readonly occurredAt: Temporal.Instant;
  /** When the fleet recorded it. */
  readonly recordedAt: Temporal.Instant;
}

/** A line with the delivery it is for, as the fleet's own list answers it. */
export interface ReportedCharge extends CarrierCharge {
  /** The fleet's id of the delivery. */
  readonly deliveryId: string;
  /** Our reference of it: the seller order id. */
  readonly externalReference: string;
}

/** A stored line of a seller order, with the booking it is for. */
export interface BookedCharge extends CarrierCharge {
  readonly bookingId: Id<'CarrierBooking'>;
  readonly fleet: FleetCode;
  /** True when an admin replaced that booking: what it cost still counts. */
  readonly superseded: boolean;
}

export const sumMinor = (charges: readonly Pick<CarrierCharge, 'amount'>[]): bigint =>
  charges.reduce((sum, { amount }) => sum + amount.amount, 0n);

/**
 * The sum of a delivery's lines up to and including `externalRef`, in the order the fleet recorded
 * them (its time, then its id): what the fleet calls the delivery's total on that line.
 */
export function totalUpTo(
  charges: readonly CarrierCharge[],
  externalRef: string,
): { readonly minor: bigint; readonly lines: number } | null {
  const last = charges.find((charge) => charge.externalRef === externalRef);
  if (last === undefined) return null;
  const until = charges.filter(({ recordedAt, externalRef: ref }) => {
    const order = Temporal.Instant.compare(recordedAt, last.recordedAt);
    return order < 0 || (order === 0 && ref <= last.externalRef);
  });
  return { minor: sumMinor(until), lines: until.length };
}

/**
 * Whether the fleet charged more than the quote the buyer was charged for, by more than the Market's
 * cap (exactly the cap is within it, as for a fallback). False without a quote to compare with.
 */
export function chargesOverCap(
  charges: readonly Pick<CarrierCharge, 'amount'>[],
  quote: Money | null,
  capMinor: number,
): boolean {
  if (quote === null || charges.some(({ amount }) => amount.currency !== quote.currency)) {
    return false;
  }
  return sumMinor(charges) - quote.amount > BigInt(capMinor);
}

/** What a fleet charged for one seller order, by kind, for an admin. A kind without a line is null. */
export interface CarrierChargesView {
  /** The trip of the courier that has, or last had, the delivery. */
  readonly delivery: Money | null;
  readonly waiting: Money | null;
  readonly cancellation: Money | null;
  /** Money given back: below zero. */
  readonly credit: Money | null;
  /** Every line of the couriers an admin replaced. */
  readonly replaced: Money | null;
  readonly total: Money;
  /** The quote the buyer was charged for; null when the booking has none. */
  readonly quote: Money | null;
  /** The charges passed the quote by more than the Market's cap. */
  readonly overCap: boolean;
}

export function carrierChargesView(
  charges: readonly BookedCharge[],
  quote: Money | null,
  overCap: boolean,
): CarrierChargesView | null {
  const [first] = charges;
  if (first === undefined) return null;
  const { currency } = first.amount;
  const sum = (chosen: readonly BookedCharge[]): Money | null =>
    chosen.length === 0 ? null : { amount: sumMinor(chosen), currency };
  const live = charges.filter(({ superseded }) => !superseded);
  const of = (kind: CarrierChargeKind) => sum(live.filter((charge) => charge.kind === kind));
  return {
    delivery: of('delivery-fee'),
    waiting: of('waiting-fee'),
    cancellation: of('cancellation-fee'),
    credit: of('credit'),
    replaced: sum(charges.filter(({ superseded }) => superseded)),
    total: { amount: sumMinor(charges), currency },
    quote,
    overCap,
  };
}
