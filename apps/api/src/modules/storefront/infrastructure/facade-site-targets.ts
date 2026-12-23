import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade, CatalogIndexFacade } from '../../catalog';
import type { LanguagesFacade } from '../../languages';
import type { SellersFacade } from '../../sellers';
import type { SiteTargets } from '../application/ports/site-targets';
import type { SiteCategory, SiteProduct } from '../domain/site-links';

const PRODUCT_BATCH = 200;

/** {@link SiteTargets} over the facades of catalog, sellers and languages. Any refusal or failure is null. */
export class FacadeSiteTargets implements SiteTargets {
  constructor(
    private readonly catalog: CatalogFacade,
    private readonly categoryTree: CatalogIndexFacade,
    private readonly stores: SellersFacade,
    private readonly site: Pick<LanguagesFacade, 'publishedLanguages'>,
  ) {}

  async languages(context: CallContext): Promise<readonly string[] | null> {
    try {
      return await this.site.publishedLanguages(context);
    } catch {
      return null;
    }
  }

  async categories(
    context: CallContext,
    language: string | null,
  ): Promise<readonly SiteCategory[] | null> {
    try {
      const answer = await this.categoryTree.showcaseCategories(context, language ?? undefined);
      return answer.ok
        ? answer.value.map(({ id, parentId, slug, name, inMenu, imageUrl }) => ({
            id,
            parentId,
            slug,
            name,
            inMenu,
            imageUrl,
          }))
        : null;
    } catch {
      return null;
    }
  }

  async products(
    context: CallContext,
    ids: readonly string[],
    language: string | null,
  ): Promise<ReadonlyMap<string, SiteProduct> | null> {
    const wanted: Id<'Product'>[] = [];
    for (const id of new Set(ids)) {
      const parsed = parseId<'Product'>(id);
      if (parsed.ok) wanted.push(parsed.value);
    }
    const found = new Map<string, SiteProduct>();
    try {
      for (let from = 0; from < wanted.length; from += PRODUCT_BATCH) {
        const answer = await this.catalog.publishedProductCards(
          context,
          wanted.slice(from, from + PRODUCT_BATCH),
          language ?? undefined,
        );
        if (!answer.ok) return null;
        for (const [id, card] of answer.value) found.set(id, card);
      }
    } catch {
      return null;
    }
    return found;
  }

  async sellerOfSlug(context: CallContext, slug: string) {
    try {
      const answer = await this.stores.publishedStoreSellerId(context, slug);
      return answer.ok ? { id: answer.value } : null;
    } catch {
      return null;
    }
  }

  async brandOfSlug(context: CallContext, slug: string) {
    try {
      const answer = await this.catalog.showcaseBrands(context, { kind: 'by-slug', slug });
      return answer.ok && answer.value.kind === 'by-slug' ? { id: answer.value.brandId } : null;
    } catch {
      return null;
    }
  }
}
