import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogIndexFacade } from '../../catalog';
import type { CategoryKeywordSource } from '../application/ports/category-keywords';

/**
 * {@link CategoryKeywordSource} over `CatalogIndexFacade.categoryKeywords`, the context unchanged.
 * Any refusal or failure is `null`.
 */
export class FacadeCategoryKeywords implements CategoryKeywordSource {
  constructor(private readonly catalog: CatalogIndexFacade) {}

  async keywords(
    context: CallContext,
  ): Promise<ReadonlyMap<Id<'Category'>, readonly string[]> | null> {
    try {
      const result = await this.catalog.categoryKeywords(context);
      return result.ok ? result.value : null;
    } catch {
      return null;
    }
  }
}
