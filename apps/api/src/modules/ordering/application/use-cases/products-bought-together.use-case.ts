import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_PRODUCTS_BOUGHT_TOGETHER, type RankingFailure } from '../../contracts';
import type { ProductPairStore } from '../ports/product-pairs.store';

export interface ProductsBoughtTogetherDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly pairs: ProductPairStore;
}

export interface ProductsBoughtTogetherInput {
  readonly productId: Id<'Product'>;
  readonly limit: number;
}

/** Any UUID (the column's type); a malformed id is refused before it reaches PostgreSQL. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `ordering.products-bought-together` (related products phase 1): the products most often on the
 * same paid order as one product, from the nightly product pair table. Rule `anonymous` (the row is
 * public): product ids in rank order, never a count. An unknown product, or one without pairs,
 * answers an empty list. One read-only unit.
 */
export class ProductsBoughtTogetherQuery extends UseCase<
  ProductsBoughtTogetherInput,
  readonly Id<'Product'>[],
  RankingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.products-bought-together',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductsBoughtTogetherDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductsBoughtTogetherInput,
  ): Promise<Result<readonly Id<'Product'>[], RankingFailure>> {
    const productId = input?.productId;
    if (typeof productId !== 'string' || !UUID.test(productId)) {
      return err({ code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] });
    }
    const limit = input.limit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PRODUCTS_BOUGHT_TOGETHER) {
      return err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
    }
    return this.deps.unitOfWork.run<readonly Id<'Product'>[], RankingFailure>(
      context.market,
      async () =>
        ok(
          await this.deps.pairs.partnersOf(
            context.market,
            productId.toLowerCase() as Id<'Product'>,
            limit,
          ),
        ),
      { readOnly: true },
    );
  }
}
