import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MenuLinkFacts, MenuTarget } from '../domain/link-targets';
import { pageSummaries } from './page-flow';
import type { MenuTargets } from './ports/menu-targets';
import type { StorefrontDependencies } from './storefront-dependencies';

// Asks the owners of a list of link targets what is live now: the facts `menuLinkStatus` reads.
// The mega menus and the sliders share it, so both show and hide a target by the same rule.

type Targets = readonly { readonly kind: string }[];

const ofKind = <K extends MenuTarget['kind']>(targets: Targets, kind: K) =>
  targets.filter((to): to is Extract<MenuTarget, { kind: K }> => to.kind === kind);

/** The live pages among the targets, in the unit of the caller. */
export async function targetPageFacts(
  deps: Pick<StorefrontDependencies, 'pages' | 'clock'>,
  market: MarketContext,
  targets: Targets,
): Promise<Pick<MenuLinkFacts, 'publishedInfoPages' | 'liveLandingPages'>> {
  const infoKeys = ofKind(targets, 'info-page').map((to) => to.key);
  const asksLanding = ofKind(targets, 'landing-page').length > 0;
  return {
    publishedInfoPages: new Set(
      infoKeys.length === 0
        ? []
        : await deps.pages.publishedSystemKeys(market, [...new Set(infoKeys)]),
    ),
    liveLandingPages: new Set(
      asksLanding
        ? (await pageSummaries(deps, market)).flatMap((page) =>
            page.kind === 'dynamic' && page.status === 'published' && page.id !== null
              ? [page.id]
              : [],
          )
        : [],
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
