import type { Temporal } from '@mondapac/shared-kernel';
import { MIN_COUNT_BASE, MIN_MONEY_BASE } from './admin-kpi';
import { marketDayOf, type MarketDay } from './facts';
import { delta, type Delta } from './period';

// "Today so far" on the admin dashboard: the Market's day up to now, against the same weekday a week
// earlier up to the same time on the clock. The KPI cards' `today` is another comparison (with the
// whole of yesterday) and stays as it is.

/** One day up to an instant. `before` is null for today: everything recorded on it counts. */
export interface DaySoFar {
  readonly day: MarketDay;
  readonly before: Temporal.Instant | null;
}

export interface TodayWindow {
  /** The Market's IANA zone: the clock of both days and of `until`. */
  readonly timezone: string;
  /** When the figures were read: what "so far" means. */
  readonly until: Temporal.Instant;
  readonly today: DaySoFar;
  /** The same weekday a week earlier, up to the same local time (excluded). */
  readonly lastWeek: { readonly day: MarketDay; readonly before: Temporal.Instant };
}

/**
 * The window of `now` in the Market's zone. A week is seven calendar days and the time is the one on
 * the clock, so a daylight-saving change in between moves the instant by its hour. When that day
 * skipped the clock time, it is read as the clock would have shown it (02:30 becomes 03:30); when it
 * had the time twice, the first one is taken. Both are as long after midnight as an ordinary 02:30.
 */
export function todayWindowOf(now: Temporal.Instant, zone: string): TodayWindow {
  const local = now.toZonedDateTimeISO(zone).toPlainDateTime();
  const before = local
    .subtract({ days: 7 })
    .toZonedDateTime(zone, { disambiguation: 'compatible' })
    .toInstant();
  return {
    timezone: zone,
    until: now,
    today: { day: marketDayOf(now, zone), before: null },
    lastWeek: { day: local.toPlainDate().subtract({ days: 7 }).toString() as MarketDay, before },
  };
}

/** A figure of today so far and of the same time last week. */
export interface TodayFigure<T extends bigint | number> {
  readonly value: T;
  readonly previous: T;
  /** `na` when no percentage is given, for {@link naReason}. */
  readonly change: Delta;
  /**
   * `too-few-orders`: under 5 paid seller orders on a side (early in the day, or a quiet one);
   * `small-base`: enough orders, but last week's figure itself is too small. Null with a percentage.
   */
  readonly naReason: 'too-few-orders' | 'small-base' | null;
}

const NA: Delta = { value: 0, direction: 'flat', state: 'na' };

/**
 * A percentage only with at least {@link MIN_COUNT_BASE} paid seller orders on BOTH sides, and on a
 * base the KPI cards accept too (`minBase`). The values are always given.
 */
function figure<T extends bigint | number>(
  value: T,
  previous: T,
  orders: { readonly now: number; readonly before: number },
  minBase: T,
): TodayFigure<T> {
  if (Math.min(orders.now, orders.before) < MIN_COUNT_BASE) {
    return { value, previous, change: NA, naReason: 'too-few-orders' };
  }
  const change = delta(value, previous, minBase);
  return { value, previous, change, naReason: change.state === 'na' ? 'small-base' : null };
}

/** The paid seller orders of a {@link DaySoFar} and their goods with tax, before refunds (GMV). */
export interface SalesSoFar {
  readonly sellerOrders: number;
  readonly goodsAmount: bigint;
}

export const todaySalesOf = (now: SalesSoFar, before: SalesSoFar): TodayFigure<bigint> =>
  figure(
    now.goodsAmount,
    before.goodsAmount,
    { now: now.sellerOrders, before: before.sellerOrders },
    MIN_MONEY_BASE,
  );

/** The paid seller orders of a {@link DaySoFar}, and the checkouts that were a buyer's first. */
export interface OrdersSoFar {
  readonly sellerOrders: number;
  /** Distinct orders known to be the buyer's first; an unknown flag is not counted as first. */
  readonly firstTimeBuyers: number;
}

export interface TodayOrders {
  readonly orders: TodayFigure<number>;
  readonly firstTimeBuyers: TodayFigure<number>;
}

export function todayOrdersOf(now: OrdersSoFar, before: OrdersSoFar): TodayOrders {
  const sellerOrders = { now: now.sellerOrders, before: before.sellerOrders };
  return {
    orders: figure(now.sellerOrders, before.sellerOrders, sellerOrders, MIN_COUNT_BASE),
    firstTimeBuyers: figure(
      now.firstTimeBuyers,
      before.firstTimeBuyers,
      sellerOrders,
      MIN_COUNT_BASE,
    ),
  };
}
