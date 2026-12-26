import { parseId, parseMinorUnits } from '@mondapac/shared-kernel';
import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { FieldIssue, ReferralRules } from './promotion';

// The published terms of the buyer referral reward (marketing plan PR 3.3): what the buyer who
// invites and the friend get, the limits, and what one friend can cost at most. A published version
// never changes; a referral keeps the one it was made under. Pure: the Market's numbers come in as
// arguments.

export const REFERRAL_SIDES = ['referrer', 'referee'] as const;
export type ReferralSide = (typeof REFERRAL_SIDES)[number];

/** A personal coupon of a platform promotion, with a fixed amount of its own. */
export interface ReferralCouponReward {
  readonly promotionId: Id<'Promotion'>;
  readonly amountMinor: bigint;
  /** Days the coupon is good for; null: as long as its promotion. */
  readonly days: number | null;
}

/** Points of the points program (marketing PR 6.7). */
export interface ReferralPointsReward {
  readonly count: number;
  /** What they are worth at most when every buyer takes the reward that gives the most money. */
  readonly worthMinor: bigint;
}

/** What one side gets: at least one of the three. */
export interface ReferralReward {
  readonly creditMinor: bigint | null;
  readonly coupon: ReferralCouponReward | null;
  readonly points: ReferralPointsReward | null;
}

/** The money reward of the points program that gives the most for its points: the price of a point. */
export interface PointsPrice {
  readonly points: number;
  readonly amountMinor: bigint;
}

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** What a number of points is worth, rounded up. */
export const pointsWorth = (count: number, price: PointsPrice): bigint =>
  ceilDiv(BigInt(count) * price.amountMinor, BigInt(price.points));

/** What an admin sets. */
export interface ReferralTermsDraft {
  /** New invites are taken. Friends who joined before finish on their own version either way. */
  readonly enabled: boolean;
  /** Rewards are only noted, never given. */
  readonly testMode: boolean;
  readonly minFirstOrderMinor: bigint;
  readonly qualifyWithinDays: number;
  readonly maxRewardedPerReferrer: number;
  readonly monthlyBudgetMinor: bigint;
  readonly referrer: ReferralReward;
  readonly referee: ReferralReward;
}

export interface ReferralTermsRecord extends ReferralTermsDraft {
  readonly id: Id<'ReferralTerms'>;
  readonly version: number;
  /** The Market's REFERRAL promotion that carries the program. */
  readonly promotionId: Id<'Promotion'>;
  readonly currency: string;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: Id<'Account'>;
}

export const REFERRAL_DRAFT_FIELDS = [
  'enabled',
  'testMode',
  'minFirstOrderMinor',
  'qualifyWithinDays',
  'maxRewardedPerReferrer',
  'monthlyBudgetMinor',
  'referrer',
  'referee',
] as const;

const COUPON_DAYS_MAX = 365;
/** The most points one side can be given; the hard cap in money comes on top. */
export const REFERRAL_POINTS_MAX = 1_000_000;

/** The issue key of the coupon one side of a referral gets: asking twice gives it once. */
export const referralCouponKey = (referralId: Id<'Referral'>, side: ReferralSide): string =>
  `referral:${referralId}:${side}`;
/** How the key of every referrer's coupon ends. */
export const REFERRER_COUPON_KEY_END = ':referrer';

/** What a side's reward is worth at most: credit, coupon and points together. */
export const rewardValue = (reward: ReferralReward): bigint =>
  moneyValue(reward) + (reward.points?.worthMinor ?? 0n);
/** The money a buyer is told of: credit and coupon together. Points are told as points. */
export const moneyValue = (reward: Pick<ReferralReward, 'creditMinor' | 'coupon'>): bigint =>
  (reward.creditMinor ?? 0n) + (reward.coupon?.amountMinor ?? 0n);

/** What both rewards of one referral can cost at most. */
export const rewardsCost = (terms: Pick<ReferralTermsDraft, ReferralSide>): bigint =>
  rewardValue(terms.referrer) + rewardValue(terms.referee);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The terms of a request with every problem found, in the Market's limits: no side may get more than
 * `maxRewardMinor` (the hard cap of the Market's config), credit, coupon and points together. `price`:
 * what points are worth now; null when they have no price, and then none can be given.
 */
export function readReferralTerms(
  input: unknown,
  limits: ReferralRules,
  price: PointsPrice | null,
):
  | { readonly ok: true; readonly value: ReferralTermsDraft }
  | { readonly ok: false; readonly fields: readonly FieldIssue[] } {
  const fields: FieldIssue[] = [];
  const body = isObject(input) ? input : {};
  const flag = (path: 'enabled' | 'testMode'): boolean => {
    const value = body[path];
    if (typeof value !== 'boolean') fields.push({ path, code: 'value' });
    return value === true;
  };
  const amount = (value: unknown, path: string, least: bigint): bigint => {
    const parsed = parseMinorUnits(value);
    if (parsed.ok && parsed.value >= least) return parsed.value;
    fields.push({ path, code: 'value' });
    return least;
  };
  const whole = (value: unknown, path: string, most: number): number => {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1) {
      if (value <= most) return value;
      fields.push({ path, code: 'too-much' });
    } else {
      fields.push({ path, code: 'value' });
    }
    return 1;
  };
  // A misspelt key would drop a reward without a word.
  const closed = (value: Record<string, unknown>, path: string, keys: readonly string[]) => {
    if (Object.keys(value).some((key) => !keys.includes(key))) {
      fields.push({ path, code: 'unknown-field' });
    }
  };
  const coupon = (value: unknown, path: string): ReferralCouponReward | null => {
    if (!isObject(value)) {
      fields.push({ path, code: 'type' });
      return null;
    }
    closed(value, path, ['promotionId', 'amountMinor', 'days']);
    const id =
      typeof value['promotionId'] === 'string' ? parseId<'Promotion'>(value['promotionId']) : null;
    if (id === null || !id.ok) fields.push({ path: `${path}.promotionId`, code: 'value' });
    const amountMinor = amount(value['amountMinor'], `${path}.amountMinor`, 1n);
    const days = value['days'] ?? null;
    const read = days === null ? null : whole(days, `${path}.days`, COUPON_DAYS_MAX);
    return id !== null && id.ok ? { promotionId: id.value, amountMinor, days: read } : null;
  };
  const points = (value: unknown, path: string): ReferralPointsReward => {
    const before = fields.length;
    const count = whole(value, path, REFERRAL_POINTS_MAX);
    if (fields.length === before && price === null) fields.push({ path, code: 'no-price' });
    return { count, worthMinor: price === null ? 0n : pointsWorth(count, price) };
  };
  const side = (path: ReferralSide): ReferralReward => {
    const value = body[path];
    if (!isObject(value)) {
      fields.push({ path, code: 'type' });
      return { creditMinor: null, coupon: null, points: null };
    }
    const before = fields.length;
    closed(value, path, ['creditMinor', 'coupon', 'points']);
    const credit = value['creditMinor'] ?? null;
    const given = value['coupon'] ?? null;
    const count = value['points'] ?? null;
    const reward: ReferralReward = {
      creditMinor: credit === null ? null : amount(credit, `${path}.creditMinor`, 1n),
      coupon: given === null ? null : coupon(given, `${path}.coupon`),
      points: count === null ? null : points(count, `${path}.points`),
    };
    if (fields.length > before) return reward;
    if (credit === null && given === null && count === null)
      fields.push({ path, code: 'required' });
    else if (rewardValue(reward) > limits.maxRewardMinor) fields.push({ path, code: 'too-much' });
    return reward;
  };
  const value: ReferralTermsDraft = {
    enabled: flag('enabled'),
    testMode: flag('testMode'),
    minFirstOrderMinor: amount(body['minFirstOrderMinor'], 'minFirstOrderMinor', 0n),
    qualifyWithinDays: whole(
      body['qualifyWithinDays'],
      'qualifyWithinDays',
      limits.qualifyWithinDays,
    ),
    maxRewardedPerReferrer: whole(
      body['maxRewardedPerReferrer'],
      'maxRewardedPerReferrer',
      limits.maxRewardedPerReferrer,
    ),
    monthlyBudgetMinor: amount(body['monthlyBudgetMinor'], 'monthlyBudgetMinor', 1n),
    referrer: side('referrer'),
    referee: side('referee'),
  };
  // A budget that cannot pay one friend would put every referral on hold.
  if (fields.length === 0 && value.monthlyBudgetMinor < rewardsCost(value)) {
    fields.push({ path: 'monthlyBudgetMinor', code: 'below-one-reward' });
  }
  return fields.length > 0 ? { ok: false, fields } : { ok: true, value };
}

/** What an order leaves the platform, for the cost check (Market config `promotions.referral.costCheck`). */
export interface OrderMargin {
  readonly exampleOrderMinor: bigint;
  readonly paymentFeeBps: number;
  readonly paymentFeeFixedMinor: bigint;
}

export const REFERRAL_COST_KINDS = [
  'REFERRER_CREDIT',
  'REFERRER_COUPON',
  'REFERRER_POINTS',
  'REFEREE_CREDIT',
  'REFEREE_COUPON',
  'REFEREE_POINTS',
  'FIRST_ORDER_DISCOUNT',
] as const;
export type ReferralCostKind = (typeof REFERRAL_COST_KINDS)[number];

export interface ReferralCost {
  /** What makes up the cost; a kind that costs nothing is left out. */
  readonly lines: readonly { readonly kind: ReferralCostKind; readonly amountMinor: bigint }[];
  /** The most one rewarded friend can cost. */
  readonly totalMinor: bigint;
  /** How many rewarded friends the month's budget pays; the first-order discount has its own budget. */
  readonly friendsAMonth: bigint;
  /** Null when the Market does not say what an order leaves, or an order leaves nothing. */
  readonly payback: {
    readonly orderMinor: bigint;
    /** What the platform keeps of one such order: its commission less the card fee. */
    readonly keptMinor: bigint;
    readonly orders: bigint;
  } | null;
}

const roundedShare = (amount: bigint, bps: number): bigint =>
  (amount * BigInt(bps) + 5000n) / 10000n;

/** The cost check of a program (R17). */
export function referralCost(
  terms: Pick<ReferralTermsDraft, ReferralSide | 'monthlyBudgetMinor'>,
  firstOrderDiscountMinor: bigint,
  margin: OrderMargin | null,
  commissionBps: number | null,
): ReferralCost {
  const amounts: Readonly<Record<ReferralCostKind, bigint>> = {
    REFERRER_CREDIT: terms.referrer.creditMinor ?? 0n,
    REFERRER_COUPON: terms.referrer.coupon?.amountMinor ?? 0n,
    REFERRER_POINTS: terms.referrer.points?.worthMinor ?? 0n,
    REFEREE_CREDIT: terms.referee.creditMinor ?? 0n,
    REFEREE_COUPON: terms.referee.coupon?.amountMinor ?? 0n,
    REFEREE_POINTS: terms.referee.points?.worthMinor ?? 0n,
    FIRST_ORDER_DISCOUNT: firstOrderDiscountMinor,
  };
  const lines = REFERRAL_COST_KINDS.flatMap((kind) =>
    amounts[kind] > 0n ? [{ kind, amountMinor: amounts[kind] }] : [],
  );
  const totalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0n);
  const orderMinor = margin?.exampleOrderMinor ?? 0n;
  const keptMinor =
    margin === null || commissionBps === null
      ? 0n
      : roundedShare(orderMinor, commissionBps) -
        roundedShare(orderMinor, margin.paymentFeeBps) -
        margin.paymentFeeFixedMinor;
  return {
    lines,
    totalMinor,
    friendsAMonth: terms.monthlyBudgetMinor / rewardsCost(terms),
    payback:
      keptMinor > 0n ? { orderMinor, keptMinor, orders: ceilDiv(totalMinor, keptMinor) } : null,
  };
}

/** The first instant of `now`'s calendar month in the Market's zone (ADR-0005). */
export const monthStart = (now: Temporal.Instant, timeZone: string): Temporal.Instant =>
  now.toZonedDateTimeISO(timeZone).with({ day: 1 }).startOfDay().toInstant();

/**
 * A side's reward in the Market's hard cap as it is now: a version made under a wider one is cut, the
 * credit last and the points first. `price`: what points are worth now, because a cheaper reward of the
 * points program makes them worth more than at publishing; null: as at publishing.
 */
export function cappedReward(
  reward: ReferralReward,
  maxRewardMinor: bigint,
  price: PointsPrice | null,
): ReferralReward {
  const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
  const credit = least(reward.creditMinor ?? 0n, maxRewardMinor);
  const left = least(reward.coupon?.amountMinor ?? 0n, maxRewardMinor - credit);
  return {
    creditMinor: credit > 0n ? credit : null,
    coupon: reward.coupon !== null && left > 0n ? { ...reward.coupon, amountMinor: left } : null,
    points:
      reward.points === null
        ? null
        : cappedPoints(reward.points, maxRewardMinor - credit - left, price),
  };
}

function cappedPoints(
  { count, worthMinor }: ReferralPointsReward,
  mostMinor: bigint,
  price: PointsPrice | null,
): ReferralPointsReward | null {
  const now = price ?? { points: count, amountMinor: worthMinor };
  const worth = pointsWorth(count, now);
  if (worth <= mostMinor) return { count, worthMinor: worth };
  const fits = Number((mostMinor * BigInt(now.points)) / now.amountMinor);
  return fits === 0 ? null : { count: fits, worthMinor: pointsWorth(fits, now) };
}
