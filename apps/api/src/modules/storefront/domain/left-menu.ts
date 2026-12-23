import { MENU_FIXED_PAGES, type MenuTarget } from './link-targets';
import { NAVIGATION_KEY, SYSTEM_PAGES } from './templates';

// The left menu as the older navigation page stored it (its `rail` slot, module `nav-link`), read
// as the menus' shared target when that page is converted to a site menu's history
// (./site-menu.ts). The page's own routes are gone (Menus PR 3.3); its versions stay in the
// database and are read only this way. Pure.

/** Where a left menu entry goes, as the `nav-link` module stores it (./modules). */
type StoredTarget =
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'page'; readonly id: string }
  | { readonly kind: 'system-page'; readonly key: string }
  | { readonly kind: 'path'; readonly path: string };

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
