import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { MenuLinkFacts, MenuTarget } from '../domain/link-targets';
import type { SiteLinkFacts } from '../domain/site-links';
import { landingPageSummaries } from './page-flow';
import type { MenuTargets } from './ports/menu-targets';
import type { SiteTargets } from './ports/site-targets';
import type { StorefrontDependencies } from './storefront-dependencies';

// Asks the owners of a list of link targets what is live now: the facts `menuLinkStatus` reads,
// and for a public read also the names and addresses `siteLinkOf` reads. It knows no document, so
// every menu of the site shows and hides a target by the same rule.

type Targets = readonly { readonly kind: string }[];

const ofKind = <K extends MenuTarget['kind']>(targets: Targets, kind: K) =>
  targets.filter((to): to is Extract<MenuTarget, { kind: K }> => to.kind === kind);

const idsOf = <T extends string>(rows: readonly { readonly id: string }[]): Id<T>[] => {
  const ids: Id<T>[] = [];
  for (const id of new Set(rows.map((row) => row.id))) {
    const parsed = parseId<T>(id);
    if (parsed.ok) ids.push(parsed.value);
  }
  return ids;
};

/** The live pages among the targets, in the unit of the caller. Landing pages are read by id. */
export async function targetPageFacts(
  deps: Pick<StorefrontDependencies, 'pages' | 'clock'>,
  market: MarketContext,
  targets: Targets,
): Promise<Pick<SiteLinkFacts, 'publishedInfoPages' | 'liveLandingPages'>> {
  const infoKeys = new Set(ofKind(targets, 'info-page').map((to) => to.key));
  const landingIds = idsOf<'StorefrontPage'>(ofKind(targets, 'landing-page'));
  return {
    publishedInfoPages: new Set(
      infoKeys.size === 0 ? [] : await deps.pages.publishedSystemKeys(market, [...infoKeys]),
    ),
    liveLandingPages: new Map(
      (await landingPageSummaries(deps, market, landingIds)).flatMap((page) =>
        page.status === 'published' && page.id !== null
          ? [[page.id, { path: page.path, title: page.title }] as const]
          : [],
      ),
    ),
  };
}

/** The facts of catalog's targets, asked outside any unit; a fault is null (never guessed). */
export async function targetCatalogFacts(
  deps: { readonly menuTargets: MenuTargets },
  context: CallContext,
  targets: Targets,
): Promise<Pick<MenuLinkFacts, 'categories' | 'products'>> {
  const productIds = ofKind(targets, 'product').map((to) => to.id);
  const [categories, products] = await Promise.all([
    ofKind(targets, 'category').length > 0 ? deps.menuTargets.categories(context) : [],
    productIds.length > 0
      ? deps.menuTargets.publishedProducts(context, productIds)
      : new Set<string>(),
  ]);
  return {
    categories: categories === null ? null : new Map(categories.map((row) => [row.id, row])),
    products,
  };
}

/** Like {@link targetCatalogFacts} for a public read: with names, addresses and pictures. */
export async function siteCatalogFacts(
  deps: { readonly siteTargets: Pick<SiteTargets, 'categories' | 'products'> },
  context: CallContext,
  targets: Targets,
  language: string | null,
): Promise<Pick<SiteLinkFacts, 'categories' | 'products'>> {
  const productIds = ofKind(targets, 'product').map((to) => to.id);
  const [categories, products] = await Promise.all([
    ofKind(targets, 'category').length > 0 ? deps.siteTargets.categories(context, language) : [],
    productIds.length > 0
      ? deps.siteTargets.products(context, productIds, language)
      : new Map<string, never>(),
  ]);
  return {
    categories: categories === null ? null : new Map(categories.map((row) => [row.id, row])),
    products,
  };
}
