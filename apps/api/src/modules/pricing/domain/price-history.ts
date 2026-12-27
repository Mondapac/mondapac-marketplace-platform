import { intersectSpans, Temporal } from '@mondapac/shared-kernel';
import type { Money, TimeSpan } from '@mondapac/shared-kernel';
import { effectivePriceAt, isPriced } from './price-series';
import type { PriceHistoryState } from './price-series';
import { isSpecialPriced, specialEnd } from './special-price';

const DAY_MS = 86_400_000;

/**
 * How many whole days of the given spans (ascending and apart; an open one ends at `now`) the series' effective price (pricing design 4.1: the
 * special in force when below the regular in force, else the regular) was exactly `price`: the
 * fact behind promotions' was-price rule. The time at that price is summed over the spans and
 * floored to whole days of 24 hours, so a window in no zone is measured the same in every Market
 * (a part day never counts). Only records that were in force count: pending, rejected and
 * superseded-before-effect records never do, so the answer is the price buyers saw. A retired
 * series counts until its retirement. Another currency is never the same price: 0.
 */
export function daysAtPrice(
  state: PriceHistoryState,
  price: Money,
  spans: readonly TimeSpan[],
  now: Temporal.Instant,
): number {
  const first = spans[0]?.from;
  if (first === undefined || price.currency !== state.currency) return 0;
  // The price is worked out once for the whole time, then cut to the spans: many spans cost little.
  let atPriceMs = 0;
  for (const { from, to } of intersectSpans(spansAtPrice(state, price, first, now), spans)) {
    atPriceMs += (to ?? now).epochMilliseconds - from.epochMilliseconds;
  }
  return Math.floor(atPriceMs / DAY_MS);
}

/** The spans of `[from, to)` at that price, in one pass over the records in the order of their time. */
function spansAtPrice(
  state: PriceHistoryState,
  price: Money,
  from: Temporal.Instant,
  to: Temporal.Instant,
): readonly TimeSpan[] {
  const end =
    state.retiredAt !== null && Temporal.Instant.compare(state.retiredAt, to) < 0
      ? state.retiredAt
      : to;
  if (Temporal.Instant.compare(from, end) >= 0) return [];
  // The effective price changes only at a record's boundary, so it is constant between two
  // consecutive boundaries and worked out once at each segment's start.
  const cuts = new Map<number, Temporal.Instant>([
    [from.epochMilliseconds, from],
    [end.epochMilliseconds, end],
  ]);
  const cut = (at: Temporal.Instant | null): void => {
    if (at === null) return;
    if (Temporal.Instant.compare(at, from) <= 0 || Temporal.Instant.compare(at, end) >= 0) return;
    cuts.set(at.epochMilliseconds, at);
  };
  const regular = inOrder(
    state.regular.filter((record) => isPriced(record) && record.effectiveFrom !== null),
    (record) => record.effectiveTo,
  );
  const specials = inOrder(state.specials.filter(isSpecialPriced), specialEnd);
  for (const { record, end: until } of [...regular, ...specials]) {
    cut(record.effectiveFrom);
    cut(until);
  }
  const ordered = [...cuts.values()].sort((a, b) => Temporal.Instant.compare(a, b));
  const [regularAt, specialAt] = [walk(regular), walk(specials)];
  const spans: TimeSpan[] = [];
  for (let i = 0; i + 1 < ordered.length; i += 1) {
    const start = ordered[i]!;
    // At most one record of each kind holds at an instant, so the rule needs to see only those two.
    const effective = effectivePriceAt(
      { retiredAt: null, regular: regularAt(start), specials: specialAt(start) },
      start,
    );
    if (effective === null) continue;
    if (effective.amount.currency !== price.currency) continue;
    if (effective.amount.amount !== price.amount) continue;
    spans.push({ from: start, to: ordered[i + 1]! });
  }
  return spans;
}

interface Placed<R> {
  readonly record: R;
  readonly end: Temporal.Instant | null;
}

function inOrder<R extends { readonly effectiveFrom: Temporal.Instant | null }>(
  records: readonly R[],
  endOf: (record: R) => Temporal.Instant | null,
): readonly Placed<R>[] {
  return records
    .map((record) => ({ record, end: endOf(record) }))
    .sort((a, b) => Temporal.Instant.compare(a.record.effectiveFrom!, b.record.effectiveFrom!));
}

/** The record that has not ended at each instant asked, in ascending order; it may not have begun. */
function walk<R>(records: readonly Placed<R>[]): (at: Temporal.Instant) => readonly R[] {
  let next = 0;
  return (at) => {
    for (let end = records[next]?.end; end != null; end = records[next]?.end) {
      if (Temporal.Instant.compare(end, at) > 0) break;
      next += 1;
    }
    const current = records[next];
    return current === undefined ? [] : [current.record];
  };
}
