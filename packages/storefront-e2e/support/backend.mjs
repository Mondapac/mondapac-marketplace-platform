// The server side of the storefront end-to-end tests: what a test sets up or checks through the
// API instead of the browser (a fresh buyer, the admin's view of an order) and Stripe's webhook
// delivery, which cannot reach the test machine. It reuses the operational test data loader's
// client (scripts/ops-data), so every call goes through the real API as the panels make it.
//
// Stripe: the tests pay in the real Payment Element with Stripe's test cards, in test mode only.
// Stripe writes its events for the PaymentIntent; `replayPayment` reads them back from Stripe and
// posts each one, unchanged, to the local webhook route, signed with this run's signing secret as
// Stripe signs (scripts/ops-data/stripe.mjs). The API reads the PaymentIntent again from Stripe
// before it confirms anything, so a replayed event is only a nudge. Never prints a key or secret.
import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  adminSignIn,
  freshCode,
  mailLink,
  Session,
  sleep,
} from '../../../scripts/ops-data/lib.mjs';
import { ensureAddresses, signedInBuyer } from '../../../scripts/ops-data/packs/orders.mjs';
import { ROOT } from '../../../scripts/ops-data/guard.mjs';
import { readState } from '../../../scripts/ops-data/state.mjs';
import { sellerSignIn } from '../../../scripts/ops-data/packs/sellers.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import {
  StripeTestMode,
  deliverEvent,
  webhookSecretOf,
} from '../../../scripts/ops-data/stripe.mjs';

export const MARKET = 'AU';
/** The one password of the loader's sample accounts (local machine only), as index.mjs. */
const OPS_PASSWORD = process.env.OPS_PASSWORD ?? 'Mondapac-Ops-2026-Passw0rd!';
/** Every buyer the tests make has this password (at least 15 characters, as the API asks). */
export const BUYER_PASSWORD = 'E2e-Buyer-Passw0rd-2026';

/** A value of this run (scripts/e2e/start-stack.sh): the environment first, then .local/e2e/run.env. */
function runValue(name) {
  const given = process.env[name];
  if (given) return given;
  let text = '';
  try {
    text = readFileSync(resolve(ROOT, '.local/e2e/run.env'), 'utf8');
  } catch {
    // Not started by start-stack.sh: the error below names the variable.
  }
  const line = text.split('\n').find((entry) => entry.startsWith(`${name}=`));
  const value = line?.slice(name.length + 1).trim();
  if (!value)
    throw new Error(`${name} is not set: start the stack with scripts/e2e/start-stack.sh`);
  return value;
}

let buyerCount = 0;

/**
 * A new buyer: signed up, address confirmed from Mailpit, one Brisbane address in the book (12
 * Queen Street, 4000, unless `address` says another). Each test gets its own, so no test sees
 * another's cart or orders.
 */
export async function newBuyer(
  tag,
  address = { line1: '12 Queen Street', suburb: 'Brisbane City', postcode: '4000' },
) {
  buyerCount += 1;
  const stamp = `${Date.now().toString(36)}${buyerCount}`;
  const buyer = {
    key: `e2e-${tag}`,
    email: `e2e-${tag}-${stamp}@buyers.example`,
    firstName: 'Eve',
    lastName: 'Tester',
    phone: '+61400000001',
    addresses: [address],
  };
  const { session } = await signedInBuyer(buyer, BUYER_PASSWORD, MARKET, false);
  const [addressId] = await ensureAddresses(session, buyer, { buyerRegion: 'QLD' });
  return { email: buyer.email, password: BUYER_PASSWORD, session, addressId };
}

let adminSession = null;

/**
 * The two-step code steps this run already sent, kept in a file: Playwright starts a new process
 * after a failed test, and the API accepts a code once and counts a replay as a failure, so a new
 * process must not send the code of a step an earlier one used. Waits for the next 30 s step
 * when this one was used, then records it.
 */
async function unusedStep() {
  const file = resolve(ROOT, '.local/e2e/totp-step');
  const step = () => Math.floor(Date.now() / 30000);
  let used = -1;
  try {
    used = Number(readFileSync(file, 'utf8'));
  } catch {
    // No code sent yet in this run.
  }
  while (step() <= used) await sleep(30000 - (Date.now() % 30000) + 1500);
  mkdirSync(resolve(ROOT, '.local/e2e'), { recursive: true });
  writeFileSync(file, String(step()));
}

/** The loader's platform admin, signed in once per test process (TOTP from the loader's state). */
export async function admin() {
  if (adminSession === null) {
    const state = readState(MARKET);
    if (!state?.admin?.secret) throw new Error('No loader state: run the ci profile loader first');
    await unusedStep();
    adminSession = await adminSignIn(state.admin.email, OPS_PASSWORD, state.admin.secret, MARKET);
  }
  return adminSession;
}

/** Every line of the buyer's cart (`GET /cart` groups them by seller). */
export async function cartLines(buyerSession) {
  const cart = await buyerSession.ok('GET', '/cart');
  return (cart.groups ?? []).flatMap((group) => group.lines ?? []);
}

/** The buyer's one order (`GET /orders`): each test's buyer is new, so it has at most one. */
export async function onlyOrder(buyerSession) {
  const list = await buyerSession.ok('GET', '/orders');
  const orders = list.orders ?? [];
  if (orders.length !== 1) throw new Error(`The buyer has ${orders.length} orders, not one`);
  return orders[0];
}

/** Every order of the buyer (`GET /orders`, first page, newest first). */
export async function buyerOrders(buyerSession) {
  return (await buyerSession.ok('GET', '/orders')).orders ?? [];
}

/** The admin's view of an order: its PaymentIntent and Stripe's amount for it. */
export async function adminOrder(orderId) {
  return (await admin()).ok('GET', `/ordering/admin/orders/${orderId}`);
}

/** Stripe in test mode, with the run's key (STRIPE_SECRET_KEY, sk_test_ or rk_test_ only). */
export function stripe() {
  return new StripeTestMode(process.env.STRIPE_SECRET_KEY, MARKET);
}

/**
 * Delivers Stripe's card events of the order's PaymentIntent to the local webhook, as Stripe
 * would, then waits until the order has left `pending-payment`. Returns the buyer's order.
 */
export async function replayPayment(buyerSession, orderId) {
  const view = await adminOrder(orderId);
  if (typeof view.paymentIntentId !== 'string') {
    throw new Error(`Order ${orderId} has no PaymentIntent (${view.paymentState})`);
  }
  const test = stripe();
  await test.assertOwnPaymentIntent(view.paymentIntentId, orderId);
  const since = Math.floor(Date.parse(view.createdAt) / 1000) - 120;
  const events = await test.eventsOf(view.paymentIntentId, since);
  if (events.length === 0) throw new Error(`Stripe wrote no event for order ${orderId}`);
  const secret = webhookSecretOf(runValue('STRIPE_WEBHOOK_SECRET'), MARKET);
  for (const event of events) {
    const status = await deliverEvent(event, secret, MARKET);
    if (status < 200 || status > 299)
      throw new Error(`The webhook refused ${event.type} (${status})`);
  }
  for (let waited = 0; waited <= 90; waited += 1) {
    const order = await buyerSession.ok('GET', `/orders/${orderId}`);
    if (order.status !== 'pending-payment') return order;
    await sleep(1000);
  }
  throw new Error(`Order ${orderId} stayed pending-payment (is the worker running?)`);
}

/** The order's test-mode PaymentIntent, read from Stripe itself; null when it has none. */
async function intentOf(orderId) {
  const view = await adminOrder(orderId);
  const id = view.paymentIntentId;
  if (id === null || id === undefined) return null;
  if (typeof id !== 'string' || !/^pi_[A-Za-z0-9]{1,100}$/.test(id)) {
    throw new Error(`Order ${orderId} has no readable PaymentIntent`);
  }
  await stripe().assertOwnPaymentIntent(id, orderId);
  const response = await fetch(`https://api.stripe.com/v1/payment_intents/${id}`, {
    headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` },
  });
  const intent = await response.json();
  if (!response.ok || intent.livemode !== false) {
    throw new Error(`Stripe did not answer the test-mode PaymentIntent (${response.status})`);
  }
  return intent;
}

/**
 * What Stripe holds for an order's PaymentIntent: the amount (minor units) and currency, read from
 * Stripe itself, so a test can check that the total the page showed is the total charged.
 */
export async function chargedAmount(orderId) {
  const intent = await intentOf(orderId);
  if (intent === null) throw new Error(`Order ${orderId} has no PaymentIntent`);
  return { amount: intent.amount, currency: String(intent.currency).toUpperCase() };
}

/**
 * The status of the order's PaymentIntent at Stripe (`requires_capture` holds the money), or null
 * when the order has none: a refused payment is proven at Stripe, not only in the API's view.
 */
export async function intentStatus(orderId) {
  return (await intentOf(orderId))?.status ?? null;
}

/** A store of the ci profile (kedron, paddington), signed in as its owner. */
export async function sellerSession(key) {
  const seller = SCENARIO.sellers.find((entry) => entry.key === key);
  if (!seller) throw new Error(`No seller ${key} in the scenario`);
  const signedIn = await sellerSignIn(seller, OPS_PASSWORD, MARKET);
  if (!signedIn) throw new Error(`Seller ${key} could not sign in`);
  return signedIn.session;
}

/** The owner of a store of the ci profile, as the browser types it. */
export function sellerAccount(key) {
  const seller = SCENARIO.sellers.find((entry) => entry.key === key);
  if (!seller) throw new Error(`No seller ${key} in the scenario`);
  return { email: seller.email };
}

/** One product's Offer at a store: the seller's session, the Offer and its first variant. */
async function offerOf(sellerKey, productName) {
  const seller = await sellerSession(sellerKey);
  const listed = await seller.ok('GET', '/catalog/seller/offers?limit=50');
  const offer = listed.items.find((item) => item.product?.name === productName);
  if (!offer) throw new Error(`${sellerKey} has no offer of ${productName}`);
  const product = Object.values(readState(MARKET)?.products ?? {}).find(
    (entry) => entry.productId === offer.productId,
  );
  const variantId = product?.variantIds?.[0];
  if (!variantId) throw new Error(`No variant of ${productName} in the loader state`);
  return { seller, offerId: offer.offerId, productId: offer.productId, variantId };
}

/** The cart line of one product of a store: its offer and first variant (loader state). */
export async function offerLine(sellerKey, productName, quantity = 1) {
  const { offerId, variantId } = await offerOf(sellerKey, productName);
  return { offerId, variantId, quantity };
}

/**
 * Sets the regular price of a product's first variant, as the seller does in the panel
 * (`PUT pricing/seller/.../regular-price`); a change under the Market's jump threshold (AU: half
 * the price, either way, within 7 days) takes effect at once, a larger one is held for the admin. Answers the price in force before, in minor units.
 */
export async function setRegularPrice(sellerKey, productName, amount) {
  const { seller, offerId, variantId } = await offerOf(sellerKey, productName);
  const prices = await seller.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
  const price = prices.variants.find((variant) => variant.variantId === variantId);
  if (!price?.inForce) throw new Error(`${productName} has no price in force`);
  await seller.ok('PUT', `/pricing/seller/offers/${offerId}/variants/${variantId}/regular-price`, {
    amount: String(amount),
    currency: SCENARIO.currency,
    expectedVersion: price.seriesVersion,
  });
  const after = await seller.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
  const now = after.variants.find((variant) => variant.variantId === variantId);
  if (now?.inForce?.amount !== String(amount)) {
    throw new Error(
      `${productName}: the price ${amount} is not in force (held: ${now?.held !== null})`,
    );
  }
  return Number(price.inForce.amount);
}

/**
 * A seller's sale (SELLER_SALE, seller-funded, a percentage off one product) running from now, as
 * the seller makes it in the panel. A new seller's sale waits for an admin: the platform admin
 * approves it from the review queue, as in the admin panel. Answers a function that pauses it.
 */
export async function sellerSale(sellerKey, productName, bps) {
  const { seller, productId } = await offerOf(sellerKey, productName);
  // A sale another run left on the product would change the totals the test expects.
  const before = await seller.ok('GET', '/promotions/seller/promotions');
  const other = (before.items ?? []).find(
    (entry) => entry.status === 'ACTIVE' && (entry.productIds ?? []).includes(productId),
  );
  if (other) throw new Error(`${productName} already has an active sale (${other.id})`);
  return runningPromotion(seller, {
    type: 'SELLER_SALE',
    name: `E2E sale ${Date.now().toString(36)}`,
    reward: { kind: 'PERCENT', bps },
    productIds: [productId],
  });
}

/** A discount code of a seller (CART_CODE), a percentage off their part of the cart, running now. */
export async function sellerCode(sellerKey, code, bps) {
  return runningPromotion(await sellerSession(sellerKey), {
    type: 'CART_CODE',
    name: `E2E code ${code}`,
    code,
    reward: { kind: 'PERCENT', bps },
  });
}

/** Makes a seller-funded promotion that runs from now, approved by the admin where it must be. */
async function runningPromotion(seller, fields) {
  const created = await seller.ok('POST', '/promotions/seller/promotions', {
    funding: 'SELLER',
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    ...fields,
  });
  const end = async () => {
    await seller.request('POST', `/promotions/seller/promotions/${created.id}/pause`, {});
  };
  try {
    if (created.status === 'PENDING_APPROVAL') {
      const queue = await (await admin()).ok('GET', '/promotions/admin/reviews');
      const item = queue.items.find((entry) => entry.promotion.id === created.id);
      if (!item) throw new Error(`The promotion ${created.id} is not in the admin review queue`);
      await (
        await admin()
      ).ok('PUT', `/promotions/admin/reviews/${item.review.id}`, {
        decision: 'APPROVE',
        promotionVersion: item.promotion.updatedAt,
      });
    }
    const own = await seller.ok('GET', '/promotions/seller/promotions');
    const made = (own.items ?? []).find((entry) => entry.id === created.id);
    if (made?.status !== 'ACTIVE') throw new Error(`${fields.name} is ${made?.status}, not ACTIVE`);
  } catch (error) {
    await end().catch(() => undefined);
    throw error;
  }
  return end;
}

/**
 * An order placed and paid through the API alone (no browser): the cart holds `lines`, Pickup for
 * every store, a Stripe test payment method (pm_card_*) made into a ConfirmationToken, and
 * Stripe's events replayed. For tests whose subject is what comes after the payment.
 */
export async function paidOrderByApi(buyer, lines, paymentMethod = 'pm_card_visa') {
  return paidOrder(buyer, lines, paymentMethod, () => ({ method: 'pickup' }));
}

/**
 * The same with a courier for every store: a Scheduled delivery in the first whole hour the
 * checkout offers (its window as long as the store's), at the price quoted for it. Scheduled, so
 * the test does not depend on the time of day (Instant and Same day follow the store's hours and
 * cut-off), and booked when the seller accepts. The Market's only fleet is the test fleet
 * (scripts/e2e/start-stack.sh), so the test fleet carries it.
 */
export async function courierOrderByApi(buyer, lines, paymentMethod = 'pm_card_visa') {
  return paidOrder(buyer, lines, paymentMethod, (seller) => {
    const scheduled = (seller.methods ?? []).find((entry) => entry.method === 'scheduled');
    if (scheduled?.available !== true || scheduled.price?.state !== 'quoted') {
      throw new Error(
        `No quoted Scheduled delivery for ${seller.sellerId}: ${JSON.stringify(scheduled)}`,
      );
    }
    const hour = 3_600_000;
    const earliest = Date.parse(seller.earliestWindowStart ?? new Date().toISOString());
    const start = Math.ceil(earliest / hour) * hour;
    return {
      method: 'scheduled',
      windowStart: new Date(start).toISOString(),
      windowEnd: new Date(start + seller.scheduledWindowMinutes * 60_000).toISOString(),
      quoteId: scheduled.price.quoteId,
    };
  });
}

/**
 * Waits (at most 15 s) until the buyer's cart stops changing under the test: the API clears the
 * lines a paid order bought just after the order is confirmed, so right after a payment the cart
 * can still show them. Returns when the cart held the same lines on two reads a moment apart.
 */
async function cartIsEmptyOfPaidLines(session) {
  let previous = null;
  for (let waited = 0; waited < 30; waited += 1) {
    const ids = (await cartLines(session))
      .map((line) => line.lineId)
      .sort()
      .join(',');
    if (ids === '' || ids === previous) return;
    previous = ids;
    await sleep(500);
  }
}

async function paidOrder(buyer, lines, paymentMethod, choose) {
  // A previous paid order of this buyer clears its lines from the cart a moment after the order
  // leaves pending-payment (the API clears them after the confirming commit), so wait for that
  // first: a late clear would otherwise delete the lines added below (the same offer again) or
  // make a DELETE here answer cart.line-not-found.
  await cartIsEmptyOfPaidLines(buyer.session);
  for (const line of await cartLines(buyer.session)) {
    const gone = await buyer.session.request('DELETE', `/cart/items/${line.lineId}`);
    // Already gone is what this loop wants; anything else is a real failure.
    const already = gone.status === 404 && gone.body?.code === 'cart.line-not-found';
    if (!already && (gone.status < 200 || gone.status > 299)) {
      throw new Error(`DELETE /cart/items -> ${gone.status} ${gone.body?.code ?? ''}`);
    }
  }
  for (const line of lines) await buyer.session.ok('POST', '/cart/items', line);
  const quotes = await buyer.session.ok('POST', '/orders/delivery-quotes', {
    addressId: buyer.addressId,
  });
  const deliveryMethods = Object.fromEntries(
    (quotes.sellers ?? []).map((seller) => [seller.sellerId, choose(seller)]),
  );
  const confirmationToken = await stripe().confirmationToken(paymentMethod);
  const paid = await buyer.session.request('POST', '/orders/pay', {
    addressId: buyer.addressId,
    deliveryMethods,
    confirmationToken,
  });
  if (paid.status !== 200 || paid.body?.status !== 'authorised') {
    throw new Error(`POST /orders/pay -> ${paid.status} ${paid.body?.code ?? paid.body?.status}`);
  }
  return replayPayment(buyer.session, paid.body.orderId);
}

/**
 * A store's part of an order, accepted and marked ready by the seller as in the panel; answers
 * its id. Accept is idempotent and answers the current state, so it also holds where the
 * Market's acceptance step is off (every paid order is accepted at payment).
 */
export async function markReady(sellerKey, orderId) {
  const seller = await sellerSession(sellerKey);
  const page = await seller.ok('GET', `/ordering/seller/orders?q=${orderId}`);
  const part = (page.sellerOrders ?? []).find((entry) => entry.orderId === orderId);
  if (!part) throw new Error(`${sellerKey} does not see order ${orderId}`);
  await seller.ok('POST', `/ordering/seller/orders/${part.sellerOrderId}/accept`, {});
  await seller.ok('POST', `/ordering/seller/orders/${part.sellerOrderId}/ready`, {});
  return part.sellerOrderId;
}

/** The seller types a pickup code at the handover; answers the API's status and code. */
export async function confirmPickup(sellerKey, sellerOrderId, code) {
  const seller = await sellerSession(sellerKey);
  const answer = await seller.request(
    'POST',
    `/ordering/seller/orders/${sellerOrderId}/confirm-pickup`,
    { code },
  );
  return { status: answer.status, code: answer.body?.code ?? null };
}

/** The buyer's pickup code of the order's one pickup part (GET orders/:id, own order only). */
export async function pickupCodeOf(buyerSession, orderId) {
  const order = await buyerSession.ok('GET', `/orders/${orderId}`);
  const [pickup] = order.pickupCodes ?? [];
  if (!pickup) throw new Error(`Order ${orderId} has no pickup code`);
  return { code: pickup.code, attemptsLeft: pickup.attemptsLeft, locked: pickup.locked };
}

/**
 * The token of the newest password reset mail to `email` sent after `since` (Mailpit), once the
 * API knows the link: the worker sends the mail before it stores the link's hash (identity design
 * 9), so the link is probed with a password the rules refuse. A known link answers
 * `password.rejected` and stays usable (the rules come before the link is used; nothing is
 * counted). A link not stored yet answers `link.rejected`, and each such try IS counted in the
 * client address's sign-in limit, so the probe tries at most 5 times, 1 s apart (Hassan, PR 1606
 * H-2). Any other answer throws with its status and code.
 */
export async function resetLinkToken(email, since) {
  const token = await mailLink(email, /reset-password#(\S+)/, { since });
  const client = new Session('customer', MARKET);
  for (let attempt = 1; ; attempt += 1) {
    const probe = await client.request('POST', '/identity/customer/reset-password', {
      token,
      password: 'x',
    });
    if (probe.status === 400 && probe.body?.code === 'password.rejected') return token;
    if (probe.body?.code !== 'link.rejected' || attempt >= 5) {
      throw new Error(`Reset link probe -> ${probe.status} ${probe.body?.code ?? ''}`);
    }
    await sleep(1000);
  }
}

/** The token of the newest confirmation mail to `email` sent after `since` (Mailpit). */
export function confirmLinkToken(email, since) {
  return mailLink(email, /confirm-email#(\S+)/, { since });
}

/** The six digits of the newest sign-in code mail to `email` sent after `since` (Mailpit). */
export function signInCode(email, since) {
  return mailLink(email, /(?<!\d)(\d{6})(?!\d)/, { since });
}

/** The status of a sign-in with this email and password, from a new client. */
export async function signInStatus(email, password) {
  const answer = await new Session('customer', MARKET).request(
    'POST',
    '/identity/customer/sign-in',
    { email, password },
  );
  return answer.status;
}

/**
 * The loader's admin as the browser signs in (email, password) and a two-step code it has not
 * sent yet: a code is accepted once, so this waits for the next 30 s step when this process
 * already sent the current one (the API session of `admin()` included).
 */
export function adminAccount() {
  const state = readState(MARKET);
  if (!state?.admin?.secret) throw new Error('No loader state: run the ci profile loader first');
  return { email: state.admin.email, password: OPS_PASSWORD };
}

export async function adminCode() {
  const state = readState(MARKET);
  if (!state?.admin?.secret) throw new Error('No loader state: run the ci profile loader first');
  await unusedStep();
  return freshCode(state.admin.secret);
}

/** A store accepts its part of an order, as in the panel; answers the part's id. */
export async function acceptPart(sellerKey, orderId) {
  const seller = await sellerSession(sellerKey);
  const page = await seller.ok('GET', `/ordering/seller/orders?q=${orderId}`);
  const part = (page.sellerOrders ?? []).find((entry) => entry.orderId === orderId);
  if (!part) throw new Error(`${sellerKey} does not see order ${orderId}`);
  await seller.ok('POST', `/ordering/seller/orders/${part.sellerOrderId}/accept`, {});
  return part.sellerOrderId;
}

/** The admin's view of the courier of each part of an order (`GET .../delivery`). */
export async function courierOf(orderId) {
  const answer = await (await admin()).ok('GET', `/ordering/admin/orders/${orderId}/delivery`);
  if (answer.available !== true) throw new Error(`The courier of ${orderId} is not available`);
  return answer.parts;
}

/**
 * Waits until the worker has given the part to a fleet (the booking follows the seller's accept
 * through the outbox), and answers that booking: fleet, carrier reference, progress.
 */
export async function bookedCourier(orderId, sellerOrderId) {
  for (let waited = 0; waited <= 60; waited += 1) {
    const part = (await courierOf(orderId)).find((entry) => entry.sellerOrderId === sellerOrderId);
    if (part !== undefined) return part;
    await sleep(1000);
  }
  throw new Error(`No courier booked for ${sellerOrderId} (is the worker running?)`);
}

/** The admin order view, polled until `check` holds for it (the worker applies events). */
export async function adminOrderWhen(orderId, check, what) {
  for (let waited = 0; waited <= 60; waited += 1) {
    const view = await adminOrder(orderId);
    if (check(view)) return view;
    await sleep(1000);
  }
  throw new Error(`Order ${orderId} never reached: ${what}`);
}

/**
 * The test fleet reports a status of one of its deliveries through its signed webhook, as a real
 * fleet would (QUEUED, ASSIGNED, ON_ROUTE, DONE, CANCELLED, LOST). The body is signed with the
 * run's FAKE_TEST_FLEET_WEBHOOK_SECRET (scripts/e2e/start-stack.sh). Answers the HTTP status.
 */
export async function fleetReports(carrierReference, status) {
  const body = JSON.stringify({ eventId: randomUUID(), carrierReference, status });
  const signature = createHmac('sha256', runValue('FAKE_TEST_FLEET_WEBHOOK_SECRET'))
    .update(body)
    .digest('hex');
  const response = await fetch(
    `${process.env.API_BASE_URL ?? 'http://localhost:3000'}/shipping/carriers/fake-test/webhook/${MARKET}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fake-test-signature': signature },
      body,
    },
  );
  if (response.status !== 200) {
    throw new Error(`The test fleet webhook answered ${response.status} to ${status}`);
  }
  return response.status;
}
