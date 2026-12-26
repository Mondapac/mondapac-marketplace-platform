// Local development only (server.mjs --dev, so the pilot too): a panel without a Mapbox token of its
// own takes the shop's public map token from apps/web, so nobody has to copy it by hand. A panel in
// production has its own token, limited to its host (docs/modules/dashboard/seller-map-mapbox.md).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { PUBLIC_TOKEN } from './seller-map-config.ts';

type Env = Record<string, string | undefined>;

/** The files the shop itself reads, in its order: the first that names a value wins. */
const FILES = ['.env.local', '.env'];

/**
 * The shop's public map token, or null. Only that one value is taken from the shop's files: never a
 * secret token, and never the token of its address search, which stays on the shop's server.
 */
function shopMapToken(shopDir: string, env: Env): string | null {
  const read: Env = { ...env };
  for (const file of FILES) {
    try {
      for (const [name, value] of Object.entries(
        parseEnv(readFileSync(join(shopDir, file), 'utf8')),
      )) {
        read[name] ??= value;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const token = read['MAPBOX_MAP_TOKEN']?.trim() ?? '';
  return PUBLIC_TOKEN.test(token) && token !== read['MAPBOX_SEARCH_TOKEN']?.trim() ? token : null;
}

/** Fills PANEL_MAPBOX_TOKEN where it is empty; says so without the value. */
export function takeShopMapToken(shopDir: string, env: Env = process.env): void {
  if ((env['PANEL_MAPBOX_TOKEN']?.trim() ?? '') !== '') return;
  const token = shopMapToken(shopDir, env);
  if (token === null) return;
  env['PANEL_MAPBOX_TOKEN'] = token;
  console.log(JSON.stringify({ msg: 'panel.seller-map.shop-token', dev: true }));
}
