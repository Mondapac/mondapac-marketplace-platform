import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { MAPBOX_SEARCH_TOKEN } from './platform/config/app-config';

/** The files the buyer site itself reads, in its order: the first that names the value wins. */
const FILES = ['.env.local', '.env'];
const NAME = 'MAPBOX_SEARCH_TOKEN';

/**
 * A developer's computer alone (`NODE_ENV=development`, so the pilot too): the address search moved from
 * the buyer site into the API, so an API without a token of its own takes the one the site's local files
 * still hold, and nobody has to copy it. A variable that is set wins, also an empty one.
 */
export function takeShopSearchToken(
  // apps/api/{src|dist} -> apps/web
  shopDir: string = path.resolve(__dirname, '../../web'),
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV !== 'development' || NAME in env) return;
  for (const file of FILES) {
    let values: NodeJS.Dict<string>;
    try {
      values = parseEnv(readFileSync(path.join(shopDir, file), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const token = values[NAME]?.trim();
    if (token === undefined) continue;
    if (!MAPBOX_SEARCH_TOKEN.test(token)) return;
    env[NAME] = token;
    console.log(JSON.stringify({ msg: 'shipping.address-search.shop-token', dev: true }));
    return;
  }
}
