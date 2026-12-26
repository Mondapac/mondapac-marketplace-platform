import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// scripts/stripe-test/stand-in: the local stand-in for Stripe of scripts/pilot-stand-in.bat. Plain ES
// modules, so each check runs in a Node process of its own, on a free port. No other network.
const ROOT = resolve(__dirname, '../../..');

/** Runs `code` beside a stand-in on a free port; `call` is one call of the platform to "Stripe". */
function run(code: string): unknown {
  const script = `
    import { STAND_IN_SECRET_KEY } from './scripts/stripe-test/stand-in/names.mjs';
    import { standInServer } from './scripts/stripe-test/stand-in/server.mjs';
    import { emptyState } from './scripts/stripe-test/stand-in/state.mjs';
    const log = console.log;
    console.log = () => undefined;
    const state = emptyState();
    const server = standInServer(state).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    const base = 'http://127.0.0.1:' + server.address().port;
    const call = async (method, path, form = null, headers = {}) => {
      const answer = await fetch(base + path, {
        method,
        headers: { authorization: 'Bearer ' + STAND_IN_SECRET_KEY, ...headers },
        ...(form === null ? {} : { body: new URLSearchParams(form) }),
      });
      return { status: answer.status, body: await answer.json() };
    };
    const browser = (path, body, origin = 'http://storefront.localhost:3003') =>
      fetch(base + '/browser/' + path, { method: 'POST', headers: { origin }, body: JSON.stringify(body) });
    const pay = async (card, key = card) => {
      const { id } = await (await browser('token', { card })).json();
      return call('POST', '/v1/payment_intents',
        { amount: 980, currency: 'aud', capture_method: 'manual', confirmation_token: id, 'metadata[order_id]': 'o1' },
        { 'idempotency-key': key });
    };
    const say = (value) => log(JSON.stringify(value));
    ${code}
    server.close();
  `;
  const answer = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (answer.status !== 0) throw new Error(answer.stderr);
  return JSON.parse(answer.stdout.trim().split('\n').at(-1) ?? '');
}

describe('the local stand-in for Stripe', () => {
  it('holds, captures and refunds a paid card, never more than was paid', () => {
    const answers = run(`
      const paid = await pay('visa');
      const again = await pay('visa');
      const id = paid.body.id;
      const captured = await call('POST', '/v1/payment_intents/' + id + '/capture', {});
      const part = await call('POST', '/v1/refunds', { payment_intent: id, amount: 500 });
      const more = await call('POST', '/v1/refunds', { payment_intent: id, amount: 500 });
      const events = await call('GET', '/v1/events?limit=100&types[]=payment_intent.amount_capturable_updated');
      say([paid.body.status, again.body.id === id, captured.body.status, part.body.status, more.status,
        events.body.data.length, events.body.data[0].livemode]);
    `);
    expect(answers).toEqual(['requires_capture', true, 'succeeded', 'succeeded', 400, 1, false]);
  });

  it('declines a card and asks the bank check, which can pass or fail', () => {
    const answers = run(`
      const declined = await pay('declined');
      const first = await pay('bankCheck', 'k1');
      const second = await pay('bankCheck', 'k2');
      const passed = await browser('bank-check', { clientSecret: first.body.client_secret, passed: true });
      const failed = await browser('bank-check', { clientSecret: second.body.client_secret, passed: false });
      say([declined.status, declined.body.error.payment_intent.status, first.body.status,
        (await passed.json()).status, (await failed.json()).status]);
    `);
    expect(answers).toEqual([
      402,
      'requires_payment_method',
      'requires_action',
      'requires_capture',
      'requires_payment_method',
    ]);
  });

  it('makes a token from a test payment method, as the operational data loader pays', () => {
    const answers = run(`
      const token = (method) =>
        call('POST', '/v1/test_helpers/confirmation_tokens', { payment_method: method });
      const made = await token('pm_card_visa');
      const paid = await call('POST', '/v1/payment_intents',
        { amount: 980, currency: 'aud', capture_method: 'manual', confirmation_token: made.body.id });
      await pay('declined');
      const events = await call('GET', '/v1/events?type=payment_intent.amount_capturable_updated&limit=100');
      const unknown = await token('pm_card_unknown');
      say([made.body.object, made.body.livemode, paid.body.status, events.body.data.length, unknown.status]);
    `);
    expect(answers).toEqual(['confirmation_token', false, 'requires_capture', 1, 400]);
  });

  it('opens a payout account and reports it on the account it belongs to', () => {
    const answers = run(`
      const made = await fetch(base + '/v2/core/accounts', { method: 'POST',
        headers: { authorization: 'Bearer ' + STAND_IN_SECRET_KEY },
        body: JSON.stringify({ metadata: { market_id: 'AU' } }) }).then((r) => r.json());
      const link = await call('POST', '/v1/account_links',
        { account: made.id, return_url: 'http://seller.localhost:3001/back' });
      const page = link.body.url.replace('https://connect.stripe.com/stand-in/', base + '/connect/');
      const back = await fetch(page, { method: 'POST', redirect: 'manual' });
      const used = await fetch(page, { method: 'POST' });
      const account = await call('GET', '/v1/accounts/' + made.id);
      const elsewhere = await call('GET', '/v1/events?types[]=account.updated');
      const own = await call('GET', '/v1/events?types[]=account.external_account.created', null,
        { 'stripe-account': made.id });
      say([back.headers.get('location'), used.status, account.body.payouts_enabled, elsewhere.body.data.length,
        own.body.data[0].account === made.id && own.body.data[0].data.object.account === made.id]);
    `);
    expect(answers).toEqual(['http://seller.localhost:3001/back', 404, true, 0, true]);
  });

  it('takes no other key, no page of another site and no other host name, and no card number', () => {
    const answers = run(`
      const { request } = await import('node:http');
      const otherHost = await new Promise((done) => request(base + '/',
        { headers: { host: 'evil.example' } }, (answer) => { answer.resume(); done(answer.statusCode); }).end());
      const otherKey = await call('GET', '/v1/balance', null, { authorization: 'Bearer sk_test_51another00' });
      const otherSite = await browser('token', { card: 'visa' }, 'https://evil.example');
      const number = await browser('token', { card: '4242424242424242' });
      state.links['0'.repeat(32)] = { account: 'acct_x', returnUrl: 'https://evil.example/' };
      state.accounts.acct_x = { id: 'acct_x', external_accounts: { data: [] }, capabilities: {}, requirements: {} };
      const away = await fetch(base + '/connect/' + '0'.repeat(32), { method: 'POST', redirect: 'manual' });
      say([otherHost, otherKey.status, otherSite.status, number.status, away.headers.get('location')]);
    `);
    expect(answers).toEqual([421, 401, 403, 400, null]);
  });

  it('gets every Stripe call of a process it is loaded into, and never one with a real key', () => {
    const answers = run(`
      const asked = [];
      globalThis.fetch = async (input) => { asked.push(input.url ?? String(input)); return new Response('{}'); };
      await import('./scripts/stripe-test/stand-in/redirect.mjs');
      const ask = (key) => fetch('https://api.stripe.com/v1/balance?a=b', { headers: { authorization: 'Bearer ' + key } });
      await ask(STAND_IN_SECRET_KEY);
      const real = await ask('sk_test_51another00').catch((error) => error.message);
      await fetch('http://localhost:3000/health');
      const files = await fetch('https://files.stripe.com/v1/files').catch((error) => error.message);
      say([asked, real.includes('another00'), /another key/.test(real), files]);
    `);
    expect(answers).toEqual([
      ['http://127.0.0.1:4010/v1/balance?a=b', 'http://localhost:3000/health'],
      false,
      true,
      'The Stripe stand-in is on and does not know files.stripe.com',
    ]);
  });

  it('is named the same way by the buyer site and the seller panel', () => {
    const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
    const names = read('scripts/stripe-test/stand-in/names.mjs');
    const key = /'(pk_test_\w+)'/.exec(names)?.[1];
    const port = /STAND_IN_PORT = (\d+)/.exec(names)?.[1];
    const secret = /'(sk_test_\w+)'/.exec(names)?.[1];
    // Without it the Market file refuses refunds and the pilot does not start when .env has no key.
    expect(read('scripts/dev-local.bat')).toContain(`set "STRIPE_SECRET_KEY=${secret}"`);
    const site = read('apps/web/src/checkout/stripe-stand-in.ts');
    expect(site).toContain(`'${key}'`);
    expect(site).toContain(`'http://127.0.0.1:${port}'`);
    expect(read('apps/seller/src/payout/stand-in-link.ts')).toContain(
      `http://127.0.0.1:${port}/connect/`,
    );
  });
});
