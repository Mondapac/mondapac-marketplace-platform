import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_TAX_CATEGORY_OVERRIDE } from '../../contracts/permissions';
import type { CatalogMarketPolicy, TaxCategoryOption } from '../ports/catalog-market-policy';
import type { TaxCorrectionFailure } from '../products/product-tax-corrections';

export interface TaxCorrectionOptions {
  readonly taxCategories: readonly TaxCategoryOption[];
}

export interface ProductTaxCorrectionOptionsDependencies {
  readonly policy: Pick<CatalogMarketPolicy, 'taxCategories'>;
}

/**
 * `product-tax-correction.options`: the tax categories the Market offers, in its order, with the
 * message each is shown by: what "Correct tax" lets an admin choose. Market configuration only.
 * Rule: the protected key `catalog.tax-category.override`.
 */
export class ProductTaxCorrectionOptions extends UseCase<
  Record<string, never>,
  TaxCorrectionOptions,
  TaxCorrectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-correction-options',
    rule: { kind: 'permissions', allOf: [CATALOG_TAX_CATEGORY_OVERRIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxCorrectionOptionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<TaxCorrectionOptions, TaxCorrectionFailure>> {
    try {
      return Promise.resolve(
        ok({
          taxCategories: this.deps.policy.taxCategories(context.market).map((c) => ({ ...c })),
        }),
      );
    } catch {
      return Promise.resolve(err({ code: 'access.unavailable' }));
    }
  }
}
