import type { MarketContext, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { ReportedCharge } from '../../domain/carrier-charge';
import type { CarrierStopInput } from '../../domain/carrier-stop';
import type {
  FleetCapabilities,
  FleetCode,
  FleetDeliveryStatus,
  Temperature,
} from '../../domain/fleet';

export type { FleetCapabilities, FleetCode, FleetDeliveryStatus } from '../../domain/fleet';

/**
 * One end of a carrier trip, checked by `parseCarrierStop`. PERSONAL DATA (a name, a phone number
 * and an address): passed straight to the carrier, never logged, stored, cached or put in an
 * event or an error.
 */
export type CarrierStop = CarrierStopInput;

/** What is carried: the goods' own weight, size and temperature, else the Market's defaults. */
export interface CarrierParcel {
  readonly weightGrams: number;
  readonly volumeLitres: number;
  readonly temperature: Temperature;
  /** How many items the seller order holds. */
  readonly itemCount: number;
  /** What the goods are worth (the seller order's total), for a fleet's cover and limits. */
  readonly declaredValue: Money;
}

export interface CarrierBookingRequest {
  /** The seller order id: a fleet that books once per reference makes a retry harmless. */
  readonly externalReference: string;
  readonly pickup: CarrierStop;
  readonly dropoff: CarrierStop;
  readonly parcel: CarrierParcel;
  /** The seller order's delivery method; `mode` is derived from it and kept for compatibility. */
  readonly method: 'instant' | 'same_day' | 'scheduled';
  readonly mode: 'on_demand' | 'scheduled';
  /** The buyer's chosen window for a `scheduled` trip (UTC instants); null otherwise. */
  readonly window: { readonly start: Temporal.Instant; readonly end: Temporal.Instant } | null;
  /** True when the seller already said the parcel is ready: a courier may come at once. */
  readonly ready?: boolean;
  /** The language the buyer reads, as a BCP 47 tag, for the fleet's own messages; null: unknown. */
  readonly dropoffLanguage?: string | null;
  /** What the buyer paid for the delivery, for a fleet that settles against it; null: unknown. */
  readonly buyerPaid?: Money | null;
  /** The order number the buyer knows, for the fleet's messages and tracking page; null: none. */
  readonly displayReference?: string | null;
}

/**
 * One end of a quoted trip: its postcode, and the locality and region when they come from a
 * validated or saved address (the seller's approved file, the buyer's address book), for the
 * carrier to locate. Never a street, a name or a phone, and never a suburb the customer typed for
 * the occasion: a quote is asked before anything is bought, and free text would let a customer
 * move the quoted place (Hassan, SHP-02/03).
 */
export interface CarrierQuoteStop {
  readonly postcode: string;
  readonly locality: string | null;
  readonly region: string | null;
}

export interface CarrierQuoteRequest {
  readonly pickup: CarrierQuoteStop;
  readonly dropoff: CarrierQuoteStop;
  readonly parcel: CarrierParcel;
  /** The delivery method asked about: a fleet may price instant and same day differently. */
  readonly method: 'instant' | 'same_day' | 'scheduled';
  readonly mode: 'on_demand' | 'scheduled';
}

/** A fleet's price for a trip, without booking it. */
export interface CarrierQuote {
  /** The total in the fleet's currency. */
  readonly price: Money;
  /** Minutes until delivery as the fleet estimates, or null when it gives none. */
  readonly etaMinutes: number | null;
  /** When the price stops holding, or null when the fleet says nothing. */
  readonly expiresAt: Temporal.Instant | null;
}

/** The carrier's answer to a booking: its own id of the delivery and its status code. */
export interface CarrierBookingAnswer {
  readonly carrierReference: string;
  readonly carrierStatus: string;
  /** A link the buyer can follow, when the fleet gives one. */
  readonly trackingUrl: string | null;
  /**
   * What the booking costs the platform, when the fleet's booking answer says. Optional: when it
   * is missing and the booking replaced the fleet the buyer was charged for, the router asks the
   * fleet for a quote of the trip to learn it (delivery models, package 5).
   */
  readonly price?: Money | null;
}

export type CarrierFailure =
  /** The fleet is off for this Market (no settings, no credentials): nothing was sent. */
  | { readonly code: 'carrier.not-configured' }
  /**
   * The fleet or the network failed (5xx, timeout, open circuit): whether the request reached it
   * is unknown. Retrying is safe only for a fleet with `idempotentBooking: true`.
   */
  | { readonly code: 'carrier.unavailable' }
  /** The carrier answered and said no (a 4xx): the same request will not succeed. */
  | { readonly code: 'carrier.refused' }
  /**
   * The credentials are missing or wrong (401, 403). Guaranteed to mean nothing was booked, so
   * the router may try the next fleet even when this one is not idempotent. An operations
   * problem: it is logged at warn.
   */
  | { readonly code: 'carrier.unauthorized' }
  /**
   * Guaranteed that nothing reached the fleet (an open circuit, a token fetch fault, a pre-flight
   * failure). Like `carrier.unauthorized`, the router may try the next fleet even when this one
   * is not idempotent. `carrier.unavailable` keeps meaning "it may have reached the fleet".
   */
  | { readonly code: 'carrier.not-sent' };

/** One page of what a fleet charged. */
export interface CarrierChargesPage {
  readonly lines: readonly ReportedCharge[];
  /** Lines of the page that could not be read, or are of a kind this version does not know. */
  readonly unreadable: number;
  /** Ask with it as `after` for the next page; null on the last one. */
  readonly next: string | null;
}

/**
 * The fleet port of shipping: what a delivery provider adapter implements (Mondapac Drive, Uber
 * Direct, Zoom2u, Australia Post, the fake for tests). A failure is a code only: no carrier
 * answer body, key or personal data reaches a log or an error.
 */
export interface CarrierGateway {
  readonly fleet: FleetCode;

  /** What this fleet carries in the Market; null when it is OFF there (never a candidate). */
  capabilities(market: MarketContext): FleetCapabilities | null;

  /**
   * Whether the fleet can be asked about the deliveries it already has: true also while it is switched
   * off for new orders, as long as its settings and keys are there.
   */
  reachable(market: MarketContext): boolean;

  /**
   * The fleet's `idempotentBooking`, also while it is switched off for new orders: it decides what a
   * refused cancellation of a delivery it already has means.
   */
  dedupes(market: MarketContext): boolean;

  book(
    market: MarketContext,
    request: CarrierBookingRequest,
  ): Promise<Result<CarrierBookingAnswer, CarrierFailure>>;

  /** The fleet's price and ETA for a trip, without booking it. */
  quote(
    market: MarketContext,
    request: CarrierQuoteRequest,
  ): Promise<Result<CarrierQuote, CarrierFailure>>;

  /**
   * Asks the fleet to drop a delivery that has not been picked up yet. For a fleet with
   * `idempotentBooking: false` a `carrier.refused` here is ambiguous (a lost first answer comes
   * back refused on the retry), so callers must not read it as "still booked".
   */
  cancel(
    market: MarketContext,
    carrierReference: string,
  ): Promise<Result<{ readonly carrierStatus: string }, CarrierFailure>>;

  /**
   * What the fleet says it charged the platform, in the order it recorded the lines. Only on a fleet
   * that tells every cost line by line.
   */
  charges?(
    market: MarketContext,
    from: { readonly recordedFrom: Temporal.Instant | null; readonly after: string | null },
  ): Promise<Result<CarrierChargesPage, CarrierFailure>>;

  /**
   * Tells the fleet that the seller has the parcel of a booked delivery ready. Only on a fleet that
   * takes the signal; a repeat is harmless. `carrier.refused`: too late (picked up) or unknown there.
   */
  ready?(
    market: MarketContext,
    carrierReference: string,
  ): Promise<Result<'recorded', CarrierFailure>>;

  /** The fleet's current status of a delivery, as the common status and the raw code. */
  status(
    market: MarketContext,
    carrierReference: string,
  ): Promise<
    Result<{ readonly status: FleetDeliveryStatus; readonly carrierStatus: string }, CarrierFailure>
  >;
}
