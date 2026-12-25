// The start check of card payments on a local stack (scripts/dev-local.bat ops and pilot): says in
// plain words whether a payment can be tried and what is missing, and prepares everything that is not a
// key. A person puts two test-mode keys in .env (scripts/stripe-test/PAY-TEST.md); this finds or makes
// the rest and writes it to .local/stripe.env for the start script:
//   STRIPE_PAYMENT_METHOD_CONFIGURATION   the cards-only configuration, an id
//   STRIPE_TEST_PUBLISHABLE_KEY           for the buyer site's card fields, copied from .env
//   STRIPE_WEBHOOK_SECRET, STRIPE_CONNECT_WEBHOOK_SECRET   made on this machine, for
//                                         scripts/stripe-test/forward-events.mjs; kept between starts
// The secret key itself is never written anywhere. A value set in .env wins over a made one.
//
// Missing keys, or a network Stripe does not serve, never stop the start: everything but card
// payments works, and the file is not written. Only a key that is not a test-mode one stops it
// (exit 1), because the API refuses to start with it. Never prints a key or a secret.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadDotEnv } from '../ops-data/guard.mjs';
import {
  STAND_IN_CONFIGURATION,
  STAND_IN_PUBLISHABLE_KEY,
  STAND_IN_SECRET_KEY,
} from './stand-in/names.mjs';
import { stripe } from './stripe-test-kit.mjs';

export const STRIPE_ENV = resolve(ROOT, '.local/stripe.env');
const GUIDE = 'scripts/stripe-test/PAY-TEST.md';

/** A key as `.env` holds it, without quotes; `.env.example`'s `..._replace_me` counts as none. */
export function keyOf(value) {
  const key = (value ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');
  return key.endsWith('replace_me') ? '' : key;
}

/** What the two keys in .env allow: `ready`, `off` (with what is missing) or `refused`. */
export function judgeKeys(secretKey, publishableKey) {
  const secret = keyOf(secretKey);
  const publishable = keyOf(publishableKey);
  if (secret !== '' && !/^(sk|rk)_test_[A-Za-z0-9_]{8,200}$/.test(secret))
    return {
      kind: 'refused',
      why: 'STRIPE_SECRET_KEY in .env is not a test-mode key (it must start with sk_test_ or rk_test_).',
    };
  if (publishable !== '' && !/^pk_test_[A-Za-z0-9]{8,}$/.test(publishable))
    return {
      kind: 'refused',
      why: 'STRIPE_TEST_PUBLISHABLE_KEY in .env is not a test-mode key (it must start with pk_test_).',
    };
  const missing = [
    ...(secret === '' ? ['STRIPE_SECRET_KEY'] : []),
    ...(publishable === '' ? ['STRIPE_TEST_PUBLISHABLE_KEY'] : []),
  ];
  return missing.length > 0 ? { kind: 'off', missing } : { kind: 'ready' };
}

/** What Stripe's answer to a first call says, in words a person can act on; null when it is fine. */
export function judgeAnswer(answer) {
  if (answer === null) return 'Stripe could not be reached. Check the internet connection.';
  if (answer.status === 200)
    return answer.body?.livemode === false ? null : 'Stripe did not answer in test mode.';
  if (answer.status === 401) return 'Stripe does not know the key STRIPE_SECRET_KEY in .env.';
  // Stripe's own refusals of a key carry an error type; its refusal of a whole network does not.
  if (answer.status === 403 && answer.body?.error?.type === undefined)
    return (
      'Stripe does not serve the network of this computer (it answers 403), so no card payment can be ' +
      'made from here, with any key. Try it from a place Stripe serves.'
    );
  return `Stripe answered ${answer.status} ${answer.body?.error?.type ?? ''}`.trim() + '.';
}

/** The values of a file this script wrote before, so an open webhook secret stays the same. */
export function readValues(text) {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .map((line) => /^([A-Z_]+)=(.+)$/.exec(line))
      .filter((found) => found !== null)
      .map((found) => [found[1], found[2]]),
  );
}

/** Reads the file into this process without overriding a variable already set, as `.env` is read. */
export function loadStripeEnv() {
  if (!existsSync(STRIPE_ENV)) return;
  for (const [name, value] of Object.entries(readValues(readFileSync(STRIPE_ENV, 'utf8')))) {
    process.env[name] ??= value;
  }
}

/** `--check` (a codespace, whose start script prepares the rest itself): says, writes nothing. */
const checkOnly = process.argv.includes('--check');

function off(...lines) {
  if (!checkOnly) rmSync(STRIPE_ENV, { force: true });
  console.log('Card payments: OFF. Everything else works.');
  for (const line of lines) console.log(`  ${line}`);
  console.log(`  Steps: ${GUIDE}`);
}

function sayOn() {
  console.log('Card payments: ON, Stripe test mode. No real card is charged.');
  console.log(`  Test cards: ${GUIDE}`);
}

/** Writes what the start script reads; a webhook secret made before stays the same. */
function writeStripeEnv(values) {
  const before = existsSync(STRIPE_ENV) ? readValues(readFileSync(STRIPE_ENV, 'utf8')) : {};
  const secretOf = (name) =>
    (process.env[name] ?? '').trim() || before[name] || `whsec_${randomBytes(24).toString('hex')}`;
  const all = {
    ...values,
    STRIPE_WEBHOOK_SECRET: secretOf('STRIPE_WEBHOOK_SECRET'),
    STRIPE_CONNECT_WEBHOOK_SECRET: secretOf('STRIPE_CONNECT_WEBHOOK_SECRET'),
  };
  mkdirSync(resolve(ROOT, '.local'), { recursive: true });
  rmSync(STRIPE_ENV, { force: true });
  writeFileSync(
    STRIPE_ENV,
    Object.entries(all)
      .map(([name, value]) => `${name}=${value}\n`)
      .join(''),
    { mode: 0o600 },
  );
}

/**
 * `--stand-in` (scripts/pilot-stand-in.bat): no key and no call to Stripe. The file names the stand-in's
 * fixed keys, which win over keys in .env, and the module that sends Stripe's calls to it.
 */
function useStandIn() {
  writeStripeEnv({
    STRIPE_SECRET_KEY: STAND_IN_SECRET_KEY,
    STRIPE_TEST_PUBLISHABLE_KEY: STAND_IN_PUBLISHABLE_KEY,
    STRIPE_PAYMENT_METHOD_CONFIGURATION: STAND_IN_CONFIGURATION,
    STRIPE_STAND_IN_IMPORT: new URL('./stand-in/redirect.mjs', import.meta.url).href,
  });
  console.log('Card payments: STAND-IN, not Stripe. No card is charged and no money moves.');
  console.log(`  Test cards: ${GUIDE}`);
}

async function main() {
  if (process.argv.includes('--stand-in')) {
    loadDotEnv();
    useStandIn();
    return;
  }
  // A codespace's keys come from its secrets, never from .env, so --check looks only there.
  if (!checkOnly) loadDotEnv();
  const key = keyOf(process.env.STRIPE_SECRET_KEY);
  const publishable = keyOf(process.env.STRIPE_TEST_PUBLISHABLE_KEY);
  const keys = judgeKeys(key, publishable);
  if (keys.kind === 'refused') {
    if (!checkOnly) rmSync(STRIPE_ENV, { force: true });
    console.error(`${keys.why} Only test mode is allowed; see ${GUIDE}`);
    process.exitCode = 1;
    return;
  }
  if (keys.kind === 'off') {
    off(`Missing in .env (in a codespace: in its secrets): ${keys.missing.join(', ')}`);
    return;
  }

  const answer = await stripe(key, 'GET', '/v1/balance').catch(() => null);
  const problem = judgeAnswer(answer);
  if (problem !== null) {
    off(problem);
    return;
  }
  if (checkOnly) {
    sayOn();
    return;
  }

  let configuration = (process.env.STRIPE_PAYMENT_METHOD_CONFIGURATION ?? '').trim();
  if (configuration === '') {
    const script = fileURLToPath(new URL('./ensure-card-only-config.mjs', import.meta.url));
    try {
      const printed = execFileSync(process.execPath, [script], {
        encoding: 'utf8',
        env: { ...process.env, STRIPE_SECRET_KEY: key, GITHUB_ENV: '', GITHUB_STEP_SUMMARY: '' },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      configuration = /^STRIPE_PAYMENT_METHOD_CONFIGURATION=(pmc_\w+)$/m.exec(printed)?.[1] ?? '';
    } catch {
      // Its own FAIL lines are above.
    }
  }
  if (!/^pmc_[A-Za-z0-9]{8,64}$/.test(configuration)) {
    off('Stripe gave no payment method configuration (see above).');
    return;
  }

  writeStripeEnv({
    STRIPE_PAYMENT_METHOD_CONFIGURATION: configuration,
    STRIPE_TEST_PUBLISHABLE_KEY: publishable,
  });
  sayOn();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
