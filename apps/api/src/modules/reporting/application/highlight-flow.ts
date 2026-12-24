import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { ResolvedPeriod } from '../domain/period';
import { resolveKpiPeriod, type KpiFailure, type KpiInput } from './admin-kpi-flow';
import type { MarketZone } from './ports/market-zone';

export interface HighlightDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

/** One figure of the "Analytics highlights" with the period it is of. */
export interface HighlightAnswer<T> {
  readonly period: ResolvedPeriod;
  readonly currency: string;
  readonly generatedAt: Temporal.Instant;
  readonly highlight: T;
}

const logger = new Logger('Highlights');

/**
 * Reads one highlight for a platform admin acting as themselves, in one read-only unit (ADR-0025:
 * no transaction). A store failure is `access.unavailable`, logged by its class under `name`.
 */
export async function readHighlight<T>(
  name: string,
  deps: HighlightDependencies,
  context: CallContext,
  input: KpiInput,
  read: (period: ResolvedPeriod, currency: string) => Promise<T>,
): Promise<Result<HighlightAnswer<T>, KpiFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const resolved = resolveKpiPeriod(deps, context, input.period, now);
  if (!resolved.ok) return resolved;
  const period = resolved.value;
  const currency = deps.zone.currencyOf(market);
  try {
    const unit = await deps.unitOfWork.run<T, never>(
      market,
      async () => ok(await read(period, currency)),
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    return ok({ period, currency, generatedAt: now, highlight: unit.value });
  } catch (error) {
    logger.warn({
      msg: 'reporting.highlight.read-failed',
      highlight: name,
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
