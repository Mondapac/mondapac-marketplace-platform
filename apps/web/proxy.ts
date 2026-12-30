import { NextResponse, type NextRequest } from 'next/server';
import { analyticsIdOf } from './src/analytics/ga4-config.ts';
import { readPublishedLocalesWith } from './src/i18n/catalogue-source.ts';
import { LANGUAGE_COOKIE, languageChoiceOf } from './src/i18n/language-choice.ts';
import { DEFAULT_LOCALE } from './src/i18n/locale.ts';
import {
  PREVIEW_PATH,
  previewCookieName,
  previewCookieValue,
  previewMarketOf,
  readPreviewWith,
} from './src/i18n/preview-source.ts';
import { makeNonce, policyPath, storefrontCsp } from './src/security/storefront-csp.ts';
import {
  BLOG_PREVIEW_PATH,
  frameOriginFor,
  isPagePreviewPath,
} from './src/page-preview/frame-origins.ts';
import {
  POPUP_LANGUAGE_HEADER,
  isPopupPreviewPath,
  popupPreviewLanguage,
} from './src/popup/preview-path.ts';
import { readMapConfigWith } from './src/delivery/map-key-source.ts';
import {
  ONE_TAP_HEADER,
  mayMarkDocument,
  mayMeasureDocument,
} from './src/one-tap/document-mark.ts';
import { readOneTapClientIdWith } from './src/one-tap/one-tap-source.ts';
import { NOINDEX_HEADER, indexingOnFor } from './src/seo/indexing.ts';
import { readSiteSeoWith, type SiteSeo } from './src/seo/seo-settings.ts';
import { PROXY_READ_TIMEOUT_MS, apiGetWith } from './src/storefront/api.ts';
import { categoryRedirect, type ResolveRead } from './src/storefront/category-redirect.ts';
import { brandRedirect, type BrandRead } from './src/storefront/brand-redirect.ts';
import { storefrontApiConfig } from './src/storefront/config.ts';
import { MENU_PATH_HEADER, menuPathOf } from './src/storefront/mega-menu-path.ts';
import { productIsMissing, storeIsMissing, type MissRead } from './src/storefront/miss.ts';
import { parseImageOrigin } from './src/storefront/photos.ts';

/**
 * Adds `X-Robots-Tag: noindex, nofollow` to every response, files included, while indexing is off.
 * It runs per request, so the switch takes effect without a rebuild (next.config headers are fixed
 * at build). On every page it also sets the Content-Security-Policy with a fresh nonce: on the
 * request, where Next.js reads the nonce for its own scripts, and on the response.
 *
 * A page in a language other than the default depends on who is signed in, so once a Market
 * publishes one, every document is `private, no-store`: the proxy cannot tell
 * which pages the signed-in language reaches, and no cache may serve one buyer's language to
 * another. With English alone the pages are already per-request (the layout reads cookies).
 */
/** What only this proxy may tell the pages: a value the browser sent never arrives. */
const INTERNAL_HEADERS = [MENU_PATH_HEADER, POPUP_LANGUAGE_HEADER, ONE_TAP_HEADER] as const;

/** The photo origin for `img-src`; start-up already refused a malformed one, so null here. */
function imageOrigin(): string | null {
  try {
    return parseImageOrigin(process.env.STOREFRONT_IMAGE_ORIGIN);
  } catch {
    return null;
  }
}

/** True for the Next.js image optimizer endpoint (`/_next/image`, any trailing path or case). */
export function isImageOptimizerPath(pathname: string): boolean {
  const path = pathname.toLowerCase().replace(/\/{2,}/gu, '/');
  return path === '/_next/image' || path.startsWith('/_next/image/');
}

/** The resolver read for this request: the API's answer for its host's Market. */
const resolverFor =
  (request: NextRequest): ResolveRead =>
  (slug) =>
    apiGetWith(
      storefrontApiConfig(),
      request.headers,
      `catalog/categories/resolve?slug=${encodeURIComponent(slug)}`,
    );

/** The brand read for this request, shared with the page through the page-read cache. */
const brandReadFor =
  (request: NextRequest): BrandRead =>
  (path, keep) =>
    apiGetWith<unknown>(storefrontApiConfig(), request.headers, path, Date.now, {
      share: keep,
      timeoutMs: PROXY_READ_TIMEOUT_MS,
    });

const isRouterPrefetch = (request: NextRequest): boolean =>
  request.headers.has('next-router-prefetch') ||
  request.headers.has('next-router-segment-prefetch');

/** Whether the request reads a page (a POST is a server action and goes on to the page). */
const isPageRead = (request: NextRequest): boolean =>
  request.method === 'GET' || request.method === 'HEAD';

/**
 * A redirect to a site path (built from a checked slug and the request's already-encoded query).
 * Next.js refuses a relative Location from the proxy (`Invalid URL`, a 500), so it is written on
 * the request's own URL; because the host is the request's, Next.js sends it site-relative, and the
 * answer never depends on the host the server sees.
 */
async function movedResponse(
  request: NextRequest,
  moved: { readonly status: number; readonly location: string },
): Promise<NextResponse> {
  const response = new NextResponse(null, {
    status: moved.status,
    headers: { location: new URL(moved.location, request.nextUrl).toString() },
  });
  if (!indexingOnFor(await siteOf(request))) {
    response.headers.set(NOINDEX_HEADER.name, NOINDEX_HEADER.value);
  }
  return response;
}

/**
 * A `/c/...` path that moved answers its 301 or 302 here (categories C6), before any page: an old
 * two-level address, a retired or merged slug, or a hidden category. So does the page of a merged
 * brand, with 307 or 308 (brands upgrade PR 2.4). Everything else goes on.
 */
export async function proxy(request?: NextRequest): Promise<NextResponse> {
  // Product photos are made at the right size and format by the API, so the framework's image
  // optimizer is never used. It is closed here (404) and in next.config (`images.unoptimized`).
  if (request && isImageOptimizerPath(request.nextUrl.pathname)) {
    return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (request && request.nextUrl.pathname.startsWith('/c/')) {
    const moved = await categoryRedirect(
      request.nextUrl.pathname,
      request.nextUrl.search,
      resolverFor(request),
    );
    if (moved !== null) return movedResponse(request, moved);
  }
  if (request && request.nextUrl.pathname.startsWith('/brands/') && isPageRead(request)) {
    const moved = await brandRedirect(
      request.nextUrl.pathname,
      request.nextUrl.search,
      brandReadFor(request),
    );
    if (moved !== null) {
      const response = await movedResponse(request, moved);
      // An Undo takes a 307 back, so nothing may keep it.
      if (moved.status === 307) response.headers.set('Cache-Control', 'no-store');
      return response;
    }
  }
  if (request && isPagePreviewPath(request.nextUrl.pathname)) return pagePreviewResponse(request);
  // The popup preview (popup upgrade PR 2.3) is framed, cached and indexed like the page preview.
  if (request && isPopupPreviewPath(request.nextUrl.pathname)) return pagePreviewResponse(request);
  const [missing, preview, oneTap, map] = await Promise.all([
    request ? missingRoute(request) : null,
    previewState(request),
    oneTapFor(request),
    hasMap(request),
  ]);
  const response = pageResponse(
    request,
    await siteOf(request),
    missing,
    preview !== 'none' || (await otherLanguagePublished(request)),
    // A 404 page and a staff preview are no pages to log in from.
    missing === null && preview === 'none' ? oneTap : null,
    map,
  );
  if (preview !== 'none') {
    // A staff preview (ADR-0057 decision 10): never cached anywhere, and no address leaves with a
    // Referer. A cookie the API no longer confirms is dropped.
    response.headers.set('Referrer-Policy', 'no-referrer');
    if (preview.kind === 'gone') {
      response.cookies.set({
        name: preview.name,
        value: '',
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
      });
    }
  }
  return response;
}

/**
 * The SEO settings of the request's Market (indexing switch, analytics id), through the shared 60 s
 * cache; the defaults (indexing off, no panel analytics id) without a request or an API.
 */
function siteOf(request?: NextRequest): Promise<SiteSeo> {
  return readSiteSeoWith(storefrontApiConfig(), request?.headers ?? new Headers());
}

/**
 * Google's client id when the page asked for may load One Tap, else null. The one decision both the
 * page's policy and its mark come from ({@link pageResponse}).
 */
async function oneTapFor(request?: NextRequest): Promise<string | null> {
  if (!request) return null;
  const path = request.nextUrl.pathname;
  if (!policyPath(path) || !mayMarkDocument(path)) return null;
  // A prefetch by the router is no document, and costs no read.
  if (isRouterPrefetch(request)) return null;
  return readOneTapClientIdWith(storefrontApiConfig(), request.headers);
}

/** Whether the page asked for may reach Mapbox: only while its Deliver to map has a token. */
async function hasMap(request?: NextRequest): Promise<boolean> {
  // A prefetch by the router is no document, and costs no read.
  if (!request || !policyPath(request.nextUrl.pathname) || isRouterPrefetch(request)) return false;
  return (await readMapConfigWith(storefrontApiConfig(), request.headers)) !== null;
}

type PreviewState = 'none' | { readonly kind: 'live' | 'gone'; readonly name: string };

/** Whether a page request carries a staff-preview cookie, and whether the API still confirms it. */
async function previewState(request?: NextRequest): Promise<PreviewState> {
  if (!request || !policyPath(request.nextUrl.pathname)) return 'none';
  // The preview's own routes set and clear the cookie themselves.
  if (request.nextUrl.pathname.startsWith(PREVIEW_PATH)) return 'none';
  const config = storefrontApiConfig();
  const market = previewMarketOf(config, request.headers);
  if (market === undefined) return 'none';
  const name = previewCookieName(market);
  const raw = request.cookies.get(name)?.value;
  if (raw === undefined) return 'none';
  const cookie = previewCookieValue(raw);
  const live = await readPreviewWith(config, request.headers, cookie);
  return { kind: live === null ? 'gone' : 'live', name };
}

/** True when the host's Market publishes a language other than the default (read with a short TTL). */
async function otherLanguagePublished(request?: NextRequest): Promise<boolean> {
  if (!request || !policyPath(request.nextUrl.pathname)) return false;
  const published = await readPublishedLocalesWith(storefrontApiConfig(), request.headers);
  return published.some((locale) => locale !== DEFAULT_LOCALE);
}

/**
 * `/p/<segment>` or `/s/<slug>` that has no page: the path of the internal route that renders its
 * 404 body on the server (`app/missing`). A `notFound()` thrown by the page itself is sent by
 * Next 16 as an empty shell, filled in by the browser after hydration; a rewrite is not, so the
 * body is real HTML and the status is set here. Null for any other path, for a page that exists
 * and for a read that failed (the page then shows its own error state). A client's own request
 * for `/missing/...` goes to `/missing`, which has no page: the framework's 404.
 */
async function missingRoute(request: NextRequest): Promise<string | null> {
  // Only a page read can be a 404 page: a POST (a server action) goes on to the page untouched.
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const path = request.nextUrl.pathname;
  // The proxy does not run again for the route it rewrites to, so a request for `/missing/...`
  // here came from a client: it gets the site's own 404 page, never a 200 "not found" page.
  if (path === '/missing' || path.startsWith('/missing/')) return '/missing';
  // A router prefetch never shows a 404 page: the navigation that follows asks again, so it costs
  // no API read here. (A client that sends the header itself only gets the page's own not-found.)
  // After the `/missing` guard, so the header never opens the internal route.
  if (isRouterPrefetch(request)) return null;
  const product = /^\/p\/([^/]+)$/u.exec(path);
  const store = /^\/s\/([^/]+)$/u.exec(path);
  if (!product && !store) return null;
  const config = storefrontApiConfig();
  // A short time-out (a slow API leaves the decision to the page), and the answer is shared with
  // the page's own read through the page-read cache, so a page that exists costs one API read.
  const read: MissRead = (readPath, keep) =>
    apiGetWith<unknown>(config, request.headers, readPath, Date.now, {
      share: keep,
      timeoutMs: PROXY_READ_TIMEOUT_MS,
    });
  // The language a guest picked. A signed-in buyer's is on the account, which is not read here: that
  // page then asks once more in its own language.
  const language = languageChoiceOf(request.cookies.get(LANGUAGE_COOKIE)?.value) ?? undefined;
  if (product && (await productIsMissing(product[1]!, read, config !== null, language)))
    return `/missing${path}`;
  if (store && (await storeIsMissing(store[1]!, read, config !== null))) return `/missing${path}`;
  return null;
}

/**
 * The page preview route (page editor PR 1.1), and the blog post preview route (blog upgrade PR
 * 4.5): an admin's one-time view of one page or post version. Only on the page preview may the
 * request's Market's admin origin show the page in a frame; the answer is never
 * cached, never indexed and sends no Referer, so the token in its address goes nowhere else.
 */
async function pagePreviewResponse(request: NextRequest): Promise<NextResponse> {
  const policy = storefrontCsp(
    makeNonce(),
    process.env.NODE_ENV === 'development',
    imageOrigin(),
    false,
    await hasMap(request),
    // The blog post preview opens in a tab of its own (blog upgrade PR 4.5): never in a frame.
    request.nextUrl.pathname.startsWith(BLOG_PREVIEW_PATH)
      ? null
      : frameOriginFor(previewMarketOf(storefrontApiConfig(), request.headers)),
  );
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', policy);
  for (const name of INTERNAL_HEADERS) headers.delete(name);
  // The popup preview shows the whole site in the language its address names, never in the admin's
  // own buyer language: without one it is English (popup upgrade PR 4.3).
  if (isPopupPreviewPath(request.nextUrl.pathname)) {
    const language = request.nextUrl.searchParams.get('language');
    headers.set(POPUP_LANGUAGE_HEADER, popupPreviewLanguage(language));
  }
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set(NOINDEX_HEADER.name, NOINDEX_HEADER.value);
  return response;
}

function pageResponse(
  request: NextRequest | undefined,
  site: SiteSeo,
  missing: string | null = null,
  multilingual = false,
  oneTap: string | null = null,
  map = false,
): NextResponse {
  let response: NextResponse;
  if (request && policyPath(request.nextUrl.pathname)) {
    const policy = storefrontCsp(
      makeNonce(),
      process.env.NODE_ENV === 'development',
      imageOrigin(),
      mayMeasureDocument(request.nextUrl.pathname) &&
        analyticsIdOf(site, request.headers.get('host')) !== null,
      map,
      null,
      oneTap !== null,
    );
    const headers = new Headers(request.headers);
    for (const name of INTERNAL_HEADERS) headers.delete(name);
    headers.set('content-security-policy', policy);
    if (oneTap !== null) headers.set(ONE_TAP_HEADER, oneTap);
    // The root layout does not know its page's address: it reads the mega menu for this one. Always
    // set here, so a value the browser sent never arrives.
    headers.set(MENU_PATH_HEADER, menuPathOf(request.nextUrl.pathname));
    if (missing === null) response = NextResponse.next({ request: { headers } });
    else {
      const target = request.nextUrl.clone();
      target.pathname = missing;
      response = NextResponse.rewrite(target, { request: { headers }, status: 404 });
    }
    response.headers.set('Content-Security-Policy', policy);
    if (multilingual) response.headers.set('Cache-Control', 'private, no-store');
  } else if (request && INTERNAL_HEADERS.some((name) => request.headers.has(name))) {
    const headers = new Headers(request.headers);
    for (const name of INTERNAL_HEADERS) headers.delete(name);
    response = NextResponse.next({ request: { headers } });
  } else response = NextResponse.next();
  if (!indexingOnFor(site)) response.headers.set(NOINDEX_HEADER.name, NOINDEX_HEADER.value);
  return response;
}
