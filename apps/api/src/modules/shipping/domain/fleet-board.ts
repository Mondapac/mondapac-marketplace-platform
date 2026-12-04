import type { Temporal } from '@mondapac/shared-kernel';
import type { CarrierProgress } from './carrier-booking';
import { POLLED_FLEETS, type FleetCode } from './fleet';

// The admin Fleet board (Fulfilment phase 5): for each fleet, how its deliveries are going. Read
// only, from shipping's own bookings and webhook events; no other module's data. Pure rules.

/** The periods of the board: since the start of the Market's day, or the last seven days. */
export const FLEET_BOARD_RANGES = ['today', '7d'] as const;
export type FleetBoardRange = (typeof FLEET_BOARD_RANGES)[number];

/** What the board reads of one booking. */
export interface FleetBoardBooking {
  readonly fleet: FleetCode;
  readonly progress: CarrierProgress;
  readonly createdAt: Temporal.Instant;
  /** The last change of the booking (the platform's clock, not the carrier's). */
  readonly updatedAt: Temporal.Instant;
  /** The last time the platform polled the fleet for this booking; null for a push-only fleet. */
  readonly polledAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
}

export interface FleetBoardFeedTimes {
  /** The last signed webhook event taken per fleet code. */
  readonly lastWebhookAt: ReadonlyMap<string, Temporal.Instant>;
  /** The last time the status poll asked a fleet. */
  readonly lastPollAt: ReadonlyMap<string, Temporal.Instant>;
}

/** How a fleet's news reaches the platform: it pushes webhooks, or the platform polls it. */
export type FleetFeed = 'webhook' | 'poll';

export interface FleetBoardRow {
  readonly fleet: FleetCode;
  /** The fleet can carry something in this Market (its capabilities exist). */
  readonly enabled: boolean;
  /** Bookings created in the period. */
  readonly shipments: number;
  /** Booked or picked up, whatever the period. */
  readonly active: number;
  /** Failed, returned or cancelled by the fleet, changed in the period. */
  readonly problems: number;
  /** Active, with no news for longer than the Market's limit. */
  readonly noUpdate: number;
  /** Median minutes from booking to delivery of the deliveries finished in the period; null if none. */
  readonly medianBookedToDeliveredMinutes: number | null;
  readonly feed: FleetFeed;
  /** The last webhook (or poll) time; null when there has been none. */
  readonly lastFeedAt: Temporal.Instant | null;
}

const ACTIVE: readonly CarrierProgress[] = ['booked', 'picked-up'];

/** The median of whole minutes, rounded; null for no values. */
export function medianMinutes(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return Math.round(value);
}

/**
 * One row per fleet of the Market, in the given order. `since` starts the period; a booking counts
 * as having no news when its last change or poll is older than `staleBefore`.
 */
export function fleetBoardRows(input: {
  readonly fleets: readonly { readonly fleet: FleetCode; readonly enabled: boolean }[];
  readonly bookings: readonly FleetBoardBooking[];
  readonly feed: FleetBoardFeedTimes;
  readonly since: Temporal.Instant;
  readonly staleBefore: Temporal.Instant;
}): FleetBoardRow[] {
  const { since, staleBefore } = input;
  const within = (at: Temporal.Instant) => at.epochMilliseconds >= since.epochMilliseconds;
  return input.fleets.map(({ fleet, enabled }) => {
    const mine = input.bookings.filter((booking) => booking.fleet === fleet);
    const active = mine.filter((booking) => ACTIVE.includes(booking.progress));
    const durations = mine
      .filter(
        (booking) =>
          booking.progress === 'delivered' &&
          booking.deliveredAt !== null &&
          within(booking.deliveredAt),
      )
      .map(
        (booking) =>
          (booking.deliveredAt!.epochMilliseconds - booking.createdAt.epochMilliseconds) / 60_000,
      )
      .filter((minutes) => minutes >= 0);
    const feed: FleetFeed = POLLED_FLEETS.includes(fleet) ? 'poll' : 'webhook';
    return {
      fleet,
      enabled,
      shipments: mine.filter((booking) => within(booking.createdAt)).length,
      active: active.length,
      problems: mine.filter(
        (booking) =>
          (booking.progress === 'exception' || booking.progress === 'cancelled') &&
          within(booking.updatedAt),
      ).length,
      // "No news": nothing changed and, for a polled fleet, nothing was asked since. A push-only
      // fleet is judged by its last status change, so the board says "No status change".
      noUpdate: active.filter(
        (booking) =>
          Math.max(booking.updatedAt.epochMilliseconds, booking.polledAt?.epochMilliseconds ?? 0) <
          staleBefore.epochMilliseconds,
      ).length,
      medianBookedToDeliveredMinutes: medianMinutes(durations),
      feed,
      lastFeedAt:
        (feed === 'poll'
          ? input.feed.lastPollAt.get(fleet)
          : input.feed.lastWebhookAt.get(fleet)) ?? null,
    };
  });
}
