import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import type { AdminProductsReader } from '../ports/admin-products.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import { filterOfSelector, parseSelector } from './admin-products-list.use-case';

/** The products whose tax category needs a check against their category's. */
export interface ProductTaxReadinessView {
  readonly productsToCheck: number;
}

export type ProductTaxReadinessFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

/**
 * `admin-products.tax-readiness` (tax section PR 1.5): how many published products differ from
 * their category's tax and are not accepted, for the readiness list of the Tax settings page: the
 * number the Products list shows for the same filter. Rule: the key `catalog.product.view` and the
 * admin population.
 */
export class ProductTaxReadiness extends UseCase<
  Record<string, never>,
  ProductTaxReadinessView,
  ProductTaxReadinessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-readiness',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly adminProductsReader: Pick<AdminProductsReader, 'counts'>;
      readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ProductTaxReadinessView, ProductTaxReadinessFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const { deps } = this;
    const selector = parseSelector({ view: 'all', tax: 'differs' });
    if (!selector.ok) return err({ code: 'access.unavailable' });
    try {
      const filter = filterOfSelector(selector.value, 'all', deps.policy.locales(market).default);
      return await deps.unitOfWork.run<ProductTaxReadinessView, ProductTaxReadinessFailure>(
        market,
        async () => {
          const [productsToCheck = 0] = await deps.adminProductsReader.counts(market, [filter]);
          return ok({ productsToCheck });
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
