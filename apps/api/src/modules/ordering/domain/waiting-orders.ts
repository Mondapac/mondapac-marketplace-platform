import { Temporal } from '@mondapac/shared-kernel';
import { acceptanceClockOf, isWithinBusinessHours, type AcceptanceRules } from './acceptance';
import type { DeliveryMethod } from './delivery-method';

// What makes the seller panel ring (panel sound, phase 1): the seller's paid orders still waiting
// to be accepted or rejected. The ring follows these orders, not unread notices: opening a notice
// answers nothing. Pure: no clock, no I/O.

/** The seller's waiting orders of one delivery method, those past their deadline left out. */
export interface WaitingOrdersOfMethod {
  readonly method: DeliveryMethod;
  readonly count: number;
  /** Null when none of them has a deadline. */
  readonly nearestAcceptBy: Temporal.Instant | null;
  readonly newestPaidAt: Temporal.Instant;
}

export interface WaitingOrders {
  /** Whether sellers accept by hand; false: orders are accepted at payment and none waits. */
  readonly manual: boolean;
  /** The orders waiting for an answer whose deadline has not passed. */
  readonly waiting: number;
  /**
   * Those the panel rings for again and again now: every instant and same day order, and the
   * scheduled and pickup ones only inside business hours, when their answer time runs too, unless
   * the platform chose to repeat outside them.
   */
  readonly repeating: number;
  /** The soonest answer deadline of the waiting orders. */
  readonly nearestAcceptBy: Temporal.Instant | null;
  /** When the soonest deadline of the repeating orders is close enough for the reminder sound. */
  readonly remindFrom: Temporal.Instant | null;
  /** When the newest waiting order was paid: a later one is a new order. */
  readonly newestPaidAt: Temporal.Instant | null;
}

const soonest = (instants: readonly (Temporal.Instant | null)[]): Temporal.Instant | null =>
  instants.reduce<Temporal.Instant | null>(
    (best, one) =>
      one !== null && (best === null || Temporal.Instant.compare(one, best) < 0) ? one : best,
    null,
  );

/** Whether any of them follows the business clock, so that the seller's zone is needed. */
export const needsBusinessHours = (groups: readonly WaitingOrdersOfMethod[]): boolean =>
  groups.some((group) => acceptanceClockOf(group.method) === 'business');

/**
 * Puts the groups together at `now`. `sellerZone` is read only when {@link needsBusinessHours};
 * business hours are the seller's (ADR-0005: the owning party's zone). `repeatAll`: every order
 * repeats whatever the Market's hours say, and the zone is not needed: the platform lets orders
 * repeat at any hour (Settings, Order alerts), or the store itself is open now (ADR-0064).
 */
export function waitingOrdersOf(
  groups: readonly WaitingOrdersOfMethod[],
  rules: Pick<AcceptanceRules, 'enabled' | 'businessHours' | 'reminderMinutes'>,
  now: Temporal.Instant,
  sellerZone: string | null,
  repeatAll = false,
): WaitingOrders {
  const open =
    repeatAll ||
    (sellerZone !== null && isWithinBusinessHours(now, rules.businessHours, sellerZone));
  const repeating = groups.filter((group) => open || acceptanceClockOf(group.method) === 'clock');
  const count = (some: readonly WaitingOrdersOfMethod[]) =>
    some.reduce((sum, group) => sum + group.count, 0);
  const remindBy = soonest(repeating.map((group) => group.nearestAcceptBy));
  return {
    manual: rules.enabled,
    waiting: count(groups),
    repeating: count(repeating),
    nearestAcceptBy: soonest(groups.map((group) => group.nearestAcceptBy)),
    remindFrom:
      remindBy === null || rules.reminderMinutes <= 0
        ? null
        : remindBy.subtract({ minutes: rules.reminderMinutes }),
    newestPaidAt: groups.reduce<Temporal.Instant | null>(
      (last, { newestPaidAt }) =>
        last === null || Temporal.Instant.compare(newestPaidAt, last) > 0 ? newestPaidAt : last,
      null,
    ),
  };
}
