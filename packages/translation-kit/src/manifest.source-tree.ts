import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildManifest, type Manifest } from './manifest';

// What the API's unit tests load as `@mondapac/translation-kit/manifest` (jest maps the subpath
// here): the site, identity-mail and panel keys read straight from the source tree, with no build step and
// no order mail texts (those are read from TypeScript by the real build, scripts/generate-manifest.mjs).
const root = path.resolve(__dirname, '../../..');
const readJson = (file: string): unknown =>
  JSON.parse(readFileSync(path.join(root, file), 'utf8')) as unknown;

export const MANIFEST: Manifest = buildManifest({
  site: readJson('apps/web/messages/en.json'),
  identityMail: readJson('config/locales/en/identity.json') as Record<string, string>,
  notifications: new Map(),
  panels: {
    admin: readJson('apps/admin/messages/en.json'),
    seller: readJson('apps/seller/messages/en.json'),
  },
  release: 1,
});
