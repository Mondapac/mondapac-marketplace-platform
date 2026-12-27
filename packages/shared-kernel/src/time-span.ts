import { Temporal } from './time';

/** `[from, to)`; `to` is null while it still lasts. */
export interface TimeSpan {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant | null;
}

/** One step of an on/off history: from `at` on, the state is `on`. */
export interface OnOffStep {
  readonly at: Temporal.Instant;
  readonly on: boolean;
}

const later = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;

const before = (a: Temporal.Instant, b: Temporal.Instant | null): boolean =>
  b === null || Temporal.Instant.compare(a, b) < 0;

/**
 * The spans in which an on/off history was on, none of them before `from`: ascending, apart and
 * never empty. The steps come in the order they happened; before the first one the state was off. A
 * step dated before the one it follows takes that one's time, so the spans never overlap.
 */
export function spansOn(steps: readonly OnOffStep[], from: Temporal.Instant): readonly TimeSpan[] {
  const spans: TimeSpan[] = [];
  let open: Temporal.Instant | null = null;
  let last = from;
  for (const { at, on } of steps) {
    last = later(last, at);
    if (on) {
      open ??= last;
    } else if (open !== null) {
      if (before(open, last)) spans.push(Object.freeze({ from: open, to: last }));
      open = null;
    }
  }
  if (open !== null) spans.push(Object.freeze({ from: open, to: null }));
  return spans;
}

/** The time two lists of spans have in common. Both ascending and apart, and so is the answer. */
export function intersectSpans(
  a: readonly TimeSpan[],
  b: readonly TimeSpan[],
): readonly TimeSpan[] {
  const common: TimeSpan[] = [];
  let [i, j] = [0, 0];
  while (i < a.length && j < b.length) {
    const [x, y] = [a[i]!, b[j]!];
    const from = later(x.from, y.from);
    const xFirst = x.to !== null && (y.to === null || Temporal.Instant.compare(x.to, y.to) <= 0);
    const to = xFirst ? x.to : y.to;
    if (before(from, to)) common.push(Object.freeze({ from, to }));
    if (xFirst) i += 1;
    else j += 1;
  }
  return common;
}

/**
 * The time from `from` on that none of the given spans covers: ascending, apart and never empty. The
 * given ones may come in any order and overlap; an empty one covers nothing.
 */
export function spansOutside(
  covered: readonly TimeSpan[],
  from: Temporal.Instant,
): readonly TimeSpan[] {
  const ordered = covered
    .filter((span) => before(span.from, span.to))
    .sort((a, b) => Temporal.Instant.compare(a.from, b.from));
  const spans: TimeSpan[] = [];
  let open = from;
  for (const span of ordered) {
    if (before(open, span.from)) spans.push(Object.freeze({ from: open, to: span.from }));
    if (span.to === null) return spans;
    open = later(open, span.to);
  }
  spans.push(Object.freeze({ from: open, to: null }));
  return spans;
}
