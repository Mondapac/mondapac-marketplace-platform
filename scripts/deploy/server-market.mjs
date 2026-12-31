#!/usr/bin/env node
// Writes the Market file a server runs with: the committed config/markets/<CODE>.json with its
// *.mondapac.test placeholders (links and sender of the mails, allowed origins) replaced by the server's own names.
// Everything else stays as committed, so run it again whenever the committed file changes.
//
//   node --env-file=.env.production scripts/deploy/server-market.mjs AU server-config/markets
//
// docker-compose.prod.yml mounts server-config/markets.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APPS = {
  storefront: 'WEB_DOMAIN',
  seller: 'SELLER_DOMAIN',
  admin: 'ADMIN_DOMAIN',
  api: 'API_DOMAIN',
};
const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [code, outDir] = process.argv.slice(2);
if (!/^[A-Z]{2}$/.test(code ?? '') || !outDir)
  fail('usage: node scripts/deploy/server-market.mjs <MARKET> <output folder>');

const source = fileURLToPath(new URL(`../../config/markets/${code}.json`, import.meta.url));
const market = code.toLowerCase();
let text = readFileSync(source, 'utf8');
for (const [app, variable] of Object.entries(APPS)) {
  const domain = process.env[variable] ?? '';
  if (!DOMAIN.test(domain))
    fail(`${variable} must be a plain host name, for example www.example.com`);
  text = text.replaceAll(`https://${app}.${market}.mondapac.test`, `https://${domain}`);
}
const sender = process.env.MAIL_FROM_ADDRESS ?? '';
if (!/^[a-z0-9._-]+@/.test(sender) || !DOMAIN.test(sender.slice(sender.indexOf('@') + 1)))
  fail('MAIL_FROM_ADDRESS must be an email address, for example no-reply@example.com');
text = text.replaceAll(`no-reply@${market}.mondapac.test`, sender);
// Not on the server: the agent portal is not deployed, and Mondapac Drive is switched off.
const NOT_DEPLOYED = new Set([`agent.${market}.mondapac.test`, 'drive-api.mondapac.test']);
// A new placeholder in the committed file must not reach a buyer's mail as a dead link.
const left = (text.match(/[a-z.-]*mondapac\.test/g) ?? []).filter(
  (name) => !NOT_DEPLOYED.has(name),
);
if (left.length > 0) fail(`no name is known for: ${[...new Set(left)].join(', ')}`);
JSON.parse(text);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${code}.json`), text);
console.log(`${join(outDir, `${code}.json`)} written`);
