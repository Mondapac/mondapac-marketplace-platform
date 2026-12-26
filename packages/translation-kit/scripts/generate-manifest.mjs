// Writes dist/manifest.generated.js (+ .d.ts): the build-time key manifest (language module phase 5,
// ADR-0057 decision 9). Run by `pnpm --filter @mondapac/translation-kit build` after tsc, so the
// manifest is built from the same commit as the code that is released.
//
// Sources: the buyer site's English (apps/web/messages/en.json), the buyer mails of the identity
// catalogue (config/locales/en/identity.json), the mails with typed parts (every file of
// apps/api/src/platform/mail/texts/parts: one key per part, `<mail id>.<part id>` or the part's own
// `key`), the other buyer mail templates
// (apps/api/src/modules/notifications/domain/message-templates.ts), both read as TypeScript by Node's
// own type stripping (they import types only), and the English of the two panels
// (apps/admin/messages/en.json, apps/seller/messages/en.json).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const dist = path.resolve(here, '../dist');
const { buildManifest } = await import(pathToFileURL(path.join(dist, 'manifest.js')).href);

const readJson = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));

const templates = await import(
  pathToFileURL(path.join(root, 'apps/api/src/modules/notifications/domain/message-templates.ts'))
    .href
);
const BUYER_FAMILIES = new Set(['order', 'refund', 'cancelled', 'marketing']);
const identityMail = readJson('config/locales/en/identity.json');
const notifications = new Map();
for (const [id, family] of Object.entries(templates.TEMPLATE_FAMILY)) {
  if (!BUYER_FAMILIES.has(family) && !templates.BUYER_ACCOUNT_TEMPLATES.includes(id)) continue;
  const text = templates.templateFor(id, 'en');
  if (typeof text.subject === 'string')
    notifications.set(`notifications.${id}.subject`, text.subject);
  notifications.set(`notifications.${id}.body`, text.body);
}
/** A text that several mails share stands in each of them, and is one key: its English must be one too. */
function addPart(key, english) {
  const other = notifications.get(key) ?? identityMail[key];
  if (other !== undefined && other !== english) {
    throw new Error(`translation source: key ${key} has two English texts`);
  }
  if (identityMail[key] === undefined) notifications.set(key, english);
}
const partsDir = path.join(root, 'apps/api/src/platform/mail/texts/parts');
for (const file of readdirSync(partsDir).filter((name) => name.endsWith('.ts'))) {
  const { MAIL_PARTS } = await import(pathToFileURL(path.join(partsDir, file)).href);
  for (const [mail, { parts }] of Object.entries(MAIL_PARTS)) {
    for (const part of parts) addPart(part.key ?? `${mail}.${part.id}`, part.text);
  }
}
for (const [row, english] of Object.entries(templates.POINTS_CHANGE_ROWS)) {
  notifications.set(`notifications.points-change.${row}`, english);
}

function releaseOrdinal() {
  const fromEnv = process.env.SOURCE_DATE_EPOCH;
  if (fromEnv && /^[0-9]+$/u.test(fromEnv)) return Number(fromEnv);
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%ct'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (/^[0-9]+$/u.test(out)) return Number(out);
  } catch {
    // No git (an image build): the build time is a release that is newer than any before it.
  }
  return Math.floor(Date.now() / 1000);
}

const manifest = buildManifest({
  site: readJson('apps/web/messages/en.json'),
  identityMail,
  notifications,
  panels: {
    admin: readJson('apps/admin/messages/en.json'),
    seller: readJson('apps/seller/messages/en.json'),
  },
  release: releaseOrdinal(),
});

mkdirSync(dist, { recursive: true });
writeFileSync(
  path.join(dist, 'manifest.generated.js'),
  `'use strict';\nObject.defineProperty(exports, '__esModule', { value: true });\nexports.MANIFEST = ${JSON.stringify(manifest)};\n`,
);
writeFileSync(
  path.join(dist, 'manifest.generated.d.ts'),
  `import type { Manifest } from './manifest';\nexport declare const MANIFEST: Manifest;\n`,
);
process.stdout.write(
  `translation manifest: ${manifest.keys.length} keys, release ${manifest.release}, hash ${manifest.hash}\n`,
);
