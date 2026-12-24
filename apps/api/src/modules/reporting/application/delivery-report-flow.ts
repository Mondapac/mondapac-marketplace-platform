import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  averageOf,
  changesOf,
  type DeliveryChanges,
  type DeliveryFigures,
  type DeliveryHistory,
  type DeliveryTally,
  type FreeDeliveryRow,
} from '../domain/delivery-report';
import { marketDayOf, type MarketDay } from '../domain/facts';
import type { ResolvedPeriod } from '../domain/period';
import { resolveKpiPeriod, type KpiFailure, type KpiInput } from './admin-kpi-flow';
import type { DeliveryReportReader, DeliveryScope } from './ports/delivery-report-reader';
import type { MarketZone } from './ports/market-zone';

export interface DeliveryReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: DeliveryReportReader;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

/** What the report and the dashboard card both start with. */
export interface DeliverySummary {
  readonly tally: DeliveryTally;
  /** The result with the free delivery added back: what pricing alone would have given. */
  readonly resultWithoutFreeDelivery: bigint;
  /** The courier cost of one delivery; null with none. */
  readonly averageCost: bigint | null;
  /** The discounted deliveries among those in the result. */
  readonly freeDeliveries: number;
  readonly previous: DeliveryFigures;
  readonly changes: DeliveryChanges;
  readonly history: DeliveryHistory;
}

export const freeDeliveriesOf = (rows: readonly FreeDeliveryRow[]): number =>
  rows.reduce((sum, row) => sum + row.deliveries, 0);

export function summaryOf(
  tally: DeliveryTally,
  previous: DeliveryFigures,
  freeDelivery: readonly FreeDeliveryRow[],
  history: DeliveryHistory,
): DeliverySummary {
  const { figures } = tally;
  return {
    tally,
    resultWithoutFreeDelivery: figures.result + figures.freeDelivery,
    averageCost: averageOf(figures.courierCost, figures.deliveries),
    freeDeliveries: freeDeliveriesOf(freeDelivery),
    previous,
    changes: changesOf(figures, previous),
    history,
  };
}

/**
 * Whether the older deliveries are all in the report: everything paid from the Market day after the
 * backfill's window end came from the event worker, so the report is complete from that day on.
 */
export function historyOf(
  backfill: { readonly until: Temporal.Instant; readonly finished: boolean } | null,
  zone: string,
): DeliveryHistory {
  if (backfill === null) return { finished: false, completeFrom: null };
  if (backfill.finished) return { finished: true, completeFrom: null };
  const next = Temporal.PlainDate.from(marketDayOf(backfill.until, zone)).add({ days: 1 });
  return { finished: false, completeFrom: next.toString() as MarketDay };
}

export interface DeliveryPeriod {
  readonly period: ResolvedPeriod;
  readonly currency: string;
  readonly generatedAt: Temporal.Instant;
}

const logger = new Logger('DeliveryReport');

/**
 * Resolves the period on the Market's today and runs `read` for its two ranges in one read-only
 * unit (ADR-0025: no transaction). A store failure is `access.unavailable`, logged by its class.
 */
export async function readDeliveryPeriod<T>(
  deps: DeliveryReportDependencies,
  context: CallContext,
  input: KpiInput,
  read: (current: DeliveryScope, previous: DeliveryScope, zone: string) => Promise<T>,
): Promise<Result<DeliveryPeriod & { readonly answer: T }, KpiFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const resolved = resolveKpiPeriod(deps, context, input.period, now);
  if (!resolved.ok) return resolved;
  const period = resolved.value;
  const currency = deps.zone.currencyOf(market);
  try {
    const unit = await deps.unitOfWork.run<T, never>(
      market,
      async () =>
        ok(
          await read(
            { currency, range: period.current },
            { currency, range: period.previous },
            deps.zone.zoneOf(market),
          ),
        ),
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    return ok({ period, currency, generatedAt: now, answer: unit.value });
  } catch (error) {
    logger.warn({
      msg: 'reporting.delivery-report.read-failed',
      thrown:
        error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
          ? error.constructor.name
          : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

/** A row's name, or null when its owner did not give one. */
export const nameIn = <K extends Id<'Seller'> | Id<'SellerOrder'>>(
  names: ReadonlyMap<K, string>,
  id: K,
): string | null => names.get(id) ?? null;
