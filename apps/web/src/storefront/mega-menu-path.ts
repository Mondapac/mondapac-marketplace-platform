// The address a page asks the mega menu for (mega menu PR 3.1). The proxy, the layout and the
// browser all go through `menuPathOf`, so only addresses the API knows by their form ever leave
// the site: never a query, never an address that carries a token (`/invite/<token>`), and one
// spelling per page, which keeps the server's short memory small. No server-only marker: the
// browser uses it too.

/** The internal request header the proxy puts the page's menu address in, for the root layout. */
export const MENU_PATH_HEADER = 'x-mp-menu-path';

/** Checkout never has a mega menu, so nothing is asked there. */
export const CHECKOUT_PATH = '/checkout';
/** Any page with no choice of its own: it shows the default menu. */
export const OTHER_PATH = '/other';

const MAX_LENGTH = 300;
const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const FIXED = new RegExp(`^/(?:${SLUG}|(?:help|sell)/${SLUG})$`, 'u');
/** A page named by its record's slug; an old category address names the parent first. */
const BY_SLUG = new RegExp(`^/(?:(l|s|brands)/(${SLUG})|c/(?:${SLUG}/)?(${SLUG}))$`, 'u');
const PRODUCT = /^\/p\/(?:[^/]*-)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu;

/** The address to ask the menu of a page for; anything unknown is {@link OTHER_PATH}. */
export function menuPathOf(pathname: string | null | undefined): string {
  if (typeof pathname !== 'string' || pathname.length > MAX_LENGTH) return OTHER_PATH;
  const path = pathname.replace(/\/+$/u, '');
  if (path === '') return pathname === '' ? OTHER_PATH : '/';
  if (path === CHECKOUT_PATH || path.startsWith(`${CHECKOUT_PATH}/`)) return CHECKOUT_PATH;
  // Every account page has the account's one choice (some of their addresses name an order).
  if (path === '/account' || path.startsWith('/account/')) return '/account';
  const product = PRODUCT.exec(path)?.[1];
  if (product !== undefined) return `/p/${product.toLowerCase()}`;
  const named = BY_SLUG.exec(path);
  if (named !== null) return named[3] === undefined ? `/${named[1]}/${named[2]}` : `/c/${named[3]}`;
  return FIXED.test(path) ? path : OTHER_PATH;
}
