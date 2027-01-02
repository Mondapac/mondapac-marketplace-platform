import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CarrierBooking } from '../../domain/carrier-booking';
import type { CarrierProgressRecord } from '../../domain/carrier-progress';
import type { FleetBoardBooking, FleetBoardFeedTimes } from '../../domain/fleet-board';
import type { FleetCode } from '../../domain/fleet';

/** A booking that was sent to a fleet and never answered. */
export interface OpenAttempt {
  readonly fleet: FleetCode;
  readonly at: Temporal.Instant;
}

/**
 * The carrier bookings of one Market (`shipping.carrier_bookings`) and the carrier webhook events
 * already taken (`shipping.carrier_events`). Every method runs inside the caller's unit of work
 * and is scoped by the Market.
 */
export interface CarrierBookingRepository {
  findBySellerOrder(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<CarrierBooking | null>;

  /**
   * The progress columns of the bookings of the given seller orders (at most 100 distinct ids)
   * in ONE read: the ids of the seller order and the seller, fleet, progress, carrier status,
   * `updatedAt`, `podRecordedAt` and the delay only, never the carrier reference or the tracking link. A seller order
   * without a booking, or another Market's, is absent.
   */
  progressOfSellerOrders(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<CarrierProgressRecord[]>;

  /**
   * What the admin Fleet board reads: the bookings still active or changed since `since` (columns
   * for the board only: never a reference, a link or a name), and the last webhook and poll time per
   * fleet. At most 20,000 bookings, newest change first.
   */
  fleetBoardData(
    market: MarketContext,
    since: Temporal.Instant,
  ): Promise<{ bookings: FleetBoardBooking[]; feed: FleetBoardFeedTimes }>;

  /**
   * Every fleet that ever held a booking of the seller order, the live one and those an admin
   * closed (rebook). A fleet that books once per external reference would hand the old delivery
   * back, so a rebook never offers one of them.
   */
  fleetsHeld(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<FleetCode[]>;

  /**
   * Closes a booking an admin replaced (`superseded_at`); `stale` when it was closed already. The
   * booking stays as history and is no longer the seller order's live booking.
   */
  supersede(
    market: MarketContext,
    bookingId: Id<'CarrierBooking'>,
    at: Temporal.Instant,
  ): Promise<'superseded' | 'stale'>;

  /** The booking a fleet holds under its own id of the delivery (a webhook names that id). */
  findByCarrierReference(
    market: MarketContext,
    fleet: FleetCode,
    carrierReference: string,
  ): Promise<CarrierBooking | null>;

  /**
   * The same, also when an admin replaced the booking since: what the fleet charges for it still is
   * the platform's cost.
   */
  findChargeable(
    market: MarketContext,
    fleet: FleetCode,
    carrierReference: string,
  ): Promise<CarrierBooking | null>;

  /**
   * Up to `limit` bookings of `fleet` that are not final (booked or picked up), the ones the poll
   * asked least recently first (never asked before all).
   */
  listOpen(market: MarketContext, fleet: FleetCode, limit: number): Promise<CarrierBooking[]>;

  /** Notes that the poll asked the fleet about a booking; no version change, no event. */
  markPolled(
    market: MarketContext,
    bookingId: Id<'CarrierBooking'>,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Stores a new booking; `exists` when the seller order already has one (nothing changes). */
  insert(market: MarketContext, booking: CarrierBooking): Promise<'inserted' | 'exists'>;

  /** Stores a change when the stored version is still `expectedVersion`. */
  save(
    market: MarketContext,
    booking: CarrierBooking,
    expectedVersion: number,
  ): Promise<'saved' | 'conflict'>;

  /**
   * The fleet a booking was started with and never completed or cleared, or null. A row means the
   * order may already be booked there (the answer was lost).
   */
  findAttempt(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<FleetCode | null>;

  /** The same note with when the booking was sent, which tells two tries at one fleet apart. */
  openAttempt(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<OpenAttempt | null>;

  /** Notes that a booking is about to be sent to `fleet` (replacing an earlier attempt). */
  markAttempt(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    fleet: FleetCode,
    at: Temporal.Instant,
  ): Promise<void>;

  /** Removes the note: the booking exists, or the fleet answered that nothing was booked. */
  clearAttempt(market: MarketContext, sellerOrderId: Id<'SellerOrder'>): Promise<void>;

  /** Removes exactly this note; false when another try has replaced it, or it is gone. */
  forgetAttempt(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    attempt: OpenAttempt,
  ): Promise<boolean>;

  /** Takes a webhook event once by its id: `duplicate` when it was taken before. */
  recordEvent(
    market: MarketContext,
    event: {
      readonly eventId: string;
      readonly carrier: string;
      readonly receivedAt: Temporal.Instant;
    },
  ): Promise<'recorded' | 'duplicate'>;
}

export const CARRIER_BOOKING_REPOSITORY = Symbol('CARRIER_BOOKING_REPOSITORY');
