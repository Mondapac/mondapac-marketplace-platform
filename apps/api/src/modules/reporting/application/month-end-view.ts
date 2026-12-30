import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { marketDayOf } from '../domain/facts';
import {
  mayAskFor,
  MONTH_END_MAX_MONTHS_BACK,
  monthBefore,
  monthOfDay,
  type MonthEndMonth,
} from '../domain/month-end';
import { monthEndChanges, type MonthEndChanges } from '../domain/month-end-figures';
import type { MonthEndPackage } from '../domain/month-end-package';
import { latestVersion } from './month-end-build';
import type { MarketZone } from './ports/market-zone';
import type { MonthEndReader } from './ports/month-end-reader';
import type { MonthEndStore } from './ports/month-end-store';

// What the page Accounting > Month end shows (accounting 3.2).

export interface MonthEndViewDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: MonthEndStore;
  readonly reader: MonthEndReader;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

export type MonthEndViewFailure = AccessDenied | { readonly code: 'month-end.not-found' };

/** One month: its newest version, and the last request when that is not where the version came from. */
export interface MonthEndRow {
  readonly month: MonthEndMonth;
  readonly latest: MonthEndPackage | null;
  readonly lastRequest: MonthEndPackage | null;
}

export interface MonthEndList {
  readonly currency: string;
  readonly timeZone: string;
  readonly year: number;
  /** The years with a month to show, newest first. */
  readonly years: readonly number[];
  /** Newest first. */
  readonly months: readonly MonthEndRow[];
}

export interface MonthEndDetail extends MonthEndRow {
  readonly currency: string;
  readonly timeZone: string;
  /** Newest first. */
  readonly versions: readonly MonthEndPackage[];
  /** Against the version before; null for the first one. */
  readonly changes: MonthEndChanges | null;
}

const rowOf = (month: MonthEndMonth, requests: readonly MonthEndPackage[]): MonthEndRow => ({
  month,
  latest: latestVersion(requests),
  lastRequest: requests.at(-1) ?? null,
});

/** The months of a year with something to show: ended, since the first sale, at most 84 back. */
export async function listMonthEnds(
  { unitOfWork, store, reader, zone, clock }: MonthEndViewDependencies,
  { market }: CallContext,
  asked: number | null,
): Promise<Result<MonthEndList, AccessDenied>> {
  const timeZone = zone.zoneOf(market);
  const today = marketDayOf(clock.now(), timeZone);
  return unitOfWork.run<MonthEndList, AccessDenied>(
    market,
    async () => {
      const first = await reader.firstSaleDay(market);
      const last = monthBefore(today, 1);
      const furthest = monthBefore(today, MONTH_END_MAX_MONTHS_BACK);
      const since = first === null ? null : monthOfDay(first);
      const months: MonthEndMonth[] = [];
      if (since !== null) {
        const from = since > furthest ? since : furthest;
        for (let back = 1; back <= MONTH_END_MAX_MONTHS_BACK; back += 1) {
          const month = monthBefore(today, back);
          if (month < from) break;
          months.push(month);
        }
      }
      const yearOf = (month: MonthEndMonth) => Number(month.slice(0, 4));
      const years = [...new Set(months.map(yearOf))];
      const year = asked ?? years[0] ?? yearOf(last);
      const shown = months.filter((month) => yearOf(month) === year);
      const [newest, oldest] = [shown[0], shown.at(-1)];
      const requests =
        newest === undefined || oldest === undefined
          ? []
          : await store.ofMonths(market, oldest, newest);
      return ok({
        currency: zone.currencyOf(market),
        timeZone,
        year,
        years,
        months: shown.map((month) =>
          rowOf(
            month,
            requests.filter((one) => one.month === month),
          ),
        ),
      });
    },
    { readOnly: true },
  );
}

/** One month with its versions. A month nobody can ask for, and that has none, is not found. */
export async function viewMonthEnd(
  { unitOfWork, store, zone, clock }: MonthEndViewDependencies,
  { market }: CallContext,
  month: MonthEndMonth,
): Promise<Result<MonthEndDetail, MonthEndViewFailure>> {
  const timeZone = zone.zoneOf(market);
  const today = marketDayOf(clock.now(), timeZone);
  return unitOfWork.run<MonthEndDetail, MonthEndViewFailure>(
    market,
    async () => {
      const requests = await store.ofMonths(market, month, month);
      if (requests.length === 0 && !mayAskFor(month, today)) {
        return err({ code: 'month-end.not-found' });
      }
      const row = rowOf(month, requests);
      const versions = requests.filter(({ version }) => version !== null).reverse();
      const [latest, before] = versions;
      return ok({
        ...row,
        currency: zone.currencyOf(market),
        timeZone,
        versions,
        changes:
          latest?.figures == null || before?.figures == null
            ? null
            : monthEndChanges(before.figures, latest.figures),
      });
    },
    { readOnly: true },
  );
}

/** The instant the month starts in the Market's zone: how an audit row names it. */
export const monthStart = (month: MonthEndMonth, timeZone: string): Temporal.Instant =>
  Temporal.PlainYearMonth.from(month).toPlainDate({ day: 1 }).toZonedDateTime(timeZone).toInstant();
