import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { BrandRepository } from '../ports/brand.repository';

/** Products released per unit, and the most units one run takes; the rest wait for the next run. */
export const RELEASE_PRODUCTS_BATCH = 500;
export const RELEASE_MAX_BATCHES = 40;

export interface ReleaseArchivedBrandProductsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
}

/**
 * `catalog.release-archived-brand-products` (brands upgrade PR 2.3): leaves without a brand this
 * Market's products that still point at a brand archived without a merge, so the published ones show
 * under Unlinked names. Its first run releases the products orphaned before archiving asked about
 * them; after that it finds only what an archive cannot reach itself: the products of the other
 * Markets (brands are shared, an archive runs in one Market) and a publish that ran at the same
 * moment. Products of a merged brand are left alone: merging it again in their Market moves them.
 * Rule `system`; idempotent.
 */
export class ReleaseArchivedBrandProducts extends UseCase<
  Record<string, never>,
  { readonly released: number },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.release-archived-brand-products',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReleaseArchivedBrandProductsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly released: number }, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    let released = 0;
    for (let batch = 0; batch < RELEASE_MAX_BATCHES; batch += 1) {
      const unit = await this.deps.unitOfWork.run<number, never>(market, async () =>
        ok(await this.deps.brands.releaseArchivedProducts(market, RELEASE_PRODUCTS_BATCH)),
      );
      if (!unit.ok) break;
      released += unit.value;
      if (unit.value < RELEASE_PRODUCTS_BATCH) break;
    }
    return ok({ released });
  }
}
