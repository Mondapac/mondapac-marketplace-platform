import {
  fixedPageOf,
  menuLinkStatus,
  type MenuCategory,
  type MenuLinkFacts,
  type MenuTarget,
} from './link-targets';

// The final address of a link of the buyer site, and the name it has when the admin wrote none:
// the one place that builds them for the mega menus and the site menus. Every address is built by
// code from the owner's answer, or is a custom link that was checked when it was saved. Pure.

/** A landing page buyers can open now. */
export interface SiteLandingPage {
  readonly path: string;
  readonly title: string;
}

/** A category as a link shows it: its name in the buyer's language, and its picture. */
export interface SiteCategory extends MenuCategory {
  readonly imageUrl: string | null;
}

/** A product a buyer can open now. */
export interface SiteProduct {
  readonly name: string;
  readonly categoryId: string | null;
  readonly imageId: string | null;
}

/** {@link MenuLinkFacts} with what the live records are called and where they are. */
export interface SiteLinkFacts extends MenuLinkFacts {
  readonly liveLandingPages: ReadonlyMap<string, SiteLandingPage>;
  readonly categories: ReadonlyMap<string, SiteCategory> | null;
  readonly products: ReadonlyMap<string, SiteProduct> | null;
}

export interface SiteLink {
  readonly href: string;
  readonly newTab: boolean;
  /** Leaves the site. */
  readonly external: boolean;
}

/** A category page, at every depth (categories C6: one segment). */
export const categoryPath = (slug: string): string => `/c/${slug}`;

/** The longest name part of a product address. */
const PRODUCT_SLUG_MAX = 60;

/**
 * The name part of a product address: the rule of `productSlug` in `apps/web/src/storefront/links.ts`
 * (the examples of `site-links.spec.ts` are its examples too), so the product page never redirects
 * a link built here. Empty for a name with no Latin letter or digit.
 */
function productSlug(name: string): string {
  const folded = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['’‘`]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  if (folded.length <= PRODUCT_SLUG_MAX) return folded;
  const head = folded.slice(0, PRODUCT_SLUG_MAX + 1);
  // A hyphen at the cut keeps the last word whole; otherwise back up to the previous boundary.
  const boundary = head.endsWith('-') ? PRODUCT_SLUG_MAX : head.lastIndexOf('-');
  return (boundary > 0 ? head.slice(0, boundary) : head.slice(0, PRODUCT_SLUG_MAX)).replace(
    /-+$/u,
    '',
  );
}

/** A product page: `/p/<name>-<id>`, or `/p/<id>` when the name leaves nothing. */
export function productPath(id: string, name: string): string {
  const slug = productSlug(name);
  return slug === '' ? `/p/${id}` : `/p/${slug}-${id}`;
}

const here = (href: string): SiteLink => ({ href, newTab: false, external: false });

/** Where a target leads now, or null while it is not live: the link is then not shown. */
export function siteLinkOf(target: MenuTarget, facts: SiteLinkFacts): SiteLink | null {
  if (menuLinkStatus(target, facts) !== 'live') return null;
  switch (target.kind) {
    case 'site-page':
    case 'info-page': {
      const page = fixedPageOf(target);
      return page === null ? null : here(page.path);
    }
    case 'landing-page': {
      const page = facts.liveLandingPages.get(target.id);
      return page === undefined ? null : here(page.path);
    }
    case 'category': {
      const category = facts.categories?.get(target.id);
      return category === undefined ? null : here(categoryPath(category.slug));
    }
    case 'product': {
      const product = facts.products?.get(target.id);
      return product === undefined ? null : here(productPath(target.id, product.name));
    }
    case 'path':
      return { href: target.path, newTab: target.newTab, external: false };
    case 'external':
      return { href: target.url, newTab: target.newTab, external: true };
  }
}

/** What a target is called when the admin wrote no label; null for a custom link or no answer. */
export function siteNameOf(target: MenuTarget, facts: SiteLinkFacts): string | null {
  switch (target.kind) {
    case 'site-page':
    case 'info-page':
      return fixedPageOf(target)?.title ?? null;
    case 'landing-page':
      return facts.liveLandingPages.get(target.id)?.title ?? null;
    case 'category':
      return facts.categories?.get(target.id)?.name ?? null;
    case 'product':
      return facts.products?.get(target.id)?.name ?? null;
    case 'path':
    case 'external':
      return null;
  }
}
