import type { Id, MarketContext, Money, Temporal } from '@mondapac/shared-kernel';
import type { FleetCode } from '../../domain/fleet';
import type { BookedCharge, CarrierCharge } from '../../domain/carrier-charge';
import type { ReportedFee } from '../../domain/courier-invoice-cost';
import type { FleetFeeReason } from '../../domain/fleet-fee';

/** A fee a fleet charged the platform, as stored. */
export interface FleetFeeRecord {
  readonly id: Id<'FleetFee'>;
  readonly fleet: FleetCode;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly reason: FleetFeeReason;
  readonly amount: Money;
  readonly externalRef: string;
  readonly occurredAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
}

/** A booking given to another fleet than the one the buyer was charged for. */
export interface DeliveryFallbackRecord {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly chargedFleet: FleetCode;
  readonly bookedFleet: FleetCode;
  readonly chargedQuote: Money;
  /** The booked fleet's price, or null when it could not be read. */
  readonly bookedPrice: Money | null;
  /** What the platform absorbs; null when `bookedPrice` is. */
  readonly difference: Money | null;
  readonly capMinor: number;
  readonly overCap: boolean;
  readonly recordedAt: Temporal.Instant;
}

/** The booking a fleet's charge is for. */
export interface ChargedBooking {
  readonly id: Id<'CarrierBooking'>;
  readonly fleet: FleetCode;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

/**
 * What the platform pays fleets: the fees of a fleet's own status feed (`shipping.fleet_fees`), the
 * fallback bookings (`shipping.delivery_fallbacks`) and what a fleet says it charged, line by line
 * (`shipping.carrier_charges`). Insert-only; every method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface FleetLedgerRepository {
  /** Records a fee once by the fleet's own id: `duplicate` when it was recorded before. */
  recordFee(market: MarketContext, fee: FleetFeeRecord): Promise<'recorded' | 'duplicate'>;

  /**
   * Rewrites the fallback of a seller order after a rebook: the booked fleet, its price and the
   * difference the platform absorbs change; what the buyer was charged never does. Written as a
   * new row when the seller order had none.
   */
  replaceFallback(market: MarketContext, fallback: DeliveryFallbackRecord): Promise<void>;

  /** Records the fallback of a seller order once: `exists` when it already has one. */
  recordFallback(
    market: MarketContext,
    fallback: DeliveryFallbackRecord,
  ): Promise<'recorded' | 'exists'>;

  /** The fallback booking of a seller order, or null when its fleet is the one charged. */
  findFallback(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<DeliveryFallbackRecord | null>;

  /**
   * The sum of the fees fleets charged the platform for a seller order, or null when there are
   * none. All fees of one order share the Market currency.
   */
  feesTotalOf(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<Money | null>;

  /**
   * The fallback bookings and the fleet fees of some seller orders (at most 100), summed and by
   * fleet and reason, in two reads. A seller order without one is absent from its map.
   */
  costsOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<{
    readonly fallbacks: ReadonlyMap<Id<'SellerOrder'>, DeliveryFallbackRecord>;
    readonly fees: ReadonlyMap<Id<'SellerOrder'>, Money>;
    readonly feesByReason: ReadonlyMap<Id<'SellerOrder'>, readonly ReportedFee[]>;
  }>;

  /**
   * Records a charge once by the fleet's own id of the line. It holds the booking's row until the
   * unit ends, so two charges of one booking are never summed beside each other.
   */
  recordCharge(
    market: MarketContext,
    booking: ChargedBooking,
    charge: CarrierCharge,
    stored: { readonly id: Id<'CarrierCharge'>; readonly at: Temporal.Instant },
  ): Promise<'recorded' | 'duplicate'>;

  /** Every charge of some seller orders (at most 100), replaced bookings' too, oldest first. */
  chargesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, readonly BookedCharge[]>>;

  /** Notes that a booking's charges passed the cap; false when that was noted before. */
  markChargesOverCap(
    market: MarketContext,
    bookingId: Id<'CarrierBooking'>,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Which of these lines of a fleet are recorded already. */
  heldCharges(
    market: MarketContext,
    fleet: FleetCode,
    externalRefs: readonly string[],
  ): Promise<ReadonlySet<string>>;

  /** Up to when the fleet's own list of charges was read; null when it never was. */
  chargesReadUntil(market: MarketContext, fleet: FleetCode): Promise<Temporal.Instant | null>;

  /** Notes that the fleet's list was read up to `until`; an earlier time than the noted one changes nothing. */
  moveChargesReadUntil(
    market: MarketContext,
    fleet: FleetCode,
    until: Temporal.Instant,
    at: Temporal.Instant,
  ): Promise<void>;
}

export const FLEET_LEDGER_REPOSITORY = Symbol('FLEET_LEDGER_REPOSITORY');
