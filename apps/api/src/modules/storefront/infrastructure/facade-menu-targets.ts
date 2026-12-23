import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade, CatalogIndexFacade } from '../../catalog';
import type { MenuTargets } from '../application/ports/menu-targets';
import type { MenuCategory } from '../domain/link-targets';

const PRODUCT_BATCH = 200;

/** {@link MenuTargets} over catalog's facades. Any refusal or failure is null. */
export class FacadeMenuTargets implements MenuTargets {
  constructor(
    private readonly catalog: CatalogFacade,
    private readonly categoryTree: CatalogIndexFacade,
  ) {}

  async categories(context: CallContext): Promise<readonly MenuCategory[] | null> {
    try {
      const answer = await this.categoryTree.showcaseCategories(context);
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
      const wanted: Id<'Product'>[] = [];
      for (const id of new Set(ids)) {
        // An id that is no id of ours names no product: absent, like an unknown one.
        const parsed = parseId<'Product'>(id);
        if (parsed.ok) wanted.push(parsed.value);
      }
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
}
