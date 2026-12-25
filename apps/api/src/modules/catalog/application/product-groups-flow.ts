import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { MAX_FACADE_BATCH } from '../contracts/catalog.facade';
import type { CatalogUnavailable } from '../contracts/catalog.facade';
import type { OfferSellUnitsFailure } from './offers/offer-sell-units-request';
import { CategoryPathsUnavailableError } from './ports/category-paths.reader';
import type { ProductGroups, ProductGroupsReader } from './ports/product-groups.reader';

export interface ProductGroupsInput {
  readonly productIds: readonly string[];
}

export interface ProductGroupsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly productGroupsReader: ProductGroupsReader;
}

export type ProductGroupsAnswer = ReadonlyMap<Id<'Product'>, ProductGroups>;
export type ProductGroupsFailure = OfferSellUnitsFailure | CatalogUnavailable;

/** The one read behind `ProductGroupsQuery` and `ProductGroupsSystemQuery`; the request is checked whole before any read. */
export async function productGroups(
  deps: ProductGroupsDependencies,
  context: CallContext,
  input: ProductGroupsInput,
): Promise<Result<ProductGroupsAnswer, ProductGroupsFailure>> {
  if (!Array.isArray(input.productIds)) {
    return err({ code: 'validation.failed', fields: [{ path: 'productIds', code: 'type' }] });
  }
  if (input.productIds.length > MAX_FACADE_BATCH) return err({ code: 'batch.too-large' });
  const requested = new Set<Id<'Product'>>();
  for (const value of input.productIds as readonly unknown[]) {
    const id = typeof value === 'string' ? parseId<'Product'>(value) : null;
    if (id === null || !id.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'productIds', code: 'format' }] });
    }
    requested.add(id.value);
  }
  if (requested.size === 0) return ok(new Map());
  try {
    return await deps.unitOfWork.run<ProductGroupsAnswer, ProductGroupsFailure>(
      context.market,
      async () => ok(await deps.productGroupsReader.read(context.market, [...requested])),
      { readOnly: true },
    );
  } catch (error) {
    if (error instanceof CategoryPathsUnavailableError) return err({ code: 'catalog.unavailable' });
    throw error;
  }
}
