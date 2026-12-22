import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CatalogUnavailable } from '../../contracts/catalog.facade';
import type { ProductLinksStore } from '../ports/product-links.store';
import { productIdOf } from './product-lifecycle';

export interface PickedProductsInput {
  readonly productId: unknown;
}

export interface PickedProductsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly links: Pick<ProductLinksStore, 'liveLinkedIdsOf'>;
}

/**
 * The picked related products of a product a buyer may see (related products phase 5, showcase
 * source `picked`): ids only, in the admin's order; only published, not paused products, and none
 * when the product itself is not. A malformed, unknown, hidden or other-Market id is the same empty
 * answer, never an error. Shared by the `anonymous` / `system` pair.
 */
export async function readPickedProducts(
  deps: PickedProductsDependencies,
  context: CallContext,
  input: PickedProductsInput,
): Promise<Result<readonly Id<'Product'>[], CatalogUnavailable>> {
  const productId = productIdOf(input.productId);
  if (productId === null) return ok([]);
  const { market } = context;
  try {
    return await deps.unitOfWork.run<readonly Id<'Product'>[], CatalogUnavailable>(
      market,
      async () => ok(await deps.links.liveLinkedIdsOf(market, productId)),
      { readOnly: true },
    );
  } catch {
    // The caller (search) answers a failed source as an empty row, as for every showcase source.
    return err({ code: 'catalog.unavailable' });
  }
}
