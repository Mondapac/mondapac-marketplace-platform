#!/usr/bin/env node
// Gives the admin panel a day of courier deliveries at every stage, and one courier invoice to check.
// The other sample orders are pickups, so Shipments, Deliveries and the Fleet board would be empty.
// The test fleet of the picture stack carries them: nothing is booked outside this machine. Run it
// after busy-store.mjs. A second run adds only what is missing.
import { createHmac, randomUUID } from 'node:crypto';
import { assertLocalDevelopment, assertStripeTestKey } from '../../../scripts/ops-data/guard.mjs';
import { API, sleep } from '../../../scripts/ops-data/lib.mjs';
import { acquireRun } from '../../../scripts/ops-data/lock.mjs';
import { adminPack } from '../../../scripts/ops-data/packs/admin.mjs';
import {
  HOLD_WINDOW_SECONDS,
  acceptPart,
  confirmPaid,
  ensureAddresses,
  orderContext,
  signedInBuyer,
} from '../../../scripts/ops-data/packs/orders.mjs';
import { sellerSignIn } from '../../../scripts/ops-data/packs/sellers.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import { STATE_DIR, readState, writeState } from '../../../scripts/ops-data/state.mjs';
import { PASSWORD, STORE } from './sample.mjs';

/** What the test fleet reports about each order, in turn. */
const REPORTS = [
  ...[
    ['ASSIGNED', 'ON_ROUTE', 'DONE'],
    ['ASSIGNED', 'ON_ROUTE', 'DONE'],
    ['ASSIGNED', 'ON_ROUTE', 'DONE'],
  ],
  ...[['ASSIGNED', 'ON_ROUTE'], ['ASSIGNED', 'ON_ROUTE'], ['ASSIGNED'], []],
  ...[['ASSIGNED', 'ON_ROUTE', 'LOST'], ['CANCELLED']],
];
const HOUR = 3_600_000;
const FLEET = 'fake_test';
/** A product with fewer units than this would sell out before the last order. */
const ENOUGH = 10;

const first = (value) => Number(Array.isArray(value) ? value[0] : value);

// Run it through stack.sh, which checks the database first: this script sees only the API. The operator
// command that invites the sample admin writes to DATABASE_URL.
const { DATABASE_URL } = process.env;
assertLocalDevelopment({ urls: { API, ...(DATABASE_URL ? { DATABASE_URL } : {}) } });
assertStripeTestKey(process.env.STRIPE_SECRET_KEY);
const { market } = SCENARIO;
const state = readState(market);
const release = acquireRun(STATE_DIR, 'docs-pictures');

/** A Scheduled delivery in the first whole hour the checkout offers, at the quoted price. */
function scheduled(seller) {
  const method = seller.methods.find((entry) => entry.method === 'scheduled');
  if (method?.price?.state !== 'quoted')
    throw new Error(`no Scheduled delivery: ${JSON.stringify(method)}`);
  const earliest = Date.parse(seller.earliestWindowStart ?? new Date().toISOString());
  const start = Math.ceil(earliest / HOUR) * HOUR;
  return {
    method: 'scheduled',
    windowStart: new Date(start).toISOString(),
    windowEnd: new Date(start + seller.scheduledWindowMinutes * 60_000).toISOString(),
    quoteId: method.price.quoteId,
  };
}

/** The test fleet's signed report about one of its deliveries. */
async function report(carrierReference, status) {
  const body = JSON.stringify({ eventId: randomUUID(), carrierReference, status });
  const answer = await fetch(`${API}/shipping/carriers/fake-test/webhook/${market}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-fake-test-signature': createHmac('sha256', process.env.FAKE_TEST_FLEET_WEBHOOK_SECRET)
        .update(body)
        .digest('hex'),
    },
    body,
  });
  if (answer.status !== 200) throw new Error(`the fleet's report ${status}: ${answer.status}`);
}

/** An invoice of the test fleet: some lines agree with the platform's estimate, the others do not. */
async function addInvoice(admin, references) {
  const { deliveries } = await admin.ok('GET', '/reporting/admin/deliveries?pageSize=100');
  const billed = references
    .map((reference) => ({
      reference,
      cost: deliveries.find((row) => reference.includes(row.sellerOrderId))?.costs.courierCost,
    }))
    .filter((row) => row.cost)
    .slice(0, 5)
    .map((row) => [row.reference, 'delivery', Number(row.cost.amount)]);
  if (billed.length < 4)
    throw new Error('fewer than four deliveries have a cost: is the worker up?');
  billed[3][2] += 340;
  const lines = [...billed, [billed[0][0], 'waiting', 450], ['TF-20931', 'delivery', 1320]];
  const dollars = (cents) => (cents / 100).toFixed(2);
  const total = lines.reduce((sum, [, , cents]) => sum + cents, 0);
  const file = [
    'reference,type,amount,gst',
    ...lines.map(([ref, kind, cents]) =>
      [ref, kind, dollars(cents), dollars(Math.round(cents / 11))].join(),
    ),
  ];
  const answer = await admin.request('POST', '/shipping/admin/courier-invoices', {
    fleet: FLEET,
    number: 'TF-2026-1230',
    issuedOn: new Date().toISOString().slice(0, 10),
    totalMinor: String(total),
    data: Buffer.from(file.join('\n')).toString('base64'),
    mapping: {
      columns: {
        courierReference: 0,
        kind: 1,
        amount: 2,
        orderReference: null,
        date: null,
        gst: 3,
      },
      dateFormat: null,
      amountsIncludeGst: true,
      kindWords: ['delivery', 'waiting'].map((word) => ({ word, kind: word })),
    },
  });
  if (answer.status >= 300) console.log(`  courier invoice: ${JSON.stringify(answer.body)}`);
}

try {
  const save = () => writeState(market, state);
  const log = (message) => console.log(message);
  const shared = { state, save, log };
  const { admin, reviewer } = await adminPack({
    scenario: SCENARIO,
    password: PASSWORD,
    ...shared,
  });
  const store = SCENARIO.sellers.find((seller) => seller.key === STORE);
  const { session } = await sellerSignIn(store, PASSWORD, market);
  const context = await orderContext({
    ...shared,
    admin,
    reviewer,
    scenario: { ...SCENARIO, sellers: [store] },
    sessions: new Map([[STORE, session]]),
  });
  const shelf = SCENARIO.offers[STORE].filter(
    (offer) =>
      context.index.get(STORE).has(offer.product) &&
      offer.product !== SCENARIO.held.product &&
      first(offer.stock) >= ENOUGH,
  );

  /** The booking of the order's one part, once the worker has made it. */
  const bookingOf = async (orderId) => {
    for (let waited = 0; waited < 60; waited += 1) {
      const { parts } = await admin.ok('GET', `/ordering/admin/orders/${orderId}/delivery`);
      if (parts?.[0]?.carrierReference) return parts[0];
      await sleep(1000);
    }
    throw new Error(`no courier booked for ${orderId} (is the worker running?)`);
  };

  const references = [];
  for (const [at, statuses] of REPORTS.entries()) {
    const buyer = SCENARIO.buyers[at + 14];
    const entry = { key: `docs-courier-${at + 1}`, buyer: buyer.key };
    const { session: signedIn } = await signedInBuyer(buyer, PASSWORD, market, true);
    if (!state.orders[entry.key]) {
      const [addressId] = await ensureAddresses(signedIn, buyer, SCENARIO);
      const cart = await signedIn.ok('GET', '/cart');
      for (const line of (cart.groups ?? []).flatMap((group) => group.lines))
        await signedIn.ok('DELETE', `/cart/items/${line.lineId}`);
      let total = 0;
      // One of each product until the store's minimum order is reached.
      for (let step = 0; total < store.minimum && step < shelf.length; step += 1) {
        const offer = shelf[(at + step) % shelf.length];
        const { offerId, variantIds } = context.index.get(STORE).get(offer.product);
        const line = { offerId, variantId: variantIds[0], quantity: 1 };
        const added = await signedIn.request('POST', '/cart/items', line);
        // Sold out by the orders before: the next product takes its place.
        if (added.status < 300) total += first(offer.price);
      }
      const quotes = await signedIn.ok('POST', '/orders/delivery-quotes', { addressId });
      const paid = await signedIn.request(
        'POST',
        '/orders/pay',
        {
          addressId,
          deliveryMethods: Object.fromEntries(
            quotes.sellers.map((seller) => [seller.sellerId, scheduled(seller)]),
          ),
          confirmationToken: await context.stripe.confirmationToken(SCENARIO.cards.visa),
        },
        { maxWait: HOLD_WINDOW_SECONDS },
      );
      if (paid.body?.status !== 'authorised')
        throw new Error(`${entry.key}: ${paid.status} ${JSON.stringify(paid.body)}`);
      await confirmPaid(context, entry, signedIn, paid.body.orderId, entry.key);
    }
    const { orderId, stage } = state.orders[entry.key];
    const { sellerOrders } = await admin.ok('GET', `/ordering/admin/orders/${orderId}`);
    await acceptPart(session, sellerOrders[0]);
    const { carrierReference } = await bookingOf(orderId);
    references.push(carrierReference);
    if (stage === 'paid') {
      for (const status of statuses) {
        await report(carrierReference, status);
        await sleep(1500);
      }
      state.orders[entry.key] = { orderId, stage: 'courier' };
      save();
    }
    log(`  delivery ${entry.key}: ${statuses.at(-1) ?? 'booked'}`);
  }
  await addInvoice(admin, references);
} finally {
  release();
}
