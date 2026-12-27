import { Temporal } from '@mondapac/shared-kernel';
import { parseMarketDay, type MarketDay } from './facts';
import {
  sellerTaxGoods,
  type SellerTaxKind,
  type SellerTaxParts,
  type SellerTaxStatus,
} from './seller-tax';

// The warning to a seller whose sales come near the limit from which a business must register for tax
// (ADR-0073 decision 6; tax section PR 4.2). The tax adviser: the last 12 months count, and so does a
// projection of the next 12. It is information for the seller; nothing is stored and nothing closes.

/** The law and tax rule in force (ADR-0076, `seller-registration-warning`). */
export interface RegistrationWarningRule {
  /** Sales without tax, in minor units of the Market's currency. */
  readonly thresholdMinor: number;
  readonly warnFromPercent: number;
  readonly refunds: 'not-subtracted' | 'subtracted';
  readonly projectionDays: number;
}

/** One seller's documents of one day, kind and status, added up. */
export interface SellerTaxDay extends SellerTaxParts {
  readonly day: MarketDay;
  readonly kind: SellerTaxKind;
  readonly status: SellerTaxStatus;
}

/**
 * `reached`: the last 12 months are at the limit. `near`: they are at the share of it that warns.
 * `expected`: only the projection is.
 */
export const REGISTRATION_WARNING_STATES = ['reached', 'near', 'expected'] as const;
export type RegistrationWarningState = (typeof REGISTRATION_WARNING_STATES)[number];

export interface RegistrationWarning {
  readonly state: RegistrationWarningState;
  readonly threshold: bigint;
  readonly lastTwelveMonths: bigint;
  /** What the sales of the last `projectedFromDays` days come to in a year. */
  readonly nextTwelveMonths: bigint;
  readonly projectedFromDays: number;
  readonly refundsSubtracted: boolean;
}

const YEAR_DAYS = 365;
/** A few good days are no year: a new seller's sales are spread over at least this many. */
const LEAST_PROJECTION_DAYS = 30;

/** The first day of the 12 months that end with `today`: the day after `today` a year ago, never 29 Feb. */
export const twelveMonthsUntil = (today: MarketDay): MarketDay => {
  const first = Temporal.PlainDate.from(today).subtract({ years: 1 }).add({ days: 1 });
  // 28 February 2029 ends the 12 months that began on 1 March 2028.
  const isLeapDay = first.month === 2 && first.day === 29;
  return parseMarketDay((isLeapDay ? first.add({ days: 1 }) : first).toString());
};

/** The first of the last `days` days, today included. */
const firstOfLast = (days: number, today: MarketDay): MarketDay =>
  parseMarketDay(
    Temporal.PlainDate.from(today)
      .subtract({ days: days - 1 })
      .toString(),
  );

/**
 * Goods without tax. Tax frozen while nobody knew the seller's status was charged as if it were
 * registered; a seller who is not has no tax to take off, so that amount counts whole.
 */
const withoutTax = (row: SellerTaxDay): bigint =>
  sellerTaxGoods(row) - (row.status === 'registered' ? row.tax : 0n);

/**
 * Whether a seller is warned, from its own sales on the platform in the 12 months until `today`.
 * Null: no warning. The projection takes the last `projectionDays` days, or the days since the first
 * sale when the seller is newer, because the days before it say nothing about the pace.
 */
export function registrationWarningOf(
  rows: readonly SellerTaxDay[],
  rule: RegistrationWarningRule,
  today: MarketDay,
): RegistrationWarning | null {
  const refundsSubtracted = rule.refunds === 'subtracted';
  const from = (first: MarketDay): bigint => {
    const total = rows.reduce((sum, row) => {
      if (row.day < first || row.day > today) return sum;
      if (row.kind === 'sale') return sum + withoutTax(row);
      return refundsSubtracted ? sum - withoutTax(row) : sum;
    }, 0n);
    return total < 0n ? 0n : total;
  };
  const yearStart = twelveMonthsUntil(today);
  const firstSale = rows
    .filter(({ kind, day }) => kind === 'sale' && day >= yearStart && day <= today)
    .reduce<MarketDay | null>(
      (first, { day }) => (first === null || day < first ? day : first),
      null,
    );
  if (firstSale === null) return null;
  const trading = Temporal.PlainDate.from(firstSale).until(today).days + 1;
  const projectedFromDays = Math.min(rule.projectionDays, Math.max(trading, LEAST_PROJECTION_DAYS));

  const threshold = BigInt(rule.thresholdMinor);
  const lastTwelveMonths = from(yearStart);
  const nextTwelveMonths =
    (from(firstOfLast(projectedFromDays, today)) * BigInt(YEAR_DAYS)) / BigInt(projectedFromDays);
  const warns = (sales: bigint) => sales * 100n >= threshold * BigInt(rule.warnFromPercent);
  const state: RegistrationWarningState | null =
    lastTwelveMonths >= threshold
      ? 'reached'
      : warns(lastTwelveMonths)
        ? 'near'
        : warns(nextTwelveMonths)
          ? 'expected'
          : null;
  return state === null
    ? null
    : {
        state,
        threshold,
        lastTwelveMonths,
        nextTwelveMonths,
        projectedFromDays,
        refundsSubtracted,
      };
}
