// The seller map's Mapbox configuration (ADR-0074) and where its two hosts may be reached. Pure, so
// that the proxy (the Content-Security-Policy), the start-up check and the page agree.

/** The one page that draws a map; an exact path, never a prefix. */
export const SELLER_MAP_PATH = '/analytics/seller-map';
/** Mapbox's worker, served from this site (scripts/copy-map-worker.mjs). */
export const MAP_WORKER_PATH = '/vendor/mapbox-gl-csp-worker.js';

type Env = Readonly<Record<string, string | undefined>>;

export interface SellerMapConfig {
  /** Public Mapbox token of the panel, restricted by URL to the panel's host. */
  readonly token: string;
  /** Style URLs (mapbox://styles/<owner>/<style>) for the light and the dark theme. */
  readonly lightStyle: string;
  readonly darkStyle: string;
}

export const DEFAULT_LIGHT_STYLE = 'mapbox://styles/mapbox/light-v11';
export const DEFAULT_DARK_STYLE = 'mapbox://styles/mapbox/dark-v11';
export const PUBLIC_TOKEN = /^pk\.[A-Za-z0-9._-]{20,400}$/u;
const STYLE = /^mapbox:\/\/styles\/[a-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}$/u;

/**
 * PANEL_MAPBOX_TOKEN, PANEL_MAPBOX_LIGHT_STYLE and PANEL_MAPBOX_DARK_STYLE. No token: null, and the
 * page draws its plain map. A secret (sk.) or malformed token, a bad style, or a style without a
 * token throws, so start-up fails. The message never repeats the value.
 */
export function parseSellerMapConfig(env: Env): SellerMapConfig | null {
  const read = (name: string): string => env[name]?.trim() ?? '';
  const token = read('PANEL_MAPBOX_TOKEN');
  const styleOf = (name: string, fallback: string): string => {
    const style = read(name);
    if (style === '') return fallback;
    if (token === '') throw new Error(`${name} needs PANEL_MAPBOX_TOKEN`);
    if (!STYLE.test(style)) throw new Error(`${name} must be mapbox://styles/<owner>/<style>`);
    return style;
  };
  const lightStyle = styleOf('PANEL_MAPBOX_LIGHT_STYLE', DEFAULT_LIGHT_STYLE);
  const darkStyle = styleOf('PANEL_MAPBOX_DARK_STYLE', DEFAULT_DARK_STYLE);
  if (token === '') return null;
  if (token.startsWith('sk.')) {
    throw new Error('PANEL_MAPBOX_TOKEN is sent to browsers: use a public (pk.) token, never sk.');
  }
  if (!PUBLIC_TOKEN.test(token)) throw new Error('PANEL_MAPBOX_TOKEN is not a public Mapbox token');
  return { token, lightStyle, darkStyle };
}

/**
 * Whether the response of this path may reach Mapbox: the map's page and the worker, whose requests
 * follow the policy of its own response, and only with a valid token. A malformed configuration
 * (start-up already refused it) reads as none, so the policy stays strict.
 */
export function reachesMapbox(pathname: string, env: Env): boolean {
  if (pathname !== SELLER_MAP_PATH && pathname !== MAP_WORKER_PATH) return false;
  try {
    return parseSellerMapConfig(env) !== null;
  } catch {
    return false;
  }
}
