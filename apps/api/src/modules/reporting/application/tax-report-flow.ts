import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { marketDayOf, type MarketDay } from '../domain/facts';
import {
  hasFiguresWhileNotRegistered,
  isRefund,
  ownCostDays,
  ownIncomeOf,
  ownTaxFigures,
  statusSpans,
  type OwnTaxCosts,
  type OwnTaxReport,
} from '../domain/own-tax-report';
import type { DayRange, PeriodRefused } from '../domain/period';
import { twelveMonthsUntil } from '../domain/registration-warning';
import { sellerTaxRows, type SellerTaxRow } from '../domain/seller-tax';
import { resolveTaxPeriod, type TaxPeriod, type TaxPeriodRequest } from '../domain/tax-period';
import type { BackfillHistory, BackfillProgressStore } from './ports/backfill-progress-store';
import type { MarketZone } from './ports/market-zone';
import { OWN_TAX_BACKFILL_KINDS, type OwnTaxReader } from './ports/own-tax-reader';
import type { OwnTaxSources } from './ports/own-tax-sources';
import { SELLER_TAX_BACKFILL_KINDS, type SellerTaxReader } from './ports/seller-tax-reader';

// Analytics > Tax (tax section PR 2.3): two reports on the same days that are never added together,
// because two different parties owe them. No figure is shown while the history is still being read.

export interface TaxReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ownTax: OwnTaxReader;
  readonly sellerTax: SellerTaxReader;
  readonly progress: BackfillProgressStore;
  readonly sources: OwnTaxSources;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

export type TaxReportFailure = AccessDenied | PeriodRefused;

export interface TaxReportScope {
  readonly period: TaxPeriod;
  readonly currency: string;
  readonly today: MarketDay;
  readonly generatedAt: Temporal.Instant;
}

const logger = new Logger('TaxReport');

/** Runs a read of the report; a fault is `access.unavailable`, logged by its class and never a value. */
export async function taxReportRead<R extends Result<unknown, unknown>>(
  context: CallContext,
  name: string,
  read: () => Promise<R>,
): Promise<R | Result<never, AccessDenied>> {
  try {
    return await read();
  } catch (error) {
    logger.error({
      msg: `reporting.${name}.read-failed`,
      thrown:
        error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
          ? error.constructor.name
          : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

/** The days a request asks for; null: the period the Market's Tax settings name. */
export async function openTaxPeriod(
  { sources, zone, clock }: TaxReportDependencies,
  context: CallContext,
  request: TaxPeriodRequest | null,
): Promise<Result<TaxReportScope, PeriodRefused>> {
  const { market } = context;
  const now = clock.now();
  const today = marketDayOf(now, zone.zoneOf(market));
  const asked = request ?? (await sources.reportPeriod(context));
  const isQuarter = typeof asked === 'string' && asked.endsWith('quarter');
  const resolved = resolveTaxPeriod(
    asked,
    today,
    isQuarter ? await sources.taxYearMonth(context) : null,
  );
  if (!resolved.ok) return err({ code: 'validation.failed', fields: resolved.error });
  return ok({
    period: resolved.value,
    currency: zone.currencyOf(market),
    today,
    generatedAt: now,
  });
}

/** How long the page and the file wait for Mondapac's own tax; the highlight keeps the unit's default. */
export const OWN_TAX_TIMEOUT_MS = 20_000;

export interface OwnTaxQuestion {
  readonly range: DayRange;
  readonly currency: string;
  readonly today: MarketDay;
  readonly timeoutMs?: number;
  /** Aborted when nobody waits for the answer any more: no further statement is sent. */
  readonly signal?: AbortSignal;
}

/** Mondapac's own tax in the days of `range`. */
export async function readOwnTax(
  deps: TaxReportDependencies,
  context: CallContext,
  { range, currency, today, timeoutMs, signal }: OwnTaxQuestion,
): Promise<OwnTaxReport> {
  const { sources, ownTax, progress, unitOfWork } = deps;
  const { market } = context;
  const spans = statusSpans(await sources.registrations(context), range);
  const registered = spans.filter((span) => span.registered);
  const [first] = registered;
  if (first === undefined && spans.at(-1)?.to !== range.to) return { status: 'unknown' };
  // The owners' reads, before the unit (units do not nest).
  const openTopics = await sources.openTopics(context);
  const limit = first === undefined ? await sources.registrationLimit(context) : null;
  // Only a registered day has costs to claim.
  const costDays =
    first === undefined ? [] : ownCostDays(await sources.costClaims(context), registered);
  const read = async (): Promise<Result<OwnTaxReport, never>> => {
    const history = await progress.historyOf(market, OWN_TAX_BACKFILL_KINDS);
    const supplies = (days: DayRange) => {
      signal?.throwIfAborted();
      return ownTax.supplies(market, currency, days);
    };
    if (history !== 'complete') {
      return ok({ status: first === undefined ? 'not-registered' : 'registered', history });
    }
    const all = await supplies(range);
    if (first === undefined) {
      const days = { from: twelveMonthsUntil(today), to: today };
      return ok({
        status: 'not-registered',
        history,
        income: ownIncomeOf(await supplies(days), limit),
        days,
        // No day on which a cost could be claimed.
        figures: hasFiguresWhileNotRegistered(all)
          ? ownTaxFigures({
              ...{ currency, supplies: all, suppliesWhileRegistered: [], costs: [] },
              ...{ ordersWithUnknownFees: 0, openTopics },
            })
          : null,
      });
    }
    const isWhole = registered.length === 1 && first.from === range.from && first.to === range.to;
    // Only a sale without a status is counted by its day.
    const needsDays = all.some(({ status, supply }) => status === 'unknown' && !isRefund(supply));
    const whileRegistered = [...(isWhole ? all : [])];
    if (!isWhole && needsDays) {
      for (const span of registered) whileRegistered.push(...(await supplies(span)));
    }
    const costs: OwnTaxCosts[] = [];
    for (const { days, ...claims } of costDays) {
      signal?.throwIfAborted();
      costs.push({ ...claims, groups: await ownTax.costs(market, days) });
    }
    // An unknown fee leaves out no tax on a day on which none is claimed (its cost is not in `net`).
    const lastWithFees = costDays
      .flatMap(({ cardFees, days }) => (cardFees === 'not-claimed' ? [] : days))
      .reduce<MarketDay | null>((last, { to }) => (last === null || to > last ? to : last), null);
    signal?.throwIfAborted();
    return ok({
      status: 'registered',
      history,
      since: first.since,
      counted: isWhole ? null : registered.map(({ from, to }) => ({ from, to })),
      figures: ownTaxFigures({
        currency,
        supplies: all,
        suppliesWhileRegistered: whileRegistered,
        costs,
        ordersWithUnknownFees:
          lastWithFees === null ? 0 : await ownTax.ordersWithUnknownFees(market, lastWithFees),
        openTopics,
      }),
    });
  };
  // Read-write only because a named statement needs it: nothing is written.
  const unit = await unitOfWork.run(market, read, timeoutMs === undefined ? {} : { timeoutMs });
  // The body never refuses.
  if (!unit.ok) throw new Error('own tax report');
  return unit.value;
}

export type SellerTaxReport =
  | { readonly history: Exclude<BackfillHistory, 'complete'> }
  | { readonly history: 'complete'; readonly rows: readonly SellerTaxRow[] };

/** The sellers' tax in the days of `range`, each document on its day in its seller's own zone. */
export async function readSellerTax(
  { unitOfWork, progress, sellerTax }: TaxReportDependencies,
  { market }: CallContext,
  range: DayRange,
  currency: string,
): Promise<SellerTaxReport> {
  const unit = await unitOfWork.run<SellerTaxReport, never>(
    market,
    async () => {
      const history = await progress.historyOf(market, SELLER_TAX_BACKFILL_KINDS);
      if (history !== 'complete') return ok({ history });
      return ok({ history, rows: sellerTaxRows(await sellerTax.groups(market, currency, range)) });
    },
    { readOnly: true },
  );
  if (!unit.ok) throw new Error('seller tax report');
  return unit.value;
}
