import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { marketDayOf, type MarketDay } from '../domain/facts';
import type { ResolvedPeriod } from '../domain/period';
import { resolveKpiPeriod, type KpiFailure, type KpiInput } from './admin-kpi-flow';
import type { MarketingReader } from './ports/discount-use-store';
import type { MarketingSources } from './ports/marketing-sources';
import type { MarketZone } from './ports/market-zone';

const logger = new Logger('MarketingKpis');

export interface MarketingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: MarketingReader;
  readonly sources: MarketingSources;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

/** What every section of Analytics > Marketing starts from. */
export interface MarketingScope {
  readonly period: ResolvedPeriod;
  readonly currency: string;
  readonly zone: string;
  /** The Market's day now. */
  readonly today: MarketDay;
  readonly generatedAt: Temporal.Instant;
}

/** Logs what threw by its class only, never its text. */
export function warnReadFailed(name: string, context: CallContext, error: unknown): void {
  logger.warn({
    msg: `reporting.${name}.read-failed`,
    thrown:
      error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
        ? error.constructor.name
        : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * One section for a platform admin acting as themselves, on the Market's days. Whatever throws is
 * `access.unavailable`, logged by its class under `name`, so one section fails alone.
 */
export async function marketingSection<T>(
  name: string,
  deps: Pick<MarketingDependencies, 'zone' | 'clock'>,
  context: CallContext,
  input: KpiInput,
  read: (scope: MarketingScope) => Promise<Result<T, KpiFailure>>,
): Promise<Result<T, KpiFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const resolved = resolveKpiPeriod(deps, context, input.period, now);
  if (!resolved.ok) return resolved;
  const zone = deps.zone.zoneOf(market);
  try {
    return await read({
      period: resolved.value,
      currency: deps.zone.currencyOf(market),
      zone,
      today: marketDayOf(now, zone),
      generatedAt: now,
    });
  } catch (error) {
    warnReadFailed(name, context, error);
    return err({ code: 'access.unavailable' });
  }
}

/** Reads reporting's own rows in one read-only unit (ADR-0025: no transaction). */
export async function readRows<R, T>(
  deps: { readonly unitOfWork: UnitOfWork; readonly reader: R },
  context: CallContext,
  read: (reader: R) => Promise<T>,
): Promise<T> {
  const unit = await deps.unitOfWork.run<T, never>(
    context.market,
    async () => ok(await read(deps.reader)),
    { readOnly: true },
  );
  if (!unit.ok) throw new Error('reporting: a read-only unit failed');
  return unit.value;
}
