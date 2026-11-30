// The Stripe webhook receiver (Phase 5 package 2) against a real Stripe test-mode event. No public
// URL is needed: the script creates a manual-capture PaymentIntent in test mode tagged as the card
// payment on the MondaPac page tags it (`payment_flow=card-intent`, the Market and an order id),
// cancels it through ordering's StripeCheckoutGateway (the void ordering really sends), fetches the
// payment_intent.canceled event Stripe wrote, signs it the way Stripe signs a delivery
// (HMAC-SHA256 over `<t>.<body>`) with the secret the running API was started with, and posts it
// to POST /payments/stripe/webhook/<MARKET>. It then checks that the event is stored once, that a
// second delivery changes nothing, and that a wrong signature is refused. (Stripe's hosted
// Checkout, whose checkout.session.expired event this used before, was removed in
// hold-without-card PR5.)
//
// Needs the API running (APP_ROLE=api) with STRIPE_WEBHOOK_SECRET set to WEBHOOK_SIGNING_SECRET,
// and DATABASE_URL for the read of payments.stripe_events. Prints ids and results only.
//
// Usage: STRIPE_SECRET_KEY=sk_test_... WEBHOOK_SIGNING_SECRET=whsec_... DATABASE_URL=... \
//   node scripts/stripe-test/webhook-round-trip.mjs [API base URL] [Market]
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Report, stripe, stripeError, testKey } from './stripe-test-kit.mjs';

const require = createRequire(path.resolve('apps/api/package.json'));
const { Client } = require('pg');
const {
  CARD_FLOW_TAG,
  StripeCheckoutGateway,
} = require('./dist/modules/ordering/infrastructure/stripe-checkout-gateway.js');

const base = process.argv[2] ?? 'http://localhost:3000';
const market = process.argv[3] ?? 'AU';
const key = testKey();
const secret = process.env.WEBHOOK_SIGNING_SECRET ?? '';
if (!/^whsec_[A-Za-z0-9+/=_]{8,200}$/.test(secret)) {
  console.error('WEBHOOK_SIGNING_SECRET must be a whsec_ value, the one the API was started with.');
  process.exit(1);
}

// The gateway's answers carry codes only; the last Stripe answer is kept to show Stripe's reason.
let lastAnswer = null;
const checkout = new StripeCheckoutGateway(
  key,
  process.env.STRIPE_PAYMENT_METHOD_CONFIGURATION || null,
  async (url, init) => {
    const response = await fetch(url, init);
    const body = await response.json();
    lastAnswer = { status: response.status, body };
    return { status: response.status, json: async () => body };
  },
);
const report = new Report(`Stripe webhook round trip (Market ${market}, Stripe test mode)`);
const database = new Client({ connectionString: process.env.DATABASE_URL });
await database.connect();

try {
  const event = await realCancelledEvent();
  if (event !== null) await deliver(event);
} finally {
  await database.end();
  report.finish();
}

/**
 * A PaymentIntent of this Market, tagged as the card payment ordering ships tags it, cancelled at
 * once through ordering's gateway: Stripe writes the event itself.
 */
async function realCancelledEvent() {
  const orderId = randomUUID();
  const pmc = process.env.STRIPE_PAYMENT_METHOD_CONFIGURATION || '';
  const created = await stripe(key, 'POST', '/v1/payment_intents', {
    amount: '1000',
    currency: 'aud',
    capture_method: 'manual',
    'automatic_payment_methods[enabled]': 'true',
    ...(pmc === '' ? {} : { payment_method_configuration: pmc }),
    'metadata[order_id]': orderId,
    'metadata[market_id]': market,
    'metadata[payment_flow]': CARD_FLOW_TAG,
  });
  if (
    !report.check(
      'a card-flow PaymentIntent is created',
      created.status === 200 && typeof created.body?.id === 'string',
      created.status === 200 ? created.body.id : stripeError(created),
    )
  ) {
    return null;
  }
  const intentId = created.body.id;
  const cancelled = await checkout.voidAuthorisation(intentId, `webhook-check-${orderId}`);
  if (
    !report.check(
      "ordering's gateway cancels it",
      cancelled.ok,
      cancelled.ok ? intentId : `${cancelled.error.code}; ${stripeError(lastAnswer)}`,
    )
  ) {
    return null;
  }
  // Stripe writes the event within seconds; the list is read until it shows up.
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const events = await stripe(key, 'GET', '/v1/events?type=payment_intent.canceled&limit=20');
    const found = events.body?.data?.find((item) => item.data?.object?.id === intentId);
    if (found) {
      report.pass('Stripe wrote payment_intent.canceled', found.id);
      return found;
    }
    await sleep(2000);
  }
  report.fail('Stripe wrote payment_intent.canceled', `none for ${intentId} after 60 s`);
  return null;
}

async function deliver(event) {
  const body = JSON.stringify(event);
  const first = await post(body, sign(body, secret));
  report.check(
    'first delivery answers 200',
    first.status === 200,
    `HTTP ${first.status} ${first.code}`,
  );
  const stored = await rows(event.id);
  report.check(
    'the event is stored once',
    stored.length === 1 &&
      stored[0].type === event.type &&
      stored[0].object_id === event.data.object.id,
    `${stored.length} row(s)`,
  );

  const again = await post(body, sign(body, secret));
  report.check(
    'a repeated delivery answers 200',
    again.status === 200,
    `HTTP ${again.status} ${again.code}`,
  );
  report.check('a repeated delivery adds no row', (await rows(event.id)).length === 1);

  const forged = await post(body, sign(body, `whsec_${randomBytes(24).toString('hex')}`));
  report.check(
    'a wrong signature is refused',
    forged.status === 400 && forged.code === 'payments.signature-invalid',
    `HTTP ${forged.status} ${forged.code}`,
  );
}

/** Stripe's scheme: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. */
function sign(body, signingSecret) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', signingSecret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

/** Posts the raw body; the answer's error code only, never anything else of it. */
async function post(body, signature) {
  const response = await fetch(`${base}/payments/stripe/webhook/${market}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const answer = await response.json().catch(() => ({}));
  return { status: response.status, code: answer.code ?? '' };
}

async function rows(eventId) {
  const result = await database.query(
    'SELECT type, object_id FROM payments.stripe_events WHERE market_id = $1 AND event_id = $2',
    [market, eventId],
  );
  return result.rows;
}
