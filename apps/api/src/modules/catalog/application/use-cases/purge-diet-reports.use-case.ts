import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { DIET_REPORT_RETENTION_YEARS } from '../../domain/diet-report';
import type { DietReportRepository } from '../ports/diet-review';

/** Reports deleted per unit, and the most units one run takes (the next run goes on). */
export const DIET_REPORT_PURGE_BATCH = 500;
export const DIET_REPORT_PURGE_MAX_BATCHES = 20;

export interface PurgeDietReportsOutput {
  readonly deleted: number;
}

export interface PurgeDietReportsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReports: DietReportRepository;
  readonly clock: Clock;
}

/**
 * The instant before which a buyer's diet report is deleted: {@link DIET_REPORT_RETENTION_YEARS}
 * calendar years (UTC) before `now`, and one day more, so the table's guard (which checks the same
 * age against the database's clock) never refuses a report the job picked.
 */
export function dietReportPurgeEdge(now: Temporal.Instant): Temporal.Instant {
  return now
    .toZonedDateTimeISO('UTC')
    .subtract({ years: DIET_REPORT_RETENTION_YEARS, days: 1 })
    .toInstant();
}

/**
 * `catalog.purge-diet-reports` (FE-20261220-diet-report-retention-erasure; owner decision
 * 2026-12-20): deletes the buyers' reports of a mistake in food facts once they are older than the
 * retention, oldest first, in units of {@link DIET_REPORT_PURGE_BATCH}, at most
 * {@link DIET_REPORT_PURGE_MAX_BATCHES} units a run; a unit that throws fails the run (the units
 * before it stay committed, the scheduler logs the failure, the next run goes on). The Diet review rows stay (with the reason
 * `buyer-report`); only their per-reason counts shrink. Rule `system`; safe to run twice and
 * concurrently (a report another run deleted is simply not found).
 */
export class PurgeDietReports extends UseCase<
  Record<string, never>,
  PurgeDietReportsOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.purge-diet-reports',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeDietReportsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PurgeDietReportsOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { deps } = this;
    const before = dietReportPurgeEdge(deps.clock.now());
    let deleted = 0;
    for (let batch = 0; batch < DIET_REPORT_PURGE_MAX_BATCHES; batch += 1) {
      const unit = await deps.unitOfWork.run<number, never>(market, async () =>
        ok(await deps.dietReports.purgeBefore(market, before, DIET_REPORT_PURGE_BATCH)),
      );
      if (!unit.ok) break;
      deleted += unit.value;
      if (unit.value < DIET_REPORT_PURGE_BATCH) break;
    }
    return ok({ deleted });
  }
}
