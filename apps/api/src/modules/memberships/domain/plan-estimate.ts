import type { ValueIssue } from './entitlements';
import { isRecord } from './library/piece';
import type { ProgramAudience } from './programs';
import type { DraftContent } from './version-content';

// A simple monthly estimate of a version (membership plan v5.2 section 13; build PR 0.4). Every
// input is a number the admin assumes; nothing is read from real orders, and every answer is
// labelled "Assumed". It helps to compare two versions, never blocks a publish, and leaves out GST,
// payment fees, the income of passes and seller fees, and what AI costs.

const INPUTS = {
  /** Members on the plan. */
  members: 1_000_000,
  /** Orders of all of them together in a month. */
  ordersPerMonth: 1_000_000,
  averageOrderMinor: 100_000_000,
  /** What one delivery costs the platform. */
  deliveryCostMinor: 1_000_000,
  /** Used where the plan sets no commission itself. */
  commissionBps: 10_000,
} as const;

export type EstimateAssumptions = { readonly [K in keyof typeof INPUTS]: number };

export function parseAssumptions(raw: unknown): EstimateAssumptions | readonly ValueIssue[] {
  if (!isRecord(raw)) return [{ path: 'assumptions', code: 'type' }];
  const names = Object.keys(INPUTS) as (keyof typeof INPUTS)[];
  const issues: ValueIssue[] = Object.keys(raw)
    .filter((key) => !Object.hasOwn(INPUTS, key))
    .slice(0, 10)
    .map(() => ({ path: 'assumptions', code: 'unknown-field' }));
  for (const name of names) {
    const value = raw[name];
    const path = `assumptions.${name}`;
    if (!Number.isSafeInteger(value)) issues.push({ path, code: 'type' });
    else if ((value as number) < 0 || (value as number) > INPUTS[name]) {
      issues.push({ path, code: 'range' });
    }
  }
  if (issues.length > 0) return issues;
  return Object.fromEntries(
    names.map((name) => [name, raw[name]]),
  ) as unknown as EstimateAssumptions;
}

/** Whole minor units a month; costs are positive numbers. */
export interface PlanEstimate {
  readonly commissionMinor: number;
  readonly deliveryMinor: number;
  readonly creditMinor: number;
  readonly couponsMinor: number;
  /** Commission less the three costs. */
  readonly resultMinor: number;
}

const BPS = 10_000n;
const WEEK_DAYS = 7n;

const smaller = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/** `numerator / denominator` to the nearest whole unit, half up; both are never negative. */
const divide = (numerator: bigint, denominator: bigint): bigint =>
  (numerator * 2n + denominator) / (denominator * 2n);

type Fields = Readonly<Record<string, unknown>>;
const number = (value: unknown): bigint =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? BigInt(value) : 0n;
const money = (value: unknown): bigint => (isRecord(value) ? number(value.amountMinor) : 0n);

export function estimatePlan(
  content: DraftContent,
  audience: ProgramAudience,
  assumed: EstimateAssumptions,
): PlanEstimate {
  const benefit = (key: string): Fields | null => {
    const value = content.benefits.find((use) => use.key === key)?.value;
    return isRecord(value) ? value : null;
  };
  const members = BigInt(assumed.members);
  const orders = BigInt(assumed.ordersPerMonth);
  const average = BigInt(assumed.averageOrderMinor);
  const cost = BigInt(assumed.deliveryCostMinor);

  const rate = benefit('commission.rate');
  const commissionBps =
    audience === 'seller' && rate !== null ? number(rate.rateBps) : BigInt(assumed.commissionBps);
  const commission = divide(orders * average * commissionBps, BPS);

  // Free delivery first, up to the monthly number of each member; the discount on what is left.
  const free = benefit('delivery.free');
  const reachesMinimum = free !== null && average >= money(free.minimum);
  const allowed =
    free?.perMonth == null ? orders : smaller(orders, members * number(free.perMonth));
  const freeOrders = reachesMinimum ? allowed : 0n;
  const discount = benefit('delivery.discount');
  const discountedOrders =
    discount === null || (discount.when === 'below-free-delivery' && reachesMinimum)
      ? 0n
      : orders - freeOrders;
  const delivery =
    freeOrders * cost + divide(discountedOrders * cost * number(discount?.rateBps), BPS);

  // Orders are taken to fall evenly on the days of the week.
  const day = benefit('wallet.member-day');
  const weekdays = BigInt(Array.isArray(day?.weekdays) ? day.weekdays.length : 0);
  const credit =
    day === null
      ? 0n
      : divide(
          orders *
            weekdays *
            smaller(divide(average * number(day.rateBps), BPS), money(day.perOrder)),
          WEEK_DAYS,
        );

  // Every coupon is taken to be used, by an order that is large enough, inside its days.
  const pack = benefit('promotions.coupon-pack');
  const usable = pack !== null && average >= money(pack.minOrder) && number(pack.everyMonths) > 0n;
  const coupons = usable ? divide(members * money(pack.amount), number(pack.everyMonths)) : 0n;

  return {
    commissionMinor: Number(commission),
    deliveryMinor: Number(delivery),
    creditMinor: Number(credit),
    couponsMinor: Number(coupons),
    resultMinor: Number(commission - delivery - credit - coupons),
  };
}
