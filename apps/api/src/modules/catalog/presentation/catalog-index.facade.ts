import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { OfferSearchFactsQuery } from '../application/use-cases/offer-search-facts.use-case';
import type { SearchIndexStampQuery } from '../application/use-cases/search-index-stamp.use-case';
import type { PublishedOfferIdsQuery } from '../application/use-cases/published-offer-ids.use-case';
import type { CategoryKeywordsQuery } from '../application/use-cases/category-keywords.use-case';
import type { CategoryTreeQuery } from '../application/use-cases/category-tree.use-case';
import type { CategoryTreeSystemQuery } from '../application/use-cases/category-tree-system.use-case';
import type { PublicCategoryTreeQuery } from '../application/use-cases/public-category-tree.use-case';
import type { PublicCategoryTreeSystemQuery } from '../application/use-cases/public-category-tree-system.use-case';
import type {
  CatalogBatchTooLarge,
  CatalogIndexFacade,
  IndexCategory,
  CatalogValidationFailed,
  OfferSearchFactsMap,
  PublishedOfferIdsInput,
  ShowcaseCategory,
} from '../contracts';

/** The category reads of the facade: two `anonymous` / `system` pairs and one `system` read. */
export interface CategoryIndexReads {
  readonly tree: CategoryTreeQuery;
  readonly treeSystem: CategoryTreeSystemQuery;
  /** The public tree pair behind {@link CatalogIndexFacade.showcaseCategories}. */
  readonly publicTree: PublicCategoryTreeQuery;
  readonly publicTreeSystem: PublicCategoryTreeSystemQuery;
  /** The `system` read behind {@link CatalogIndexFacade.categoryKeywords}. */
  readonly keywords: CategoryKeywordsQuery;
}

/**
 * {@link CatalogIndexFacade}: each method passes the caller's context unchanged to one use case.
 * The one decision here is which of the category tree pair (the `anonymous` rule never admits the
 * system actor).
 */
export class CatalogIndexFacadeImplementation implements CatalogIndexFacade {
  constructor(
    private readonly facts: OfferSearchFactsQuery,
    private readonly published: PublishedOfferIdsQuery,
    private readonly stamp: SearchIndexStampQuery,
    private readonly categories: CategoryIndexReads,
  ) {}

  offerSearchFacts(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
    locale: string,
  ): Promise<
    Result<OfferSearchFactsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  > {
    return this.facts.execute(context, { offerIds, locale });
  }

  publishedOfferIds(
    context: CallContext,
    input: PublishedOfferIdsInput,
  ): Promise<Result<readonly Id<'Offer'>[], AccessDenied | CatalogValidationFailed>> {
    return this.published.execute(context, input);
  }

  searchIndexStamp(context: CallContext): Promise<Result<string, AccessDenied>> {
    return this.stamp.execute(context, {});
  }

  async categoryTree(
    context: CallContext,
  ): Promise<
    Result<readonly IndexCategory[], { readonly code: 'catalog.categories-unavailable' }>
  > {
    const useCase =
      context.actor.kind === 'system' ? this.categories.treeSystem : this.categories.tree;
    const result = await useCase.execute(context, {});
    if (!result.ok)
      return { ok: false, error: { code: 'catalog.categories-unavailable' } } as const;
    return {
      ok: true,
      value: result.value.categories.map(({ id, parentId, slug, name, depth }) => ({
        id,
        parentId,
        slug,
        name,
        depth,
      })),
    } as const;
  }

  categoryKeywords(
    context: CallContext,
  ): Promise<Result<ReadonlyMap<Id<'Category'>, readonly string[]>, AccessDenied>> {
    return this.categories.keywords.execute(context, {});
  }

  async showcaseCategories(
    context: CallContext,
    locale?: string,
  ): Promise<
    Result<readonly ShowcaseCategory[], { readonly code: 'catalog.categories-unavailable' }>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.categories.publicTreeSystem
        : this.categories.publicTree;
    const result = await useCase.execute(context, locale === undefined ? {} : { locale });
    if (!result.ok)
      return { ok: false, error: { code: 'catalog.categories-unavailable' } } as const;
    return {
      ok: true,
      value: result.value.categories.map(
        ({ id, parentId, slug, name, depth, position, imageUrl, hasLiveProducts, inMenu }) => ({
          id,
          parentId,
          slug,
          name,
          depth,
          position,
          imageUrl,
          hasLiveProducts,
          inMenu,
        }),
      ),
    } as const;
  }
}
