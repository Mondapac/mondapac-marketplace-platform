import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { AdminCarrierDetailView } from '../domain/admin-carrier-detail';
import type { CarrierProgressView } from '../domain/carrier-progress';
import type { DeliveryDelayView } from '../domain/delivery-delay';
import type { DeliveryCostView } from '../domain/delivery-cost';
import type { PricedDelivery } from '../domain/delivery-margin';
import type { DeliveryGoods } from '../domain/delivery-parcel';
import type { QuotedDelivery, SellerDeliveryQuotes } from '../domain/delivery-quote';
import type { ChoiceRefusal, SellerDeliveryAvailability } from '../domain/delivery-settings';

export type ShippingFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  /** The read failed: callers fail closed and never read this as "no fee". */
  | { readonly code: 'shipping.unavailable' };

/**
 * A seller order to hand to the real-time carrier, from `ordering` once the order is paid. The
 * drop-off is PERSONAL DATA (the customer's name, phone and address): shipping passes it to the
 * carrier and never stores, logs or forwards it anywhere else.
 */
export interface CarrierDeliveryRequest {
  /** Set by `rebookCarrierDelivery` only; ignored by `bookCarrierDelivery`. */
  readonly rebook?: boolean;
  readonly orderId: string;
  readonly sellerOrderId: string;
  readonly sellerId: string;
  /**
   * How the buyer wants it carried: `instant` (under 2 hours), `same_day` (before the cut-off) or
   * `scheduled` (the buyer's window, ISO UTC instants). A pickup is never booked.
   */
  readonly service: {
    readonly method: 'instant' | 'same_day' | 'scheduled';
    readonly window: { readonly start: string; readonly end: string } | null;
  };
  readonly dropoff: {
    readonly contactName: string;
    readonly contactPhone: string;
    /** The address lines in the Market's order, without the postcode. */
    readonly addressLines: readonly string[];
    readonly postcode: string;
    /**
     * The suburb or town and the state or region of the saved delivery address (never text typed
     * for the occasion), so a fleet can locate the stop. Optional until every caller sends them.
     */
    readonly locality?: string;
    readonly region?: string | null;
    readonly notes: string | null;
    /** The language the buyer keeps on the account, for the fleet's own messages; null: none. */
    readonly language?: string | null;
  };
  /** True when the seller already said the parcel is ready (then no preparation time is added). */
  readonly ready?: boolean;
  /** What the buyer paid for this delivery, net of discounts, in minor units of the Market currency. */
  readonly buyerPaidMinor?: number;
  /** The seller order's number as the buyer sees it, for the fleet's messages to the buyer. */
  readonly displayReference?: string;
  /**
   * The fleet the buyer was quoted and charged for and its price (the seller order's frozen
   * quote), when there is one. The router tries that fleet first; when it books another, the
   * platform absorbs the extra cost (up to the Market's cap, else an admin is alerted) and the
   * buyer is never charged more.
   */
  readonly charged?: {
    readonly fleet: string;
    /** The fleet's price in minor units of the Market currency (not the margin). */
    readonly quoteMinor: number;
  };
  /**
   * What is carried, for the fleets' limits (items, value, weight, temperature, classes).
   * Optional: what is missing is taken from the Market's parcel defaults (one item, no value).
   */
  readonly parcel?: {
    readonly itemCount?: number;
    /** The heaviest single item, in grams; absent: the whole weight. */
    readonly heaviestItemGrams?: number;
    readonly volumeLitres?: number;
    /** The seller order's total, in minor units of the Market currency. */
    readonly declaredValueMinor?: number;
    readonly weightGrams?: number;
    readonly temperature?: 'ambient' | 'chilled' | 'frozen';
    /** Classes of the goods a fleet may refuse (for example `alcohol`). */
    readonly classes?: readonly string[];
  };
}

/**
 * What `bookCarrierDelivery` did. `booked`: the carrier holds it now; `already-booked`: an
 * earlier call booked it (nothing was sent); `no-carrier`: the `real_time_delivery` strategy
 * does not apply (no fleet is on for the Market, or none can carry the order); `refused`: every
 * fleet that could carry it said no; `unknown`: a fleet that cannot dedupe a repeated booking
 * went quiet, so the order may be booked there (never repeated, never given to another fleet).
 * In these three cases the seller does nothing: the order needs the platform's attention, and
 * ordering records that state.
 */
export type CarrierBookingOutcome =
  'booked' | 'already-booked' | 'no-carrier' | 'refused' | 'unknown';

/** The progress of a carrier delivery as shipping tracks it (see the booking rules). */
export type CarrierDeliveryProgress =
  'booked' | 'picked-up' | 'delivered' | 'exception' | 'cancelled';

/**
 * The most seller order ids one {@link ShippingFacade.carrierProgressOf} call takes, after
 * duplicates are removed: the admin lists' largest page (ordering's `MAX_PAGE_SIZE`).
 */
export const MAX_CARRIER_PROGRESS_IDS = 100;

/** The most seller order ids one {@link ShippingFacade.deliveryCostsOf} call takes. */
export const MAX_DELIVERY_COST_IDS = 100;

/** A seller order's carrier delivery, for `ordering` to record the shipment and the delivery. */
export interface CarrierShipment {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The name of the fleet that carries it, from the Market's settings. */
  readonly carrierName: string;
  /** The carrier's id of the delivery: the tracking reference. */
  readonly trackingRef: string;
  /** The fleet's tracking link for the buyer: a plain https URL, or null when it gave none. */
  readonly trackingUrl: string | null;
  readonly progress: CarrierDeliveryProgress;
}

export type CarrierDeliveryFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields?: readonly { path: string; code: string }[];
    }
  /** The carrier or a read is out of reach: the caller retries later; nothing was booked. */
  | { readonly code: 'shipping.carrier-unavailable' }
  | { readonly code: 'shipping.carrier-delivery-not-found' }
  /** A rebook of a delivery that is still moving (booked, picked up or delivered). */
  | { readonly code: 'shipping.rebook-not-allowed' };

/** The courier that was asked for a delivery and never answered, and when (ISO 8601, UTC). */
export interface UnansweredCourierTry {
  readonly fleet: string;
  readonly askedAt: string;
}

export type ClearCarrierAttemptFailure =
  | CarrierDeliveryFailure
  /** The try to forget is this one, not the one named (or none was named): nothing changed. */
  | { readonly code: 'shipping.carrier-attempt-open'; readonly openTry: UnansweredCourierTry };

/**
 * Where the buyer's order goes, as a quote takes it: the postcode of a saved address, and its
 * suburb and region (never a name, a street or free text typed for the occasion).
 */
export interface QuoteDropoff {
  readonly postcode: string;
  readonly locality: string | null;
  readonly region: string | null;
}

/** One seller order a quote is asked for. */
export interface QuoteSeller {
  readonly sellerId: Id<'Seller'>;
  readonly itemCount: number;
  /** The seller order's goods total in minor units of the Market currency, for fleet limits. */
  readonly declaredValueMinor: number;
  /** What the catalog says about each line (weight, size, temperature, dangerous goods). */
  readonly goods: readonly DeliveryGoods[];
}

export type QuoteFailure =
  | ShippingFailure
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    };

/** What `chargeDelivery` can refuse besides the usual failures. */
export type ChargeFailure =
  | ShippingFailure
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The quote id is unknown, or it is another buyer's, seller's, method's or address's. */
  | { readonly code: 'shipping.quote-not-found' }
  /** No fleet can carry the order, or none gave a price now. */
  | { readonly code: 'shipping.quote-unavailable' }
  /** The quote the buyer saw had expired and the price is now `quote`: the buyer confirms it. */
  | { readonly code: 'shipping.quote-changed'; readonly quote: QuotedDelivery };

/** What `recordFleetFee` can refuse. */
export type FleetFeeFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  /** The fleet holds no booking of this seller order (yet): report again later. */
  | { readonly code: 'shipping.carrier-delivery-not-found' }
  | { readonly code: 'shipping.unavailable' };

/**
 * What `ordering` calls at checkout and `cart` calls on a read. Each method takes the caller's `CallContext` unchanged.
 */
export interface ShippingFacade {
  /**
   * For each asked seller of the signed-in buyer's checkout (at most 10): the delivery methods open
   * now with the reason for each that is not, and the price of every delivering method that is
   * open: the fleet the router picks, its quote, the Market's margin and what the buyer pays, in
   * the Market currency and stored, so checkout charges it and never a price the client sends. A
   * method no fleet can carry is `no-fleet`; one whose fleets gave no usable price now is
   * `failed`. A quote that holds (10 minutes, never past the fleet's expiry) is reused for the
   * same buyer, seller, method and address. Rule `own-resources`; only the postcodes and places of
   * validated or saved addresses go to a fleet (SHP-02/03). Delivery models, package 5.
   */
  quoteDeliveries(
    context: CallContext,
    request: { readonly sellers: readonly QuoteSeller[]; readonly dropoff: QuoteDropoff },
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerDeliveryQuotes>, QuoteFailure>>;

  /**
   * The delivery price checkout charges for one seller order. With the `quoteId` the buyer saw,
   * that stored quote while it holds; once it stopped holding, fleets are asked again and, when
   * the price is not the one the buyer saw, `shipping.quote-changed` carries the new quote and
   * nothing is charged. Without a `quoteId` the quote that holds is charged, or a new one is asked.
   * Rule `own-resources`, under the customer's context.
   */
  chargeDelivery(
    context: CallContext,
    request: {
      readonly seller: QuoteSeller;
      readonly method: string;
      readonly quoteId: string | null;
      readonly dropoff: QuoteDropoff;
    },
  ): Promise<Result<QuotedDelivery, ChargeFailure>>;

  /**
   * Records a fee a fleet charged the PLATFORM for a delivery (cancel, waiting, return) in the
   * fleet-fee ledger, once by the fleet's own id of the fee (`externalRef`): a repeat answers
   * `duplicate`. This is the hook the fleet adapters call when their webhook or invoice reports a
   * fee. The buyer is never charged these. `amount` is a string of minor units in the Market
   * currency, above zero; `occurredAt` an ISO instant. The seller order must have a booking with
   * that fleet. Rule `system`.
   */
  recordFleetFee(
    context: CallContext,
    report: {
      readonly fleet: string;
      readonly sellerOrderId: string;
      readonly reason: 'cancel' | 'waiting' | 'return' | 'other';
      readonly amount: string;
      readonly externalRef: string;
      readonly occurredAt: string;
    },
  ): Promise<Result<'recorded' | 'duplicate', FleetFeeFailure>>;

  /**
   * The asked sellers (at most 100 distinct ids) that have an approved pickup address: those whose
   * buyer may choose in-person pickup (delivery models, package 2). Rule `own-resources`, for
   * checkout under the customer's context. A failed read is `shipping.unavailable`: callers fail
   * closed and never read it as "no pickup".
   */
  pickupAvailability(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, ShippingFailure>>;

  /**
   * The delivery methods each asked seller (at most 100 distinct ids) offers right now, with the
   * reason for every one that is not: `platform-off` (the Market switched the method off),
   * `seller-unsupported` (an admin did not give it to this seller), `past-cut-off` (same day,
   * after today's cut-off in the seller's zone) and `no-pickup-address` (pickup without an
   * approved pickup address). The answer carries the cut-off and the scheduled days and window
   * length for a screen. Public configuration: the same answer for every caller. A failed read
   * is `shipping.unavailable`: callers fail closed and never read it as "everything is open".
   * Delivery models, package 4.
   */
  deliveryAvailability(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerDeliveryAvailability>, ShippingFailure>>;

  /**
   * Whether one seller order may be delivered the way the buyer chose: the method is open now
   * for the seller and, for `scheduled`, the window (ISO UTC instants) starts in the future, no
   * later than the Market's days ahead and lasts the configured length. `reason` says why not
   * (the codes above, or `window-in-past`, `window-too-far`, `window-length`, `window-missing`).
   * `ordering`'s delivery-method policy asks this at checkout. Fails closed like the read above.
   */
  deliveryChoice(
    context: CallContext,
    request: {
      readonly sellerId: Id<'Seller'>;
      readonly method: string;
      readonly window: { readonly start: string; readonly end: string } | null;
    },
  ): Promise<
    Result<
      {
        readonly allowed: boolean;
        readonly reason: ChoiceRefusal | null;
        /** Minutes the Market gives a seller to get a paid order ready (seller health). */
        readonly readyPrepMinutes: number;
      },
      ShippingFailure
    >
  >;

  /**
   * What the buyer pays for a delivery whose fleet quote is `quote` (in the Market currency): the
   * quote plus the Market's margin, rounded up to its step. `margin` is what the platform adds
   * (the rounding included), so `total` = `quote` + `margin`. For checkout (package 5), under the
   * customer's context. `validation.failed` for a quote in another currency or a negative one.
   */
  priceDelivery(
    context: CallContext,
    quote: Money,
  ): Promise<Result<PricedDelivery, ShippingFailure>>;

  /**
   * Whether the Market delivers to the postcode: in a ServiceArea open for delivery. Anyone may
   * ask (the areas are public configuration). `validation.failed` for a postcode that is not 1
   * to 16 printable characters.
   */
  deliversTo(context: CallContext, postcode: string): Promise<Result<boolean, ShippingFailure>>;

  /**
   * The `real_time_delivery` FulfillmentStrategy (SHP-02/03): books the seller order with the
   * Market's real-time carrier when it applies, idempotent by the seller order id (the carrier's
   * `externalReference`). Rule `system`, for ordering's handlers of `ordering.order-paid.v1` (scheduled) and `ordering.seller-order-ready.v1` (instant, same day).
   * `shipping.carrier-unavailable` means try again later.
   */
  bookCarrierDelivery(
    context: CallContext,
    request: CarrierDeliveryRequest,
  ): Promise<Result<CarrierBookingOutcome, CarrierDeliveryFailure>>;

  /**
   * Books another fleet for a seller order whose delivery failed or was cancelled, or that no fleet
   * took (Fulfilment phase 6). Rule `system`, for ordering's admin command. The old booking is
   * closed first (the fleet is asked to drop it) and stays as history; the router never offers a
   * fleet that already held a booking of the seller order. The platform absorbs what the new fleet
   * costs above what the buyer was charged, flagged when it passes the Market's cap. Answers like
   * {@link bookCarrierDelivery}; `shipping.rebook-not-allowed` when the delivery is still moving.
   */
  rebookCarrierDelivery(
    context: CallContext,
    request: CarrierDeliveryRequest,
  ): Promise<Result<CarrierBookingOutcome, CarrierDeliveryFailure>>;

  /**
   * Forgets the try a courier never answered, once an admin asked it and it holds nothing, so that
   * another courier can be booked. Rule `permissions [ordering.order.delivery-check]`, under the
   * admin's own context. `asked` names the try the admin asked about; when the open one is another,
   * or none is named, `shipping.carrier-attempt-open` says which it is. So the admin always knows
   * the courier, and an old answer never clears a newer try. `shipping.rebook-not-allowed` while a
   * delivery of it still moves. Audited. Books and cancels nothing; a repeat changes nothing.
   */
  clearCarrierAttempt(
    context: CallContext,
    sellerOrderId: string,
    asked: unknown,
  ): Promise<Result<'cleared', ClearCarrierAttemptFailure>>;

  /**
   * The carrier delivery of a seller order behind `shipping.carrier-delivery-progressed.v1`.
   * Rule `system`. A seller order without one is `shipping.carrier-delivery-not-found`.
   */
  carrierShipment(
    context: CallContext,
    sellerOrderId: string,
  ): Promise<Result<CarrierShipment, CarrierDeliveryFailure>>;

  /**
   * The tracking links of the carrier deliveries of some seller orders of one order, for the
   * buyer's own order page, keyed by seller order id: only a plain https link, only for seller
   * orders that have a carrier delivery with one that belongs to `orderId`. Rule `own-resources`:
   * `ordering` asks under the signed-in customer's context for ids it has just read from that
   * customer's own order, and shipping refuses any actor that is not a customer and any booking
   * of another order. Not exposed over HTTP. A failed read is `shipping.unavailable`: the page
   * shows no link.
   */
  carrierTrackingLinks(
    context: CallContext,
    orderId: string,
    sellerOrderIds: readonly string[],
  ): Promise<Result<ReadonlyMap<string, string>, ShippingFailure>>;

  /**
   * The seller orders of one order that their courier will bring late, keyed by seller order id,
   * with when each was due, when it is now expected and the delivery's zone: for the buyer's own
   * order page and the seller's. One on time, over, or without a carrier delivery is absent. Rule
   * `own-resources`: `ordering` asks under the customer's or the seller's own context for ids it
   * has just read as theirs; shipping refuses any other actor and answers nothing for a booking of
   * another order or another seller. Not exposed over HTTP. A failed read is
   * `shipping.unavailable`: the page shows no delay.
   */
  deliveryDelays(
    context: CallContext,
    orderId: string,
    sellerOrderIds: readonly string[],
  ): Promise<Result<ReadonlyMap<string, DeliveryDelayView>, ShippingFailure>>;

  /**
   * Where the real-time carrier deliveries of some seller orders stand, for an admin list (the
   * Shipments list's carrier progress), keyed by seller order id. Each value holds exactly
   * `fleet` (the fleet that holds the booking), `progress`, `carrierStatus` (the carrier's last
   * raw code, or null when it is not of the shape `^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$`), `updatedAt` (when
   * the PLATFORM recorded the last change of progress or status, not the carrier's event time),
   * `proofOfDelivery` and `delay` (the fleet will be late, with the new time and its zone). Never
   * the carrier reference or the tracking link. A seller order
   * without a carrier booking, or of another Market, is absent. Duplicates are removed; more
   * than {@link MAX_CARRIER_PROGRESS_IDS} distinct ids, or one that is not an id, is
   * `validation.failed`. Rule `permissions [shipping.carrier-delivery.view]` under the admin's
   * own context: an admin without the key gets `access.denied`, and a seller or customer never
   * holds it. One read; a failed read is `shipping.unavailable`. Not exposed over HTTP.
   */
  carrierProgressOf(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, CarrierProgressView>, ShippingFailure>>;

  /**
   * What the platform paid fleets beyond the buyer's delivery quote, for an admin list (the
   * Delivery costs list), keyed by seller order id: the fallback booking (the fleet that took
   * over, its price, what the platform absorbed, the cap, whether it passed it) and the sum of the
   * fees fleets charged. A seller order with neither, or of another Market, is absent. Duplicates
   * are removed; more than {@link MAX_DELIVERY_COST_IDS} distinct ids, or one that is not an id, is
   * `validation.failed`. Rule `permissions [shipping.carrier-delivery.view]` under the admin's own
   * context: an admin without the key gets `access.denied`. One read; a failed read is
   * `shipping.unavailable`. Not exposed over HTTP.
   */
  deliveryCostsOf(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, DeliveryCostView>, ShippingFailure>>;

  /**
   * The courier and fleet cost of ONE seller order's carrier delivery, for the delivery section
   * of the admin order page: the fleet, progress, the carrier's raw status code, the carrier
   * reference and tracking link, whether proof of delivery exists and its method, a
   * delay with the new time, when the platform recorded the
   * last change, and (when another fleet than the charged one holds the booking) what the
   * platform absorbs against the Market's cap, plus the fees fleets charged the platform. A
   * seller order without a booking, or of another Market, answers `null`. Rule `permissions
   * [shipping.carrier-delivery.view, ordering.order.view]` under the admin's own context: the
   * carrier reference and tracking link never reach an admin who cannot open the order. One
   * read; a failed read is `shipping.unavailable`. Not exposed over HTTP.
   */
  adminCarrierDetail(
    context: CallContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<Result<AdminCarrierDetailView | null, ShippingFailure>>;

  /**
   * Asks the carrier to drop the delivery of a seller order that is not picked up yet. Rule
   * `system`, for ordering when an order is cancelled after payment. `cancelled`: the carrier
   * dropped it now or before; `not-cancellable`: already picked up, delivered or failed;
   * `none`: the seller order has no carrier delivery; `unknown`: the fleet cannot dedupe, so its
   * refusal does not say whether the delivery is still booked (an admin checks).
   */
  cancelCarrierDelivery(
    context: CallContext,
    sellerOrderId: string,
  ): Promise<Result<'cancelled' | 'not-cancellable' | 'none' | 'unknown', CarrierDeliveryFailure>>;

  /**
   * Tells the fleet that holds the seller order's delivery that the parcel is ready for the courier.
   * Rule `system`, for ordering when the seller marks the order ready. `not-needed`: there is no
   * delivery waiting for its pickup, its fleet takes no such signal, or it is too late for one. A
   * repeat is harmless. `shipping.carrier-unavailable` means try again later.
   */
  signalCarrierReady(
    context: CallContext,
    sellerOrderId: string,
  ): Promise<Result<'signalled' | 'not-needed', CarrierDeliveryFailure>>;
}

/** Nest token of the {@link ShippingFacade}, provided and exported by `ShippingModule`. */
export const SHIPPING_FACADE = Symbol('SHIPPING_FACADE');
