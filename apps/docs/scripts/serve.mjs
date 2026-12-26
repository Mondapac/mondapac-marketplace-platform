#!/usr/bin/env node
// Serves a built edition on this computer only: node scripts/serve.mjs [team|public] [port]
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIENCES } from '../audience.mjs';
import { DOCS } from './lib/repo.mjs';
import { siteServer } from './lib/site-server.mjs';

const audience = process.argv[2] ?? 'team';
const port = Number(process.argv[3] ?? 3005);
if (!AUDIENCES.includes(audience)) throw new Error(`Unknown edition "${audience}"`);
const root = join(DOCS, 'dist', audience);
if (!existsSync(join(root, 'index.html'))) {
  throw new Error('The site is not built. Run: pnpm --filter "@mondapac/docs..." build');
}

siteServer(root).listen(port, '127.0.0.1', () => {
  console.log(`Mondapac Docs (${audience}): http://localhost:${port}`);
});
