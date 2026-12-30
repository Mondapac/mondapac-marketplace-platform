import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { RetentionPeriods } from '../../../../platform/retention/retention-periods';
import {
  ObjectStoreUnavailableError,
  type ObjectStore,
} from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { monthEndPurgeEdge } from '../../domain/month-end-package';
import { monthEndPrefix } from '../month-end-build';
import type { MonthEndStore } from '../ports/month-end-store';

/** Files deleted between two looks at the rule, and the most looks of one run. */
export const MONTH_END_PURGE_BATCH = 20;
export const MONTH_END_PURGE_MAX_BATCHES = 10;
/** A file no version names is left alone this long: a build may be about to name it. */
export const MONTH_END_ORPHAN_HOURS = 24;
const LIST_PAGE = 500;

export interface PurgeMonthEndsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly store: MonthEndStore;
  readonly objectStore: ObjectStore;
  readonly retention: Pick<RetentionPeriods, 'toDeleteBy' | 'mustKeep'>;
  readonly clock: Clock;
}

export interface PurgedMonthEnds {
  readonly purged: number;
  readonly orphans: number;
}

/**
 * `reporting.purge-month-ends` (accounting 3.2), rule `system`: deletes the files that are older than the law
 * rule `accounting-packages` (ADR-0076), counted from the day each was made; the rule and its hold are read
 * again before each batch. The row stays, with its figures and the day its file went. Also deletes files no
 * version names, which a build that died leaves behind; not under a hold either, as after a restore of the
 * database such a file may be the only copy. The file goes first: when the row is then not
 * written, the next run finds the file gone and writes it. Safe to run twice.
 */
export class PurgeMonthEnds extends UseCase<Record<string, never>, PurgedMonthEnds, never> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.purge-month-ends',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeMonthEndsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<PurgedMonthEnds, never>> {
    const purged = await this.purge(context);
    try {
      return ok({ purged, orphans: await this.sweep(context) });
    } catch (error) {
      // No storage is set up, or it does not answer: there is nothing to look at until the next run.
      if (error instanceof ObjectStoreUnavailableError) return ok({ purged, orphans: 0 });
      throw error;
    }
  }

  private async purge(context: CallContext): Promise<number> {
    const { market } = context;
    const { unitOfWork, store, objectStore, retention, clock } = this.deps;
    let purged = 0;
    for (let batch = 0; batch < MONTH_END_PURGE_MAX_BATCHES; batch += 1) {
      const kept = await retention.toDeleteBy(context, 'accounting-packages');
      if (kept === null) break;
      const now = clock.now();
      const old = await unitOfWork.run(
        market,
        async () =>
          ok(
            await store.filesBefore(
              market,
              monthEndPurgeEdge(now, kept.years),
              MONTH_END_PURGE_BATCH,
            ),
          ),
        { readOnly: true },
      );
      if (!old.ok) break;
      for (const { id, objectKey } of old.value) {
        await objectStore.delete(objectKey);
        await unitOfWork.run(market, async () => ok(await store.markPurged(market, id, now)));
        purged += 1;
      }
      if (old.value.length < MONTH_END_PURGE_BATCH) break;
    }
    return purged;
  }

  private async sweep(context: CallContext): Promise<number> {
    const { market } = context;
    const { unitOfWork, store, objectStore, retention, clock } = this.deps;
    const youngest = clock.now().subtract({ hours: MONTH_END_ORPHAN_HOURS }).epochMilliseconds;
    let orphans = 0;
    for (let after: string | null = null; ;) {
      if (await retention.mustKeep(context, 'accounting-packages')) return orphans;
      const page: Awaited<ReturnType<ObjectStore['list']>> = await objectStore.list(
        monthEndPrefix(market.marketId),
        { after, limit: LIST_PAGE },
      );
      const old = page.objects
        .filter(({ lastModified }) => lastModified.epochMilliseconds < youngest)
        .map(({ key }) => key);
      if (old.length > 0) {
        const unknown = await unitOfWork.run(
          market,
          async () => ok(await store.unknownKeys(market, old)),
          { readOnly: true },
        );
        for (const key of unknown.ok ? unknown.value : []) {
          await objectStore.delete(key);
          orphans += 1;
        }
      }
      if (page.next === null) return orphans;
      after = page.next;
    }
  }
}
