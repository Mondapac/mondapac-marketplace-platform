import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BrandMergeStore } from '../ports/brand-merge.store';

/** Runs whose moves are deleted per unit, and the most units one run takes. */
export const BRAND_MERGE_PURGE_RUNS = 20;
const PURGE_MAX_BATCHES = 10;

export interface PurgeBrandMergeMovesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly merges: BrandMergeStore;
  readonly clock: Clock;
}

/**
 * `catalog.purge-brand-merge-moves` (brands upgrade PR 2.1): once a run's 30 days of Undo ended,
 * the list of products it moved is no longer needed and is deleted; the merge record and the run
 * stay (the brand page's history). This Market's runs, {@link BRAND_MERGE_PURGE_RUNS} a unit.
 * Rule `system`; idempotent.
 */
export class PurgeBrandMergeMoves extends UseCase<
  Record<string, never>,
  { readonly runs: number },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.purge-brand-merge-moves',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeBrandMergeMovesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly runs: number }, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { deps } = this;
    let runs = 0;
    for (let batch = 0; batch < PURGE_MAX_BATCHES; batch += 1) {
      const unit = await deps.unitOfWork.run<number, never>(market, async () =>
        ok(await deps.merges.purgeMoves(market, deps.clock.now(), BRAND_MERGE_PURGE_RUNS)),
      );
      if (!unit.ok) break;
      runs += unit.value;
      if (unit.value < BRAND_MERGE_PURGE_RUNS) break;
    }
    return ok({ runs });
  }
}
