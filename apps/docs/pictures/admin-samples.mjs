#!/usr/bin/env node
// Makes the samples that the pictures of the Admin guide need and the loader does not make:
// promotions, a campaign, occasions, referral rewards, popups, members and settings. It uses the
// API of the picture stack as the sample admin. Run it once, after `stack.sh up`:
//
//   node apps/docs/pictures/admin-samples.mjs
//
// A step whose sample is there already says so and changes nothing.
import { connect } from '../../../scripts/ops-data/db.mjs';
import { assertDatabaseMarker, assertLocalDevelopment } from '../../../scripts/ops-data/guard.mjs';
import { API, adminSignIn, stepUp } from '../../../scripts/ops-data/lib.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import { readState } from '../../../scripts/ops-data/state.mjs';
import { PASSWORD } from './sample.mjs';

// The database must carry the mark of the sample data, so that no other stack on this machine changes.
const database =
  process.env.MIGRATION_DATABASE_URL ??
  'postgresql://mondapac_migrator:mondapac_migrator@localhost:5432/mondapac';
assertLocalDevelopment({ urls: { API, database } });
const db = await connect(database);
await assertDatabaseMarker(db).finally(() => db.end());

const state = readState(SCENARIO.market);
const signIn = (who) => adminSignIn(state[who].email, PASSWORD, state[who].secret, SCENARIO.market);
const admin = await signIn('admin');
const reviewer = await signIn('reviewer');
const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const dayIn = (days) => inDays(days).slice(0, 10);

/** Sends a write; when it asks for a two-step code, gives one for the action it names. */
async function send(method, path, body) {
  let answer = await admin.request(method, path, body);
  const key = answer.body?.details?.actionKey;
  if (answer.status === 403 && key) {
    await stepUp(admin, state.admin.secret, key);
    answer = await admin.request(method, path, body);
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
    // The step writes version 1, and the platform already holds a version.
    if (/marketing\.changed|conflict\.retry/.test(error.message))
      console.log(`${name}: there already`);
    else failed.push(`${name}: ${error.message.slice(0, 600)}`);
  }
}

const PROMOTIONS = [
  {
    type: 'CART_CODE',
    name: 'Welcome to Mondapac',
    code: 'WELCOME10',
    startsAt: inDays(0),
    endsAt: inDays(60),
    reward: { kind: 'PERCENT', bps: 1000 },
    capMinor: '1500',
    minSpendMinor: '5000',
    maxUsesPerCustomer: 1,
    budgetMinor: '100000',
  },
  {
    type: 'CART_DISCOUNT',
    name: 'Eid basket',
    startsAt: inDays(0),
    endsAt: inDays(30),
    reward: { kind: 'PERCENT', bps: 500 },
    minSpendMinor: '10000',
    budgetMinor: '150000',
  },
  {
    type: 'FREE_SHIPPING',
    name: 'Free delivery weekend',
    startsAt: inDays(3),
    endsAt: inDays(5),
    reward: { kind: 'PERCENT', bps: 10000 },
    minSpendMinor: '8000',
    budgetMinor: '80000',
  },
  {
    type: 'CART_CODE',
    name: 'Autumn picnic',
    code: 'PICNIC5',
    startsAt: inDays(20),
    endsAt: inDays(40),
    reward: { kind: 'FIXED', amountMinor: '500' },
    minSpendMinor: '6000',
    budgetMinor: '50000',
  },
];
const made = new Map();

for (const promotion of PROMOTIONS) {
  await step(`promotion ${promotion.name}`, async () => {
    const list = await admin.ok(
      'GET',
      `/promotions/admin/promotions?q=${encodeURIComponent(promotion.name)}`,
    );
    const found = list.items.find((item) => item.name === promotion.name);
    made.set(promotion.name, found?.id);
    if (found) return 'there already';
    const answer = await send('POST', '/promotions/admin/promotions', {
      funding: 'PLATFORM',
      combinable: false,
      testMode: true, // until the tax adviser's answer is recorded, nothing else is accepted
      ...promotion,
    });
    made.set(promotion.name, answer.id);
  });
}

await step('occasions', async () => {
  const year = Number(dayIn(0).slice(0, 4)) + (dayIn(0).slice(5) > '11-30' ? 1 : 0);
  const days = {
    'lunar-new-year': ['02-06', '02-12'],
    'ramadan-eid-al-fitr': ['02-08', '03-11'],
    nowruz: ['03-20', '03-24'],
    easter: ['03-26', '03-29'],
    'eid-al-adha': ['05-16', '05-19'],
    diwali: ['10-28', '10-31'],
  };
  for (const [key, [first, last]] of Object.entries(days)) {
    await send('PUT', `/marketing/admin/occasions/${key}/${year}`, {
      startsOn: `${year}-${first}`,
      endsOn: `${year}-${last}`,
    });
  }
});

await step('campaigns', async () => {
  const list = await admin.ok('GET', '/marketing/admin/campaign-list');
  if (list.items.length > 0) return 'there already';
  const plans = [
    ['Eid basket week', 'BIGGER_BASKET', 0.01, 30, '200000', ['Eid basket', 'Welcome to Mondapac']],
    ['Free delivery weekend', 'REPEAT_ORDERS', 3, 5, '80000', ['Free delivery weekend']],
    ['Autumn picnic', 'CATEGORY_SALES', 20, 40, '50000', []],
  ];
  for (const [name, goal, from, to, budgetMinor, promotions] of plans) {
    const campaign = await send('POST', '/marketing/admin/campaigns', {
      name,
      goal,
      kind: 'PLATFORM',
      occasion: null,
      startsAt: inDays(from),
      endsAt: inDays(to),
      budgetMinor,
    });
    if (promotions.length === 0) continue;
    const joined = await send('PUT', `/marketing/admin/campaigns/${campaign.id}/promotions`, {
      expectedVersion: campaign.version,
      promotionIds: promotions.map((one) => made.get(one)),
    });
    await send('POST', `/marketing/admin/campaigns/${campaign.id}/schedule`, {
      expectedVersion: joined.version ?? campaign.version + 1,
    });
  }
});

await step('buyer referral', async () => {
  const program = await admin.ok('GET', '/promotions/admin/referral-program');
  if (program.current ?? program.terms) return 'there already';
  await send('POST', '/promotions/admin/referral-program/publish', {
    enabled: true,
    testMode: true,
    minFirstOrderMinor: '5000',
    qualifyWithinDays: 30,
    maxRewardedPerReferrer: 10,
    monthlyBudgetMinor: '50000',
    referrer: { creditMinor: '500', coupon: null, points: null },
    referee: { creditMinor: '500', coupon: null, points: null },
    expectedVersion: 0,
  });
});

await step('seller referral', async () => {
  await send('POST', '/marketing/admin/seller-referral-terms', {
    open: true,
    goalMinor: '100000',
    goalDays: 90,
    yearlyLimit: 5,
    referrer: { rate: null, amount: { amountMinor: '2000', months: 12 } },
    shop: { rate: { rateBps: 500, months: 3, capMinor: '20000' }, amount: null },
    shopRateStart: 'GOAL',
    expectedVersion: 0,
  });
});

await step('popups', async () => {
  const list = await admin.ok('GET', '/storefront/admin/popups');
  if ((list.items ?? list.rows).length > 1) return 'there already';
  const popup = (internalName, format, headline, ctaLabel, ctaPath, extra = {}) => ({
    internalName,
    format,
    content: { headline, ctaLabel, ctaPath },
    targeting: { pages: [{ scope: 'home' }] },
    startsAt: inDays(0.01),
    endsAt: inDays(14),
    ...extra,
  });
  for (const one of [
    popup('Delivery to Logan', 'modal', 'We now deliver to Logan', 'See what delivers', '/offers'),
    popup(
      'Eid basket week',
      'top-bar',
      'Eid basket week: 5% off big baskets',
      'Shop now',
      '/offers',
      {
        priority: 70,
      },
    ),
  ]) {
    const { id } = await send('POST', '/storefront/admin/popups', one);
    await send('POST', `/storefront/admin/popups/${id}/submit`);
    // A popup needs a second admin.
    await reviewer.ok('POST', `/storefront/admin/popups/${id}/approve`, { versionNo: 1 });
  }
  await send(
    'POST',
    '/storefront/admin/popups',
    popup('New bakeries', 'modal', 'Fresh bread from three new bakeries', 'Meet them', '/offers'),
  );
});

await step('showcases', async () => {
  const list = await admin.ok('GET', '/storefront/admin/showcases');
  if ((list.items ?? list.rows).length > 0) return 'there already';
  for (const internalName of ['New this week', 'Best sellers']) {
    await send('POST', '/storefront/admin/showcases', { internalName, content: 'product' });
  }
});

await step('mega menu', async () => {
  const list = await admin.ok('GET', '/storefront/admin/mega-menus');
  if ((list.items ?? list.menus).length > 0) return 'there already';
  await send('POST', '/storefront/admin/mega-menus', {
    name: 'Everyday shopping',
    start: { kind: 'categories' },
  });
});

await step('seller refund limit', async () => {
  await send('PUT', '/ordering/admin/refund-limits', {
    maxCount: 10,
    maxAmount: '20000',
    expectedVersion: 0,
  });
});

await step('tax rates', async () => {
  const list = await admin.ok('GET', '/tax/admin/rate-versions');
  if ((list.versions ?? list.items).some((one) => one.name === 'Rates from July')) {
    return 'there already';
  }
  await send('POST', '/tax/admin/rate-versions', {
    name: 'Rates from July',
    categoryRatesBps: { taxable: 1000, gst_free: 0 },
    deliveryRateBps: 1000,
    commissionRateBps: 1000,
    defaultRateBps: 1000,
    startsOn: `${dayIn(0).slice(0, 4) * 1 + 1}-07-01`,
  });
});

if (failed.length > 0) {
  console.error(`Not made:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
