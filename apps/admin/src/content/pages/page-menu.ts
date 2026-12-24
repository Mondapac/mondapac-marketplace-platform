import type { PageDetail } from './page-types.ts';

/** The system pages whose mega menu is chosen as `site-page:<key>` (storefront). */
const SITE_PAGES = new Set(['home', 'offers', 'express', 'search', 'sellers', 'cart', 'account']);

/** How the mega menu choice of a page is named, and the group it follows when it has none. */
export interface PageMenuTargets {
  readonly own: string;
  readonly group: 'group:all-landing-pages' | 'group:all-help-pages' | null;
}

/**
 * The targets that decide the mega menu of a page of the editor, or null when it is not chosen
 * here: checkout never has one, and the category, product and seller pages are templates of many
 * pages (their menu is set on the menu's Shown on tab).
 */
export function pageMenuTargets(
  page: Pick<PageDetail, 'id' | 'kind' | 'systemKey' | 'templateKey' | 'path'>,
): PageMenuTargets | null {
  if (page.kind === 'dynamic') {
    return page.id === null
      ? null
      : { own: `landing-page:${page.id}`, group: 'group:all-landing-pages' };
  }
  if (page.systemKey === null) return null;
  if (page.templateKey === 'system.info') {
    const help = page.path === '/help' || page.path.startsWith('/help/');
    return { own: `info-page:${page.systemKey}`, group: help ? 'group:all-help-pages' : null };
  }
  if (page.templateKey === 'system.membership') {
    return { own: `info-page:${page.systemKey}`, group: null };
  }
  return SITE_PAGES.has(page.systemKey)
    ? { own: `site-page:${page.systemKey}`, group: null }
    : null;
}
