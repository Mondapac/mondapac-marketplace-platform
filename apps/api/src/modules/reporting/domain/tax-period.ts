import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { parseMarketDay, type MarketDay } from './facts';
import {
  parsePeriodQuery,
  resolvePeriodRequest,
  type DayRange,
  type PeriodFieldRefusal,
} from './period';

// The periods of a tax report: a tax return is for a month or a quarter of the Market's tax year, so
// the dashboards' "last 30 days" is no use here.

export const TAX_PERIOD_IDS = ['quarter', 'last-quarter', 'month', 'last-month'] as const;
export type TaxPeriodId = (typeof TAX_PERIOD_IDS)[number];

/** Days, both included, or one of the presets. */
export type TaxPeriodRequest = TaxPeriodId | DayRange;

export interface TaxPeriod {
  readonly id: TaxPeriodId | 'custom';
  readonly range: DayRange;
}

const QUARTER_MONTHS = 3;

/**
 * The period of a query, shape only; null when it names none. A custom range is checked as every other
 * report's: real days, in order, 13 months at most.
 */
export function parseTaxPeriod(query: {
  readonly period?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
}): Result<TaxPeriodRequest | null, readonly PeriodFieldRefusal[]> {
  const { period, from, to } = query;
  if (from === undefined && to === undefined && period !== 'custom') {
    if (period === undefined) return ok(null);
    const id = TAX_PERIOD_IDS.find((candidate) => candidate === period);
    return id === undefined ? err([{ path: 'period', code: 'enum' }]) : ok(id);
  }
  const parsed = parsePeriodQuery(query, 'month');
  if (!parsed.ok) return parsed;
  // With `from`, `to` or `custom` the shared parser answers a range or a refusal, never a preset.
  return typeof parsed.value === 'string'
    ? err([{ path: 'period', code: 'enum' }])
    : ok(parsed.value);
}

/**
 * The days of a request on `today` (the Market's day). A period that has not ended stops at `today`.
 * The quarters follow the month the Market's tax year starts in; null, a Market that names none, is
 * the calendar year's.
 */
export function resolveTaxPeriod(
  request: TaxPeriodRequest,
  today: MarketDay,
  taxYearMonth: number | null,
): Result<TaxPeriod, readonly PeriodFieldRefusal[]> {
  if (typeof request !== 'string') {
    const resolved = resolvePeriodRequest(request, today);
    return resolved.ok ? ok({ id: 'custom', range: resolved.value.current }) : resolved;
  }
  const end = Temporal.PlainDate.from(today);
  const months = request.endsWith('quarter') ? QUARTER_MONTHS : 1;
  const into = months === 1 ? 0 : (end.month - (taxYearMonth ?? 1) + 12) % QUARTER_MONTHS;
  const start = end.with({ day: 1 }).subtract({ months: into });
  const day = (date: Temporal.PlainDate) => parseMarketDay(date.toString());
  return ok({
    id: request,
    range: request.startsWith('last-')
      ? { from: day(start.subtract({ months })), to: day(start.subtract({ days: 1 })) }
      : { from: day(start), to: today },
  });
}
