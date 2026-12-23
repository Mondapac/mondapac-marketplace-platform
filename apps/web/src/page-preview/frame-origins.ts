// Who may show the page preview route in a frame (page editor PR 1.1): the admin panel's origin of
// each Market, from PAGE_PREVIEW_FRAME_ORIGINS (`MARKET=origin,MARKET=origin`). Only the preview
// route opens `frame-ancestors` to it; every other page keeps `frame-ancestors 'none'`. Empty or
// absent: no frame anywhere (the admin's "Open in new tab" still works). Must be https (http only
// on *.localhost). No server-only marker: the proxy imports it.

const MARKET_ID = /^[A-Z][A-Z0-9_]{1,7}$/u;
const LOCAL_HOST = /^[a-z0-9-]+\.localhost(:\d+)?$/u;

/** The preview route's path (the API's PAGE_PREVIEW_SITE_PATH). */
export const PAGE_PREVIEW_PATH = '/page-preview';

/** The blog post preview route's path (the API's POST_PREVIEW_SITE_PATH, blog upgrade PR 4.5). */
export const BLOG_PREVIEW_PATH = '/blog-preview';

/**
 * Whether a request path is a preview route, the page preview or the blog post preview (exactly;
 * no sub-path exists): both get the same answer headers (never cached or indexed, no Referer).
 */
export const isPagePreviewPath = (pathname: string): boolean =>
  [PAGE_PREVIEW_PATH, BLOG_PREVIEW_PATH].some(
    (path) => pathname === path || pathname === `${path}/`,
  );

/** Parses the variable; throws on anything malformed so a bad deploy fails at start-up. */
export function parseFrameOrigins(raw: string | undefined): Readonly<Record<string, string>> {
  if (raw === undefined || raw.trim() === '') return {};
  const origins: Record<string, string> = {};
  for (const entry of raw.split(',')) {
    const separator = entry.indexOf('=');
    if (separator < 1) {
      throw new Error(`PAGE_PREVIEW_FRAME_ORIGINS: '${entry.trim()}' is not MARKET=origin`);
    }
    const marketId = entry.slice(0, separator).trim();
    const text = entry.slice(separator + 1).trim();
    if (!MARKET_ID.test(marketId)) {
      throw new Error(`PAGE_PREVIEW_FRAME_ORIGINS: '${marketId}' is not a Market code`);
    }
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new Error(`PAGE_PREVIEW_FRAME_ORIGINS: '${text}' is not an origin`);
    }
    const secure =
      url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOST.test(url.host));
    if (!secure || url.origin !== text.replace(/\/$/u, '') || url.username !== '') {
      throw new Error(
        `PAGE_PREVIEW_FRAME_ORIGINS: '${text}' must be scheme://host[:port], https (http only on *.localhost)`,
      );
    }
    if (marketId in origins) {
      throw new Error(`PAGE_PREVIEW_FRAME_ORIGINS: '${marketId}' is listed twice`);
    }
    origins[marketId] = url.origin;
  }
  return origins;
}

let cached: Readonly<Record<string, string>> | undefined;

/** The admin origin that may frame the preview for a Market, or null (no frame). */
export function frameOriginFor(marketId: string | undefined): string | null {
  cached ??= parseFrameOrigins(process.env['PAGE_PREVIEW_FRAME_ORIGINS']);
  return marketId === undefined ? null : (cached[marketId] ?? null);
}

/** Forgets the parsed variable; for tests. */
export function resetFrameOrigins(): void {
  cached = undefined;
}

/**
 * Start-up check: no admin origin that may frame the preview is one of the buyer site's own
 * origins. The admin frames the site with scripts and its own origin (sandbox); were the two the
 * same origin, the frame could reach the panel (Hassan, PR 2097 review better 3).
 */
export function assertFrameOriginsApart(
  siteOrigins: readonly string[],
  raw: string | undefined = process.env['PAGE_PREVIEW_FRAME_ORIGINS'],
): void {
  for (const [marketId, origin] of Object.entries(parseFrameOrigins(raw))) {
    if (siteOrigins.includes(origin)) {
      throw new Error(
        `PAGE_PREVIEW_FRAME_ORIGINS: ${marketId}'s '${origin}' is a STOREFRONT_HOSTS origin; the admin needs its own`,
      );
    }
  }
}
