import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// The Stripe keys can change while the server runs (ADR-0080 decision 9), so whoever calls Stripe asks
// platform/stripe at each call. A key read from the server's configuration would go on being used
// after an admin replaced it or took it away.

const SRC = join(__dirname, '../src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((path) => join(SRC, path))
  .filter((path) => path.endsWith('.ts') && !path.endsWith('.spec.ts'))
  .filter((path) => !relative(SRC, path).startsWith('generated'))
  .map((path) => [relative(SRC, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')] as const);

/** The configuration itself, and the one place that offers its values to the key store. */
const OWNERS = ['platform/config/app-config.ts', 'platform/connections/services/stripe.ts'];
/**
 * The self-check of a start (ADR-0086 decision 5) asks Stripe whose live key the server was started
 * with, before the API listens or a worker runs its jobs, and keeps nothing. A live key comes only
 * from the configuration (`serverOnly`), so the key store can never hold another one.
 */
const START_CHECK = 'check-stripe-mode.ts';

const readsConfiguration = (source: string): boolean =>
  /\bstripe(?:SecretKey|PublishableKey|PaymentMethodConfiguration|WebhookSecrets|ConnectWebhookSecrets)\b|process\.env(?:\.|\[')STRIPE_/.test(
    // Whether a value is set at all may be asked, for a warning at the start.
    source.replaceAll(/config\.stripe\w+ [!=]== null/g, ''),
  );
const callsStripe = (source: string): boolean => source.includes('https://api.stripe.com');
const asksEachTime = (source: string): boolean =>
  source.includes('stripeKeyNow(') && !/\bsecretKey: string/.test(source);

it('knows a reader of the configuration from a look whether a value is set', () => {
  expect(readsConfiguration('new Reader(config.stripeSecretKey)')).toBe(true);
  expect(readsConfiguration('({ stripeWebhookSecrets }) => stripeWebhookSecrets')).toBe(true);
  expect(readsConfiguration("process.env.STRIPE_SECRET_KEY ?? ''")).toBe(true);
  expect(readsConfiguration('if (config.stripeSecretKey !== null) warn();')).toBe(false);
});

it('leaves the Stripe values of the configuration to the key store', () => {
  const readers = files.filter(([, source]) => readsConfiguration(source)).map(([path]) => path);
  expect(readers.sort()).toEqual([START_CHECK, ...OWNERS]);
});

it('has every adapter that calls Stripe ask for the key at each call', () => {
  const adapters = files.filter(
    ([path, source]) => path.startsWith('modules/') && callsStripe(source),
  );
  expect(adapters.length).toBeGreaterThan(3);
  const keepers = adapters.filter(([, source]) => !asksEachTime(source)).map(([path]) => path);
  expect(keepers).toEqual([]);
});
