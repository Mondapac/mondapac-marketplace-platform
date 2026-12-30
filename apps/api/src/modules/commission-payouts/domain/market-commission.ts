import type { Temporal } from '@mondapac/shared-kernel';
import type { ExclusiveCommissionRule } from './commission';

// The Market's commission values as dated versions (ADR-0077). A version is in force from its start
// until the next one starts; which one that is, is worked out at an instant and never stored.

/** One value and the instant it starts at; null: the first value, in force before every other. */
export interface DatedValue<T> {
  readonly startsAt: Temporal.Instant | null;
  readonly value: T;
  /** When an admin decided it; absent when the reader does not know. */
  readonly decidedAt?: Temporal.Instant;
}

/** Every uncancelled version of a Market, started or still to come. Each list starts with a first value. */
export interface MarketCommission {
  /** The rate of a seller without a rate of its own, in basis points. */
  readonly generalRate: readonly DatedValue<number>[];
  /** The lower commission on a seller's exclusive customers; null: none. */
  readonly exclusiveRule: readonly DatedValue<ExclusiveCommissionRule | null>[];
}

/**
 * The value in force at `at`: the one with the latest start not after it. A list without a first value
 * is damaged, and a rate is never guessed.
 */
export function valueAt<T>(versions: readonly DatedValue<T>[], at: Temporal.Instant): T {
  let found: DatedValue<T> | null = null;
  for (const version of versions) {
    const { startsAt } = version;
    if (startsAt !== null && startsAt.epochMilliseconds > at.epochMilliseconds) continue;
    if (found === null || startOf(version) > startOf(found)) found = version;
  }
  if (found === null) throw new Error('commission-payouts.market-commission-invalid');
  return found.value;
}

/** When the value in force at `at` ends: the first start after it, or null when nothing is scheduled. */
export function nextStartAfter(
  versions: readonly DatedValue<unknown>[],
  at: Temporal.Instant,
): Temporal.Instant | null {
  let next: Temporal.Instant | null = null;
  for (const { startsAt } of versions) {
    if (startsAt === null || startsAt.epochMilliseconds <= at.epochMilliseconds) continue;
    if (next === null || startsAt.epochMilliseconds < next.epochMilliseconds) next = startsAt;
  }
  return next;
}

const startOf = ({ startsAt }: DatedValue<unknown>): number =>
  startsAt === null ? -Infinity : startsAt.epochMilliseconds;
