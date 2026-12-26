// The admin panel's server (ADR-0037 decision 9). `pnpm dev` and `pnpm start` both run this file,
// never `next dev` or the standalone `server.js`: it cleans every request before Next.js sees it
// and sets `x-mp-client-address` from the socket peer or, behind a trusted edge, from the one
// header the edge is configured to set. Node 24 strips the types of the workspace TypeScript.
import { join } from 'node:path';
import next from 'next';
import {
  clearDevCache,
  createPanelServer,
  parseClientAddressSource,
} from '@mondapac/panel-server/wrapper';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3002);

// `next` loads .env.local itself, but this file needs CLIENT_ADDRESS_SOURCE before Next starts.
for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(file);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

const source = parseClientAddressSource(process.env);
// The seller map's worker (ADR-0074), copied into public/vendor/ from the installed mapbox-gl.
await import('./scripts/copy-map-worker.mjs');
// On a developer's computer the seller map takes the shop's public token when the panel has none.
if (dev) {
  const { takeShopMapToken } = await import('./src/server/shop-map-token.ts');
  takeShopMapToken(join(import.meta.dirname, '..', 'web'));
}
// `next dev` sets TURBOPACK for its server process; the programmatic API needs to be told.
if (dev) process.env.TURBOPACK = '1';
// An old cache can make every open page reload in a loop (packages/panel-server/src/dev-cache.ts).
if (dev) clearDevCache(import.meta.dirname);
const app = next({ dir: import.meta.dirname, dev, port, hostname: dev ? 'localhost' : undefined });
await app.prepare();

const server = createPanelServer({
  source,
  handle: app.getRequestHandler(),
  handleUpgrade: dev ? app.getUpgradeHandler() : undefined,
});
server.listen(port, () => {
  console.log(
    JSON.stringify({ msg: 'panel.listening', port, dev, clientAddressSource: source.mode }),
  );
});
