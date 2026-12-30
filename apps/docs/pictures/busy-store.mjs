#!/usr/bin/env node
// Gives the store of the pictures a full day of orders, so its lists and its board show every stage.
// The sample data spreads its orders over 18 stores, which leaves each page almost empty. The orders
// take the same steps as the loader's (scripts/ops-data/packs/orders.mjs). A second run adds nothing.
// It needs MIGRATION_DATABASE_URL, and stops before its first order unless the API uses that database
// and the database carries the operational test marker.
import { assertLocalDevelopment, assertStripeTestKey } from '../../../scripts/ops-data/guard.mjs';
import { API, adminSignIn } from '../../../scripts/ops-data/lib.mjs';
import { acquireRun } from '../../../scripts/ops-data/lock.mjs';
import { adminPack } from '../../../scripts/ops-data/packs/admin.mjs';
import {
  acceptPart,
  ensureAddresses,
  orderContext,
  runOrder,
  signedInBuyer,
} from '../../../scripts/ops-data/packs/orders.mjs';
import { sellerSignIn } from '../../../scripts/ops-data/packs/sellers.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import { STATE_DIR, readState, writeState } from '../../../scripts/ops-data/state.mjs';
import { signInOnMarkedDatabase } from './marked-database.mjs';
import { PASSWORD, STORE } from './sample.mjs';

/** How far each order goes. */
const OUTCOMES = [
  ...['collected', 'collected', 'collected', 'collected', 'ready', 'ready', 'cancelled'],
  ...['paid', 'paid', 'paid', 'paid', 'paid', 'paid'],
];
/** Orders the store has accepted and not packed yet: the column Preparing. */
const PREPARING = 3;

const first = (value) => Number(Array.isArray(value) ? value[0] : value);

/** A product with fewer units than this would sell out before the last order. */
const ENOUGH = 10;

/** One of each of a few products, starting at another place on the shelf for each order. */
export function linesOf(store, shelf, start) {
  const lines = [];
  let total = 0;
  for (
    let step = 0;
    step < shelf.length && (total < store.minimum || lines.length < 2);
    step += 1
  ) {
    const offer = shelf[(start * 2 + step) % shelf.length];
    lines.push([store.key, offer.product, 1]);
    total += first(offer.price);
  }
  return lines;
}

assertLocalDevelopment({ urls: { API } });
assertStripeTestKey(process.env.STRIPE_SECRET_KEY);
const market = SCENARIO.market;
const state = readState(market);
if (!process.env.MIGRATION_DATABASE_URL) throw new Error('MIGRATION_DATABASE_URL is not set');
if (!state.admin?.accepted)
  throw new Error('Run the loader first: the sample admin does not exist');
const release = acquireRun(STATE_DIR, 'docs-pictures');
try {
  const { email, secret } = state.admin;
  await signInOnMarkedDatabase({
    url: process.env.MIGRATION_DATABASE_URL,
    email,
    signIn: () => adminSignIn(email, PASSWORD, secret, market),
  });
  const save = () => writeState(market, state);
  const log = (message) => console.log(message);
  const shared = { state, save, log };
  const store = SCENARIO.sellers.find((seller) => seller.key === STORE);
  const { admin, reviewer } = await adminPack({
    scenario: SCENARIO,
    password: PASSWORD,
    ...shared,
  });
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

  for (const [at, outcome] of OUTCOMES.entries()) {
    const buyer = SCENARIO.buyers[at + 1];
    const signedIn = await signedInBuyer(buyer, PASSWORD, market, true);
    const addresses = await ensureAddresses(signedIn.session, buyer, SCENARIO);
    const entry = {
      key: `docs-${at + 1}`,
      buyer: buyer.key,
      outcome,
      card: at % 2 === 0 ? 'visa' : 'mastercard',
      lines: linesOf(store, shelf, at),
    };
    log(`  order ${entry.key}: ${await runOrder(context, entry, signedIn.session, addresses)}`);
  }

  const orders = async (status) =>
    (await session.ok('GET', `/ordering/seller/orders?status=${status}`)).sellerOrders;
  const missing = PREPARING - (await orders('preparing')).length;
  for (const order of (await orders('awaiting-acceptance')).slice(0, Math.max(missing, 0))) {
    await acceptPart(session, order);
  }
  log(`The store "${STORE}" is ready for its pictures`);
} finally {
  release();
}
