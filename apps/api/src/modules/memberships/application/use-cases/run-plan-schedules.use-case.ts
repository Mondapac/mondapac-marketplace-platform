import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MembershipsFailure } from '../memberships-failure';
import type { PublishingDependencies } from '../publishing/publishing-dependencies';
import { runSchedule } from '../publishing/schedule-run';
import type { ScheduleRecord } from '../ports/plan-schedules.repository';

export interface RunPlanSchedulesResult {
  /** Schedules that took a step. */
  readonly done: number;
  readonly failed: number;
}

/** Schedules taken in one run; the next minute goes on. */
const PER_RUN = 50;

/**
 * `memberships.run-plan-schedules`: publishes the versions whose start has come and brings back the
 * version before where the return has come. Rule `system`, run every minute per hosted Market. Late
 * is still done, except a start after its own return. A schedule that throws stays open and is tried
 * again; it does not stop the others.
 */
export class RunPlanSchedules extends UseCase<
  Record<string, never>,
  RunPlanSchedulesResult,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.run-plan-schedules',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RunPlanSchedules');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<RunPlanSchedulesResult, MembershipsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const due = await this.deps.unitOfWork.run<readonly ScheduleRecord[], MembershipsFailure>(
      market,
      async () => ok(await this.deps.schedules.due(market, this.deps.clock.now(), PER_RUN)),
      { readOnly: true },
    );
    if (!due.ok) return due;
    let done = 0;
    let failed = 0;
    for (const schedule of due.value) {
      const outcome = await this.step(context, schedule);
      if (outcome === null) continue;
      if (outcome === 'failed') failed += 1;
      else done += 1;
      // `refused`, `superseded` and `return-time-passed` need an admin: the plan's page shows them.
      const level = ['live', 'published', 'returned'].includes(outcome) ? 'log' : 'warn';
      this.#logger[level]({
        msg: 'memberships.run-plan-schedules',
        scheduleId: schedule.id,
        outcome,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ done, failed });
  }

  private async step(context: CallContext, schedule: ScheduleRecord) {
    try {
      const result = await runSchedule(this.deps, context, schedule);
      return result.ok ? result.value : ('failed' as const);
    } catch {
      return 'failed' as const;
    }
  }
}
