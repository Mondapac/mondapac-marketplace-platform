import type { CallContext } from '@mondapac/shared-kernel';
import type { SiteCategory, SiteProduct } from '../../domain/site-links';

/**
 * What a public read of the site's menus asks of catalog, sellers and languages, always through their facades
 * with the request's `CallContext`, so every answer is of the request's Market and public. Names
 * are in `language` where the owner has them, else the Market's default. Null when the owner
 * cannot answer: the caller never guesses.
 */
export interface SiteTargets {
  /** The languages buyers can read the site in now. */
  languages(context: CallContext): Promise<readonly string[] | null>;
  /** The public category tree, depth first in the admin's order. */
  categories(
    context: CallContext,
    language: string | null,
  ): Promise<readonly SiteCategory[] | null>;
  /** The products among these a buyer can open now. A batch read. */
  products(
    context: CallContext,
    ids: readonly string[],
    language: string | null,
  ): Promise<ReadonlyMap<string, SiteProduct> | null>;
  /** The seller whose store page has this slug and is open to buyers; `id` is null for none. */
  sellerOfSlug(context: CallContext, slug: string): Promise<{ readonly id: string | null } | null>;
  /** The active brand whose page has this slug; `id` is null for none. */
  brandOfSlug(context: CallContext, slug: string): Promise<{ readonly id: string | null } | null>;
}

export const SITE_TARGETS = Symbol('STOREFRONT_SITE_TARGETS');
