#!/usr/bin/env node
// Makes the samples that the pictures of the Buyer guide need and the loader does not make: the
// settings of points, the buyer club, invite friends and account deletion, two offers, and points and
// store credit for one sample buyer. It uses the API of the picture stack as the sample admin.
// Run it once, after `stack.sh up`:
//
//   node apps/docs/pictures/buyer-samples.mjs
//
// A step whose sample is there already says so and changes nothing.
import { connect } from '../../../scripts/ops-data/db.mjs';
import { assertDatabaseMarker, assertLocalDevelopment } from '../../../scripts/ops-data/guard.mjs';
import { API, adminSignIn, freshCode } from '../../../scripts/ops-data/lib.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import { ensurePage } from '../../../scripts/ops-data/packs/content.mjs';
import { STATE_DIR, readState } from '../../../scripts/ops-data/state.mjs';
import { acquireRun } from '../../../scripts/ops-data/lock.mjs';
import { PASSWORD } from './sample.mjs';

/** The buyer whose account the pictures show. */
const BUYER = SCENARIO.buyers.find((one) => one.key === 'alex');
const CURRENCY = 'AUD';

// The database must carry the mark of the sample data, so that no other stack on this machine changes.
const database =
  process.env.MIGRATION_DATABASE_URL ??
  'postgresql://mondapac_migrator:mondapac_migrator@localhost:5432/mondapac';
assertLocalDevelopment({ urls: { API, database } });
const state = readState(SCENARIO.market);
if (!state.admin || !state.reviewer) throw new Error('Run stack.sh up first: no sample admin yet');
// Two scripts that sign in as the sample admin at once would lock that admin.
const release = acquireRun(STATE_DIR, 'docs-buyer-samples');
process.on('exit', release);
const signIn = (who) => adminSignIn(state[who].email, PASSWORD, state[who].secret, SCENARIO.market);
const db = await connect(database);
let accountId;
let admin;
let reviewer;
try {
  await assertDatabaseMarker(db);
  const { rows } = await db.query('SELECT clock_timestamp() AS at');
  admin = await signIn('admin');
  // The API must write to the database that carries the mark: the sign-in above must be in it.
  const sessions = await db.query(
    `SELECT 1 FROM identity.sessions s JOIN identity.accounts a ON a.id = s.account_id
      WHERE a.population = 'admin' AND a.email_normalized = $1 AND s.created_at >= $2 LIMIT 1`,
    [state.admin.email.toLowerCase(), rows[0].at],
  );
  if (sessions.rowCount === 0) throw new Error('The API uses another database: nothing was made');
  reviewer = await signIn('reviewer');
  const found = await db.query(
    `SELECT id FROM identity.accounts
      WHERE market_id = $1 AND population = 'customer' AND email_normalized = $2`,
    [SCENARIO.market, BUYER.email],
  );
  accountId = found.rows[0]?.id;
  if (!accountId) throw new Error('The sample buyer is not there yet: run stack.sh up first');
} finally {
  await db.end();
}

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString();

/**
 * Sends a write as the admin, or as `by`. When it asks for a two-step code, gives one for the action
 * it names. `subject`: some codes are for one record only.
 */
async function send(method, path, body, { by = 'admin', subject } = {}) {
  const session = by === 'admin' ? admin : reviewer;
  let answer = await session.request(method, path, body);
  const actionKey = answer.body?.details?.actionKey;
  if (answer.status === 403 && actionKey) {
    await session.ok('POST', '/identity/admin/step-up/verify', {
      actionKey,
      ...(subject === undefined ? {} : { subject }),
      code: await freshCode(state[by].secret),
    });
    answer = await session.request(method, path, body);
  }
  if (answer.status > 299) {
    throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
  }
  return answer.body;
}

const failed = [];
async function step(name, work) {
  try {
    console.log(`${name}: ${(await work()) ?? 'made'}`);
  } catch (error) {
    failed.push(`${name}: ${error.message.slice(0, 600)}`);
  }
}

await step('certificate badges', async () => {
  // The loader's stores asked for the badge on their meat; each one waits for an admin.
  const { items } = await admin.ok('GET', '/catalog/admin/offer-changes?limit=50');
  for (const change of items) {
    await send('POST', `/catalog/admin/offer-changes/${change.changeId ?? change.id}/approve`, {});
  }
  return `${items.length} approved`;
});

// The question "What went wrong?" is on the help page, and shows when that page is published.
await step('help page', async () => {
  const { published, draft } = await admin.ok('GET', '/storefront/admin/pages/help');
  if (published !== null) return 'there already';
  // The starting text of the page, as it is: its modules are saved as a real draft and published.
  const slots = Object.fromEntries(
    Object.entries(draft.placements).map(([slot, entries]) => [
      slot,
      entries.map(({ module, config }) => ({ module, config })),
    ]),
  );
  // A page that nobody edited has no real draft yet. The first module added makes one.
  const [first] = Object.entries(slots).filter(([, entries]) => entries.length > 0);
  await send('POST', `/storefront/admin/pages/help/slots/${first[0]}/modules`, first[1][0]);
  await ensurePage(admin, reviewer, 'help', slots, [], 'help page');
});

await step('account deletion', async () => {
  const path = '/customers/admin/account-deletion-settings';
  const now = await admin.ok('GET', path);
  if (now.settings.enabled) return 'there already';
  await send('PUT', path, {
    expectedVersion: now.version,
    settings: { enabled: true, waitingPeriodDays: 30 },
    reason: 'For the pictures of the guides',
  });
});

// The answers stand in for a tax adviser's: this database is for pictures only.
for (const topic of ['gifts-and-credit', 'platform-discounts', 'platform-free-delivery']) {
  await step(`sample answer ${topic}`, async () => {
    const read = async () => {
      const { topics } = await admin.ok('GET', '/tax/admin/adviser-answers');
      return topics.find((one) => one.topic === topic);
    };
    const now = await read();
    if (now.recorded) return 'there already';
    if (!now.draft) {
      await send('POST', '/tax/admin/adviser-answers', {
        topic,
        verdict: 'confirmed',
        answer: 'Sample answer for the pictures of the guides.',
        adviserName: 'Sample Adviser',
        adviserNumber: '00000000',
        answeredOn: inDays(-1).slice(0, 10),
        letterId: null,
      });
    }
    const { id, version, subject } = (await read()).draft;
    await send(
      'POST',
      `/tax/admin/adviser-answers/${id}/record`,
      { version, reason: 'For the pictures of the guides', replacesId: null },
      { subject },
    );
  });
}

await step('buyer club', async () => {
  const { programs, items } = await admin.ok('GET', '/memberships/admin/programs');
  const club = (programs ?? items).find((one) => one.key === 'buyer-club');
  if (club.status === 'on') return 'there already';
  const { plans } = await admin.ok('GET', `/memberships/admin/programs/${club.id}`);
  for (const plan of plans) {
    // No benefit for buyers and no paid pass works yet: a program with one cannot be switched on.
    const { version, content } = plan.draft ?? { version: 0, content: plan.live.content };
    if (!plan.draft && content.benefits.length === 0 && content.offers.length === 0) continue;
    const saved = await send('PUT', `/memberships/admin/plans/${plan.id}/draft`, {
      version,
      content: { ...content, benefits: [], offers: [] },
    });
    await send('POST', `/memberships/admin/plans/${plan.id}/publish`, {
      draftVersion: saved.draft.version,
      reason: 'For the pictures of the guides',
    });
  }
  const now = await admin.ok('GET', `/memberships/admin/programs/${club.id}`);
  await send('POST', `/memberships/admin/programs/${club.id}/status`, {
    status: 'on',
    version: now.version,
    reason: 'For the pictures of the guides',
  });
});

await step('points program', async () => {
  const now = await admin.ok('GET', '/loyalty/admin/program');
  if (now.current) return 'there already';
  if (now.name === null) {
    await send('PUT', '/loyalty/admin/program/name', { name: 'Points', expectedVersion: 0 });
  }
  const reward = { id: null, on: true, perMonth: null, perYear: null };
  await send('POST', '/loyalty/admin/program/publish', {
    rates: [{ fromMinor: '0', on: true, base: 100, plans: {} }],
    rewards: [
      {
        ...reward,
        kind: 'COUPON',
        points: 500,
        amountMinor: '500',
        minSpendMinor: '3000',
        days: 60,
      },
      { ...reward, kind: 'FREE_DELIVERY', points: 800, minSpendMinor: '5000', days: 60 },
      { ...reward, kind: 'STORE_CREDIT', points: 1200, amountMinor: '1000' },
    ],
    expiryMonths: 12,
    activities: {
      ways: [
        { kind: 'FIRST_ORDER', on: true, points: 100, perMonth: null, shops: null },
        { kind: 'NEW_SHOP', on: true, points: 25, perMonth: 4, shops: null },
      ],
      monthCap: 500,
      monthBudget: 100000,
    },
    startsOn: null,
    expectedVersion: 0,
  });
});

await step('points of the buyer', async () => {
  await send('POST', `/loyalty/admin/members/${accountId}/corrections`, {
    points: 900,
    reason: 'SERVICE_PROBLEM',
    note: 'Sample points for the pictures',
    requestKey: '00000000-0000-4000-8000-000000000901',
  });
});

await step('store credit of the buyer', async () => {
  const { status, id } = await send('POST', '/wallet/admin/credits', {
    customerAccountId: accountId,
    amount: '1500',
    currency: CURRENCY,
    reasonCode: 'goodwill',
    note: 'Sample credit for the pictures',
    idempotencyKey: 'docs-pictures-credit-1',
  });
  if (status !== 'pending') return;
  await send('POST', `/wallet/admin/credit-requests/${id}/approve`, {}, { by: 'reviewer' });
});

await step('invite friends', async () => {
  const now = await admin.ok('GET', '/promotions/admin/referral-program');
  if (now.current) return 'there already';
  await send('POST', '/promotions/admin/referral-program/publish', {
    enabled: true,
    testMode: false,
    minFirstOrderMinor: '5000',
    qualifyWithinDays: 30,
    maxRewardedPerReferrer: 10,
    monthlyBudgetMinor: '50000',
    referrer: { creditMinor: '500', coupon: null, points: null },
    referee: { creditMinor: '500', coupon: null, points: null },
    expectedVersion: 0,
  });
});

const OFFERS = [
  {
    type: 'CART_CODE',
    name: 'Welcome to Mondapac',
    code: 'WELCOME10',
    reward: { kind: 'PERCENT', bps: 1000 },
    capMinor: '1500',
    minSpendMinor: '5000',
    maxUsesPerCustomer: 1,
    budgetMinor: '100000',
  },
  {
    type: 'CART_DISCOUNT',
    name: 'Summer basket',
    reward: { kind: 'PERCENT', bps: 500 },
    minSpendMinor: '10000',
    budgetMinor: '150000',
  },
];
for (const offer of OFFERS) {
  await step(`offer ${offer.name}`, async () => {
    const query = encodeURIComponent(offer.name);
    const { items } = await admin.ok('GET', `/promotions/admin/promotions?q=${query}`);
    if (items.some((one) => one.name === offer.name)) return 'there already';
    await send('POST', '/promotions/admin/promotions', {
      funding: 'PLATFORM',
      combinable: false,
      testMode: false,
      startsAt: inDays(0),
      endsAt: inDays(60),
      ...offer,
    });
  });
}

if (failed.length > 0) {
  console.error(`Not made:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
