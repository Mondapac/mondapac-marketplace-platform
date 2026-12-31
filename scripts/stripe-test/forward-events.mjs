// Brings Stripe's test-mode events to a stack on a machine Stripe cannot reach: the pilot on a
// computer (scripts/pilot-local.bat), the operational test environment (scripts/ops-local.bat) and a
// codespace (.devcontainer/start.sh). A person pays in the browser, Stripe records the event, and
// without a public address the order would wait for ever; this reads the events from Stripe
// (GET /v1/events) and posts each one, unchanged, to the local webhook route, signed as Stripe signs
// it. It is `stripe listen` without the Stripe CLI, and it sends only what belongs to this database.
//
//   node scripts/stripe-test/forward-events.mjs          until it is stopped
//   node scripts/stripe-test/forward-events.mjs --once   one round, then exit
//
// The API trusts nothing of an event: it reads the payment again from Stripe before it acts, and an
// event sent twice is stored once. So a restart may send the last day again without harm.
//
// Guards: a test-mode key only, every event must say livemode false, the API and the database must be
// on this machine (scripts/ops-data/guard.mjs). The test account is shared with CI and other
// environments, so an event is sent only when this database holds its order, transfer or payout account.
// Never prints a key, a secret or anything of an event but its type and id.
import { fileURLToPath } from 'node:url';
import { connect } from '../ops-data/db.mjs';
import { assertLocalDevelopment, loadDotEnv } from '../ops-data/guard.mjs';
import { API } from '../ops-data/lib.mjs';
import { deliverEvent, webhookSecretOf } from '../ops-data/stripe.mjs';
import { keyOf, loadStripeEnv } from './local-setup.mjs';
import { stripe, stripeError, testKey } from './stripe-test-kit.mjs';

/** The platform events the API keeps (payments' PLATFORM_EVENT_TYPES; a test compares them). */
export const PLATFORM_TYPES = [
  'payment_intent.amount_capturable_updated',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
  'charge.dispute.closed',
  'transfer.created',
  'transfer.reversed',
];
/** The events of a seller's payout account the API keeps (payments' ACCOUNT_EVENT_TYPES). */
export const ACCOUNT_TYPES = [
  'account.updated',
  'capability.updated',
  'balance_settings.updated',
  'account.application.deauthorized',
  'account.external_account.created',
  'account.external_account.updated',
  'account.external_account.deleted',
];

const EVERY_MS = 3000;
/** Payout accounts change rarely, and each one is a call of its own. */
const ACCOUNTS_EVERY_ROUNDS = 5;
/** A start looks this far back, for what was paid while this was not running. */
const LOOK_BACK_SECONDS = 24 * 3600;
/** Every later round reads again this far back: Stripe can list an event a little late. */
const OVERLAP_SECONDS = 300;
/** The wait after the API refused an event: each refused signature is a security event of its own. */
const AFTER_REFUSAL_MS = 60_000;

/** The events of `types` since a time, oldest first; of one connected account when it is given. */
export async function listEvents(call, types, since, account = null) {
  const found = [];
  let after = '';
  for (;;) {
    const query = new URLSearchParams({ limit: '100', 'created[gte]': String(since) });
    for (const type of types) query.append('types[]', type);
    if (after !== '') query.set('starting_after', after);
    const answer = await call(`/v1/events?${query}`, account);
    if (answer.status !== 200)
      throw new Error(`Stripe did not list its events: ${stripeError(answer)}`);
    const events = answer.body.data ?? [];
    for (const event of events) {
      if (event.livemode !== false) throw new Error('Stripe listed a live-mode event');
      if (types.includes(event.type)) found.push(event);
    }
    after = events.at(-1)?.id ?? '';
    if (!answer.body.has_more || after === '') break;
  }
  return found.reverse();
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Whether a platform event is about something this database holds. */
export async function isOurs(db, event, market) {
  const object = event.data?.object ?? {};
  const has = async (sql, values) => (await db.query(sql, values)).rowCount > 0;
  if (event.type.startsWith('payment_intent.')) {
    const { order_id: order, market_id: of } = object.metadata ?? {};
    if (of !== market || !UUID.test(order ?? '')) return false;
    return has('SELECT 1 FROM ordering.orders WHERE market_id = $1 AND id = $2', [market, order]);
  }
  if (event.type.startsWith('charge.dispute.')) {
    if (typeof object.payment_intent !== 'string') return false;
    return has(
      'SELECT 1 FROM ordering.orders WHERE market_id = $1 AND stripe_payment_intent_id = $2',
      [market, object.payment_intent],
    );
  }
  if (event.type.startsWith('transfer.')) {
    const { payout_id: payout, market_id: of } = object.metadata ?? {};
    if (of !== market || !UUID.test(payout ?? '')) return false;
    return has(
      'SELECT 1 FROM payments.transfer_executions WHERE market_id = $1 AND reference = $2',
      [market, payout],
    );
  }
  return false;
}

/**
 * One round: every new event of this database, each posted once. `seen` holds the events the API
 * took; one it refused is tried again in the next round, and the rest still go.
 */
export async function forwardRound({ list, ours, deliver, seen, log = console.log }) {
  let sent = 0;
  let refused = 0;
  for (const event of await list()) {
    if (seen.has(event.id)) continue;
    if (!(await ours(event))) continue;
    const status = await deliver(event).catch(() => 0);
    if (status >= 200 && status < 300) {
      seen.add(event.id);
      sent += 1;
      log(`${new Date().toISOString()} sent ${event.type} ${event.id}`);
    } else {
      refused += 1;
      log(
        `${new Date().toISOString()} the API answered ${status || 'nothing'} to ${event.type} ` +
          `${event.id}; it is sent again` +
          (status === 400
            ? '. The API has another webhook secret: start it again, or remove the Stripe webhooks keys on the Connections page'
            : ''),
      );
    }
  }
  return { sent, refused };
}

/** Waits for the API: it builds first, and an event sent before that would only be refused. */
async function apiAnswers() {
  for (let tries = 0; ; tries += 1) {
    const up = await fetch(`${API}/health`).then(
      (answer) => answer.ok,
      () => false,
    );
    if (up) return;
    if (tries === 0) console.log(`Waiting for the API on ${API} ...`);
    await new Promise((done) => setTimeout(done, EVERY_MS));
  }
}

async function main() {
  loadDotEnv();
  loadStripeEnv();
  assertLocalDevelopment({
    urls: { API_URL: API, MIGRATION_DATABASE_URL: process.env.MIGRATION_DATABASE_URL ?? '' },
  });
  process.env.STRIPE_SECRET_KEY = keyOf(process.env.STRIPE_SECRET_KEY);
  const key = testKey();
  const market = process.env.MARKET ?? 'AU';
  const secret = webhookSecretOf(process.env.STRIPE_WEBHOOK_SECRET, market);
  // Optional: without it the events of payout accounts are left out, as the API would refuse them.
  const connectSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET
    ? webhookSecretOf(process.env.STRIPE_CONNECT_WEBHOOK_SECRET, market)
    : null;
  const once = process.argv.includes('--once');
  const call = (path, account) =>
    stripe(key, 'GET', path, null, account === null ? {} : { 'Stripe-Account': account });
  await apiAnswers();
  const seen = new Set();
  let since = Math.floor(Date.now() / 1000) - LOOK_BACK_SECONDS;
  let accountsSince = since;
  console.log(
    'Forwarding Stripe test events to the local API. Leave this open while you test payments.',
  );
  if (connectSecret === null)
    console.log('STRIPE_CONNECT_WEBHOOK_SECRET is not set: payout account events are left out.');

  for (let round = 0; ; round += 1) {
    const started = Math.floor(Date.now() / 1000);
    let db;
    let clean = false;
    let refused = 0;
    try {
      db = await connect(process.env.MIGRATION_DATABASE_URL);
      const platform = await forwardRound({
        list: () => listEvents(call, PLATFORM_TYPES, since),
        ours: (event) => isOurs(db, event, market),
        deliver: (event) => deliverEvent(event, secret, market),
        seen,
      });
      refused = platform.refused;
      if (refused === 0) since = started - OVERLAP_SECONDS;
      if (connectSecret !== null && round % ACCOUNTS_EVERY_ROUNDS === 0) {
        const accounts = await db.query(
          `SELECT account_ref FROM payments.connected_accounts
            WHERE market_id = $1 AND account_ref IS NOT NULL`,
          [market],
        );
        let accountsRefused = 0;
        for (const { account_ref: account } of accounts.rows) {
          // One account Stripe does not show (closed, or of another Stripe account) stops no other.
          try {
            const answer = await forwardRound({
              list: () => listEvents(call, ACCOUNT_TYPES, accountsSince, account),
              ours: async (event) => event.account === account,
              deliver: (event) => deliverEvent(event, connectSecret, market),
              seen,
            });
            accountsRefused += answer.refused;
          } catch (error) {
            console.error(
              `${new Date().toISOString()} payout account ${account}: ${error.message}`,
            );
          }
        }
        if (accountsRefused === 0) accountsSince = started - OVERLAP_SECONDS;
        refused += accountsRefused;
      }
      clean = refused === 0;
    } catch (error) {
      console.error(`${new Date().toISOString()} ${error.message}; trying again`);
    } finally {
      await db?.end().catch(() => undefined);
    }
    if (once) {
      process.exitCode = clean ? 0 : 1;
      return;
    }
    await new Promise((done) => setTimeout(done, refused > 0 ? AFTER_REFUSAL_MS : EVERY_MS));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
