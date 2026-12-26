import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_TAX_CATEGORY_OVERRIDE } from '../../contracts/permissions';
import { editorAccountOf } from '../categories/category-editor';
import type { ProductTaxCorrectionStore } from '../ports/product-tax-correction.store';
import {
  taxCorrectionIdOf,
  taxCorrectionView,
  type TaxCorrectionFailure,
  type TaxCorrectionView,
} from '../products/product-tax-corrections';

export interface ProductTaxCorrectionReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxCorrections: Pick<ProductTaxCorrectionStore, 'find' | 'items'>;
}

/**
 * `product-tax-correction.read`: how far a confirmed batch of this admin is, for the page that waits
 * for it. Counts and stable codes only. Rule: the protected key `catalog.tax-category.override`.
 */
export class ProductTaxCorrectionRead extends UseCase<
  { readonly correctionId: unknown },
  TaxCorrectionView,
  TaxCorrectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-correction-read',
    rule: { kind: 'permissions', allOf: [CATALOG_TAX_CATEGORY_OVERRIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxCorrectionReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly correctionId: unknown },
  ): Promise<Result<TaxCorrectionView, TaxCorrectionFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const id = taxCorrectionIdOf(input.correctionId);
    if (!id.ok) return id;
    const { market } = context;
    const { deps } = this;
    try {
      return await deps.unitOfWork.run<TaxCorrectionView, TaxCorrectionFailure>(
        market,
        async () => {
          const batch = await deps.taxCorrections.find(market, id.value);
          if (batch === null || batch.state === 'draft' || batch.createdByAccountId !== accountId) {
            return err({ code: 'tax-correction.not-found' } as const);
          }
          return ok(taxCorrectionView(batch, await deps.taxCorrections.items(market, id.value)));
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
