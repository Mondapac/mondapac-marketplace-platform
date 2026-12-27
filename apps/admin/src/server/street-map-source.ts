import 'server-only';
import { panelConfig } from './config.ts';
import { parseSellerMapConfig, type SellerMapConfig } from './seller-map-config.ts';
import { serverGet } from './server-fetch.ts';

const STREET_MAP = 'dashboard/admin/seller-map/street-map';
/** The page is as good without the street map, so it does not wait long for it. */
const READ_MS = 2_000;

/** A token and styles from outside this file, checked as the panel's own configuration is. */
function checked(value: unknown): SellerMapConfig | null {
  const { token, lightStyle, darkStyle } = (value ?? {}) as Partial<Record<string, unknown>>;
  if (typeof token !== 'string' || typeof lightStyle !== 'string' || typeof darkStyle !== 'string')
    return null;
  try {
    return parseSellerMapConfig({
      PANEL_MAPBOX_TOKEN: token,
      PANEL_MAPBOX_LIGHT_STYLE: lightStyle,
      PANEL_MAPBOX_DARK_STYLE: darkStyle,
    });
  } catch {
    return null;
  }
}

/**
 * The street map under the seller map for who asks, or null for the plain map: the token an admin
 * saved on Settings > Connections (ADR-0080), or, only while none was ever saved, the panel's own
 * (PANEL_MAPBOX_*). None for a Market whose switch is off, after a token was taken away, and when the
 * API does not answer. Asked by the proxy alone, so the page's policy and its token are one decision.
 */
export async function readStreetMap(incoming: Headers): Promise<SellerMapConfig | null> {
  const read = await serverGet<{ readonly state?: unknown } | null>(STREET_MAP, {
    incoming,
    timeoutMs: READ_MS,
  });
  if (read.kind !== 'ok') return null;
  if (read.body?.state === 'server') return panelConfig().sellerMap ?? null;
  return read.body?.state === 'panel' ? checked(read.body) : null;
}

/**
 * The internal request header that takes the street map from the proxy to the page. The proxy always
 * sets or removes it, so a value the browser sent never arrives.
 */
export const STREET_MAP_HEADER = 'x-mp-street-map';

export const writeStreetMap = (map: SellerMapConfig): string => JSON.stringify(map);

export function streetMapIn(headers: Headers): SellerMapConfig | null {
  try {
    return checked(JSON.parse(headers.get(STREET_MAP_HEADER) ?? 'null'));
  } catch {
    return null;
  }
}
