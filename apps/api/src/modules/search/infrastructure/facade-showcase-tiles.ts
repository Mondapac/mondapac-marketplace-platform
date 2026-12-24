import type { CallContext, Id } from '@mondapac/shared-kernel';
import type {
  CatalogFacade,
  CatalogIndexFacade,
  ShowcaseBrandCard,
  ShowcaseCategory,
} from '../../catalog';
import type { ShowcaseTiles } from '../application/ports/showcase-tiles';

/**
 * {@link ShowcaseTiles} over catalog's `showcaseBrands`, `pickedProducts` and `showcaseCategories` pairs (the
 * request's anonymous use case, or its `-system` twin for the health job), the context unchanged.
 * Any refusal or failure is `null`.
 */
export class FacadeShowcaseTiles implements ShowcaseTiles {
  constructor(
    private readonly catalog: CatalogFacade,
    private readonly index: CatalogIndexFacade,
  ) {}

  async brandCards(
    context: CallContext,
    brandIds: readonly string[],
  ): Promise<readonly ShowcaseBrandCard[] | null> {
    try {
      const result = await this.catalog.showcaseBrands(context, { kind: 'cards', brandIds });
      return result.ok && result.value.kind === 'cards' ? result.value.brands : null;
    } catch {
      return null;
    }
  }

  async brandsOfProducts(
    context: CallContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, Id<'Brand'>> | null> {
    try {
      const result = await this.catalog.showcaseBrands(context, {
        kind: 'product-brands',
        productIds,
      });
      return result.ok && result.value.kind === 'product-brands' ? result.value.brands : null;
    } catch {
      return null;
    }
  }

  async pickedProducts(
    context: CallContext,
    productId: Id<'Product'>,
  ): Promise<readonly Id<'Product'>[] | null> {
    try {
      const result = await this.catalog.pickedProducts(context, productId);
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }

  async categories(
    context: CallContext,
    language: string | null,
  ): Promise<readonly ShowcaseCategory[] | null> {
    try {
      const result = await this.index.showcaseCategories(context, language ?? undefined);
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }
}
