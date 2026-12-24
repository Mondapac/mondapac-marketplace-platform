import type { Id, Money } from '@mondapac/shared-kernel';
import {
  ONCE_PER_DELIVERY,
  type CourierChargeKind,
  type InvoiceLineResult,
} from './courier-invoice';
import type { CourierInvoiceFileLine } from './courier-invoice-file';
import type { FleetCode } from './fleet';

// Checking the lines of a fleet's invoice against the platform's own bookings (delivery cost report,
// phase 3). Pure: what the check needs is read first, and the same input always gives the same answer.

export interface MatchBooking {
  readonly id: Id<'CarrierBooking'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly carrierReference: string;
  /** False for a booking an admin replaced and for one that was cancelled. */
  readonly live: boolean;
}

export interface MatchInput {
  readonly fleet: FleetCode;
  readonly currency: string;
  readonly lines: readonly CourierInvoiceFileLine[];
  /** The fleet's bookings the lines may mean (live or not). */
  readonly bookings: readonly MatchBooking[];
  /** The seller orders each order reference of the file may mean. */
  readonly byReference: ReadonlyMap<string, readonly Id<'SellerOrder'>[]>;
  readonly orders: ReadonlyMap<
    Id<'SellerOrder'>,
    {
      readonly reference: string;
      readonly quote: { readonly fleet: string; readonly price: Money } | null;
    }
  >;
  /** The seller orders another fleet took over from the one quoted, with the price it gave then. */
  readonly fallbacks: ReadonlyMap<
    Id<'SellerOrder'>,
    { readonly fleet: FleetCode; readonly price: Money | null }
  >;
  /** `${bookingId}|${kind}` of the charges that stand on other invoices. */
  readonly charged: ReadonlySet<string>;
}

export interface MatchedLine extends CourierInvoiceFileLine {
  readonly result: InvoiceLineResult;
  readonly booking: MatchBooking | null;
  readonly sellerOrderReference: string | null;
  readonly estimateMinor: bigint | null;
}

export interface MatchOutcome {
  readonly lines: readonly MatchedLine[];
  /** What the platform expected to pay for the deliveries billed here, each once. */
  readonly estimateMinor: bigint;
  readonly estimatedCount: number;
  /** Deliveries billed here with no price to expect: named, never added as zero. */
  readonly unknownEstimateCount: number;
  /** Every line but the matched ones waits for an admin. */
  readonly undecidedCount: number;
}

/**
 * Checks each line in the order of the file. The fleet's own reference names a delivery before the
 * order reference does; an order reference that may mean two deliveries of this fleet means none.
 * The first charge of a kind for a delivery is judged; the next one, here or on another invoice, is
 * `already-billed`. A price is `matched` only when it equals the estimate to the cent.
 */
export function matchInvoiceLines(input: MatchInput): MatchOutcome {
  const byCarrierReference = new Map(input.bookings.map((b) => [b.carrierReference, b]));
  // A fleet holds at most one booking of a seller order: a rebook never goes back to it.
  const bySellerOrder = new Map(input.bookings.map((b) => [b.sellerOrderId, b]));
  const charged = new Set(input.charged);
  let estimateMinor = 0n;
  let estimatedCount = 0;
  let unknownEstimateCount = 0;

  const bookingOf = (line: CourierInvoiceFileLine): MatchBooking | null => {
    const own =
      line.courierReference === null ? undefined : byCarrierReference.get(line.courierReference);
    if (own !== undefined) return own;
    if (line.orderReference === null) return null;
    const found = (input.byReference.get(line.orderReference) ?? []).flatMap(
      (id) => bySellerOrder.get(id) ?? [],
    );
    return found.length === 1 ? (found[0] ?? null) : null;
  };

  const estimateOf = (booking: MatchBooking): bigint | null => {
    const fallback = input.fallbacks.get(booking.sellerOrderId);
    const quote = input.orders.get(booking.sellerOrderId)?.quote ?? null;
    const expected = fallback ?? quote;
    // Another fleet's price is no estimate for this one, nor is an amount in another currency.
    if (expected?.fleet !== input.fleet) return null;
    return expected.price?.currency === input.currency ? expected.price.amount : null;
  };

  const judge = (
    booking: MatchBooking | null,
    kind: CourierChargeKind,
    billedMinor: bigint,
  ): Pick<MatchedLine, 'result' | 'estimateMinor'> => {
    if (booking === null) return { result: 'not-found', estimateMinor: null };
    if (ONCE_PER_DELIVERY.includes(kind)) {
      const key = `${booking.id}|${kind}`;
      if (charged.has(key)) return { result: 'already-billed', estimateMinor: null };
      charged.add(key);
    }
    // The first fleet of a replaced or cancelled booking still charges: a cost nobody expected.
    if (kind !== 'delivery' || !booking.live) {
      return { result: 'extra-charge', estimateMinor: null };
    }
    const estimate = estimateOf(booking);
    if (estimate === null) unknownEstimateCount += 1;
    else {
      estimateMinor += estimate;
      estimatedCount += 1;
    }
    return {
      result: estimate === billedMinor ? 'matched' : 'price-different',
      estimateMinor: estimate,
    };
  };

  const lines = input.lines.map((line): MatchedLine => {
    const booking = bookingOf(line);
    return {
      ...line,
      ...judge(booking, line.kind, line.billedMinor),
      booking,
      sellerOrderReference:
        booking === null ? null : (input.orders.get(booking.sellerOrderId)?.reference ?? null),
    };
  });
  return {
    lines,
    estimateMinor,
    estimatedCount,
    unknownEstimateCount,
    undecidedCount: lines.filter(({ result }) => result !== 'matched').length,
  };
}
