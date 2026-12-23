import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { MAX_BRAND_NAMES } from '../../catalog';
import type { CatalogFacade, CatalogIndexFacade } from '../../catalog';
import { readAdminStoreNames } from '../../sellers';
import type { SellersFacade } from '../../sellers';
import type { MenuBrand, MenuSeller, MenuTargets } from '../application/ports/menu-targets';
import type { MenuCategory } from '../domain/link-targets';

const PRODUCT_BATCH = 200;
const SELLER_BATCH = 100;

/** The distinct ids that are ids of ours; any other names nothing, like an unknown one. */
const idsOf = <T extends string>(values: readonly string[]): Id<T>[] => {
  const ids: Id<T>[] = [];
  for (const value of new Set(values)) {
    const parsed = parseId<T>(value);
    if (parsed.ok) ids.push(parsed.value);
  }
  return ids;
};

/** {@link MenuTargets} over the facades of catalog and sellers. Any refusal or failure is null. */
export class FacadeMenuTargets implements MenuTargets {
  constructor(
    private readonly catalog: CatalogFacade,
    private readonly categoryTree: CatalogIndexFacade,
    private readonly stores: SellersFacade,
  ) {}

  async categories(
    context: CallContext,
    language?: string,
  ): Promise<readonly MenuCategory[] | null> {
    try {
      const answer = await this.categoryTree.showcaseCategories(context, language);
      return answer.ok
        ? answer.value.map(({ id, parentId, slug, name, inMenu }) => ({
            id,
            parentId,
            slug,
            name,
            inMenu,
          }))
        : null;
    } catch {
      return null;
    }
  }

  async publishedProducts(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlySet<string> | null> {
    const published = new Set<string>();
    try {
      const wanted = idsOf<'Product'>(ids);
      for (let from = 0; from < wanted.length; from += PRODUCT_BATCH) {
        const answer = await this.catalog.productsForLinking(
          context,
          wanted.slice(from, from + PRODUCT_BATCH),
          null,
        );
        if (!answer.ok) return null;
        for (const id of answer.value.keys()) published.add(id);
      }
    } catch {
      return null;
    }
    return published;
  }

  async sellers(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, MenuSeller> | null> {
    const found = new Map<string, MenuSeller>();
    try {
      const wanted = idsOf<'Seller'>(ids);
      const names = await readAdminStoreNames(this.stores, context, wanted);
      if (names === 'unavailable') return null;
      for (let from = 0; from < wanted.length; from += SELLER_BATCH) {
        const batch = wanted.slice(from, from + SELLER_BATCH);
        const slugs = await this.stores.publishedStoreSlugs(context, batch);
        if (!slugs.ok) return null;
        for (const id of batch) {
          const name = names.get(id) ?? null;
          if (name !== null) found.set(id, { name, slug: slugs.value.get(id) ?? null });
        }
      }
    } catch {
      return null;
    }
    return found;
  }

  async brands(
    context: CallContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, MenuBrand> | null> {
    const found = new Map<string, MenuBrand>();
    try {
      const wanted = idsOf<'Brand'>(ids);
      for (let from = 0; from < wanted.length; from += MAX_BRAND_NAMES) {
        const answer = await this.catalog.showcaseBrands(context, {
          kind: 'names',
          brandIds: wanted.slice(from, from + MAX_BRAND_NAMES),
        });
        if (!answer.ok || answer.value.kind !== 'names') return null;
        for (const { id, slug, name } of answer.value.brands) found.set(id, { name, slug });
      }
    } catch {
      return null;
    }
    return found;
  }
}
