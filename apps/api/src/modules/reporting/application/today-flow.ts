import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type AccessDenied } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { todayWindowOf, type DaySoFar, type TodayWindow } from '../domain/today-so-far';
import type { MarketZone } from './ports/market-zone';
import type { TodayReader } from './ports/today-reader';

export interface TodayDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: TodayReader;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

const logger = new Logger('TodaySoFar');

/**
 * Reads today and the same day last week side by side for a platform admin acting as themselves, in
 * one read-only unit (ADR-0025: no transaction), on the Market's clock. A store failure is
 * `access.unavailable`, logged by its class under `name`.
 */
export async function readTodaySoFar<T>(
  name: string,
  deps: TodayDependencies,
  context: CallContext,
  read: (currency: string, part: DaySoFar) => Promise<T>,
): Promise<
  Result<
    {
      readonly window: TodayWindow;
      readonly currency: string;
      readonly now: T;
      readonly before: T;
    },
    AccessDenied
  >
> {
  const { market } = context;
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const window = todayWindowOf(deps.clock.now(), deps.zone.zoneOf(market));
  const currency = deps.zone.currencyOf(market);
  try {
    const unit = await deps.unitOfWork.run<readonly [T, T], never>(
      market,
      async () =>
        ok(await Promise.all([read(currency, window.today), read(currency, window.lastWeek)])),
      { readOnly: true },
    );
    if (!unit.ok) return err({ code: 'access.unavailable' });
    const [now, before] = unit.value;
    return ok({ window, currency, now, before });
  } catch (error) {
    logger.warn({
      msg: 'reporting.today-so-far.read-failed',
      figure: name,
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
