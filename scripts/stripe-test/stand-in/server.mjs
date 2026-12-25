// A stand-in for Stripe on this machine, for a person whose network Stripe does not serve
// (scripts/pilot-stand-in.bat). It is NOT Stripe and says so on every page: no card is charged, no money
// moves, and passing here proves nothing about Stripe itself. It answers the few calls the platform
// makes (state.mjs), draws the card fields (card-fields.js) and the pages of the bank and of the payout
// account, and shows what it holds on http://127.0.0.1:4010/.
//
// It listens on this machine only, takes only the fixed stand-in key, and keeps its state in
// .local/stripe-stand-in/state.json. It never sees a card number.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, assertLocalDevelopment } from '../../ops-data/guard.mjs';
import { STAND_IN_ORIGIN, STAND_IN_PORT, STAND_IN_SECRET_KEY } from './names.mjs';
import {
  answerBankCheck,
  completeAccount,
  emptyState,
  makeToken,
  refundedOf,
  stripeCall,
} from './state.mjs';

const DIRECTORY = resolve(ROOT, '.local/stripe-stand-in');
const FILE = resolve(DIRECTORY, 'state.json');
const MAX_BODY = 100_000;
/** Only pages of this machine may use the browser's part, and only this address is answered. */
export const isLocalOrigin = (origin) =>
  /^http:\/\/(localhost|127\.0\.0\.1|[a-z0-9-]+\.localhost)(:\d{1,5})?$/.test(origin ?? '');

const escape = (value) =>
  String(value).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const money = (amount, currency) =>
  `${(amount / 100).toFixed(2)} ${String(currency).toUpperCase()}`;

function page(title, content) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escape(title)}</title><style>
body{font:16px/1.6 system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 16px;color:#1f2933;background:#fff}
.note{border:2px dashed #b45309;background:#fffbeb;color:#78350f;border-radius:10px;padding:12px 16px}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px;border-bottom:1px solid #d9e0e6}
.wide{overflow-x:auto}button{font:inherit;padding:10px 18px;border:0;border-radius:8px;background:#0f766e;color:#fff;cursor:pointer}
</style><p class="note"><b>Stand-in, not Stripe.</b> No card is charged and no money moves.<br>
<span dir="rtl" lang="fa">نمونه آزمایشی است، Stripe واقعی نیست. هیچ پولی جابه‌جا نمی‌شود.</span></p>
<h1>${escape(title)}</h1>${content}</html>`;
}

function dashboard(state) {
  const payments = Object.values(state.intents).reverse();
  const rows = payments.map((intent) => {
    const refunded = refundedOf(state, intent.id);
    const cells = [
      new Date(intent.created * 1000).toLocaleString('en-AU'),
      money(intent.amount, intent.currency),
      intent.status.replaceAll('_', ' '),
      refunded > 0 ? money(refunded, intent.currency) : '',
      intent.metadata.order_id ?? '',
    ];
    return `<tr>${cells.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`;
  });
  const accounts = Object.values(state.accounts).filter((one) => one.payouts_enabled).length;
  return page(
    'Payments',
    `<div class="wide"><table><tr><th>Time</th><th>Amount</th><th>State</th><th>Refunded</th><th>Order</th></tr>${rows.join('')}</table></div>
${rows.length === 0 ? '<p>No payment yet.</p>' : ''}<p>Complete payout accounts: ${accounts}</p>`,
  );
}

const payoutForm = () =>
  page(
    'Payout account',
    `<p>Stripe asks for the business and bank details here. The stand-in fills in test details.</p>
<form method="post"><button>Use a test bank account</button></form>`,
  );

async function bodyOf(request) {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (text.length > MAX_BODY) throw new Error('The body is too large');
  }
  return text;
}

/** The server, on a state the caller keeps; `save` runs after every change. */
export function standInServer(state, save = () => undefined) {
  return createServer((request, response) => {
    const send = (status, type, body, headers = {}) => {
      response.writeHead(status, {
        'content-type': `${type}; charset=utf-8`,
        'cache-control': 'no-store',
        ...headers,
      });
      response.end(body);
    };
    const json = (given, headers) =>
      send(given.status, 'application/json', JSON.stringify(given.body), headers);

    const handle = async () => {
      const url = new URL(request.url, STAND_IN_ORIGIN);
      const { method } = request;
      const path = url.pathname;
      // Another host name that leads here (DNS rebinding) gets nothing.
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? ''))
        return send(421, 'text/plain', 'Not here');

      if (path.startsWith('/v1/') || path.startsWith('/v2/')) {
        if (request.headers.authorization !== `Bearer ${STAND_IN_SECRET_KEY}`)
          return json({ status: 401, body: { error: { type: 'invalid_request_error' } } });
        const given = stripeCall(state, {
          method,
          path,
          query: url.searchParams,
          body: await bodyOf(request),
          account: request.headers['stripe-account'] ?? null,
          key: request.headers['idempotency-key'] ?? null,
        });
        if (method === 'POST') {
          save();
          console.log(
            `${new Date().toISOString()} ${method} ${path.split('/').slice(0, 4).join('/')} ${given.status}`,
          );
        }
        return json(given);
      }

      if (path.startsWith('/browser/')) {
        const { origin } = request.headers;
        if (!isLocalOrigin(origin)) return send(403, 'text/plain', 'Not from here');
        const cors = {
          'access-control-allow-origin': origin,
          'access-control-allow-headers': 'content-type',
          vary: 'origin',
        };
        if (method === 'OPTIONS') return send(204, 'text/plain', '', cors);
        if (method !== 'POST') return send(405, 'text/plain', '', cors);
        const body = JSON.parse(await bodyOf(request));
        const given =
          path === '/browser/token'
            ? makeToken(state, String(body.card))
            : answerBankCheck(state, String(body.clientSecret), body.passed === true);
        save();
        return json(given, cors);
      }

      const link = /^\/connect\/([0-9a-f]{32})$/.exec(path)?.[1];
      if (link !== undefined && Object.hasOwn(state.links, link)) {
        if (method !== 'POST') return send(200, 'text/html', payoutForm());
        const back = completeAccount(state, link);
        save();
        const target = URL.canParse(back) ? new URL(back) : null;
        if (target === null || !isLocalOrigin(target.origin))
          return send(200, 'text/html', page('Done', '<p>Go back to the seller panel.</p>'));
        return send(303, 'text/plain', '', { location: target.href });
      }
      if (method === 'GET' && path === '/card-fields.js')
        return send(
          200,
          'text/javascript',
          readFileSync(new URL('./card-fields.js', import.meta.url), 'utf8'),
        );
      if (method === 'GET' && path === '/') return send(200, 'text/html', dashboard(state));
      return send(
        404,
        'text/html',
        page('Nothing here', '<p>This link was used or is unknown.</p>'),
      );
    };
    handle().catch(() => {
      if (!response.headersSent) send(400, 'text/plain', 'Not understood');
    });
  });
}

function readState() {
  try {
    return { ...emptyState(), ...JSON.parse(readFileSync(FILE, 'utf8')) };
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw new Error(`${FILE} cannot be read; delete it to start with no payments`, {
      cause: error,
    });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assertLocalDevelopment({ urls: {} });
  mkdirSync(DIRECTORY, { recursive: true });
  const state = readState();
  const save = () => {
    // Renamed into place, so a stop in the middle never leaves half a file.
    writeFileSync(`${FILE}.new`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${FILE}.new`, FILE);
  };
  standInServer(state, save).listen(STAND_IN_PORT, '127.0.0.1', () => {
    console.log('Stripe STAND-IN, not Stripe: no card is charged and no money moves.');
    console.log(`Its payments: ${STAND_IN_ORIGIN}/  Leave this window open while you test.`);
  });
}
