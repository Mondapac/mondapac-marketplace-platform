#!/usr/bin/env node
// Local development only: writes a copy of a Market's configuration under .local/markets/ whose
// panel links and allowed origins point at the panels on `*.localhost`, so the mail links a
// developer opens in a browser reach `pnpm dev:seller`. The committed config stays untouched.
//
//   node scripts/dev-panels-market.mjs AU
//   MARKET_CONFIG_DIR=.local/markets pnpm dev
//
// It also writes .local/service-areas/<CODE>.json with the Market's service areas switched on
// for seller onboarding and delivery, so a local demo can onboard Brisbane sellers
// (SERVICE_AREA_CONFIG_DIR=.local/service-areas). The committed file stays untouched.
//
// It opens seller sign-up (identity.sellerSignUp.open): the committed AU file keeps it closed, and the
// pilot, the demo and operational data loaders and the end-to-end tests create their sellers through it.
//
// LOCAL_MAIL_ORIGIN_LIMIT (opt-in, 1 to 1000) raises the per-address limit of sign-up and
// verification mails (identity.mailThrottles.origin.limit), because every local client shares the
// address 127.0.0.1: the operational test data loader (scripts/ops-data) signs up a few dozen
// accounts in one run. The per-account limit stays as committed. Unset, nothing changes.
//
// LOCAL_SIGN_IN_ORIGIN_LIMIT (opt-in, 1 to 1000) raises, the same way and for the same reason, the
// per-address limit of sign-ins (identity.signInThrottles.origin.limit; confirming a buyer's email
// counts as a sign-in): the loader's orders pack signs in thirty buyers after the sellers. The
// per-account and per-account-and-address limits stay as committed. Unset, nothing changes.
//
// LOCAL_REQUEST_ORIGIN_LIMIT (opt-in, 1 to 100000) raises, the same way and for the same reason,
// the per-address limits of the generic rate limiter (requestLimits: every class, each to the
// given value or kept where the committed one is higher): the storefront end-to-end tests
// (scripts/e2e/start-stack.sh) drive a browser whose every server-side page read, sign-in and
// the tests' own API calls come from 127.0.0.1, so a fast runner passed 300 a minute (`default`,
// Pay answered 429) or 20 a minute (`anonymous-identity`, the log-in page said "Too many
// attempts"). The identity, ordering and inventory limits stay as committed. Unset, nothing
// changes.
//
// LOCAL_REFUND_CREDIT=1 (opt-in, owner decision of 22 Nov 2026) switches on tax.refundCredit.enabled
// in the local Market file only, so the loader's orders pack can cancel and refund test-mode
// orders and the refund screens can be tried. The committed AU file has it on since 30 Nov 2026
// (owner decision, Stripe test mode only), so there it changes nothing; it still serves a Market
// whose committed file is off. Only 1 is accepted; unset, nothing changes.
//
// LOCAL_FAKE_TEST_FLEET=1 (opt-in) lists the test fleet (`fake_test`, shipping) as the Market's only
// courier fleet, in Greater Brisbane, for every method and temperature, so courier orders book, fail
// and deliver without a real fleet: the storefront end-to-end tests (scripts/e2e/start-stack.sh) move
// its bookings through the test fleet's signed webhook. The API registers the test fleet only when
// NODE_ENV is not production. Its settings make it a fleet that cannot dedupe a booking, and make a
// booking to postcode 4006 (Fortitude Valley) fail as a fleet that went quiet, so a test can reach
// the "check with the fleet" flag. Only 1 is accepted; unset, nothing changes.
//
// The Market code is required: there is no default Market (ADR-0020 decision 3).
// DEV_MARKETS_OUT_DIR changes the output folder (a test writes to a temporary one).
//
// It also records the options it was run with in market-options/<CODE>.json beside the Market
// folder (.local/market-options by default), so scripts/refresh-local-market.mjs can write
// the same copy again when the committed file changes (a pulled config change, such as the buyer
// sign-in code, is otherwise missing locally until someone runs this script again).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertStripeTestKey, loadDotEnv } from './ops-data/guard.mjs';

const code = process.argv[2];
if (code === undefined || !/^[A-Z]{2}$/.test(code)) {
  console.error('usage: node scripts/dev-panels-market.mjs <MARKET>   (for example AU)');
  process.exit(1);
}
const sellerOrigin = process.env.SELLER_PANEL_ORIGIN ?? 'http://seller.localhost:3001';
const adminOrigin = process.env.ADMIN_PANEL_ORIGIN ?? 'http://admin.localhost:3002';
// The agent portal (ADR-0045 decision 7, `pnpm dev:agent`).
const agentOrigin = process.env.AGENT_PANEL_ORIGIN ?? 'http://agent.localhost:3004';
// Opt-in: the buyer site's origin (the local demo's slot is http://storefront.localhost:3003).
// Unset, the customer list and links stay as committed and no unsafe customer request is allowed.
const storefrontOrigin = process.env.STOREFRONT_ORIGIN;

const mailOriginLimit = process.env.LOCAL_MAIL_ORIGIN_LIMIT;
const signInOriginLimit = process.env.LOCAL_SIGN_IN_ORIGIN_LIMIT;
const refundCredit = process.env.LOCAL_REFUND_CREDIT;
const requestOriginLimit = process.env.LOCAL_REQUEST_ORIGIN_LIMIT;
const fakeTestFleet = process.env.LOCAL_FAKE_TEST_FLEET;
const given = (value) => value !== undefined && value !== '';
if (given(fakeTestFleet) && fakeTestFleet !== '1') {
  console.error('LOCAL_FAKE_TEST_FLEET must be 1 (or unset)');
  process.exit(1);
}
if (given(refundCredit) && refundCredit !== '1') {
  console.error('LOCAL_REFUND_CREDIT must be 1 (or unset)');
  process.exit(1);
}
// Refunds move money: switched on only for an API whose Stripe key is a test-mode one (the same
// .env the API reads; a variable already set wins, as in the API). Unset, there is nothing to
// refund with, so the switch is refused too (Hassan, PR 1245).
if (given(refundCredit)) {
  loadDotEnv();
  const key = process.env.STRIPE_SECRET_KEY;
  if (key === undefined || key === '') {
    console.error('LOCAL_REFUND_CREDIT needs STRIPE_SECRET_KEY, a Stripe test-mode key');
    process.exit(1);
  }
  try {
    assertStripeTestKey(key);
  } catch {
    console.error(
      'LOCAL_REFUND_CREDIT is refused: STRIPE_SECRET_KEY is not a Stripe test-mode key',
    );
    process.exit(1);
  }
}
for (const [name, value] of [
  ['LOCAL_MAIL_ORIGIN_LIMIT', mailOriginLimit],
  ['LOCAL_SIGN_IN_ORIGIN_LIMIT', signInOriginLimit],
]) {
  if (given(value) && !(/^[1-9]\d{0,3}$/.test(value) && Number(value) <= 1000)) {
    console.error(`${name} must be a whole number from 1 to 1000`);
    process.exit(1);
  }
}
if (
  given(requestOriginLimit) &&
  !(/^[1-9]\d{0,5}$/.test(requestOriginLimit) && Number(requestOriginLimit) <= 100000)
) {
  console.error('LOCAL_REQUEST_ORIGIN_LIMIT must be a whole number from 1 to 100000');
  process.exit(1);
}
// Only for panels on this machine: a shared session (.devcontainer/share.sh, tunnel origins)
// keeps the committed limits even when a variable is left set in the shell.
const onThisMachine = (origin) => {
  const { hostname } = new URL(origin);
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
};
if (
  (given(mailOriginLimit) ||
    given(signInOriginLimit) ||
    given(requestOriginLimit) ||
    given(refundCredit) ||
    given(fakeTestFleet)) &&
  ![sellerOrigin, adminOrigin, agentOrigin, ...(storefrontOrigin ? [storefrontOrigin] : [])].every(
    onThisMachine,
  )
) {
  console.error(
    'LOCAL_MAIL_ORIGIN_LIMIT, LOCAL_SIGN_IN_ORIGIN_LIMIT, LOCAL_REQUEST_ORIGIN_LIMIT, LOCAL_REFUND_CREDIT and LOCAL_FAKE_TEST_FLEET are refused: a panel or site origin is not on this machine',
  );
  process.exit(1);
}

const source = resolve('config/markets', `${code}.json`);
const config = JSON.parse(await readFile(source, 'utf8'));
const targets = config.identity.links.targets;
for (const [page, url] of Object.entries(targets.seller)) {
  targets.seller[page] = `${sellerOrigin}${new URL(url).pathname}`;
}
for (const [page, url] of Object.entries(targets.admin)) {
  targets.admin[page] = `${adminOrigin}${new URL(url).pathname}`;
}
for (const [page, url] of Object.entries(targets.agent ?? {})) {
  targets.agent[page] = `${agentOrigin}${new URL(url).pathname}`;
}
if (storefrontOrigin !== undefined && storefrontOrigin !== '') {
  for (const [page, url] of Object.entries(targets.customer ?? {})) {
    targets.customer[page] = `${storefrontOrigin}${new URL(url).pathname}`;
  }
  const waiting = config.sellers?.areaWaitingList ?? {};
  for (const [page, url] of Object.entries(waiting)) {
    waiting[page] = `${storefrontOrigin}${new URL(url).pathname}`;
  }
}
// One list per route population (identity design 6.4): each panel's origin on its own list; the
// customer list stays as committed when it is a list of origins (the storefront is not served
// locally), and is empty otherwise (Hassan, PR #179 L1).
const committedCustomer = config.allowedOrigins?.customer;
config.allowedOrigins = {
  admin: [adminOrigin],
  seller: [sellerOrigin],
  customer:
    storefrontOrigin !== undefined && storefrontOrigin !== ''
      ? [storefrontOrigin]
      : Array.isArray(committedCustomer) &&
          committedCustomer.every((origin) => typeof origin === 'string')
        ? committedCustomer
        : [],
  // The agent portal (ADR-0045 decision 7): its own host, disjoint from the other lists.
  agent: [agentOrigin],
};

// Mail (email standard v1.0): the local panels and site are the Market's own origins, so the
// buttons of the HTML part link there; the local storefront serves the logos.
if (config.mailLayout !== undefined) {
  const local = [sellerOrigin, adminOrigin, agentOrigin];
  if (storefrontOrigin !== undefined && storefrontOrigin !== '') {
    local.push(storefrontOrigin);
    config.mailLayout.assetBaseUrl = `${storefrontOrigin}/email`;
  }
  config.mailLayout.linkOrigins = [...new Set([...config.mailLayout.linkOrigins, ...local])];
}

// The loaders and the tests sign their sellers up; the committed switch stays as it is.
config.identity.sellerSignUp = { ...config.identity.sellerSignUp, open: true };

if (given(mailOriginLimit)) {
  config.identity.mailThrottles.origin.limit = Number(mailOriginLimit);
}
if (given(signInOriginLimit)) {
  config.identity.signInThrottles.origin.limit = Number(signInOriginLimit);
}
if (given(requestOriginLimit)) {
  config.requestLimits = Object.fromEntries(
    Object.entries(config.requestLimits).map(([name, committed]) => [
      name,
      Math.max(committed, Number(requestOriginLimit)),
    ]),
  );
}
if (given(refundCredit)) {
  config.tax = { ...config.tax, refundCredit: { ...config.tax?.refundCredit, enabled: true } };
}

if (given(fakeTestFleet)) {
  config.shipping = {
    ...config.shipping,
    fleets: {
      fake_test: {
        enabled: true,
        displayName: 'Test Fleet',
        serviceAreas: ['greater-brisbane'],
        methods: ['instant', 'same_day', 'scheduled'],
        temperatures: ['ambient', 'chilled', 'frozen'],
        settings: { idempotentBooking: false, unavailablePostcodes: '4006' },
      },
    },
  };
}

// The options of this run, for scripts/refresh-local-market.mjs (only those given).
const RECORDED = [
  'SELLER_PANEL_ORIGIN',
  'ADMIN_PANEL_ORIGIN',
  'AGENT_PANEL_ORIGIN',
  'STOREFRONT_ORIGIN',
  'LOCAL_MAIL_ORIGIN_LIMIT',
  'LOCAL_SIGN_IN_ORIGIN_LIMIT',
  'LOCAL_REQUEST_ORIGIN_LIMIT',
  'LOCAL_REFUND_CREDIT',
  'LOCAL_FAKE_TEST_FLEET',
];
const recorded = Object.fromEntries(
  RECORDED.filter((name) => given(process.env[name])).map((name) => [name, process.env[name]]),
);

const directory = resolve(process.env.DEV_MARKETS_OUT_DIR ?? '.local/markets');
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, `${code}.json`), `${JSON.stringify(config, null, 2)}\n`);
console.log(`wrote ${directory}/${code}.json; start the API with MARKET_CONFIG_DIR=${directory}`);

const areasSource = resolve('config/service-areas', `${code}.json`);
const areas = JSON.parse(await readFile(areasSource, 'utf8'));
for (const area of areas.areas) {
  area.sellerOnboardingEnabled = true;
  area.deliveryEnabled = true;
}
const areasDirectory = resolve(process.env.DEV_SERVICE_AREAS_OUT_DIR ?? '.local/service-areas');
await mkdir(areasDirectory, { recursive: true });
await writeFile(resolve(areasDirectory, `${code}.json`), `${JSON.stringify(areas, null, 2)}\n`);
console.log(
  `wrote ${areasDirectory}/${code}.json; start the API with SERVICE_AREA_CONFIG_DIR=${areasDirectory}`,
);

const optionsDirectory = resolve(directory, '..', 'market-options');
await mkdir(optionsDirectory, { recursive: true });
await writeFile(
  resolve(optionsDirectory, `${code}.json`),
  `${JSON.stringify({ options: recorded }, null, 2)}\n`,
);
