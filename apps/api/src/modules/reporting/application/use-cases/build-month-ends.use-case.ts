import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  automaticMonths,
  MONTH_END_AUTOMATIC_TRIES,
  MONTH_END_RETRY_HOURS,
  monthOfDay,
} from '../../domain/month-end';
import { marketDayOf } from '../../domain/facts';
import {
  MONTH_END_LEASE_MINUTES,
  MONTH_END_MAX_TAKES,
  type MonthEndPackage,
} from '../../domain/month-end-package';
import { buildMonthEnd, type MonthEndDependencies } from '../month-end-build';
import type { MonthEndOutcome } from '../ports/month-end-store';

/** Packages one run makes; the next run goes on. */
export const MONTH_END_BUILDS_PER_RUN = 3;

export interface BuiltMonthEnds {
  readonly asked: number;
  readonly ready: number;
  readonly unchanged: number;
  readonly failed: number;
}

/**
 * `reporting.build-month-ends` (accounting 3.2), rule `system`: asks by itself for the package of every
 * recent month without one, then builds what waits, an admin's requests among it. A build that throws ends
 * its request as failed and the run too; one whose process died is taken again, a few times. Safe to run
 * twice and concurrently: a request is taken by one worker, and only that worker ends it.
 */
export class BuildMonthEnds extends UseCase<Record<string, never>, BuiltMonthEnds, never> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.build-month-ends',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('BuildMonthEnds');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MonthEndDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<BuiltMonthEnds, never>> {
    const { market } = context;
    const { unitOfWork, store, clock } = this.deps;
    const asked = await this.askForRecentMonths(context);
    const built = { ready: 0, unchanged: 0, failed: 0 };
    for (let n = 0; n < MONTH_END_BUILDS_PER_RUN; n += 1) {
      const now = clock.now();
      const taken = await unitOfWork.run(market, async () =>
        ok(await store.take(market, now, now.subtract({ minutes: MONTH_END_LEASE_MINUTES }))),
      );
      if (!taken.ok || taken.value === null) break;
      const request = taken.value;
      let outcome: MonthEndOutcome = { state: 'failed', failure: 'unexpected' };
      let thrown: Error | null = null;
      if (request.takes <= MONTH_END_MAX_TAKES) {
        try {
          outcome = await buildMonthEnd(this.deps, context, request.month);
        } catch (error) {
          thrown = error instanceof Error ? error : new Error(String(error));
        }
      }
      const ended = await unitOfWork.run(market, async () =>
        ok(await store.finish(market, request, outcome, clock.now())),
      );
      if (ended.ok && ended.value) built[outcome.state] += 1;
      this.#logger[outcome.state === 'failed' ? 'warn' : 'log']({
        msg: 'reporting.month-end',
        month: request.month,
        outcome: outcome.state === 'failed' ? outcome.failure : outcome.state,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      if (thrown !== null) throw thrown;
    }
    return ok({ asked, ...built });
  }

  private async askForRecentMonths({ market }: CallContext): Promise<number> {
    const { unitOfWork, store, reader, zone, clock, ids } = this.deps;
    const now = clock.now();
    const today = marketDayOf(now, zone.zoneOf(market));
    const due = await unitOfWork.run(
      market,
      async () => {
        const first = await reader.firstSaleDay(market);
        const months = automaticMonths(today, first === null ? null : monthOfDay(first));
        const [from, to] = [months[0], months.at(-1)];
        if (from === undefined || to === undefined) return ok([]);
        const requests = await store.ofMonths(market, from, to);
        const wait = now.subtract({ hours: MONTH_END_RETRY_HOURS });
        return ok(
          months.filter((month) =>
            mayTry(
              requests.filter((one) => one.month === month),
              wait.epochMilliseconds,
            ),
          ),
        );
      },
      { readOnly: true },
    );
    if (!due.ok || due.value.length === 0) return 0;
    const asked = await unitOfWork.run(market, async () => {
      let created = 0;
      for (const month of due.value) {
        const { created: isNew } = await store.request(market, {
          ...{ id: ids.next<'MonthEndPackage'>(), month, requestedBy: null, requestedAt: now },
        });
        if (isNew) created += 1;
      }
      return ok(created);
    });
    return asked.ok ? asked.value : 0;
  }
}

/** A month the worker asks for: it has no answer, and the worker did not fail too often or just now. */
function mayTry(requests: readonly MonthEndPackage[], waitUntil: number): boolean {
  if (requests.some(({ state }) => state !== 'failed')) return false;
  const own = requests.filter(({ requestedBy }) => requestedBy === null);
  return (
    own.length < MONTH_END_AUTOMATIC_TRIES &&
    requests.every(({ finishedAt }) => (finishedAt?.epochMilliseconds ?? 0) <= waitUntil)
  );
}
