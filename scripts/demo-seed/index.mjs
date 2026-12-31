#!/usr/bin/env node
// The demo seed: fills a LOCAL development database with a small Brisbane marketplace by
// driving the running API like the panels do, so every record passes the domain rules. See
// handoffs/demo-env.md (and docs/process/demo-seed.md) for how to run it.
//
//   node scripts/demo-seed/index.mjs
//
// Needs the API and the worker running, and the mail catcher (Mailpit). Idempotent: run it twice
// and the second run changes nothing. It refuses to run against anything but this machine
// (guard.mjs). Sample logins are written to .local/demo-credentials.txt, never to the repository.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, assertLocalDevelopment, loadDotEnv } from './guard.mjs';
import {
  API,
  MAILPIT,
  MARKET,
  ORIGINS,
  Session,
  adminSignIn,
  answerTaxRegistration,
  findInReviewQueue,
  mailLink,
  approvalActivities,
  chooseMainActivity,
  sleep,
  submitSellerFile,
} from './lib.mjs';
import { ensureAdmin as ensureOperatorAdmin } from '../ops-data/packs/admin.mjs';
import { ensureSellerTerms, sellerTermsPublished } from '../ops-data/packs/seller-terms.mjs';
import {
  ADMIN,
  BUYER,
  HELD,
  OFFERS,
  PASSWORD,
  PRODUCTS,
  REVIEWER,
  SELLERS,
  SPECIAL,
} from './data.mjs';
import { LOCALE, productContent } from './product-content.mjs';

loadDotEnv();
const DB_URL = process.env.MIGRATION_DATABASE_URL;
assertLocalDevelopment({
  urls: {
    DEMO_API_URL: API,
    MAIL_CATCHER_URL: MAILPIT,
    ...(DB_URL ? { MIGRATION_DATABASE_URL: DB_URL } : {}),
    // The operator command that invites an admin writes here.
    ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}),
  },
});
if (!DB_URL) throw new Error('MIGRATION_DATABASE_URL is not set (copy .env.example to .env).');

const LOCAL = resolve(ROOT, '.local');
const STATE_FILE = resolve(LOCAL, 'demo-state.json');
const CREDENTIALS_FILE = resolve(LOCAL, 'demo-credentials.txt');
const log = (message) => console.log(message);
const readState = () =>
  existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
const writeState = (state) => {
  mkdirSync(LOCAL, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
};

const { Client } = createRequire(resolve(ROOT, 'apps/api/package.json'))('pg');
const db = new Client({ connectionString: DB_URL });

async function waitFor(label, check, seconds = 120) {
  for (let waited = 0; waited < seconds; waited += 2) {
    if (await check()) return;
    await sleep(2000);
  }
  throw new Error(`${label} did not become ready within ${seconds} s`);
}

// 1. Claim vocabulary and the API ---------------------------------------------------------------
async function prepare() {
  log('[1/8] Checking the API, the mail catcher and the catalog seed');
  const run = spawnSync(
    process.execPath,
    [resolve(ROOT, 'scripts/demo-seed/claim-vocabulary.mjs')],
    {
      stdio: 'inherit',
    },
  );
  if (run.status !== 0) throw new Error('the claim vocabulary step failed');
  // Five minutes, like dev-local.bat: on Windows the first build after a pull, beside the
  // worker's own build, can take longer than two.
  await waitFor(
    'the API (is `pnpm dev` running? look at the "MondaPac API" window)',
    async () => {
      try {
        return (await fetch(`${API}/health`)).ok;
      } catch {
        return false;
      }
    },
    300,
  );
  await waitFor('the mail catcher (Mailpit, docker compose up -d)', async () => {
    try {
      return (await fetch(`${MAILPIT}/api/v1/info`)).ok;
    } catch {
      return false;
    }
  });
  // The catalog jobs run when the worker starts; they need the vocabulary above.
  await waitFor(
    'the catalog categories and attributes (is the worker running? restart it after the vocabulary step)',
    async () => {
      const categories = await db.query(
        'SELECT count(*)::int AS n FROM catalog.platform_categories',
      );
      const attributes = await db.query(
        'SELECT count(*)::int AS n FROM catalog.attribute_definitions',
      );
      const families = await db.query('SELECT count(*)::int AS n FROM catalog.attribute_families');
      return categories.rows[0].n > 0 && attributes.rows[0].n > 3 && families.rows[0].n > 0;
    },
    300,
  );
}

// 2. The platform admin -------------------------------------------------------------------------
function firstAdminInvitation() {
  const entry = resolve(ROOT, 'apps/api/dist/identity-admin.js');
  if (!existsSync(entry)) {
    throw new Error(
      'apps/api/dist/identity-admin.js is missing: build the API first (pnpm --filter @mondapac/api build)',
    );
  }
  // The API refuses to start with the migration role's or the worker's URL in its environment.
  const env = { ...process.env };
  delete env.MIGRATION_DATABASE_URL;
  delete env.WORKER_DATABASE_URL;
  delete env.OPERATOR_DATABASE_URL;
  const run = spawnSync(
    process.execPath,
    [entry, 'first-admin', '--market', MARKET, '--email', ADMIN.email],
    {
      env: {
        MARKET_CONFIG_DIR: resolve(LOCAL, 'markets'),
        SERVICE_AREA_CONFIG_DIR: resolve(LOCAL, 'service-areas'),
        ...env,
        APP_ROLE: 'api',
      },
      encoding: 'utf8',
    },
  );
  const out = run.stdout.trim().split('\n').pop() ?? '';
  if (run.status === 0) return 'issued';
  if (run.status === 2) return out.includes('first-admin.exists') ? 'exists' : `declined: ${out}`;
  throw new Error(
    `first-admin failed (exit ${run.status}): ${run.stderr.split('\n').slice(-4).join(' | ')}`,
  );
}

/** The admin's authenticator secret, for the step-up code of the activity change. */
let adminSecret = null;

async function ensureAdmin(state) {
  log('[2/8] Platform admin');
  const { totp } = await import('./lib.mjs');
  adminSecret = state.admin?.secret ?? null;
  if (state.admin?.accepted) {
    try {
      return await adminSignIn(ADMIN.email, PASSWORD, state.admin.secret);
    } catch (error) {
      throw new Error(
        `Admin sign-in failed (${error.message}). If the database was wiped, the state file is stale: ` +
          'delete .local/demo-state.json and run the seed again.',
        { cause: error },
      );
    }
  }
  let enrolment = state.admin?.enrolment;
  let token;
  if (enrolment === undefined) {
    const since = Date.now() - 2000;
    const outcome = firstAdminInvitation();
    if (outcome === 'exists') {
      throw new Error(
        'The database already has an admin that this seed did not create, so its authenticator secret is unknown.\n' +
          'Reset the demo database (see handoffs/demo-env.md) and run the seed again.',
      );
    }
    if (outcome !== 'issued') throw new Error(`first-admin: ${outcome}`);
    token = await mailLink(ADMIN.email, /#(mi1_\S+)/, { since });
    enrolment = await new Session('admin').ok('POST', '/identity/admin/invitation/enrolment', {
      token,
      displayName: ADMIN.displayName,
      password: PASSWORD,
    });
    // Saved before accepting, so a run that dies in between can finish on the next run.
    state.admin = { email: ADMIN.email, enrolment, accepted: false };
    writeState(state);
  } else {
    token = await mailLink(ADMIN.email, /#(mi1_\S+)/);
  }
  await new Session('admin').ok('POST', '/identity/admin/invitation/accept', {
    token,
    displayName: ADMIN.displayName,
    password: PASSWORD,
    secret: enrolment.secret,
    tag: enrolment.tag,
    expiresAt: enrolment.expiresAt,
    code: totp(enrolment.secret),
  });
  state.admin = {
    email: ADMIN.email,
    secret: enrolment.secret,
    otpauthUri: enrolment.otpauthUri,
    accepted: true,
  };
  writeState(state);
  adminSecret = enrolment.secret;
  return adminSignIn(ADMIN.email, PASSWORD, enrolment.secret);
}

/**
 * The sellers below agree to the Seller terms. The sample is written by the admin and published by a
 * second one, because it is a legal page; the second admin is created only when it is needed.
 */
async function ensureTerms(admin, state) {
  if (await sellerTermsPublished(admin)) return;
  const reviewer = await ensureOperatorAdmin({
    key: 'reviewer',
    command: 'second-admin',
    person: REVIEWER,
    market: MARKET,
    state,
    save: () => writeState(state),
    password: PASSWORD,
    log,
  });
  await ensureSellerTerms({ admin, reviewer, reviewerSecret: state.reviewer.secret, log });
}

// 3. Sellers ------------------------------------------------------------------------------------
async function sellerSignIn(seller) {
  const session = new Session('seller');
  const answer = await session.request('POST', '/identity/seller/sign-in', {
    email: seller.email,
    password: PASSWORD,
  });
  return answer.status === 200 ? { session, access: answer.body.sellerAccess } : null;
}

async function ensureSeller(admin, seller) {
  let signedIn = await sellerSignIn(seller);
  if (signedIn === null) {
    const since = Date.now() - 2000;
    const anonymous = new Session('seller');
    await anonymous.ok('POST', '/identity/seller/sign-up', {
      displayName: seller.owner,
      email: seller.email,
      password: PASSWORD,
    });
    const token = await mailLink(seller.email, /#(ml1_\S+)/, { since });
    await anonymous.ok('POST', '/identity/seller/confirm-email', { token, password: PASSWORD });
    signedIn = await sellerSignIn(seller);
    if (signedIn === null)
      throw new Error(`${seller.key}: cannot sign in after confirming the email`);
  }
  if (signedIn.access === 'approved') return signedIn.session;

  const s = signedIn.session;
  if (seller.leaveInReview) {
    const waiting = await admin.ok('POST', '/sellers/admin/list', { tab: 'awaiting-review' });
    if (waiting.items.some((item) => item.slug === seller.slug)) return null;
  }
  // The worker creates the file from the sign-up event; wait for it.
  await waitFor(
    `${seller.key}: the seller file (is the worker running?)`,
    async () => (await s.get('/sellers/my-file')).status === 200,
    60,
  );
  await s.ok('PUT', '/sellers/my-file/general', {
    storeName: seller.storeName,
    businessName: seller.businessName,
    phone: seller.phone,
  });
  await s.ok('PUT', '/sellers/my-file/address', {
    address: seller.address,
    timezone: 'Australia/Brisbane',
  });
  await s.ok('PUT', '/sellers/my-file/slug', { slug: seller.slug });
  await s.ok('PUT', '/sellers/my-file/identifier', { identifier: seller.abn });
  await chooseMainActivity(admin, s, LOCALE);
  await answerTaxRegistration(s, seller.taxRegisteredFrom);
  await submitSellerFile(s, seller.key);

  if (seller.leaveInReview) return null;
  const list = await admin.ok('POST', '/sellers/admin/list', { tab: 'awaiting-review' });
  const row = list.items.find((item) => item.slug === seller.slug);
  if (!row) throw new Error(`${seller.key}: not in the awaiting-review list`);
  const review = await admin.ok('GET', `/sellers/admin/${row.sellerId}/review`);
  const revisionId = review.current.id;
  const activities = await approvalActivities(admin, adminSecret, row.sellerId, revisionId, LOCALE);
  await admin.ok('PUT', `/sellers/admin/${row.sellerId}/review/manual-register-check`, {
    revisionId,
    observedOutcome: 'active',
  });
  await admin.ok('POST', `/sellers/admin/${row.sellerId}/review/approve`, {
    revisionId,
    ...activities,
  });
  // The approval reaches identity through an event; wait for the seller's access to follow.
  let again = null;
  await waitFor(
    `${seller.key}: seller access to become approved (is the worker running?)`,
    async () => {
      again = await sellerSignIn(seller);
      return again?.access === 'approved';
    },
    90,
  );
  return again.session;
}

// 4. Products -----------------------------------------------------------------------------------
const productIds = new Map();

/** The variant ids of a published product in the order its content lists them. */
async function variantOrder(productId) {
  const rows = await db.query(
    `SELECT v.variant_id FROM catalog.product_revision_variants v
       JOIN catalog.products p ON p.published_revision_id = v.revision_id
      WHERE p.id = $1 AND p.market_id = $2 ORDER BY v.position`,
    [productId, MARKET],
  );
  return rows.rows.map((row) => row.variant_id);
}

async function ensureProduct(admin, product, categoryIds) {
  const found = await db.query(
    `SELECT p.id FROM catalog.products p
       JOIN catalog.product_revision_texts t ON t.revision_id = p.published_revision_id
      WHERE p.market_id = $1 AND t.locale = $2 AND t.name = $3 LIMIT 1`,
    [MARKET, LOCALE, product.name],
  );
  if (found.rowCount > 0) {
    productIds.set(product.key, found.rows[0].id);
    return false;
  }
  const configurable = product.variants !== undefined;
  // A draft created by an interrupted run is reused, so a rerun leaves no orphan drafts behind.
  const drafts = readState();
  let created = drafts.drafts?.[product.key];
  if (created === undefined) {
    created = await admin.ok('POST', '/catalog/admin/platform-products', {
      typeCode: configurable ? 'configurable' : 'simple',
    });
    drafts.drafts = { ...drafts.drafts, [product.key]: created };
    writeState(drafts);
  }
  const content = (variantIds) =>
    productContent(product, categoryIds.get(product.category), variantIds);
  let variantIds = created.variantIds;
  if (configurable) {
    // New variants are named by a placeholder id; the server mints the real ones on the first save.
    const first = await admin.ok(
      'PUT',
      `/catalog/admin/platform-products/${created.productId}/draft`,
      {
        variantIds: product.variants.map(() => null),
        content: content(product.variants.map((_, index) => `new${index + 1}`)),
      },
    );
    variantIds = first.variantIds;
  }
  const saved = await admin.ok(
    'PUT',
    `/catalog/admin/platform-products/${created.productId}/draft`,
    {
      variantIds,
      content: content(variantIds),
    },
  );
  if (saved.refusedFields.length > 0) {
    throw new Error(`${product.key}: texts refused: ${JSON.stringify(saved.refusedFields)}`);
  }
  const submitted = await admin.ok(
    'POST',
    `/catalog/admin/platform-products/${created.productId}/submit`,
    {
      replacePending: false,
    },
  );
  if (!submitted.published) throw new Error(`${product.key}: not published`);
  productIds.set(product.key, created.productId);
  return true;
}

// 5. Offers, stock and prices --------------------------------------------------------------------
async function ensureOffers(admin, seller, session) {
  const existing = await session.ok('GET', '/catalog/seller/offers');
  const bySku = new Map(existing.items.map((item) => [item.sellerSku, item]));
  const offerIds = new Map();
  for (const entry of OFFERS[seller.key]) {
    let offer = bySku.get(entry.sku);
    let offerId = offer?.offerId;
    if (!offer) {
      const created = await session.ok('POST', '/catalog/seller/offers', {
        productId: productIds.get(entry.product),
        sellerSku: entry.sku,
        conditionCode: 'new',
        description: { [LOCALE]: PRODUCTS.find((p) => p.key === entry.product).short },
      });
      offerId = created.offerId;
      offer = { status: 'draft' };
    }
    offerIds.set(entry.sku, offerId);
    if (offer.status === 'draft' || offer.status === 'changes-needed') {
      await session.ok('PUT', `/catalog/seller/offers/${offerId}/handling`, {
        handling: entry.handling,
      });
      await session.ok('POST', `/catalog/seller/offers/${offerId}/submit`, {});
      offer = { status: 'pending-first-publish' };
    }
    if (offer.status === 'pending-first-publish') {
      const row = await findInReviewQueue(admin, offerId);
      if (!row) throw new Error(`offer ${offerId} is not in the review queue`);
      await admin.ok('POST', `/catalog/admin/offers/${offerId}/approve`, {
        version: row.version,
      });
    }
  }
  return offerIds;
}

async function ensureStockAndPrices(seller, session, offerIds, writes) {
  const sources = await session.ok('GET', '/inventory/seller/sources');
  const source = sources.sources.find((item) => item.isDefault) ?? sources.sources[0];
  if (source.address === null) {
    await session.ok('PUT', `/inventory/seller/sources/${source.id}`, {
      expectedVersion: sources.version,
      name: seller.stockName,
      address: seller.address,
      timeZone: 'Australia/Brisbane',
    });
  }
  for (const entry of OFFERS[seller.key]) {
    const offerId = offerIds.get(entry.sku);
    const stock = await session.ok('GET', `/inventory/seller/offers/${offerId}/stock`);
    const prices = await session.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
    const variantIds = await variantOrder(productIds.get(entry.product));
    for (const [index, variantId] of variantIds.entries()) {
      const row = stock.variants.find((variant) => variant.variantId === variantId).sources[0];
      if (row.onHand === 0) {
        await session.ok(
          'PUT',
          `/inventory/seller/offers/${offerId}/variants/${variantId}/sources/${source.id}/stock`,
          {
            onHand: entry.stock[index],
            expectedVersion: row.version,
          },
        );
      }
      const price = prices.variants.find((variant) => variant.variantId === variantId);
      if (price.inForce === null && price.held === null) {
        const written = await session.ok(
          'PUT',
          `/pricing/seller/offers/${offerId}/variants/${variantId}/regular-price`,
          {
            amount: String(entry.prices[index]),
            currency: 'AUD',
            expectedVersion: price.seriesVersion ?? null,
          },
        );
        writes.set(`${entry.sku}:${index}`, { offerId, variantId, version: written.seriesVersion });
      }
    }
  }
}

async function showcasePrices(sessions, offerIdsBySeller) {
  // An active special price on one offer.
  {
    const session = sessions.get(SPECIAL.seller);
    const offerId = offerIdsBySeller.get(SPECIAL.seller).get(SPECIAL.sku);
    const prices = await session.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
    const variantId = (await variantOrder(productIds.get(SPECIAL.product)))[SPECIAL.variant];
    const price = prices.variants.find((variant) => variant.variantId === variantId);
    if (price.special === null && price.heldSpecial === null) {
      await session.ok(
        'PUT',
        `/pricing/seller/offers/${offerId}/variants/${variantId}/special-price`,
        {
          amount: String(SPECIAL.amount),
          currency: 'AUD',
          endsAt: new Date(Date.now() + SPECIAL.days * 86_400_000)
            .toISOString()
            .replace(/\.\d+Z$/, 'Z'),
          expectedVersion: price.seriesVersion,
        },
      );
    }
  }
  // A regular price jump the platform holds for the admin.
  {
    const session = sessions.get(HELD.seller);
    const offerId = offerIdsBySeller.get(HELD.seller).get(HELD.sku);
    const prices = await session.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
    const variantId = (await variantOrder(productIds.get(HELD.product)))[HELD.variant];
    const price = prices.variants.find((variant) => variant.variantId === variantId);
    if (
      price.held === null &&
      price.inForce !== null &&
      price.inForce.amount !== String(HELD.amount)
    ) {
      const written = await session.ok(
        'PUT',
        `/pricing/seller/offers/${offerId}/variants/${variantId}/regular-price`,
        { amount: String(HELD.amount), currency: 'AUD', expectedVersion: price.seriesVersion },
      );
      if (written.status !== 'pending-review') {
        log(
          `  note: the ${HELD.sku} jump was ${written.status}, not held (check pricing.jumpThreshold in the Market)`,
        );
      }
    }
  }
}

// 5b. Shipping fee and minimum order ----------------------------------------------------------------
/** Minor units (cents) per seller key; a null minimum leaves the seller without one. */
const STORE_TERMS = {
  alnoor: { minimum: 3000 },
  sunnybank: { minimum: 2500 },
  valley: { minimum: null },
  spice: { minimum: 2000 },
};

/** Every row of the approved tab, following `next` page by page. */
async function approvedSellers(admin) {
  const rows = [];
  let after;
  do {
    const page = await admin.ok('POST', '/sellers/admin/list', { tab: 'approved', after });
    rows.push(...page.items);
    after = page.next ?? undefined;
  } while (after !== undefined);
  return rows;
}

async function ensureStoreTerms(admin, sessions) {
  const approved = await approvedSellers(admin);
  for (const seller of SELLERS.filter((item) => !item.leaveInReview)) {
    const terms = STORE_TERMS[seller.key];
    const row = approved.find((item) => item.slug === seller.slug);
    if (!terms) continue;
    if (!row) {
      log(`  ${seller.key}: not in the approved list, minimum not set`);
      continue;
    }
    // One seller's failure must not skip the others; the demo is complete without these terms.
    try {
      if (terms.minimum === null) continue;
      const session = sessions.get(seller.key);
      const settings = await session.ok('GET', '/sellers/store-settings');
      await session.ok('PUT', '/sellers/store-settings/minimum-order', {
        expectedVersion: settings.version,
        minimumOrder: { amount: terms.minimum, currency: settings.currency },
      });
    } catch (error) {
      log(`  ${seller.key}: minimum not set (${error.message})`);
    }
  }
}

// Culture memberships (multi-culture package 2; ADR-0048) -----------------------------------------
// The worker gives every new seller "universal" at signup: approved in each culture with no required
// certificate, requested in the others, and the daily job does the same for sellers that predate
// it. A certified culture is approved only by a reviewer, and only for a seller holding a valid
// certificate of its type. The demo creates no certificates, so this step approves nothing unless a
// certificate was added by hand; it never approves without one (the API refuses).
async function ensureCultureMemberships(admin) {
  const approved = await approvedSellers(admin);
  for (const seller of SELLERS.filter((item) => !item.leaveInReview)) {
    const row = approved.find((item) => item.slug === seller.slug);
    if (!row) continue;
    try {
      const { cultures } = await admin.ok('GET', `/sellers/admin/${row.sellerId}/cultures`);
      for (const culture of cultures) {
        if (culture.status !== 'requested' || culture.certificate !== 'held') continue;
        await admin.ok(
          'POST',
          `/sellers/admin/${row.sellerId}/cultures/${culture.cultureId}/decision`,
          { decision: 'approve' },
        );
        log(`  ${seller.key}: approved in ${culture.cultureCode} (valid certificate held)`);
      }
    } catch (error) {
      log(`  ${seller.key}: cultures not checked (${error.message})`);
    }
  }
}

// 6. The buyer ----------------------------------------------------------------------------------
async function ensureBuyer() {
  const session = new Session('customer');
  const first = await session.request('POST', '/identity/customer/sign-in', BUYER);
  if (first.status === 200) return;
  const since = Date.now() - 2000;
  const signUp = await session.request('POST', '/identity/customer/sign-up', BUYER);
  if (signUp.status === 403 && signUp.body?.code === 'request.csrf') {
    // The seed sends the storefront's Origin and Sec-Fetch-Site like a browser does, so this
    // means the running API does not list the storefront origin: it was started before
    // STOREFRONT_ORIGIN was set (the Market file is read at start-up). Never loosen the check.
    throw new Error(
      `the API refused the buyer sign-up (403 request.csrf): it does not allow ${ORIGINS.customer}. ` +
        'Close the "MondaPac API" and "MondaPac worker" windows and run scripts\\demo-local.bat again.',
    );
  }
  if (signUp.status < 200 || signUp.status > 299) {
    throw new Error(
      `POST /identity/customer/sign-up -> ${signUp.status} ${JSON.stringify(signUp.body)}`,
    );
  }
  const token = await mailLink(BUYER.email, /#(\S+)/, { since });
  await session.ok('POST', '/identity/customer/confirm-email', { token, password: BUYER.password });
}

function writeCredentials(state) {
  const lines = [
    'MondaPac local demo: sample logins (local machine only; created by scripts/demo-seed).',
    '',
    `Password for every account below: ${PASSWORD}`,
    '',
    `Admin panel   ${ORIGINS.admin}`,
    `  ${ADMIN.email}   (needs an authenticator code, see below)`,
    `  authenticator secret: ${state.admin.secret}`,
    `  or run:  node scripts/demo-seed/admin-code.mjs   to print the current 6-digit code`,
    ...(state.reviewer?.accepted
      ? [
          `  second admin (publishes the legal pages): ${REVIEWER.email}`,
          `  its authenticator secret: ${state.reviewer.secret}`,
        ]
      : []),
    '',
    `Seller panel  ${ORIGINS.seller}`,
    ...SELLERS.map(
      (seller) =>
        `  ${seller.email}   ${seller.storeName}${seller.leaveInReview ? ' (waiting for admin review, no offers)' : ''}`,
    ),
    '',
    `Buyer         ${ORIGINS.customer}   (the buyer site joins here later)`,
    `  ${BUYER.email}`,
    '',
    `Mail          ${MAILPIT}`,
  ];
  mkdirSync(LOCAL, { recursive: true });
  writeFileSync(CREDENTIALS_FILE, `${lines.join('\n')}\n`);
}

// -----------------------------------------------------------------------------------------------
await db.connect();
try {
  const state = readState();
  await prepare();
  const admin = await ensureAdmin(state);
  // Written as soon as the admin exists, so the logins are on disk even if a later step fails;
  // the final step rewrites the same file.
  writeCredentials(state);
  log(`  Logins so far: ${CREDENTIALS_FILE}`);

  log('[3/8] Sellers');
  await ensureTerms(admin, state);
  const sessions = new Map();
  for (const seller of SELLERS) {
    const session = await ensureSeller(admin, seller);
    if (session !== null) sessions.set(seller.key, session);
    log(`  ${seller.storeName}${session === null ? ' (left waiting for review)' : ''}`);
  }

  log('  Culture memberships');
  await ensureCultureMemberships(admin);

  log('[4/8] Products');
  const categories = new Map(
    (
      await db.query('SELECT slug, id FROM catalog.platform_categories WHERE market_id = $1', [
        MARKET,
      ])
    ).rows.map((row) => [row.slug, row.id]),
  );
  let made = 0;
  for (const product of PRODUCTS) if (await ensureProduct(admin, product, categories)) made += 1;
  log(`  ${PRODUCTS.length} products (${made} new)`);

  log('[5/8] Offers, stock and prices');
  const offerIdsBySeller = new Map();
  const writes = new Map();
  for (const seller of SELLERS.filter((item) => !item.leaveInReview)) {
    const session = sessions.get(seller.key);
    const offerIds = await ensureOffers(admin, seller, session);
    offerIdsBySeller.set(seller.key, offerIds);
    await ensureStockAndPrices(seller, session, offerIds, writes);
    log(`  ${seller.storeName}: ${offerIds.size} offers`);
  }

  log('  Shipping fees and minimum orders');
  try {
    await ensureStoreTerms(admin, sessions);
  } catch (error) {
    log(`  (skipped: ${error.message})`);
  }

  log('[6/8] A special price and a held price');
  await showcasePrices(sessions, offerIdsBySeller);

  log('[7/8] Buyer account');
  let buyerError;
  try {
    await ensureBuyer();
  } catch (error) {
    buyerError = error;
    log(`  (buyer account skipped: ${error.message})`);
  }

  log('[8/8] Writing the sample logins');
  writeCredentials(state);
  log(`Done. Logins: ${CREDENTIALS_FILE}`);
  if (buyerError) {
    log('The buyer account was NOT created (see step 7); everything else is in place.');
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
