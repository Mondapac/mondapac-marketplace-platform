import { addMoney, money } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import type { CourierChargeKind } from './courier-invoice';
import type { BookedCharge, CarrierChargeKind } from './carrier-charge';
import type { FleetCode } from './fleet';
import type { FleetFeeReason } from './fleet-fee';

// What one delivery cost (delivery cost report, PR 3.3): a counted charge of a confirmed courier
// invoice first, then what the fleet itself says it charged. Pure.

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

/** What a fleet says it charged. Beside the trip, only what no confirmed invoice counts already. */
export interface ChargedDelivery {
  /**
   * The trip of the last courier; null while the fleet charged none. Also told when an invoice bills
   * the trip: the billed price then counts, and this is what it is compared with.
   */
  readonly price: Money | null;
  /** The last courier charged a cancellation: its cost is known although no trip is charged. */
  readonly cancelCharged: boolean;
  /** Money given back (below zero) and the trip of a courier that was replaced. */
  readonly other: Money;
}

/** A charge the fleet told, as the cost rules need it. */
export type FleetCharge = Pick<BookedCharge, 'fleet' | 'kind' | 'amount' | 'superseded'>;

/** A fleet's own fee as the kind an invoice bills it under; null for the trip and for a credit. */
const FEE_OF = {
  'delivery-fee': null,
  'waiting-fee': 'waiting',
  'cancellation-fee': 'cancel',
  credit: null,
} as const satisfies Record<CarrierChargeKind, FleetFeeReason | null>;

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
 * charged for the same reason, and that replaces what its status feed reported. A disputed charge
 * replaces nothing, so the fleet's own stays. Null when there are none.
 */
export function courierFeesOf(
  reported: readonly ReportedFee[],
  charges: readonly InvoicedCharge[],
  fleetCharges: readonly FleetCharge[] = [],
): Money | null {
  const billed = charges.filter((charge) => charge.state === 'counted' && isFee(charge));
  const invoiced = new Set(billed.map(({ fleet, kind }) => `${fleet}|${kind}`));
  const told = fleetCharges.flatMap(({ fleet, kind, amount }) => {
    const reason = FEE_OF[kind];
    return reason === null ? [] : [{ fleet, reason, amount }];
  });
  const charged = new Set(told.map(({ fleet, reason }) => `${fleet}|${reason}`));
  const amounts = [
    ...reported.filter(
      ({ fleet, reason }) =>
        !invoiced.has(`${fleet}|${reason}`) && !charged.has(`${fleet}|${reason}`),
    ),
    ...told.filter(({ fleet, reason }) => !invoiced.has(`${fleet}|${reason}`)),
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

/**
 * What the fleet's own charges say beside its fees ({@link courierFeesOf}): the trip, and the rest.
 * The trip of a replaced courier is left out once a confirmed invoice counts it, and so is a credit
 * that a counted invoice line of the same fleet gives back in the same amount: another amount is
 * another credit or adjustment. Null when nothing is left.
 */
export function chargedDeliveryOf(
  fleetCharges: readonly FleetCharge[],
  charges: readonly InvoicedCharge[],
): ChargedDelivery | null {
  const counted = charges.filter(({ state }) => state === 'counted');
  const billed = (fleet: FleetCode, kind: CourierChargeKind): boolean =>
    counted.some(
      (charge) => charge.fleet === fleet && charge.kind === kind && charge.amount.amount >= 0n,
    );
  const givenBack = counted.filter(({ amount }) => amount.amount < 0n);
  const left = fleetCharges.filter(({ fleet, kind, amount, superseded }) => {
    if (kind === 'credit') {
      const same = givenBack.findIndex(
        (charge) => charge.fleet === fleet && charge.amount.amount === amount.amount,
      );
      // Each invoice line stands for one credit.
      if (same >= 0) givenBack.splice(same, 1);
      return same < 0;
    }
    return kind === 'delivery-fee'
      ? !superseded || !billed(fleet, 'delivery')
      : !billed(fleet, FEE_OF[kind]);
  });
  const [first] = left;
  if (first === undefined) return null;
  const total = (chosen: readonly FleetCharge[]) =>
    sumOf(
      chosen.map(({ amount }) => amount),
      first.amount.currency,
    );
  const trips = left.filter(({ kind }) => kind === 'delivery-fee');
  const live = trips.filter(({ superseded }) => !superseded);
  return {
    price: live.length === 0 ? null : total(live),
    cancelCharged: left.some(({ kind, superseded }) => kind === 'cancellation-fee' && !superseded),
    other: total([
      ...trips.filter(({ superseded }) => superseded),
      ...left.filter(({ kind }) => kind === 'credit'),
    ]),
  };
}
