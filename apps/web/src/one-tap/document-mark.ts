// Which documents may load Google's One Tap script (guest sign-up PR 4.1c). The proxy decides once
// per page, with the decision that writes the page's Content-Security-Policy, and tells the layout
// in an internal request header. No server-only marker: the proxy uses it.

import { isPagePreviewPath } from '../page-preview/frame-origins.ts';
import { isPopupPreviewPath } from '../popup/preview-path.ts';
import { CHECKOUT_PATH } from '../storefront/mega-menu-path.ts';

/**
 * The internal request header of a page that may load the script: Google's public client id. The
 * proxy always sets or removes it, so a value the browser sent never arrives.
 */
export const ONE_TAP_HEADER = 'x-mp-one-tap';

const CLIENT_ID = /^[A-Za-z0-9._-]{1,200}$/u;

/** A Google client id, or null for anything else. */
export const clientIdOf = (value: unknown): string | null =>
  typeof value === 'string' && CLIENT_ID.test(value) ? value : null;

/** The client id in an answer of `identity/customer/social/providers`: there only while One Tap is on. */
export const oneTapClientIdIn = (body: unknown): string | null =>
  typeof body === 'object' && body !== null
    ? clientIdOf((body as { googleOneTapClientId?: unknown }).googleOneTapClientId)
    : null;

/** The path however its address is written; null when it cannot be read. */
function plainPath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname)
      .toLowerCase()
      .replace(/\/{2,}/gu, '/');
  } catch {
    return null;
  }
}

const isCheckoutPath = (path: string): boolean =>
  path === CHECKOUT_PATH || path.startsWith(`${CHECKOUT_PATH}/`);

/**
 * Whether the document at `pathname` may reach Google Analytics. Never at checkout, which holds
 * Stripe's card fields (PCI DSS 4.0 6.4.3), nor at an address that cannot be read.
 */
export function mayMeasureDocument(pathname: string): boolean {
  const path = plainPath(pathname);
  return path !== null && !isCheckoutPath(path);
}

/**
 * Whether the document at `pathname` may ever load the script. Never at checkout, which holds
 * Stripe's card fields (PCI DSS 4.0 6.4.3), however the address is written, and never on a preview.
 */
export function mayMarkDocument(pathname: string): boolean {
  const path = plainPath(pathname);
  if (path === null || isCheckoutPath(path)) return false;
  // Answers of the site's own routes are no documents.
  if (path.startsWith('/api/')) return false;
  return !isPagePreviewPath(path) && !isPopupPreviewPath(path);
}
