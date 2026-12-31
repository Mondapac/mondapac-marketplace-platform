#!/usr/bin/env node
// The operational test data loader (operational test data design, phase 2): builds a complete,
// realistic marketplace in the LOCAL operational test environment by driving the running API the
// way the panels and the buyer site do, so every record passes the domain rules, the events, the
// mails and the audit. Never raw seeds: the only SQL is the guards' read of the database marker
// (and the claim vocabulary stand-in, until certification types can be created in the admin).
//
//   node scripts/ops-data/index.mjs [--market AU] [--only admin,catalog] [--backup]
//   PILOT_ADMIN_EMAIL=<address> node scripts/ops-data/index.mjs --profile pilot
//
// The pilot profile builds the first launch's database (scenarios/<MARKET>/pilot.mjs) in a database
// that carries the pilot marker, with the worker's catalog seed jobs ON; scripts\pilot-local.bat
// runs it. The base profile (scenarios/<MARKET>/base.mjs) builds version 1 the same way: the same
// set-up with no seller and no product.
//
// Needs the API and the worker running (the worker with CATALOG_SEED_JOBS_OFF, see README.md) and
// Mailpit. Runs the scenario packs of the Market in order; each pack creates only what is missing,
// so a rerun changes nothing. Refuses to run unless every guard in guard.mjs holds.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { connect } from './db.mjs';
import {
  DB_MARKER_PILOT,
  DB_MARKER_VALUE,
  ROOT,
  assertDatabaseMarker,
  assertLocalDevelopment,
  assertStripeTestKey,
  loadDotEnv,
} from './guard.mjs';
import { API, MAILPIT, ensureStarterActivities, sleep } from './lib.mjs';
import { acquireRun } from './lock.mjs';
import { adminPack } from './packs/admin.mjs';
import { catalogPack } from './packs/catalog.mjs';
import { categoryPicturesPack } from './packs/category-pictures.mjs';
import { certificatesPack } from './packs/certificates.mjs';
import { contentPack } from './packs/content.mjs';
import { finishHandover, handoverPack } from './packs/handover.mjs';
import { languagesPack } from './packs/languages.mjs';
import { ordersPack } from './packs/orders.mjs';
import { backdateFirstRegularPrices } from './packs/price-history.mjs';
import { productsPack } from './packs/products.mjs';
import { reviewsPack, switchReviewsOn } from './packs/reviews.mjs';
import { promotionsPack } from './packs/promotions.mjs';
import { sellersPack } from './packs/sellers.mjs';
import { approveOpen, useNote } from './packs/requests.mjs';
import { businessDetailsPack } from './packs/business.mjs';
import { assertPhotos } from './media.mjs';
import { DATA_VERSION, STATE_DIR, assertSameProfile, readState, writeState } from './state.mjs';

/** The packs in the order they run. */
const PACKS = [
  'admin',
  'catalog',
  'languages',
  'sellers',
  'products',
  'content',
  'orders',
  'reviews',
];
/** The packs of the ci profile (kept in step with scenarios/<MARKET>/ci.mjs, checked at start). */
const CI_DEFAULT = ['admin', 'catalog', 'sellers', 'products'];

/** The one password of every sample account (local machine only). */
const SAMPLE_PASSWORD = process.env.OPS_PASSWORD ?? 'Mondapac-Ops-2026-Passw0rd!';

const { values } = parseArgs({
  options: {
    market: { type: 'string', default: 'AU' },
    only: { type: 'string' },
    // Passed by `ops-local.bat reset` to the loader it starts itself: the reset lock is its own.
    'within-reset': { type: 'boolean', default: false },
    // Save the finished database as the backup `ops-local.bat fast` restores (ops.mjs backup).
    backup: { type: 'boolean', default: false },
    // `ci` builds the small scenario of a pull request's CI run (scenarios/<MARKET>/ci.mjs): no
    // Stripe, no content, no orders. `pilot` builds the first launch's database, `base` the same
    // without a seller or a product (version 1), `trial` the same with ten sample sellers. Unset, the
    // full scenario.
    profile: { type: 'string' },
  },
});
const market = values.market.toUpperCase();
if (!/^[A-Z]{2}$/.test(market)) throw new Error(`--market must be a Market code such as AU`);
if (values.profile !== undefined && !['ci', 'pilot', 'base', 'trial'].includes(values.profile))
  throw new Error(`unknown --profile ${values.profile} (profiles: ci, pilot, base, trial)`);
const ci = values.profile === 'ci';
const base = values.profile === 'base';
const trial = values.profile === 'trial';
// These two are built as the pilot is: same marker, same admin email, same handover.
const pilot = values.profile === 'pilot' || base || trial;
if (pilot && (values.only !== undefined || values.backup || values['within-reset']))
  throw new Error(`the ${values.profile} profile takes no --only, --backup or --within-reset`);
/** The packs of each profile built as the pilot is (kept in step with scenarios/<MARKET>/). */
const PILOT_DEFAULTS = {
  pilot: ['admin', 'catalog', 'sellers', 'products', 'content', 'handover'],
  base: ['admin', 'catalog', 'activities', 'features', 'content', 'handover'],
  trial: [
    'admin',
    'catalog',
    'activities',
    'features',
    'sellers',
    'products',
    'category-pictures',
    'content',
    'handover',
  ],
};
const PILOT_DEFAULT = PILOT_DEFAULTS[values.profile];
const only =
  values.only === undefined
    ? ci
      ? CI_DEFAULT
      : pilot
        ? PILOT_DEFAULT
        : PACKS
    : values.only.split(',').map((name) => name.trim());
const unknown = pilot ? [] : only.filter((name) => !PACKS.includes(name));
if (unknown.length > 0)
  throw new Error(`unknown pack(s): ${unknown.join(', ')} (packs: ${PACKS.join(', ')})`);

loadDotEnv();
const DB_URL = process.env.MIGRATION_DATABASE_URL;
assertLocalDevelopment({
  urls: {
    OPS_API_URL: API,
    MAIL_CATCHER_URL: MAILPIT,
    ...(DB_URL ? { MIGRATION_DATABASE_URL: DB_URL } : {}),
    // The operator command that invites an admin writes here.
    ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}),
  },
});
if (!DB_URL) throw new Error('MIGRATION_DATABASE_URL is not set (copy .env.example to .env).');
// The ci profile needs no Stripe key; one that is set must still be a test-mode key.
assertStripeTestKey(process.env.STRIPE_SECRET_KEY);

const scenarioFile = resolve(ROOT, 'scripts/ops-data/scenarios', market, 'index.mjs');
if (!existsSync(scenarioFile))
  throw new Error(`no scenario for Market ${market} (${scenarioFile})`);
const { SCENARIO: FULL_SCENARIO } = await import(pathToFileURL(scenarioFile).href);
let SCENARIO = FULL_SCENARIO;
let CI_PACKS = PACKS;
if (ci) {
  const profileFile = resolve(ROOT, 'scripts/ops-data/scenarios', market, 'ci.mjs');
  if (!existsSync(profileFile))
    throw new Error(`Market ${market} has no ci profile (${profileFile})`);
  const profile = await import(pathToFileURL(profileFile).href);
  SCENARIO = profile.ciProfile(FULL_SCENARIO);
  CI_PACKS = profile.CI_PACKS;
  // The orders pack pays with Stripe and the content pack is large: neither runs in the profile,
  // and asking for one is an error, not a silent skip (a run that quietly built less would look
  // green). Without a Stripe key the orders pack is never reached.
  if (CI_PACKS.join() !== CI_DEFAULT.join()) throw new Error('CI_PACKS and CI_DEFAULT differ');
  const left = only.filter((name) => !CI_PACKS.includes(name));
  if (left.length > 0)
    throw new Error(
      `the ci profile does not run: ${left.join(', ')} (it runs ${CI_PACKS.join(', ')})`,
    );
}
if (pilot) {
  const name = values.profile;
  const profileFile = resolve(ROOT, 'scripts/ops-data/scenarios', market, `${name}.mjs`);
  if (!existsSync(profileFile))
    throw new Error(`Market ${market} has no ${name} profile (${profileFile})`);
  const profile = await import(pathToFileURL(profileFile).href);
  SCENARIO = profile[`${name}Profile`](FULL_SCENARIO, {
    adminEmail: process.env.PILOT_ADMIN_EMAIL,
  });
  if (profile[`${name.toUpperCase()}_PACKS`].join() !== PILOT_DEFAULT.join())
    throw new Error(`the packs of the ${name} profile and PILOT_DEFAULT differ`);
  useNote(SCENARIO.note);
}
if (SCENARIO.market !== market)
  throw new Error(`the ${market} scenario names Market ${SCENARIO.market}`);

const log = (message) => console.log(message);

/** How long a slow laptop may take to build and start the API and the worker, and to seed. */
const START_SECONDS = 900;

async function waitFor(label, check, seconds) {
  const started = Date.now();
  let nextNote = 30;
  for (;;) {
    if (await check()) return;
    const waited = (Date.now() - started) / 1000;
    if (waited >= seconds) break;
    if (waited >= nextNote) {
      log(`  still waiting for ${label}: ${nextNote} s`);
      nextNote += 30;
    }
    await sleep(2000);
  }
  throw new Error(`${label} did not become ready within ${seconds} s`);
}

const reachable = (url) => async () => {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
};

/**
 * The worker's start-up seeds that the loader depends on: the Platform Administrator role
 * (`identity.seed-roles`; the first admin invitation refuses with `roles.not-seeded` without it)
 * and the certification types of `config/certification-seed/<Market>.json`
 * (`certification.seed-certification-types`). Both jobs run when the worker starts, which is
 * often the moment the loader starts too (CI starts the API and the worker, then waits only for
 * the API), and the Market's service areas (`sellers.seed-service-areas`, ADR-0060, when the
 * Market has a service-area file). The loader waits for them, so the claim vocabulary step below
 * never races the seed for a code, the seeded types always come from the seed file and no seller
 * signs up before its area exists.
 */
const certificationSeedFile = resolve(ROOT, 'config/certification-seed', `${market}.json`);
const seededCodes = existsSync(certificationSeedFile)
  ? JSON.parse(readFileSync(certificationSeedFile, 'utf8')).types.map((type) => type.code)
  : [];
const hasServiceAreas = existsSync(
  resolve(ROOT, process.env.SERVICE_AREA_CONFIG_DIR ?? 'config/service-areas', `${market}.json`),
);
const workerSeeded = (client) => async () => {
  const role = await client.query(
    `SELECT 1 FROM identity.roles WHERE market_id = $1 AND scope = 'platform' AND kind = 'system'`,
    [market],
  );
  if (role.rowCount === 0) return false;
  const types = await client.query(
    'SELECT count(*)::int AS n FROM certification.certification_types WHERE market_id = $1 AND code = ANY($2)',
    [market, seededCodes],
  );
  if (types.rows[0].n !== seededCodes.length) return false;
  // `sellers.seed-service-areas` (ADR-0060): the sellers' sign-up and every delivery question read
  // the Market's ServiceArea store, which the worker fills from SERVICE_AREA_CONFIG_DIR at start.
  if (!hasServiceAreas) return true;
  const areas = await client.query(
    'SELECT count(*)::int AS n FROM platform.service_areas WHERE market_id = $1',
    [market],
  );
  return areas.rows[0].n > 0;
};

/** The pilot profile also waits for the worker's catalog seed: the tree and the feature sets. */
const catalogSeeded = (client) => async () => {
  const { categories, attributes } = JSON.parse(
    readFileSync(resolve(ROOT, 'config/catalog-seed', `${market}.json`), 'utf8'),
  );
  const done = await client.query(
    `SELECT (SELECT count(*)::int FROM catalog.platform_categories WHERE market_id = $1) AS categories,
            (SELECT count(*)::int FROM catalog.attribute_families WHERE market_id = $1) AS sets`,
    [market],
  );
  return (
    done.rows[0].categories >= categories.length && done.rows[0].sets >= attributes.families.length
  );
};

const releaseLock = acquireRun(STATE_DIR, 'the loader', { withinReset: values['within-reset'] });
const db = await connect(DB_URL);
try {
  await assertDatabaseMarker(db, pilot ? DB_MARKER_PILOT : DB_MARKER_VALUE);
  const state = readState(market);
  if (state.handedOver !== undefined) {
    throw new Error(
      `This pilot database was finished and handed over at ${state.handedOver}; the loader does not ` +
        'write to it again. Change it in the panels, or rebuild it: scripts\\pilot-local.bat build',
    );
  }
  if (state.dataVersion !== undefined && state.dataVersion !== DATA_VERSION) {
    throw new Error(
      `This database was built with scenario data version ${state.dataVersion}; the loader is at ` +
        `${DATA_VERSION}. Rebuild the database (ops reset), delete .local/ops-data/ and run again.`,
    );
  }
  if (pilot && state.admin?.email !== undefined && state.admin.email !== SCENARIO.admin.email) {
    throw new Error(
      'This build was started with another admin email; run it again with that one, or start over: ' +
        'scripts\\pilot-local.bat build',
    );
  }
  assertSameProfile(state, values.profile);
  assertPhotos(SCENARIO);
  state.profile = values.profile ?? 'full';
  state.dataVersion = DATA_VERSION;
  state.market = market;
  // The sample accounts share one known password; the pilot's accounts get a random one that the
  // handover throws away.
  if (pilot) state.password ??= `Aa1!${randomBytes(24).toString('base64url')}`;
  if (pilot)
    log(
      'Until this window says Done: open no mail in Mailpit, do not sign in, do not run git pull.',
    );
  const PASSWORD = pilot ? state.password : SAMPLE_PASSWORD;
  const save = () => writeState(market, state);
  save();

  log(
    `Operational test data for ${market} (data version ${DATA_VERSION}${values.profile === undefined ? '' : `, ${values.profile} profile`}): ${only.join(', ')}`,
  );
  // On a laptop the worker's window first waits a minute, then builds four packages while the API and
  // three sites compile beside it: 120 s was not enough (pilot build, 22 Dec 2026).
  await waitFor(
    "the worker's start-up seeds (is the worker running?)",
    workerSeeded(db),
    START_SECONDS,
  );
  if (pilot)
    await waitFor(
      "the worker's catalog seed (is CATALOG_SEED_JOBS_OFF unset for the worker?)",
      catalogSeeded(db),
      START_SECONDS,
    );
  // The claim vocabulary stand-in: catalog refuses every name while the Market has no published
  // certification type, and certification types cannot be created in the admin yet.
  const vocabulary = spawnSync(
    process.execPath,
    [resolve(ROOT, 'scripts/demo-seed/claim-vocabulary.mjs')],
    { stdio: 'inherit', env: { ...process.env, DEMO_MARKET: market } },
  );
  if (vocabulary.status !== 0) throw new Error('the claim vocabulary step failed');
  await waitFor(
    'the API (look at the "MondaPac API" window)',
    reachable(`${API}/health`),
    START_SECONDS,
  );
  await waitFor(
    'the mail catcher (Mailpit, docker compose up -d)',
    reachable(`${MAILPIT}/api/v1/info`),
    60,
  );

  // A pilot run that stopped inside the handover's last steps goes on there: the set-up's own
  // admins no longer sign in, and every pack before it is done.
  if (state.finishing !== undefined) {
    log('[handover] Going on with the last steps');
    await finishHandover({ scenario: SCENARIO, state, save, log });
    log(`Done. State: .local/ops-data/${market}.json`);
    await db.end();
    releaseLock();
    process.exit(0);
  }

  log('[admin] Platform admin and reviewer admin');
  // Every pack signs in as the admins; the admin pack always runs, so --only catalog works too.
  const { admin, reviewer } = await adminPack({
    scenario: SCENARIO,
    state,
    save,
    password: PASSWORD,
    log,
  });
  state.packs = { ...state.packs, admin: 'done' };
  save();

  // The company's legal name, ABN and address (footer, organisation data, mail footer).
  log('[business] Business details of the Market');
  await businessDetailsPack({
    admin,
    reviewer,
    scenario: SCENARIO,
    secret: state.admin.secret,
    log,
  });
  state.packs = { ...state.packs, business: 'done' };
  save();

  // Later packs read what the catalog pack made, so it always runs (a rerun changes nothing).
  log('[catalog] Categories, attributes, feature sets, department links, cultures');
  const categoryIds = await catalogPack({ admin, reviewer, scenario: SCENARIO, log });
  state.packs = { ...state.packs, catalog: 'done' };
  save();

  // Discounts are off until an admin switches them on (a runtime row, no row means off). The pilot
  // leaves them off: switching them on also starts the first-order discount. Version 1 (base)
  // and the trial have every section on.
  if (!pilot || base || trial) {
    log('[promotions] Switch promotions on for the Market');
    await promotionsPack({ admin, reviewer, log });
    state.packs = { ...state.packs, promotions: 'done' };
    save();
  }

  // The activities a seller chooses from when signing up; the other profiles make them with their
  // first seller.
  if (only.includes('activities')) {
    log('[activities] Business activities and their departments');
    await ensureStarterActivities(admin, SCENARIO.locale, SCENARIO.activities);
    state.packs = { ...state.packs, activities: 'done' };
    save();
  }

  if (only.includes('features')) {
    log('[features] Buyer reviews switched on');
    await switchReviewsOn({ admin, reviewer, secret: state.admin.secret, log });
    state.packs = { ...state.packs, features: 'done' };
    save();
  }

  if (only.includes('languages')) {
    log('[languages] Buyer languages as Drafts, with their draft translations');
    await languagesPack({ admin, scenario: SCENARIO, log });
    state.packs = { ...state.packs, languages: 'done' };
    save();
  }

  const wants = (name) =>
    only.includes(name) ||
    (!pilot && only.some((pack) => PACKS.indexOf(pack) > PACKS.indexOf(name)));
  let sessions = new Map();
  if (wants('sellers')) {
    log('[sellers] Sellers in every onboarding state, store profiles, halal certificates');
    sessions = await sellersPack({
      admin,
      reviewer,
      scenario: SCENARIO,
      state,
      save,
      password: PASSWORD,
      log,
    });
    await certificatesPack({ admin, reviewer, scenario: SCENARIO, state, sessions, log });
    state.packs = { ...state.packs, sellers: 'done' };
    save();
  }
  if (only.includes('products')) {
    log('[products] Platform products, offers, tags, stock and prices');
    await productsPack({
      admin,
      reviewer,
      scenario: SCENARIO,
      categoryIds,
      sessions,
      state,
      save,
      log,
    });
    await approveOpen(reviewer, 'catalogue', log);
    // The buyer site shows a special's "was" price only after the regular price has a history.
    const aged = await backdateFirstRegularPrices(db);
    if (aged > 0) log(`  ${aged} regular prices given a history (for the "was" price)`);
    state.packs = { ...state.packs, products: 'done' };
    save();
  }
  if (only.includes('category-pictures')) {
    log('[category-pictures] A picture on each category that has products');
    await categoryPicturesPack({ admin, scenario: SCENARIO, categoryIds, log });
    state.packs = { ...state.packs, 'category-pictures': 'done' };
    save();
  }
  if (only.includes('content')) {
    log('[content] Slides, home page, navigation, information pages and the blog');
    await contentPack({ admin, reviewer, scenario: SCENARIO, categoryIds, state, log });
    state.packs = { ...state.packs, content: 'done' };
    save();
  }
  if (only.includes('orders')) {
    log('[orders] Buyers, address books, card payments (Stripe test mode), pickups, refunds');
    await ordersPack({
      admin,
      reviewer,
      scenario: SCENARIO,
      sessions,
      state,
      save,
      password: PASSWORD,
      log,
    });
    state.packs = { ...state.packs, orders: 'done' };
    save();
  }
  if (only.includes('reviews')) {
    log(
      '[reviews] Reviews switch on, buyer reviews, seller ratings, replies, a report, helpful votes',
    );
    await reviewsPack({
      admin,
      reviewer,
      scenario: SCENARIO,
      sessions,
      state,
      save,
      password: PASSWORD,
      log,
    });
    state.packs = { ...state.packs, reviews: 'done' };
    save();
  }
  if (only.includes('handover')) {
    log('[handover] One admin, no open requests, new passwords');
    await handoverPack({ admin, reviewer, scenario: SCENARIO, state, save, log });
    state.packs = { ...state.packs, handover: 'done' };
    save();
  }
  if (values.backup) {
    const saved = spawnSync(
      process.execPath,
      [resolve(ROOT, 'scripts/ops-data/ops.mjs'), 'backup'],
      {
        stdio: 'inherit',
      },
    );
    if (saved.status !== 0) throw new Error('the backup failed');
  }
  log(`Done. State: .local/ops-data/${market}.json`);
} finally {
  await db.end();
  releaseLock();
}
