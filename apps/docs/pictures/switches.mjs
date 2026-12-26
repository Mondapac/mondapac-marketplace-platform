#!/usr/bin/env node
// Switches every built feature on in the LOCAL picture stack, so the pictures of the guides show the
// whole platform. It writes only .local/markets/<MARKET>.json and rows of a database that carries the
// operational test marker on this machine. The committed Market file, the pilot and every hosted
// Market stay as they are.
//
//   node apps/docs/pictures/switches.mjs config     the switches in the local Market file (before the API starts)
//   node apps/docs/pictures/switches.mjs settings   the switches an admin has in the panel (after the loader)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from '../../../scripts/ops-data/db.mjs';
import { assertDatabaseMarker, assertLocalDevelopment } from '../../../scripts/ops-data/guard.mjs';
import { REPO } from '../scripts/lib/repo.mjs';

const MARKET = 'AU';

/**
 * Switches of config/markets/<MARKET>.json. The delivery fleets stay off: they call companies
 * outside this machine (the loader's test fleet stands in for them). `wallet.spendAtCheckout` stays
 * off too: the API refuses to start with it until it has been tried in full (market-config.ts).
 */
export const CONFIG_SWITCHES = [
  'loyalty.enabled',
  'guestSignUpForms.enabled',
  'tax.invoice.enabled',
  'notifications.emailKinds.enabled',
  'notifications.mailTexts.editing',
  'search.ratingBoost.enabled',
  'identity.creditConfirmation.enabled',
  'identity.sellerSignUp.open',
  'certification.manufacturerBasisEnabled',
  'promotions.gstRulingConfirmed',
];

/**
 * Settings an admin changes in the panel. Emergency stops stay off, and so does everything that
 * needs a model provider: a picture never shows made-up AI output.
 */
export const PANEL_SETTINGS = {
  'reviews-status': 'on',
  'reviews-photos': 'on',
  'order-acceptance-store-hours': 'on',
  'food-buyer-display': 'on',
  'order-alerts-outside-hours': 'on',
  'order-alerts-phone-notifications': 'on',
  'seller-sign-up': 'on',
  'social-instagram-enabled': 'on',
  'social-instagram-url': 'https://www.instagram.com/example',
  'social-facebook-enabled': 'on',
  'social-facebook-url': 'https://www.facebook.com/example',
};

export function withSwitchesOn(config, switches = CONFIG_SWITCHES) {
  const copy = structuredClone(config);
  for (const path of switches) {
    const parts = path.split('.');
    const last = parts.pop();
    const holder = parts.reduce((value, key) => value?.[key], copy);
    if (typeof holder?.[last] !== 'boolean') {
      throw new Error(
        `"${path}" is not a switch of the Market file any more: correct CONFIG_SWITCHES`,
      );
    }
    holder[last] = true;
  }
  return copy;
}

function switchConfig() {
  const file = join(REPO, '.local/markets', `${MARKET}.json`);
  const config = withSwitchesOn(JSON.parse(readFileSync(file, 'utf8')));
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`${CONFIG_SWITCHES.length} switches on in ${file}`);
}

async function switchSettings() {
  const db = await connect(process.env.MIGRATION_DATABASE_URL);
  try {
    await assertDatabaseMarker(db);
    const known = `SELECT market_id, tenant_id, updated_by_account_id FROM settings.market_settings
      WHERE market_id = $1 LIMIT 1`;
    for (const [code, value] of Object.entries(PANEL_SETTINGS)) {
      await db.query(
        `INSERT INTO settings.market_settings
           (market_id, tenant_id, code, value, version, updated_at, updated_by_account_id)
         SELECT market_id, tenant_id, $2, $3, 1, now(), updated_by_account_id FROM (${known}) one
         ON CONFLICT (market_id, code) DO UPDATE SET value = excluded.value,
           version = settings.market_settings.version + 1, updated_at = now()`,
        [MARKET, code, value],
      );
    }
    await db.query(
      `INSERT INTO wallet.market_settings
         (market_id, tenant_id, status, updated_at, updated_by_account_id, version)
       SELECT market_id, tenant_id, 'active', now(), updated_by_account_id, 1 FROM (${known}) one
       ON CONFLICT (market_id) DO NOTHING`,
      [MARKET],
    );
    console.log(`${Object.keys(PANEL_SETTINGS).length + 1} panel settings on`);
  } finally {
    await db.end();
  }
}

if (import.meta.main) {
  assertLocalDevelopment({ urls: { MIGRATION_DATABASE_URL: process.env.MIGRATION_DATABASE_URL } });
  if (process.argv[2] === 'config') switchConfig();
  else if (process.argv[2] === 'settings') await switchSettings();
  else throw new Error('Say "config" or "settings"');
}
