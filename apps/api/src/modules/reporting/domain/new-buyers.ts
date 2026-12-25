import { Temporal } from '@mondapac/shared-kernel';
import { averageMinor, MIN_COUNT_BASE, ratioBp } from './admin-kpi';
import type { MarketDay } from './facts';
import { delta, type DayRange, type Delta, type ResolvedPeriod } from './period';

/** What a range of Market days holds of buyers. */
export interface BuyerCounts {
  /** Buyers whose first order was paid in the range: each checkout once, however many sellers. */
  readonly newBuyers: number;
  /** The paid seller orders by whether the order was the buyer's first; `unknown` is not told. */
  readonly firstOrders: number;
  readonly repeatOrders: number;
  readonly unknownOrders: number;
}

/** A new buyer has this many days to come back in. */
export const BOUGHT_AGAIN_DAYS = 30;

/**
 * The group whose return is known: a range as long as the period that ends {@link BOUGHT_AGAIN_DAYS}
 * days before the period's last COMPLETE Market day, so each of its buyers had the whole time.
 */
export function boughtAgainGroup(period: ResolvedPeriod, today: MarketDay): DayRange {
  const yesterday = Temporal.PlainDate.from(today).subtract({ days: 1 });
  const end = Temporal.PlainDate.from(period.current.to);
  const lastComplete = Temporal.PlainDate.compare(end, yesterday) > 0 ? yesterday : end;
  const to = lastComplete.subtract({ days: BOUGHT_AGAIN_DAYS });
  return {
    from: to.subtract({ days: period.days - 1 }).toString() as MarketDay,
    to: to.toString() as MarketDay,
  };
}

/** How many of a group of new buyers bought again; the group's days are always told. */
export type BoughtAgain = {
  readonly withinDays: number;
  readonly group: DayRange;
} & (
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'available';
      readonly buyers: number;
      readonly boughtAgain: number;
      /** boughtAgain ÷ buyers, basis points. */
      readonly rateBp: number;
    }
);

export function boughtAgainOf(
  group: DayRange,
  counts: { readonly buyers: number; readonly boughtAgain: number } | null,
): BoughtAgain {
  const base = { withinDays: BOUGHT_AGAIN_DAYS, group };
  if (counts === null) return { ...base, status: 'unavailable' };
  const { buyers, boughtAgain } = counts;
  if (boughtAgain < 0 || boughtAgain > buyers) throw new RangeError('more buyers came back');
  const rateBp = ratioBp(boughtAgain, buyers);
  return buyers < MIN_COUNT_BASE || rateBp === null
    ? { ...base, status: 'not-enough-data', minimum: MIN_COUNT_BASE }
    : { ...base, status: 'available', buyers, boughtAgain, rateBp };
}

/**
 * What the Market's first-order discount did for the period's new buyers. `preparing`: the uses
 * from before they were recorded are still being read, so a sum would be short.
 */
export type FirstOrderEffect =
  | { readonly status: 'preparing' }
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      /** The cost of the first-order discount ÷ the new buyers. */
      readonly costPerNewBuyer: bigint;
      /** New buyers whose first order used it, and their share, basis points. */
      readonly orders: number;
      readonly shareBp: number;
    };

/**
 * Null when the discount is off and nobody used it in the period: then it has no figure at all. One
 * that was switched off since still shows what it did.
 */
export function firstOrderEffectOf(input: {
  readonly on: boolean;
  readonly historyRead: boolean;
  readonly orders: number;
  readonly cost: bigint;
  readonly newBuyers: number;
}): FirstOrderEffect | null {
  const { on, orders, cost, newBuyers } = input;
  if (!on && orders === 0) return null;
  if (!input.historyRead) return { status: 'preparing' };
  // An order can lose its place in one count only for the moment between two reads.
  const shown = Math.min(orders, newBuyers);
  const costPerNewBuyer = averageMinor(cost, newBuyers);
  const shareBp = ratioBp(shown, newBuyers);
  if (newBuyers < MIN_COUNT_BASE || costPerNewBuyer === null || shareBp === null) {
    return { status: 'not-enough-data', minimum: MIN_COUNT_BASE };
  }
  return { status: 'available', costPerNewBuyer, orders: shown, shareBp };
}

/** How many of the period's new buyers a friend's invite brought (marketing plan PR 3.4). */
export type FriendInvites =
  | { readonly status: 'unavailable' }
  /** 1 to 4: how many is not told. */
  | { readonly status: 'not-enough-data'; readonly minimum: number }
  | {
      readonly status: 'available';
      readonly buyers: number;
      /** Their share of the new buyers, basis points. */
      readonly shareBp: number;
    };

/** `buyers` null: it could not be read. Null when invites brought nobody: then there is no line. */
export function friendInvitesOf(buyers: number | null, newBuyers: number): FriendInvites | null {
  if (buyers === null) return { status: 'unavailable' };
  if (buyers === 0) return null;
  // As above: the two counts are read apart.
  const shown = Math.min(buyers, newBuyers);
  const shareBp = ratioBp(shown, newBuyers);
  return shown < MIN_COUNT_BASE || shareBp === null
    ? { status: 'not-enough-data', minimum: MIN_COUNT_BASE }
    : { status: 'available', buyers: shown, shareBp };
}

/** The new buyers of a period (marketing plan PR 0.8). */
export interface NewBuyers {
  readonly newBuyers: number;
  readonly previousNewBuyers: number;
  /** `na` below five in the period before. */
  readonly change: Delta;
  readonly orders: {
    readonly first: number;
    readonly repeat: number;
    /** Paid before it was recorded whether the order was the buyer's first: never guessed. */
    readonly unknown: number;
  };
  readonly boughtAgain: BoughtAgain;
  readonly firstOrderDiscount: FirstOrderEffect | null;
  /** Null: nobody came by an invite, or it is not for this caller or this Market. */
  readonly friendInvites: FriendInvites | null;
}

export function newBuyersOf(
  current: BuyerCounts,
  previous: BuyerCounts,
  boughtAgain: BoughtAgain,
  firstOrderDiscount: FirstOrderEffect | null,
  friendInvites: FriendInvites | null,
): NewBuyers {
  return {
    newBuyers: current.newBuyers,
    previousNewBuyers: previous.newBuyers,
    change: delta(current.newBuyers, previous.newBuyers, MIN_COUNT_BASE),
    orders: {
      first: current.firstOrders,
      repeat: current.repeatOrders,
      unknown: current.unknownOrders,
    },
    boughtAgain,
    firstOrderDiscount,
    friendInvites,
  };
}
