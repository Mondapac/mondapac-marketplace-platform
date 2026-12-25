import 'server-only';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { activeFilterCount, type ListingState } from '../catalog/listing-state.ts';
import {
  DEFAULT_SELLER_SORT,
  sellersNarrowed,
  type SellersState,
} from '../sellers/sellers-state.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';
import {
  DEFAULT_IMAGE,
  DESCRIPTION_KEYS,
  cutDescription,
  cutTitle,
  pageTitle,
  type DescriptionKey,
} from './defaults.ts';
import { indexingOnFor } from './indexing.ts';
import { fillTemplate, loadSiteSeo, type SiteSeo, type TemplateType } from './seo-settings.ts';

/** What a page tells search engines and link previews about itself (SEO plan, package 1). */
export interface PageSeo {
  /** The page's own name; absent on the home page, whose title is the store title alone. */
  readonly name?: string;
  /** Already filled from page data; cut to the description length here. */
  readonly description: string;
  /**
   * The canonical path: the current path with the query that names the page (the search words)
   * and nothing else. Filters and sort never belong here.
   */
  readonly path: string;
  /** A listing's page; page 1 has no `page` parameter. */
  readonly page?: number;
  /** Keep the page out of the index; its links are still followed. */
  readonly noindex?: boolean;
  /** The page's own image: a site path or an https URL. */
  readonly image?: string;
  /** A feed of the page's section (the blog's RSS): a site path and its name. */
  readonly feed?: { readonly path: string; readonly title: string };
  /**
   * The whole title, for a page whose admin-written SEO title stands alone (the home page): no
   * title template around it. Wins over `name`.
   */
  readonly absoluteTitle?: string;
  /**
   * The admin's template of this page type (SEO settings, Page types), used for the title and the
   * description the page has no text of its own for. `values` fills its placeholders; a template
   * with a placeholder that has no value is left out. Set `title` or `description` to false where
   * the page already has its own text.
   */
  readonly template?: {
    readonly type: TemplateType;
    readonly values: Readonly<Record<string, string>>;
    readonly title?: boolean;
    readonly description?: boolean;
  };
}

/** Fills a description template of `seo.descriptions`; `{store}` is the store title. */
export async function seoDescription(
  key: DescriptionKey,
  values: Record<string, string> = {},
): Promise<string> {
  const [store, t, site] = await Promise.all([
    getTranslations('store'),
    getTranslations('seo.descriptions'),
    loadSiteSeo(),
  ]);
  return t(DESCRIPTION_KEYS[key], { ...values, store: site.siteName ?? store('title') });
}

/** Any filter or an order other than the default makes a listing a copy of its plain page. */
export function listingNoindex(state: ListingState): boolean {
  return activeFilterCount(state.filters) > 0 || state.sort !== 'recommended';
}

export function sellersNoindex(state: SellersState): boolean {
  return sellersNarrowed(state) || state.sort !== DEFAULT_SELLER_SORT;
}

/** The origin of the listed host the request came to; none on sample data or an unknown host. */
export async function requestOrigin(): Promise<string | undefined> {
  const config = storefrontApiConfig();
  if (config === null) return undefined;
  return storefrontHostFor(config, (await headers()).get('host'))?.origin;
}

/**
 * Only a path on this site or an https URL; anything else (a logo key, another scheme) is no
 * image. A path is checked after parsing, since the parser reads `\` as `/` and drops tabs and
 * newlines (`/\evil.example` would leave the site).
 */
export function imageUrl(value: string | undefined, origin: string): string | undefined {
  if (value === undefined) return undefined;
  try {
    if (value.startsWith('/')) {
      const url = new URL(value, origin);
      return url.origin === origin ? url.href : undefined;
    }
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The absolute canonical, or none when parsing changed the path: a `.` or `..` segment from a
 * path param would collapse into another page's address.
 */
export function canonicalOf(
  seo: Pick<PageSeo, 'path' | 'page'>,
  origin: string,
): string | undefined {
  const url = new URL(seo.path, origin);
  if (url.origin !== origin || url.pathname !== seo.path.split('?', 1)[0]) return undefined;
  if (seo.page !== undefined && seo.page > 1) url.searchParams.set('page', String(seo.page));
  return url.href;
}

/**
 * The page-level robots rule. Next takes a page's robots instead of the layout's, so the root
 * rule is repeated here: while indexing is off every page is `noindex, nofollow`.
 */
function robotsOf(noindex: boolean, site: SiteSeo): Pick<Metadata, 'robots'> {
  if (!indexingOnFor(site)) return { robots: { index: false, follow: false } };
  return noindex ? { robots: { index: false, follow: true } } : {};
}

/** The robots rule alone, for a layout whose every page stays out of the index. */
export async function noindexMetadata(): Promise<Metadata> {
  return robotsOf(true, await loadSiteSeo());
}

type AccountPage =
  | 'overview'
  | 'orders'
  | 'addresses'
  | 'lists'
  | 'stores'
  | 'settings'
  | 'reviews'
  | 'notifications'
  | 'credit'
  | 'club'
  | 'rewards'
  | 'rewards-history'
  | 'invite'
  | 'food'
  | 'delete';

/** An account page's head tags: its menu title and description; never indexed. */
export async function accountMetadata(page: AccountPage, path: string): Promise<Metadata> {
  const [t, description] = await Promise.all([
    getTranslations('account.titles'),
    seoDescription(`account-${page}`),
  ]);
  return pageMetadata({ name: t(page), description, path, noindex: true });
}

/**
 * The site's share image as an absolute URL on the image origin (the API origin as the browser
 * reaches it, or its CDN); none when the Market has no image or no image origin is set.
 */
export function siteShareImage(
  site: SiteSeo,
): { readonly url: string; readonly alt: string } | undefined {
  const origin = storefrontApiConfig()?.imageOrigin;
  if (site.shareImage === null || origin === null || origin === undefined) return undefined;
  try {
    const url = new URL(site.shareImage.path, origin);
    return url.origin === new URL(origin).origin
      ? { url: url.href, alt: site.shareImage.alt }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The page's title and description once the page type's template has had its say. */
function texts(
  seo: PageSeo,
  site: SiteSeo,
  siteName: string,
): { name?: string; absolute?: string; description: string } {
  const template = seo.template;
  const own = template === undefined ? undefined : site.templates[template.type];
  const fromTemplate = (field: 'title' | 'description'): string | null =>
    own === undefined || template === undefined || template[field] === false
      ? null
      : fillTemplate(own[field], { site: siteName, ...template.values });
  const title = fromTemplate('title');
  const description = fromTemplate('description') ?? seo.description;
  // The home page has no name: its template title is the whole title.
  const absolute = seo.absoluteTitle ?? (template?.type === 'home' ? title : null);
  if (absolute !== null && absolute !== undefined) return { absolute, description };
  const name = (template?.type === 'home' ? undefined : title) ?? seo.name;
  return name === undefined ? { description } : { name, description };
}

/** The canonical link and, for a section with one, its feed (`<link rel="alternate">`). */
function alternatesOf(
  canonical: string | undefined,
  feed: PageSeo['feed'],
  origin: string,
): Pick<Metadata, 'alternates'> {
  const types =
    feed === undefined
      ? undefined
      : { 'application/rss+xml': [{ url: new URL(feed.path, origin).href, title: feed.title }] };
  if (canonical === undefined && types === undefined) return {};
  return {
    alternates: {
      ...(canonical === undefined ? {} : { canonical }),
      ...(types === undefined ? {} : { types }),
    },
  };
}

/** The Metadata of a buyer-site page; every page builds its head tags here. */
export async function pageMetadata(seo: PageSeo): Promise<Metadata> {
  const [store, origin, site] = await Promise.all([
    getTranslations('store'),
    requestOrigin(),
    loadSiteSeo(),
  ]);
  const storeTitle = site.siteName ?? store('title');
  const pick = texts(seo, site, storeTitle);
  const title =
    pick.absolute !== undefined
      ? cutTitle(pick.absolute)
      : pick.name === undefined
        ? storeTitle
        : pageTitle(cutTitle(pick.name), storeTitle, site.titleTemplate ?? undefined);
  const description = cutDescription(pick.description);
  const robots = robotsOf(seo.noindex === true, site);
  // Without a known host there is no absolute URL to give, so no canonical, og:url or image.
  if (origin === undefined) {
    return {
      title: { absolute: title },
      description,
      ...robots,
      openGraph: { type: 'website', siteName: storeTitle, title, description },
      twitter: { card: 'summary', title, description },
    };
  }
  const canonical = canonicalOf(seo, origin);
  const own = imageUrl(seo.image ?? DEFAULT_IMAGE, origin);
  const shared = own === undefined ? siteShareImage(site) : undefined;
  const image = own ?? shared?.url;
  return {
    metadataBase: new URL(origin),
    title: { absolute: title },
    description,
    ...alternatesOf(canonical, seo.feed, origin),
    ...robots,
    openGraph: {
      type: 'website',
      siteName: storeTitle,
      title,
      description,
      ...(canonical === undefined ? {} : { url: canonical }),
      ...(image === undefined
        ? {}
        : { images: [shared === undefined ? { url: image } : { url: image, alt: shared.alt }] }),
    },
    twitter: {
      card: image === undefined ? 'summary' : 'summary_large_image',
      title,
      description,
      ...(image === undefined ? {} : { images: [image] }),
    },
  };
}
