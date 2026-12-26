// The storefront's Content-Security-Policy. The checkout takes card details in Stripe's fields
// (PCI DSS 4.0 6.4.3: only scripts the page means to run). It is a document of its own (two root
// layouts, src/shell/site-document.tsx), so what a shop page loaded is never beside those fields,
// and the policy in force there is the one of the checkout's own answer: every page gets the same
// policy, but only a shop page may ever get the hosts of Google One Tap. Scripts run only from
// this site with the request's nonce (Next.js puts it on its own scripts) or from Stripe; Stripe,
// the Google Fonts stylesheet and its font files, and the product photo origin are the only
// other origins. A new third-party script, frame or connection on any page needs its origin
// added here.
// Every page must render on demand so it gets a fresh nonce: a static or cached route
// (force-static, revalidate, generateStaticParams, 'use cache') would serve Next's scripts without
// one, and under 'strict-dynamic' the browser would block them all.

import { STAND_IN_ORIGIN } from '../checkout/stripe-stand-in.ts';

/** Paths whose responses are not documents (Next.js build files): no policy, no nonce. */
export function policyPath(pathname: string): boolean {
  return !pathname.startsWith('/_next/');
}

/** A fresh nonce for one response: 128 random bits, base64. */
export function makeNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

const STRIPE_SCRIPTS = 'https://js.stripe.com https://*.js.stripe.com';
// The local Stripe stand-in (src/checkout/stripe-stand-in.ts), in `next dev` only.
const DEV_CONNECT = `ws: ${STAND_IN_ORIGIN}`;
// Google Analytics 4 (SEO package 7), added only for a Market with a measurement ID. The tag is
// loaded with the nonce and 'strict-dynamic' covers what it loads, so script-src stays as it is.
const GA_CONNECT =
  'https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com';
const GA_IMG = 'https://*.google-analytics.com https://www.googletagmanager.com';
// The Deliver to map (ADR-0048), only when MAPBOX_MAP_TOKEN is set: styles, tiles and fonts come
// from api.mapbox.com, and the SDK reports map loads (Mapbox's billing) to events.mapbox.com. Its
// worker is served from this site (public/vendor/), so worker-src stays 'self'; its images are
// blob: and data:, already allowed.
const MAP_CONNECT = 'https://api.mapbox.com https://events.mapbox.com';

// Google One Tap (guest sign-up PR 4.1c), only in a document the proxy marked for it
// (src/one-tap/document-mark.ts), never at checkout: the addresses Google's guide names. Its script
// is loaded with the nonce, so script-src stays as it is.
const ONE_TAP = 'https://accounts.google.com/gsi/';
const ONE_TAP_STYLE = 'https://accounts.google.com/gsi/style';

/**
 * The policy for one response. `dev` adds what `next dev` needs (eval and the socket for its
 * refresh) and leaves out the upgrade to https, which a plain-http local site cannot follow.
 * `imageOrigin` is where product photos load from (STOREFRONT_IMAGE_ORIGIN); null: this site only.
 * `analytics`: the Market has a GA4 measurement ID, so the Google hosts may be reached.
 * `map`: the Deliver to modal draws a Mapbox map, so the Mapbox hosts may be reached.
 * `frameAncestor`: only for the page preview route (page editor PR 1.1), the admin panel origin
 * that may show it in a frame; null everywhere else (`frame-ancestors 'none'`).
 * `oneTap`: this document may load Google One Tap.
 */
export function storefrontCsp(
  nonce: string,
  dev: boolean,
  imageOrigin: string | null,
  analytics = false,
  map = false,
  frameAncestor: string | null = null,
  oneTap = false,
): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${STRIPE_SCRIPTS}${dev ? " 'unsafe-eval'" : ''}`,
    // Stripe's Element and React set style attributes; no script can come through a style.
    `style-src 'self' 'unsafe-inline'${oneTap ? ` ${ONE_TAP_STYLE}` : ''}`,
    `img-src 'self' data: blob: https://*.stripe.com${imageOrigin ? ` ${imageOrigin}` : ''}${analytics ? ` ${GA_IMG}` : ''}`,
    "font-src 'self' data:",
    `connect-src 'self' https://api.stripe.com https://merchant-ui-api.stripe.com${analytics ? ` ${GA_CONNECT}` : ''}${map ? ` ${MAP_CONNECT}` : ''}${oneTap ? ` ${ONE_TAP}` : ''}${dev ? ` ${DEV_CONNECT}` : ''}`,
    `frame-src ${STRIPE_SCRIPTS} https://hooks.stripe.com${oneTap ? ` ${ONE_TAP}` : ''}`,
    // PWA (package M5). A service worker is governed by worker-src, which would otherwise fall back
    // to script-src, where 'strict-dynamic' makes the browser ignore 'self': the worker would be
    // refused. Both are this site only; neither allows a third-party origin.
    "worker-src 'self'",
    "manifest-src 'self'",
    frameAncestor === null ? "frame-ancestors 'none'" : `frame-ancestors ${frameAncestor}`,
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}
