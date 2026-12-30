// What the local Stripe stand-in remembers, and how each Stripe object changes. Only what the platform
// reads is here. Never a card number: the browser sends which test card was typed, not its digits.
import { randomBytes } from 'node:crypto';

/** Stripe's published test cards the stand-in knows, by the name the browser sends. */
export const CARDS = {
  visa: { brand: 'visa', last4: '4242', does: 'paid' },
  mastercard: { brand: 'mastercard', last4: '4444', does: 'paid' },
  amex: { brand: 'amex', last4: '0005', does: 'paid' },
  bankCheck: { brand: 'visa', last4: '3155', does: 'bank-check' },
  declined: { brand: 'visa', last4: '0002', does: 'declined' },
};
/** The payment methods Stripe has for tests without a browser (scripts/ops-data pays with them). */
const TEST_METHODS = {
  pm_card_visa: 'visa',
  pm_card_mastercard: 'mastercard',
  pm_card_amex: 'amex',
  pm_card_authenticationRequired: 'bankCheck',
  pm_card_chargeDeclined: 'declined',
};
/** Events kept for the forwarder, which reads the last day. */
const EVENTS_KEPT = 5000;

export const emptyState = () => ({
  tokens: {},
  intents: {},
  refunds: {},
  accounts: {},
  links: {},
  transfers: {},
  events: [],
  answers: {},
});

const now = () => Math.floor(Date.now() / 1000);
export const newId = (prefix) => `${prefix}standin${randomBytes(12).toString('hex')}`;
const invalid = (message, code) => ({
  status: 400,
  body: { error: { type: 'invalid_request_error', message, ...(code ? { code } : {}) } },
});
const missing = { status: 404, body: { error: { type: 'invalid_request_error' } } };
const fine = (body) => ({ status: 200, body });
const metadataOf = (form) =>
  Object.fromEntries(
    [...form].flatMap(([name, value]) => {
      const found = /^metadata\[(\w+)\]$/.exec(name);
      return found ? [[found[1], value]] : [];
    }),
  );

export function record(state, type, object, account = null) {
  state.events.push({
    id: newId('evt_'),
    object: 'event',
    type,
    created: now(),
    livemode: false,
    ...(account === null ? {} : { account }),
    data: { object: structuredClone(object) },
  });
  if (state.events.length > EVENTS_KEPT) state.events.splice(0, state.events.length - EVENTS_KEPT);
}

export function makeToken(state, card) {
  if (!Object.hasOwn(CARDS, card)) return invalid('Only test cards work here');
  const id = newId('ctoken_');
  state.tokens[id] = card;
  return fine({ id });
}

/** The token Stripe's test helper makes for a `pm_card_*` payment method, without a browser. */
function makeTestToken(state, form) {
  const given = form.get('payment_method');
  if (given === null || !Object.hasOwn(TEST_METHODS, given))
    return invalid('Unknown test payment method');
  const { body } = makeToken(state, TEST_METHODS[given]);
  return fine({ id: body.id, object: 'confirmation_token', livemode: false });
}

function authorise(state, intent) {
  intent.status = 'requires_capture';
  intent.amount_capturable = intent.amount;
  record(state, 'payment_intent.amount_capturable_updated', intent);
}

function decline(state, intent, code) {
  intent.status = 'requires_payment_method';
  intent.payment_method = null;
  intent.last_payment_error = { type: 'card_error', code };
  record(state, 'payment_intent.payment_failed', intent);
}

function createIntent(state, form) {
  const token = form.get('confirmation_token') ?? '';
  const card = CARDS[state.tokens[token]];
  const amount = Number(form.get('amount'));
  if (card === undefined) return invalid('No such confirmation token');
  if (!Number.isSafeInteger(amount) || amount <= 0) return invalid('Invalid amount');
  if (form.get('capture_method') !== 'manual') return invalid('Only manual capture is known here');
  // A token pays once, as at Stripe.
  delete state.tokens[token];
  const id = newId('pi_');
  const intent = {
    id,
    object: 'payment_intent',
    livemode: false,
    amount,
    amount_capturable: 0,
    amount_received: 0,
    currency: form.get('currency'),
    created: now(),
    status: 'requires_action',
    client_secret: `${id}_secret_${randomBytes(12).toString('hex')}`,
    metadata: metadataOf(form),
    payment_method: {
      id: newId('pm_'),
      object: 'payment_method',
      type: 'card',
      card: { brand: card.brand, last4: card.last4, fingerprint: `standin${card.last4}` },
    },
    latest_charge: null,
  };
  state.intents[id] = intent;
  if (card.does === 'declined') {
    decline(state, intent, 'card_declined');
    return {
      status: 402,
      body: { error: { type: 'card_error', code: 'card_declined', payment_intent: intent } },
    };
  }
  if (card.does === 'paid') authorise(state, intent);
  return fine(intent);
}

/** The buyer's answer on the page that stands for their bank (3-D Secure). */
export function answerBankCheck(state, clientSecret, passed) {
  const intent = Object.values(state.intents).find((one) => one.client_secret === clientSecret);
  if (intent === undefined) return missing;
  if (intent.status !== 'requires_action') return invalid('This payment is not waiting');
  if (passed) authorise(state, intent);
  else decline(state, intent, 'payment_intent_authentication_failure');
  return fine({ status: intent.status });
}

function capture(state, intent) {
  if (intent.status !== 'requires_capture') return invalid('Nothing to capture');
  intent.status = 'succeeded';
  intent.amount_received = intent.amount;
  intent.amount_capturable = 0;
  // Made up but complete: 1.7% + 30, and a tax line of a tenth, so that fee reports have something.
  const fee = Math.min(Math.round(intent.amount * 0.017) + 30, intent.amount);
  const tax = Math.round(fee / 10);
  const { currency } = intent;
  intent.latest_charge = {
    id: newId('ch_'),
    object: 'charge',
    captured: true,
    disputed: false,
    amount_refunded: 0,
    balance_transaction: {
      id: newId('txn_'),
      object: 'balance_transaction',
      currency,
      created: now(),
      fee: fee + tax,
      fee_details: [
        { type: 'stripe_fee', amount: fee, currency },
        { type: 'tax', amount: tax, currency },
      ],
    },
  };
  record(state, 'payment_intent.succeeded', intent);
  return fine(intent);
}

function cancel(state, intent) {
  if (intent.status === 'succeeded' || intent.status === 'canceled')
    return invalid('This payment cannot be cancelled');
  intent.status = 'canceled';
  intent.amount_capturable = 0;
  record(state, 'payment_intent.canceled', intent);
  return fine(intent);
}

export const refundedOf = (state, intentId) =>
  Object.values(state.refunds)
    .filter((refund) => refund.payment_intent === intentId)
    .reduce((sum, refund) => sum + refund.amount, 0);

function refund(state, form) {
  const intent = state.intents[form.get('payment_intent')];
  const amount = Number(form.get('amount'));
  if (intent === undefined) return missing;
  if (intent.status !== 'succeeded' || !Number.isSafeInteger(amount) || amount <= 0)
    return invalid('Nothing to refund');
  if (refundedOf(state, intent.id) + amount > intent.amount_received)
    return invalid('More than what is left of the payment');
  const made = {
    id: newId('re_'),
    object: 'refund',
    status: 'succeeded',
    amount,
    currency: intent.currency,
    created: now(),
    payment_intent: intent.id,
    metadata: metadataOf(form),
  };
  state.refunds[made.id] = made;
  if (intent.latest_charge) intent.latest_charge.amount_refunded = refundedOf(state, intent.id);
  return fine(made);
}

function createAccount(state, body) {
  const id = newId('acct_');
  const account = {
    id,
    object: 'account',
    metadata: body.metadata ?? {},
    details_submitted: false,
    payouts_enabled: false,
    capabilities: { transfers: 'inactive' },
    requirements: { currently_due: ['external_account'], past_due: [], disabled_reason: null },
    settings: { payouts: { schedule: { interval: 'daily' } } },
    external_accounts: { object: 'list', data: [], has_more: false },
  };
  // No event yet: they reach the API together later, and the first bank account must arrive first, as in
  // Stripe's own form, or the platform takes it for a changed one and holds the payouts.
  state.accounts[id] = account;
  return fine({ id, object: 'v2.core.account' });
}

function createLink(state, form) {
  const account = form.get('account');
  if (!Object.hasOwn(state.accounts, account)) return missing;
  const id = randomBytes(16).toString('hex');
  state.links[id] = { account, returnUrl: form.get('return_url') };
  // The API takes a link of connect.stripe.com only; the seller panel, in development, opens an address
  // under /stand-in/ on this machine (apps/seller/src/payout/stand-in-link.ts).
  return fine({ object: 'account_link', url: `https://connect.stripe.com/stand-in/${id}` });
}

/** The seller sent the form that stands for Stripe's: the account is complete with a test bank account. */
export function completeAccount(state, linkId) {
  const link = Object.hasOwn(state.links, linkId) ? state.links[linkId] : undefined;
  if (link === undefined) return null;
  delete state.links[linkId];
  const account = state.accounts[link.account];
  const change = account.external_accounts.data.length > 0 ? 'updated' : 'created';
  const bank = {
    id: newId('ba_'),
    object: 'bank_account',
    account: account.id,
    fingerprint: randomBytes(8).toString('hex'),
    default_for_currency: true,
  };
  account.external_accounts.data = [bank];
  account.details_submitted = true;
  account.payouts_enabled = true;
  account.capabilities.transfers = 'active';
  account.requirements.currently_due = [];
  record(state, `account.external_account.${change}`, bank, account.id);
  record(state, 'account.updated', account, account.id);
  return link.returnUrl;
}

function setSchedule(state, form, accountId) {
  if (!Object.hasOwn(state.accounts, accountId ?? '')) return missing;
  const account = state.accounts[accountId];
  const interval = form.get('payments[payouts][schedule][interval]');
  account.settings.payouts.schedule.interval = interval;
  record(state, 'balance_settings.updated', { object: 'balance_settings' }, accountId);
  return fine({ object: 'balance_settings' });
}

function createTransfer(state, form) {
  const amount = Number(form.get('amount'));
  const destination = form.get('destination');
  if (!Object.hasOwn(state.accounts, destination)) return missing;
  if (!Number.isSafeInteger(amount) || amount <= 0) return invalid('Invalid amount');
  const transfer = {
    id: newId('tr_'),
    object: 'transfer',
    livemode: false,
    amount,
    amount_reversed: 0,
    currency: form.get('currency'),
    created: now(),
    destination,
    transfer_group: form.get('transfer_group'),
    metadata: metadataOf(form),
  };
  state.transfers[transfer.id] = transfer;
  record(state, 'transfer.created', transfer);
  return fine(transfer);
}

function listEvents(state, query, account) {
  const types = [...query.getAll('types[]'), ...query.getAll('type')];
  const since = Number(query.get('created[gte]') ?? 0);
  const limit = Number(query.get('limit') ?? 10);
  let found = state.events
    .filter((event) => (event.account ?? null) === account)
    .filter((event) => types.length === 0 || types.includes(event.type))
    .filter((event) => event.created >= since)
    .reverse();
  const after = query.get('starting_after');
  if (after !== null) found = found.slice(found.findIndex((event) => event.id === after) + 1);
  return fine({ object: 'list', data: found.slice(0, limit), has_more: found.length > limit });
}

function answer(state, method, path, query, body, account) {
  const form = new URLSearchParams(body);
  const route = `${method} ${path}`;
  if (route === 'GET /v1/balance') return fine({ object: 'balance', livemode: false });
  if (route === 'GET /v1/events') return listEvents(state, query, account);
  if (route === 'POST /v1/test_helpers/confirmation_tokens') return makeTestToken(state, form);
  if (route === 'POST /v1/payment_intents') return createIntent(state, form);
  if (route === 'POST /v1/refunds') return refund(state, form);
  if (route === 'POST /v2/core/accounts') return createAccount(state, JSON.parse(body));
  if (route === 'POST /v1/account_links') return createLink(state, form);
  if (route === 'POST /v1/balance_settings') return setSchedule(state, form, account);
  if (route === 'POST /v1/transfers') return createTransfer(state, form);
  if (route === 'GET /v1/transfers') {
    const group = query.get('transfer_group');
    const data = Object.values(state.transfers).filter((one) => one.transfer_group === group);
    return fine({ object: 'list', data, has_more: false });
  }
  const [, , kind, id, action] = path.split('/');
  const held = { payment_intents: 'intents', refunds: 'refunds', accounts: 'accounts' };
  if (kind === 'confirmation_tokens' && method === 'GET') {
    const card = CARDS[state.tokens[id]];
    if (card === undefined) return missing;
    return fine({
      id,
      object: 'confirmation_token',
      livemode: false,
      payment_method_preview: { type: 'card', card: { brand: card.brand } },
    });
  }
  const shelf = state[kind === 'transfers' ? 'transfers' : held[kind]];
  if (shelf === undefined || !Object.hasOwn(shelf, id)) return missing;
  if (method === 'GET' && action === undefined) return fine(shelf[id]);
  if (kind === 'payment_intents' && method === 'POST' && action === 'capture')
    return capture(state, shelf[id]);
  if (kind === 'payment_intents' && method === 'POST' && action === 'cancel')
    return cancel(state, shelf[id]);
  return missing;
}

/** One call of the platform to "Stripe". The same idempotency key gets the same answer again. */
export function stripeCall(state, { method, path, query, body, account = null, key = null }) {
  const again = key === null || method !== 'POST' ? null : `${path} ${key}`;
  if (again !== null && Object.hasOwn(state.answers, again)) return state.answers[again];
  const given = structuredClone(answer(state, method, path, query, body, account));
  if (again !== null) state.answers[again] = given;
  return given;
}
