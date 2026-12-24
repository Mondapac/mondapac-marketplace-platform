import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import { adminAccountOf, brandIdOf, invalid, type ValidationFailure } from '../brands/brand-views';
import { BULK_DECIDE_MAX } from '../lists/bulk-decide';
import type { BrandMergeStore } from '../ports/brand-merge.store';

export interface BrandArchiveImpactInput {
  /** 1 to 50 brands (the most a bulk archive takes), comma-separated. */
  readonly brandIds?: unknown;
}

export interface BrandArchiveImpactOutput {
  /** One row per brand asked for, in that order; a brand with no product has zeros. */
  readonly brands: readonly {
    readonly id: string;
    /** This Market's products that point at the brand, any status, and their distinct sellers. */
    readonly products: number;
    readonly sellers: number;
  }[];
  /** The sums; `sellers` counts each seller once. */
  readonly totals: { readonly products: number; readonly sellers: number };
}

export type BrandArchiveImpactFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface BrandArchiveImpactDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly merges: BrandMergeStore;
}

/**
 * `brand.archive-impact` (brands upgrade PR 2.3, design section 6): how many products and sellers of
 * the request's Market would lose their brand if these brands were archived, for the question the
 * Archive dialog asks (move them to another brand, or leave them without one). Read-only. Rule: the
 * key `catalog.brand.read` and the admin population.
 */
export class BrandArchiveImpact extends UseCase<
  BrandArchiveImpactInput,
  BrandArchiveImpactOutput,
  BrandArchiveImpactFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-archive-impact',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandArchiveImpact');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandArchiveImpactDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandArchiveImpactInput,
  ): Promise<Result<BrandArchiveImpactOutput, BrandArchiveImpactFailure>> {
    const result = await this.#read(context, input ?? {});
    this.#logger.log({
      msg: 'catalog.brand-archive-impact',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: BrandArchiveImpactInput,
  ): Promise<Result<BrandArchiveImpactOutput, BrandArchiveImpactFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const raw = input.brandIds;
    if (typeof raw !== 'string' || raw.trim() === '') return invalid('brandIds', 'required');
    const parts = raw.split(',');
    if (parts.length > BULK_DECIDE_MAX) return invalid('brandIds', 'too-many');
    const ids: Id<'Brand'>[] = [];
    for (const [index, part] of parts.entries()) {
      const parsed = brandIdOf(part.trim(), `brandIds.${index}`);
      if (!parsed.ok) return parsed;
      if (ids.includes(parsed.value)) return invalid(`brandIds.${index}`, 'duplicate');
      ids.push(parsed.value);
    }
    const { market } = context;
    return this.deps.unitOfWork.run<BrandArchiveImpactOutput, BrandArchiveImpactFailure>(
      market,
      async () => {
        const stats = await this.deps.merges.productStats(market, ids);
        const brands = ids.map((id) => ({
          id,
          products: stats.byBrand.get(id)?.products ?? 0,
          sellers: stats.byBrand.get(id)?.sellers ?? 0,
        }));
        return ok({
          brands,
          totals: {
            products: brands.reduce((sum, brand) => sum + brand.products, 0),
            sellers: stats.sellers,
          },
        });
      },
      { readOnly: true },
    );
  }
}
