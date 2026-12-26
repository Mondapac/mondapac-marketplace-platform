// Security headers of every response (ADR-0034 decision 6): a nonce-based Content-Security-Policy,
// frame-ancestors none, nosniff, a strict referrer policy, COOP, a restrictive Permissions-Policy
// and, in production, HSTS. Pure so it is tested without a server.

/** The Content pages: the page editor's Preview frames the buyer site there (page editor PR 1.1). */
export const PREVIEW_FRAME_PATH = '/content';

/**
 * The buyer site's origin the page preview may be framed from: PANEL_STOREFRONT_ORIGIN as an
 * origin (https, or http on localhost), on the Content pages only; elsewhere, or when it is unset
 * or malformed (the start-up check refuses that), null and no frame is allowed.
 */
export function previewFrameSource(pathname: string, raw: string | undefined): string | null {
  if (pathname !== PREVIEW_FRAME_PATH && !pathname.startsWith(`${PREVIEW_FRAME_PATH}/`)) {
    return null;
  }
  if (raw === undefined || raw.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost');
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && local);
  return secure && url.origin === raw.trim() ? url.origin : null;
}

/**
 * The seller map (ADR-0074): styles, tiles and fonts, and the count of map loads Mapbox bills by. No
 * Mapbox host is allowed for a script, a style sheet or an image.
 */
const MAPBOX_CONNECT = 'https://api.mapbox.com https://events.mapbox.com';

export function contentSecurityPolicy(
  nonce: string,
  development: boolean,
  /** The one origin a frame may load (the page preview), or null: frames follow default-src. */
  frameSource: string | null = null,
  /** The response is the seller map's page or its worker, and a token is set. */
  mapbox = false,
): string {
  const directives = [
    "default-src 'self'",
    // Next's dev runtime needs eval; production does not.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // Tailwind output is a linked stylesheet; React inline style attributes need this.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${mapbox ? ` ${MAPBOX_CONNECT}` : ''}`,
    // Without it worker-src falls back to script-src, where 'strict-dynamic' ignores 'self'.
    "worker-src 'self'",
    ...(frameSource === null ? [] : [`frame-src ${frameSource}`]),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}

export function securityHeaders(
  nonce: string,
  development: boolean,
  frameSource: string | null = null,
  mapbox = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    'content-security-policy': contentSecurityPolicy(nonce, development, frameSource, mapbox),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  };
  if (!development) headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  return headers;
}
