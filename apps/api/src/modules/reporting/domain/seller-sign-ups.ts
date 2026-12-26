import type { Temporal } from '@mondapac/shared-kernel';
import { MIN_COUNT_BASE, ratioBp } from './admin-kpi';

// The seller sign-up funnel (seller sign-up 4.2). Only sign-ups with an emailed code are counted:
// not invited sellers, and not an address that turned out to have an account.

/** The stages, in order. A sign-up reached one when it also reached every stage before it. */
export const SELLER_SIGN_UP_STAGES = [
  'started',
  'emailProven',
  'business',
  'store',
  'address',
  'submitted',
  'approved',
  'firstProduct',
  'firstSale',
] as const;
export type SellerSignUpStage = (typeof SELLER_SIGN_UP_STAGES)[number];

/** How long a sign-up is kept: the longest range Analytics shows is 13 months. */
export const SELLER_SIGN_UP_RETENTION = { months: 14 } as const;

/** What only the seller's own modules know; null = not yet. */
export interface SellerProgressTimes {
  readonly business: Temporal.Instant | null;
  readonly store: Temporal.Instant | null;
  readonly address: Temporal.Instant | null;
  readonly submitted: Temporal.Instant | null;
  readonly approved: Temporal.Instant | null;
  readonly firstProduct: Temporal.Instant | null;
  readonly firstSale: Temporal.Instant | null;
}

/** When a sign-up first reached each stage; null = not yet. */
export interface SellerSignUpTimes extends SellerProgressTimes {
  readonly started: Temporal.Instant;
  readonly emailProven: Temporal.Instant | null;
}

export interface SellerSignUpStageFigures {
  readonly stage: SellerSignUpStage;
  readonly count: number;
  /** Of all that started, basis points; null below {@link MIN_COUNT_BASE} started. */
  readonly ofStartedBp: number | null;
  /** Of the stage before, basis points; null for the first stage and below the same minimum. */
  readonly ofPreviousBp: number | null;
  /** The median time from the stage before; null for the first stage and below the minimum. */
  readonly medianSeconds: number | null;
}

export interface SellerSignUpFunnel {
  readonly stages: readonly SellerSignUpStageFigures[];
  /** The median time from the start to the details sent for review; null below the minimum. */
  readonly startToSubmittedSeconds: number | null;
}

/**
 * The times already kept, with those newly known filled in; null when nothing is new. A time once
 * kept is never moved: it is the first.
 */
export function filledIn(
  kept: SellerProgressTimes,
  known: Partial<SellerProgressTimes>,
): SellerProgressTimes | null {
  const next = {
    business: kept.business ?? known.business ?? null,
    store: kept.store ?? known.store ?? null,
    address: kept.address ?? known.address ?? null,
    submitted: kept.submitted ?? known.submitted ?? null,
    approved: kept.approved ?? known.approved ?? null,
    firstProduct: kept.firstProduct ?? known.firstProduct ?? null,
    firstSale: kept.firstSale ?? known.firstSale ?? null,
  };
  const stages = Object.keys(next) as (keyof SellerProgressTimes)[];
  return stages.some((stage) => kept[stage] === null && next[stage] !== null) ? next : null;
}

/**
 * The funnel of `started` sign-ups, of which `proven` are those whose email was proven, as they stand
 * now. Steps can end in any order, so a stage is reached once it and all before it are, at the latest
 * of their times: a count never grows and a time is never negative.
 */
export function sellerSignUpFunnelOf(
  started: number,
  proven: readonly SellerSignUpTimes[],
): SellerSignUpFunnel {
  const later = SELLER_SIGN_UP_STAGES.slice(1);
  const waits = later.map((): number[] => []);
  const toSubmitted: number[] = [];
  for (const signUp of proven) {
    const start = signUp.started.epochMilliseconds;
    let previous = start;
    for (const [index, stage] of later.entries()) {
      const at = signUp[stage];
      if (at === null) break;
      const reached = Math.max(previous, at.epochMilliseconds);
      waits[index]!.push(reached - previous);
      if (stage === 'submitted') toSubmitted.push(reached - start);
      previous = reached;
    }
  }
  const counts = [started, ...waits.map((times) => times.length)];
  return {
    stages: SELLER_SIGN_UP_STAGES.map((stage, index) => ({
      stage,
      count: counts[index]!,
      ofStartedBp: shareBp(counts[index]!, started),
      ofPreviousBp: index === 0 ? null : shareBp(counts[index]!, counts[index - 1]!),
      medianSeconds: index === 0 ? null : medianSeconds(waits[index - 1]!),
    })),
    startToSubmittedSeconds: medianSeconds(toSubmitted),
  };
}

const shareBp = (part: number, whole: number): number | null =>
  whole < MIN_COUNT_BASE ? null : ratioBp(part, whole);

/** The middle value, or the mean of the two in the middle, in whole seconds. */
function medianSeconds(milliseconds: readonly number[]): number | null {
  if (milliseconds.length < MIN_COUNT_BASE) return null;
  const sorted = [...milliseconds].sort((a, b) => a - b);
  const upper = Math.floor(sorted.length / 2);
  const middle =
    sorted.length % 2 === 1 ? sorted[upper]! : (sorted[upper - 1]! + sorted[upper]!) / 2;
  return Math.round(middle / 1000);
}
