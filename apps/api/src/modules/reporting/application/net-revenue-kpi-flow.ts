import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { marketDayOf } from '../domain/facts';
import {
  ledgerReadinessOf,
  matchLedgerDays,
  readinessWindow,
  type LedgerReadiness,
} from '../domain/ledger';
import { marketGateOf, type NetRevenueSums, type Withheld } from '../domain/net-revenue-figure';
import type { DayRange, ResolvedPeriod } from '../domain/period';
import { resolveKpiPeriod, type KpiFailure, type KpiInput } from './admin-kpi-flow';
import type { LedgerKpiReader } from './ports/ledger-kpi-reader';
import type { MarketZone } from './ports/market-zone';
import type { NetRevenueKpiReader } from './ports/net-revenue-kpi-reader';

const logger = new Logger('NetRevenueKpiFlow');

export interface NetRevenueKpiDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: NetRevenueKpiReader;
  readonly ledger: Pick<LedgerKpiReader, 'matchFacts' | 'backfillState'>;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

/** What both net revenue reads answer beside their figures. */
export interface NetRevenuePeriod {
  readonly period: ResolvedPeriod;
  readonly currency: string;
  readonly generatedAt: Temporal.Instant;
  /** When the newest order row of the period was written; null with none. */
  readonly refreshedAt: Temporal.Instant | null;
  /** The week of matching ledger that gates every amount taken from it (FE-066). */
  readonly readiness: LedgerReadiness;
}

export interface NetRevenueFacts {
  readonly current: NetRevenueSums;
  readonly previous: NetRevenueSums;
  /** Why no amount of the Market may show at all; null when they may. */
  readonly gate: Withheld | null;
  readonly estimatedDeliveries: () => Promise<number>;
}

/**
 * Reads the period, the one before it, and what may hold every amount back, then works the answer
 * out, in one read-only unit (ADR-0025). Orders and credits belong to the Market days they were paid
 * and given on, never UTC days. A store failure is `access.unavailable`, logged by its class only.
 */
export async function readNetRevenuePeriod<A>(
  deps: NetRevenueKpiDependencies,
  context: CallContext,
  input: KpiInput,
  answerOf: (facts: NetRevenueFacts) => Promise<A> | A,
): Promise<Result<NetRevenuePeriod & { readonly answer: A }, KpiFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const resolved = resolveKpiPeriod(deps, context, input.period, now);
  if (!resolved.ok) return resolved;
  const period = resolved.value;
  const currency = deps.zone.currencyOf(market);
  const window: DayRange = readinessWindow(marketDayOf(now, deps.zone.zoneOf(market)));
  try {
    const unit = await deps.unitOfWork.run(
      market,
      async () => {
        const [current, previous, history, match, backfill] = await Promise.all([
          deps.reader.rangeSums(market, currency, period.current),
          deps.reader.rangeSums(market, currency, period.previous),
          deps.reader.history(market),
          deps.ledger.matchFacts(market, currency, window),
          deps.ledger.backfillState(market),
        ]);
        const days = matchLedgerDays(window, match.paid, match.commission, match.knownUnpaid);
        const readiness = ledgerReadinessOf(backfill, window, days);
        const answer = await answerOf({
          current: current.sums,
          previous: previous.sums,
          gate: marketGateOf(history, readiness),
          estimatedDeliveries: () =>
            deps.reader.estimatedDeliveries(market, currency, period.current),
        });
        return ok({ refreshedAt: current.refreshedAt, readiness, answer });
      },
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    return ok({ period, currency, generatedAt: now, ...unit.value });
  } catch (error) {
    logger.warn({
      msg: 'reporting.net-revenue.read-failed',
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
