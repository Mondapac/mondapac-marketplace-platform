import type { Id, Temporal } from '@mondapac/shared-kernel';
import { isObject, type FieldIssue } from './rewards';

// Points beside those of a purchase (marketing plan section 10, PR 6.5): for an activity, and for a
// mission of the month. Every number is the admin's; buyers get at most `monthCap` a month from all of
// them together, and a Market gives at most `monthBudget`. Pure.

export const ACTIVITY_KINDS = [
  /** The first order whose goods the buyer keeps. Once. */
  'FIRST_ORDER',
  /** A proven email and a saved delivery address, with an order. Once. */
  'ACCOUNT_COMPLETE',
  /** A purchase from this many shops in one month. Once a month. */
  'SHOPS_IN_MONTH',
  /** The first purchase from a shop, some times a month. */
  'NEW_SHOP',
  /** The first purchase from a main category, some times a month. */
  'NEW_CATEGORY',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

const COUNTED: readonly ActivityKind[] = ['NEW_SHOP', 'NEW_CATEGORY'];
/** What a buyer gets once for good, and nobody who came back after an erasure (R22). */
export const ONCE_KINDS: readonly ActivityKind[] = ['FIRST_ORDER', 'ACCOUNT_COMPLETE'];

export const MAX_MONTH_CAP = 10_000;
export const MAX_MONTH_BUDGET = 1_000_000_000;
export const MAX_TIMES = 20;
export const MIN_SHOPS = 2;
export const MAX_SHOPS = 10;

/** One way to earn. */
export interface ActivityWay {
  readonly kind: ActivityKind;
  readonly on: boolean;
  readonly points: number;
  /** Of NEW_SHOP and NEW_CATEGORY: times a month. Null: once, or once a month. */
  readonly perMonth: number | null;
  /** Of SHOPS_IN_MONTH: how many shops. */
  readonly shops: number | null;
}

export interface ActivityTerms {
  /** Each kind at most once; one that is missing is not offered. */
  readonly ways: readonly ActivityWay[];
  /** The most one buyer gets a month. */
  readonly monthCap: number;
  /** The most the Market gives a month; then these points stop, and those of purchases go on. */
  readonly monthBudget: number;
}

const isWhole = (value: unknown, from: number, to: number): value is number =>
  Number.isInteger(value) && (value as number) >= from && (value as number) <= to;

/**
 * The terms of a request, or null when nothing can be read. Paths begin with `activities`, and name a
 * way by its place.
 */
export function readActivities(value: unknown, issues: FieldIssue[]): ActivityTerms | null {
  const wrong = (path: string, code: string) => issues.push({ path: `activities${path}`, code });
  if (!isObject(value) || !Array.isArray(value.ways)) {
    wrong('', 'type');
    return null;
  }
  if (Object.keys(value).some((key) => !['ways', 'monthCap', 'monthBudget'].includes(key))) {
    wrong('', 'unknown-field');
  }
  const number = (raw: unknown, path: string, from: number, to: number): number => {
    if (isWhole(raw, from, to)) return raw;
    wrong(path, isWhole(raw, to, Number.MAX_SAFE_INTEGER) ? 'too-much' : 'value');
    return from;
  };
  const monthCap = number(value.monthCap, '.monthCap', 1, MAX_MONTH_CAP);
  const monthBudget = number(value.monthBudget, '.monthBudget', 1, MAX_MONTH_BUDGET);
  if (isWhole(value.monthBudget, 1, MAX_MONTH_BUDGET) && monthBudget < monthCap) {
    wrong('.monthBudget', 'below-cap');
  }
  const ways: ActivityWay[] = [];
  for (const [index, given] of (value.ways as unknown[]).entries()) {
    const at = `.ways.${index}`;
    const kind = isObject(given) ? ACTIVITY_KINDS.find((one) => one === given.kind) : undefined;
    if (!isObject(given) || kind === undefined || ways.some((way) => way.kind === kind)) {
      wrong(at, 'type');
      return null;
    }
    const known = ['kind', 'on', 'points', 'perMonth', 'shops'];
    if (Object.keys(given).some((key) => !known.includes(key))) wrong(at, 'unknown-field');
    if (typeof given.on !== 'boolean') wrong(`${at}.on`, 'type');
    const points = number(given.points, `${at}.points`, 1, MAX_MONTH_CAP);
    // More than the month allows would never be given whole.
    if (points > monthCap) wrong(`${at}.points`, 'above-cap');
    const own = (field: 'perMonth' | 'shops', has: boolean, from: number, to: number) => {
      if (has) return number(given[field], `${at}.${field}`, from, to);
      if (given[field] !== null && given[field] !== undefined) wrong(`${at}.${field}`, 'value');
      return null;
    };
    ways.push({
      kind,
      on: given.on === true,
      points,
      perMonth: own('perMonth', COUNTED.includes(kind), 1, MAX_TIMES),
      shops: own('shops', kind === 'SHOPS_IN_MONTH', MIN_SHOPS, MAX_SHOPS),
    });
  }
  return { ways, monthCap, monthBudget };
}

/** The terms of a stored version; undefined when they are not what this code understands. */
export function parseActivities(stored: unknown): ActivityTerms | null | undefined {
  if (stored === null) return null;
  const issues: FieldIssue[] = [];
  const terms = readActivities(stored, issues);
  return terms === null || issues.length > 0 ? undefined : terms;
}

/** As it is stored and sent, in the order of the kinds: two that read the same are the same. */
export const activitiesJson = ({ ways, monthCap, monthBudget }: ActivityTerms) => ({
  ways: ACTIVITY_KINDS.flatMap((kind) => ways.filter((way) => way.kind === kind)).map((way) => ({
    kind: way.kind,
    on: way.on,
    points: way.points,
    perMonth: way.perMonth,
    shops: way.shops,
  })),
  monthCap,
  monthBudget,
});

/** The ways that are on. */
export const waysOn = (terms: ActivityTerms | null): readonly ActivityWay[] =>
  terms?.ways.filter(({ on }) => on) ?? [];

/** What a change takes away: a way, points of it, or how often; null as the kind: the month's limit. */
export interface ActivityLoss {
  readonly kind: ActivityKind | null;
  readonly change: 'REMOVED' | 'LESS' | 'HARDER';
}

/**
 * What a new version takes away from the missions of the one before. Not a loss of the points program
 * itself (R20): it asks for the first day of a month as its start, so that no month changes under way.
 * The Market's budget is no promise to a buyer and is not in it.
 */
export function activityLossesOf(
  before: ActivityTerms | null,
  after: ActivityTerms | null,
): readonly ActivityLoss[] {
  const now = waysOn(after);
  const losses = waysOn(before).flatMap((was): ActivityLoss[] => {
    const is = now.find(({ kind }) => kind === was.kind);
    if (is === undefined) return [{ kind: was.kind, change: 'REMOVED' }];
    const harder = (is.perMonth ?? 0) < (was.perMonth ?? 0) || (is.shops ?? 0) > (was.shops ?? 0);
    return [
      ...(is.points < was.points ? [{ kind: was.kind, change: 'LESS' } as const] : []),
      ...(harder ? [{ kind: was.kind, change: 'HARDER' } as const] : []),
    ];
  });
  const lower = before !== null && after !== null && after.monthCap < before.monthCap;
  return lower && now.length > 0 && waysOn(before).length > 0
    ? [...losses, { kind: null, change: 'LESS' }]
    : losses;
}

/** The month of an instant, as its first day (`YYYY-MM-01`), in the Market's zone. */
export const monthOf = (at: Temporal.Instant, zone: string): string =>
  at.toZonedDateTimeISO(zone).toPlainDate().with({ day: 1 }).toString();

/** A buyer's part of an order, as far as these points look at it. */
export interface BoughtPart {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  readonly shop: { readonly sellerId: Id<'Seller'>; readonly month: string } | null;
  readonly given: bigint;
  readonly reversed: bigint;
  readonly state: 'WAITING' | 'FINAL' | 'ENDED';
}

/** WAITING: as pending points. FINAL: usable. ENDED: taken back, or the buyer was erased. */
export type AwardState = 'WAITING' | 'FINAL' | 'ENDED';

/** The points of one activity or mission, given once for its `subject`. */
export interface ActivityAward {
  readonly id: Id<'LoyaltyActivityAward'>;
  readonly accountId: Id<'Account'>;
  readonly kind: ActivityKind;
  /** What it was for: the shop, the category, the month, or `once`. One at a time that is not ENDED. */
  readonly subject: string;
  readonly month: string;
  readonly points: number;
  readonly programVersion: number;
  /** The order that brought it. */
  readonly orderId: Id<'Order'>;
  /** The part that has to be kept; null: any part of the order, or `shops` of them in the month. */
  readonly sellerOrderId: Id<'SellerOrder'> | null;
  readonly shops: number | null;
  readonly state: AwardState;
  readonly createdAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
}

/** What the other modules said of an order. */
export interface ActivityFacts {
  /** The buyer kept nothing of any order before this one, and had no account that was erased. */
  readonly firstOrder: boolean;
  readonly accountComplete: boolean;
  /** The parts from a shop that is new to the buyer. */
  readonly newShops: readonly Id<'SellerOrder'>[];
  /** The main categories that are new to the buyer, with a part that holds one of its products. */
  readonly newCategories: readonly {
    readonly categoryId: Id<'Category'>;
    readonly sellerOrderId: Id<'SellerOrder'>;
  }[];
}

const kept = (part: BoughtPart) => part.state !== 'ENDED' && part.reversed < part.given;

const shopsOf = (parts: readonly BoughtPart[], month: string) =>
  new Set(parts.flatMap(({ shop }) => (shop?.month === month ? [shop.sellerId] : [])));

/** From how many shops the buyer kept something in a month. */
export const shopsInMonth = (parts: readonly BoughtPart[], month: string): number =>
  shopsOf(parts.filter(kept), month).size;

export type NewAward = Pick<
  ActivityAward,
  'kind' | 'subject' | 'points' | 'sellerOrderId' | 'shops'
>;

/** What a buyer has of these points, not ENDED: all of the month, and earlier ones of the subjects. */
export type LiveAward = Pick<ActivityAward, 'kind' | 'subject' | 'month' | 'points'>;

/** The points a buyer can still get in a month. */
export const leftInMonth = (
  { monthCap }: Pick<ActivityTerms, 'monthCap'>,
  live: readonly LiveAward[],
  month: string,
): number => {
  const had = live.filter((award) => award.month === month);
  return Math.max(0, monthCap - had.reduce((sum, { points }) => sum + points, 0));
};

/**
 * What an order brings. `bought` are the buyer's parts of the month with those of this order, `live`
 * what the buyer has. The last points before the month's limit are given in part.
 */
export function awardsOf(
  order: { readonly month: string; readonly parts: readonly BoughtPart[] },
  terms: ActivityTerms,
  facts: ActivityFacts,
  bought: readonly BoughtPart[],
  live: readonly LiveAward[],
): readonly NewAward[] {
  const { month } = order;
  const earning = new Map(order.parts.filter(kept).map((part) => [part.sellerOrderId, part]));
  if (earning.size === 0) return [];
  const subjectsOf = ({
    kind,
    shops,
  }: ActivityWay): readonly Pick<NewAward, 'subject' | 'sellerOrderId'>[] => {
    switch (kind) {
      case 'FIRST_ORDER':
        return facts.firstOrder ? [{ subject: 'once', sellerOrderId: null }] : [];
      case 'ACCOUNT_COMPLETE':
        return facts.accountComplete ? [{ subject: 'once', sellerOrderId: null }] : [];
      case 'SHOPS_IN_MONTH':
        return shopsInMonth(bought, month) >= shops!
          ? [{ subject: month, sellerOrderId: null }]
          : [];
      case 'NEW_SHOP':
        return facts.newShops.flatMap((sellerOrderId) => {
          const sellerId = earning.get(sellerOrderId)?.shop?.sellerId;
          return sellerId === undefined ? [] : [{ subject: sellerId, sellerOrderId }];
        });
      case 'NEW_CATEGORY':
        return facts.newCategories
          .filter(({ sellerOrderId }) => earning.has(sellerOrderId))
          .map(({ categoryId, sellerOrderId }) => ({ subject: categoryId, sellerOrderId }));
    }
  };
  let left = leftInMonth(terms, live, month);
  const given: NewAward[] = [];
  for (const kind of ACTIVITY_KINDS) {
    const way = waysOn(terms).find((one) => one.kind === kind);
    if (way === undefined) continue;
    const same = live.filter((award) => award.kind === kind);
    let times = same.filter((award) => award.month === month).length;
    for (const { subject, sellerOrderId } of subjectsOf(way)) {
      const had = [...same, ...given.filter((award) => award.kind === kind)];
      if (had.some((award) => award.subject === subject)) continue;
      if (left === 0 || (way.perMonth !== null && times >= way.perMonth)) break;
      const points = Math.min(way.points, left);
      given.push({ kind, subject, points, sellerOrderId, shops: way.shops });
      left -= points;
      times += 1;
    }
  }
  return given;
}

/**
 * Where an award stands by the parts it rests on: taken back when they were, usable when enough of them
 * are. `bought` holds the parts of its order and of its month.
 */
export function standingOf(
  award: Pick<ActivityAward, 'orderId' | 'sellerOrderId' | 'shops' | 'month' | 'state'>,
  bought: readonly BoughtPart[],
): AwardState {
  if (award.state === 'ENDED') return 'ENDED';
  const holding = bought.filter(kept);
  const needed = award.shops ?? 1;
  const count = (parts: readonly BoughtPart[]) => {
    if (award.shops !== null) return shopsOf(parts, award.month).size;
    return parts.filter(
      (part) =>
        part.orderId === award.orderId &&
        (award.sellerOrderId === null || part.sellerOrderId === award.sellerOrderId),
    ).length;
  };
  if (count(holding) < needed) return 'ENDED';
  if (award.state === 'FINAL') return 'FINAL';
  return count(holding.filter(({ state }) => state === 'FINAL')) >= needed ? 'FINAL' : 'WAITING';
}

/** How a way to earn stands for a buyer. */
export interface MyWay {
  readonly kind: ActivityKind;
  /** Less than the way gives when the buyer is near the most of the month. */
  readonly points: number;
  readonly perMonth: number | null;
  readonly shops: number | null;
  /** Times this month; for SHOPS_IN_MONTH: the shops so far. */
  readonly done: number;
  /**
   * OPEN; DONE: nothing more to get from it, for good or this month; LIMIT: the buyer has the most a
   * month gives; PAUSED: the Market gave its budget of the month.
   */
  readonly standing: 'OPEN' | 'DONE' | 'LIMIT' | 'PAUSED';
}

/** The ways that are on, as the buyer has used them. */
export function myWays(
  terms: ActivityTerms,
  month: string,
  bought: readonly BoughtPart[],
  live: readonly LiveAward[],
  facts: {
    readonly givenInMonth: number;
    readonly hasOrdered: boolean;
    readonly hasReturned: boolean;
  },
): readonly MyWay[] {
  const left = leftInMonth(terms, live, month);
  return ACTIVITY_KINDS.flatMap((kind) => waysOn(terms).filter((way) => way.kind === kind)).map(
    ({ kind, points, perMonth, shops }) => {
      const same = live.filter((award) => award.kind === kind);
      const times = same.filter((award) => award.month === month).length;
      const over =
        kind === 'FIRST_ORDER' && facts.hasOrdered
          ? true
          : ONCE_KINDS.includes(kind)
            ? facts.hasReturned || same.length > 0
            : times >= (perMonth ?? 1);
      const standing = over
        ? 'DONE'
        : left === 0
          ? 'LIMIT'
          : facts.givenInMonth + Math.min(points, left) > terms.monthBudget
            ? 'PAUSED'
            : 'OPEN';
      const done = shops === null ? times : Math.min(shops, shopsInMonth(bought, month));
      return {
        kind,
        points: left === 0 ? points : Math.min(points, left),
        perMonth,
        shops,
        done,
        standing,
      };
    },
  );
}
