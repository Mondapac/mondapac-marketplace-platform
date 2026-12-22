import type { Consent } from '../consent/consent.ts';

// What the buyer site tells the engagement API about shopping behaviour (personalization 1a;
// personal showcases, phase 5): today only the product a buyer viewed. It goes through the
// same-origin relay (`/api/engagement/events`, src/storefront/session-relay.ts), which passes the
// session and the engagement guest cookie and adds `Engagement-Consent: granted` itself, from the
// site's own HttpOnly consent cookie: the page never claims consent on its own.

/** The relay path of the behaviour route. */
export const ENGAGEMENT_EVENTS_PATH = '/api/engagement/events';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * The request that reports one product view, or null when nothing may be sent: Personalization
 * not accepted, Global Privacy Control on, or an id that is not a product id. A signed-in buyer's
 * call carries the session's CSRF token.
 */
export function productViewRequest(
  productId: string,
  consent: Consent | null,
  options: { readonly csrfToken: string | null; readonly privacyControl: boolean },
): RequestInit | null {
  if (consent?.personalization !== true || options.privacyControl) return null;
  if (!UUID.test(productId)) return null;
  return {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: {
      'content-type': 'application/json',
      ...(options.csrfToken === null ? {} : { 'x-csrf-token': options.csrfToken }),
    },
    body: JSON.stringify({ kind: 'product-viewed', productId: productId.toLowerCase() }),
  };
}
