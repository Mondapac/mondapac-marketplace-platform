import { FOOTER_INFO_PAGES, knownPathStatus } from './footer';
import {
  MENU_FIXED_PAGES,
  menuLinkStatus,
  type MenuLinkFacts,
  type MenuLinkStatus,
  type MenuTarget,
} from './link-targets';
import type { ModuleConfig } from './modules';
import type { ServedSlot } from './placements';
import { NAVIGATION_KEY, SYSTEM_PAGES } from './templates';

// The left menu as buyers get it (Menus upgrade design v6, section 2): each entry of the approved
// navigation's `rail` slot with its address built by code, and without the entries that lead
// nowhere now (a category hidden from menus or empty, a landing page buyers cannot open, a page
// the site only answers "coming soon" for). The rule itself is the one of ./link-targets. Pure.

/** The navigation slot that holds the left menu. */
export const LEFT_MENU_SLOT = 'rail';

/** Where a left menu entry goes, as the `nav-link` module stores it (./modules). */
type StoredTarget =
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'page'; readonly id: string }
  | { readonly kind: 'system-page'; readonly key: string }
  | { readonly kind: 'path'; readonly path: string };

const storedTarget = (config: ModuleConfig): StoredTarget => config.target as StoredTarget;

const PAGE_PATHS = new Map(MENU_FIXED_PAGES.map((page) => [`${page.kind}:${page.key}`, page.path]));

/** The stored target as the menus' shared one; null when it has no address of its own. */
export function leftMenuTarget(target: StoredTarget): MenuTarget | null {
  switch (target.kind) {
    case 'category':
      return { kind: 'category', id: target.id };
    case 'page':
      return { kind: 'landing-page', id: target.id };
    case 'path':
      return { kind: 'path', path: target.path, newTab: false };
    case 'system-page': {
      const { key } = target;
      if (PAGE_PATHS.has(`site-page:${key}`)) return { kind: 'site-page', key };
      if (PAGE_PATHS.has(`info-page:${key}`)) return { kind: 'info-page', key };
      // The other system pages (search, cart, account) open by their path; one of a product, a
      // category or an order has no address without that thing.
      const path = key === NAVIGATION_KEY ? undefined : SYSTEM_PAGES.get(key)?.path;
      return path === undefined || path.includes(':')
        ? null
        : { kind: 'path', path, newTab: false };
    }
  }
}

/** What the menu's links need to be asked about, so nothing is read for a menu without them. */
export interface LeftMenuNeeds {
  readonly infoPages: readonly string[];
  readonly landingPages: readonly string[];
  readonly categories: boolean;
}

const railTargets = (slots: readonly ServedSlot[]): (MenuTarget | null)[] =>
  slots
    .filter((slot) => slot.key === LEFT_MENU_SLOT)
    .flatMap((slot) => slot.modules.map((entry) => leftMenuTarget(storedTarget(entry.config))));

export function leftMenuNeeds(slots: readonly ServedSlot[]): LeftMenuNeeds {
  const targets = railTargets(slots);
  return {
    // A site path may name an information page as well.
    infoPages: targets.some((to) => to?.kind === 'info-page' || to?.kind === 'path')
      ? FOOTER_INFO_PAGES.map((page) => page.key)
      : [],
    landingPages: [
      ...new Set(targets.flatMap((to) => (to?.kind === 'landing-page' ? [to.id] : []))),
    ],
    categories: targets.some((to) => to?.kind === 'category'),
  };
}

export interface LeftMenuFacts extends Omit<MenuLinkFacts, 'liveLandingPages' | 'products'> {
  /** The landing pages buyers can open now: id -> slug. */
  readonly landingSlugs: ReadonlyMap<string, string>;
}

function statusOf(target: MenuTarget, facts: LeftMenuFacts): MenuLinkStatus {
  // A path typed by hand to a page the site knows follows that page.
  if (target.kind === 'path') return knownPathStatus(target.path, facts.publishedInfoPages);
  return menuLinkStatus(target, {
    ...facts,
    liveLandingPages: new Set(facts.landingSlugs.keys()),
    products: null,
  });
}

/** The address a live entry opens; null when it is not live now. */
export function leftMenuHref(target: MenuTarget, facts: LeftMenuFacts): string | null {
  if (statusOf(target, facts) !== 'live') return null;
  switch (target.kind) {
    case 'site-page':
    case 'info-page':
      return PAGE_PATHS.get(`${target.kind}:${target.key}`) ?? null;
    case 'landing-page':
      return `/l/${facts.landingSlugs.get(target.id)!}`;
    case 'category':
      return `/c/${facts.categories!.get(target.id)!.slug}`;
    case 'path':
      return target.path;
    default:
      // The left menu stores no product and no outside link yet.
      return null;
  }
}

/**
 * The navigation slots as buyers get them: each left menu entry `{ label, icon?, href }`, dead ones
 * left out; every other slot as it is.
 */
export const withLeftMenuLinks = (
  slots: readonly ServedSlot[],
  facts: LeftMenuFacts,
): ServedSlot[] =>
  slots.map((slot) =>
    slot.key !== LEFT_MENU_SLOT
      ? slot
      : {
          ...slot,
          modules: slot.modules.flatMap((entry) => {
            const target = leftMenuTarget(storedTarget(entry.config));
            const href = target === null ? null : leftMenuHref(target, facts);
            if (href === null) return [];
            const { label, icon } = entry.config;
            return [{ ...entry, config: { label, ...(icon === undefined ? {} : { icon }), href } }];
          }),
        },
  );
