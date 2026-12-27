import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { RetentionPeriods } from '../../../../platform/retention/retention-periods';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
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
  readonly retention: Pick<RetentionPeriods, 'toDeleteBy'>;
  readonly clock: Clock;
}

/**
 * The instant before which a buyer's diet report is deleted: the calendar years (UTC) of the law rule
 * `diet-reports` before `now`, and one day more, so that the table's guard, which keeps every report for
 * the least the rule allows by the database's clock, never refuses one the job picked.
 */
export const dietReportPurgeEdge = (now: Temporal.Instant, years: number): Temporal.Instant =>
  now.toZonedDateTimeISO('UTC').subtract({ years, days: 1 }).toInstant();

/**
 * `catalog.purge-diet-reports` (FE-20261220-diet-report-retention-erasure; owner decision
 * 2026-12-20): deletes the buyers' reports of a mistake in food facts once they are older than the law
 * rule `diet-reports` (ADR-0076; read again with its hold before each unit), oldest first, in units of {@link DIET_REPORT_PURGE_BATCH}, at most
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
    let deleted = 0;
    for (let batch = 0; batch < DIET_REPORT_PURGE_MAX_BATCHES; batch += 1) {
      const kept = await deps.retention.toDeleteBy(context, 'diet-reports');
      if (kept === null) break;
      const before = dietReportPurgeEdge(deps.clock.now(), kept.years);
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
