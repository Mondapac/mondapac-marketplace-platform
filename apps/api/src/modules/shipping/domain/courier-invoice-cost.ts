import { addMoney, money } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import type { CourierChargeKind } from './courier-invoice';
import type { FleetCode } from './fleet';
import type { FleetFeeReason } from './fleet-fee';

// What confirmed courier invoices say one delivery cost (delivery cost report, PR 3.3). Pure.

/** A charge of a confirmed invoice for one of the delivery's bookings: it counts, or is disputed. */
export interface InvoicedCharge {
  readonly fleet: FleetCode;
  readonly kind: CourierChargeKind;
  readonly amount: Money;
  /** True when an admin replaced the booking: another courier has, or had, the delivery after it. */
  readonly superseded: boolean;
  readonly state: 'counted' | 'disputed';
}

/** A fee the fleet reported itself (`shipping.fleet_fees`), summed by fleet and reason. */
export interface ReportedFee {
  readonly fleet: FleetCode;
  readonly reason: FleetFeeReason;
  readonly amount: Money;
}

export interface InvoicedDelivery {
  /** The trip as billed by the last courier; null while no confirmed invoice has it. */
  readonly price: Money | null;
  /** The last courier billed a cancel: its cost is settled although no trip is billed. */
  readonly cancelBilled: boolean;
  /**
   * The counted charges that are neither the trip nor a fee: adjustments, money given back (below
   * zero) and the trip of a courier that was replaced.
   */
  readonly other: Money;
  /** Charges in dispute on confirmed invoices: billed, and part of no cost. */
  readonly disputed: { readonly charges: number; readonly amount: Money };
}

/** The kinds that are courier fees, as a fleet also reports them. */
const FEE_KINDS: readonly CourierChargeKind[] = [
  'waiting',
  'return',
  'cancel',
  'other',
] satisfies readonly FleetFeeReason[];

/** Money given back is an adjustment whatever its kind: a price or a fee is never below zero. */
const isFee = ({ kind, amount }: InvoicedCharge): boolean =>
  FEE_KINDS.includes(kind) && amount.amount >= 0n;
const isTrip = ({ kind, amount, superseded }: InvoicedCharge): boolean =>
  kind === 'delivery' && amount.amount >= 0n && !superseded;

const sumOf = (amounts: readonly Money[], currency: string): Money =>
  amounts.reduce((sum, amount) => addMoney(sum, amount), money(0n, currency));

/**
 * The courier fees of a delivery, each once: an invoice's counted charge replaces what the same fleet
 * reported for the same reason. A disputed charge replaces nothing, so the reported fee stays. Null
 * when there are none.
 */
export function courierFeesOf(
  reported: readonly ReportedFee[],
  charges: readonly InvoicedCharge[],
): Money | null {
  const billed = charges.filter((charge) => charge.state === 'counted' && isFee(charge));
  const replaced = new Set(billed.map(({ fleet, kind }) => `${fleet}|${kind}`));
  const amounts = [
    ...reported.filter(({ fleet, reason }) => !replaced.has(`${fleet}|${reason}`)),
    ...billed,
  ].map(({ amount }) => amount);
  const [first] = amounts;
  return first === undefined ? null : sumOf(amounts, first.currency);
}

/** What the invoices say of the delivery; null when none has a charge that counts or is disputed. */
export function invoicedDeliveryOf(charges: readonly InvoicedCharge[]): InvoicedDelivery | null {
  const [first] = charges;
  if (first === undefined) return null;
  const { currency } = first.amount;
  const total = (chosen: readonly InvoicedCharge[]) =>
    sumOf(
      chosen.map(({ amount }) => amount),
      currency,
    );
  const counted = charges.filter(({ state }) => state === 'counted');
  const disputed = charges.filter(({ state }) => state === 'disputed');
  const trips = counted.filter(isTrip);
  return {
    price: trips.length === 0 ? null : total(trips),
    cancelBilled: counted.some(
      (charge) => charge.kind === 'cancel' && isFee(charge) && !charge.superseded,
    ),
    other: total(counted.filter((charge) => !isTrip(charge) && !isFee(charge))),
    disputed: { charges: disputed.length, amount: total(disputed) },
  };
}
