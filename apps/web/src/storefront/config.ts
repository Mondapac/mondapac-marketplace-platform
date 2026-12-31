// Server-side configuration of the buyer site's API reads (ADR-0037 decision 9; the same rules as
// the panels' apps/admin/src/server/config.ts). Nothing here has a default Market: a host that is
// not listed reads nothing from the API (ADR-0020 decision 3).
import 'server-only';
import { parseImageOrigin } from './photos.ts';
import { parseClientAddressKey, type ClientAddressKey } from '@mondapac/panel-server/signer';
import { LOCAL_HOST, hostFor, parseStorefrontHosts, type StorefrontHost } from './hosts.ts';
import type { CardSetup } from './types.ts';

export { parseStorefrontHosts, type StorefrontHost };

export interface StorefrontApiConfig {
  /** The API origin. */
  readonly apiBaseUrl: string;
  readonly hosts: readonly StorefrontHost[];
  /** This site's key for the signed client address; null when it is not set. */
  readonly clientAddressKey: ClientAddressKey | null;
  /**
   * Where the browser loads product photos from (STOREFRONT_IMAGE_ORIGIN): the API origin as the
   * browser reaches it, a CDN in front of it, or a cookieless image domain. Null: no photos.
   */
  readonly imageOrigin: string | null;
}

type Env = Readonly<Record<string, string | undefined>>;

/** The API takes storefront-only requests only under these key ids (csrf.ts isStorefrontKeyId). */
const STOREFRONT_KEY_ID = /^storefront(-[a-z0-9]+)*$/u;

function parseApiBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('API_BASE_URL is not a URL');
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    throw new Error('API_BASE_URL must be an origin with no path');
  }
  return url.origin;
}

/**
 * The API reads' configuration, or null when API_BASE_URL is empty: then the buyer site reads
 * nothing from the API and runs on sample data (the local demo). Throws when it is malformed.
 */
export function parseStorefrontApiConfig(env: Env): StorefrontApiConfig | null {
  const raw = env['API_BASE_URL']?.trim() ?? '';
  if (raw === '') return null;
  const clientAddressKey = parseClientAddressKey(env);
  if (clientAddressKey !== null && !STOREFRONT_KEY_ID.test(clientAddressKey.keyId)) {
    throw new Error(
      'BFF_CLIENT_ADDRESS_KEY_ID must be storefront or storefront-<suffix>: the API accepts ' +
        'buyer-site requests only under such a key',
    );
  }
  return {
    apiBaseUrl: parseApiBaseUrl(raw),
    hosts: parseStorefrontHosts(env['STOREFRONT_HOSTS']),
    clientAddressKey,
    imageOrigin: parseImageOrigin(env['STOREFRONT_IMAGE_ORIGIN']),
  };
}

/**
 * Start-up tripwire (ADR-0037): without the signed client address every buyer shares one
 * per-origin throttle bucket at the API. A host that is not `*.localhost` therefore needs a
 * signing key (BFF_CLIENT_ADDRESS_KEY_ID and BFF_CLIENT_ADDRESS_SECRET).
 */
export function assertClientAddressForwarding(config: StorefrontApiConfig): void {
  const local = config.hosts.every((host) => LOCAL_HOST.test(host.host));
  if (local || config.clientAddressKey !== null) return;
  throw new Error(
    'A buyer site on a real host must sign the client address: set BFF_CLIENT_ADDRESS_KEY_ID ' +
      'and BFF_CLIENT_ADDRESS_SECRET (ADR-0037).',
  );
}

/**
 * Start-up tripwire: a production server without API_BASE_URL would run on sample data, which the
 * buyer site must never show to buyers. It throws there; `next build` is exempt (the build runs
 * without the API's address), and so is every non-production run (the local design preview).
 */
export function assertApiConfiguredInProduction(env: Env): void {
  if (env['NODE_ENV'] !== 'production') return;
  if (env['NEXT_PHASE'] === 'phase-production-build') return;
  if ((env['API_BASE_URL']?.trim() ?? '') !== '') return;
  throw new Error(
    'API_BASE_URL is empty in production: the buyer site would show sample data. Set it to the ' +
      "API's origin (ADR-0037).",
  );
}

/** The listed host a request came to, by its `Host` header. */
export function storefrontHostFor(
  config: StorefrontApiConfig,
  rawHost: string | null,
): StorefrontHost | undefined {
  return hostFor(config.hosts, rawHost);
}

let cached: { readonly config: StorefrontApiConfig | null } | undefined;

/** The configuration of this process, read once; throws when it is malformed. */
export function storefrontApiConfig(): StorefrontApiConfig | null {
  if (cached === undefined) {
    const config = parseStorefrontApiConfig(process.env);
    if (config !== null) assertClientAddressForwarding(config);
    cached = { config };
  }
  return cached.config;
}

const PUBLISHABLE_KEY = {
  test: /^pk_test_[A-Za-z0-9]{8,}$/u,
  live: /^pk_live_[A-Za-z0-9]{8,}$/u,
} as const;

export type StripeMode = keyof typeof PUBLISHABLE_KEY;

/** STRIPE_MODE, the same variable the API reads (ADR-0086): real cards only when it says `live`. */
export function parseStripeMode(raw: string | undefined): StripeMode {
  const mode = raw?.trim() ?? '';
  if (mode === '' || mode === 'test') return 'test';
  if (mode === 'live') return 'live';
  throw new Error('STRIPE_MODE must be test or live');
}

/** The same shape the API accepts for STRIPE_PAYMENT_METHOD_CONFIGURATION. */
const PAYMENT_METHOD_CONFIGURATION = /^pmc_[A-Za-z0-9]{8,64}$/u;

/**
 * The Card tile's setup from the publishable key of the server's mode and
 * STRIPE_PAYMENT_METHOD_CONFIGURATION. No key: the sample stand-in, in test mode only; in live mode the
 * API must name the keys. A key of the other mode stops the site at start-up. A key needs the API's payment method configuration (`pmc_`) too: the API
 * confirms every card PaymentIntent through it, and Stripe refuses a confirmation token made by
 * card fields set up any other way, so a missing or malformed one also stops start-up.
 */
export function parseCardSetup(
  raw: string | undefined,
  rawConfiguration: string | undefined,
  mode: StripeMode = 'test',
): CardSetup {
  const key = raw?.trim() ?? '';
  if (key === '') return { kind: mode === 'live' ? 'off' : 'sample' };
  const name = mode === 'live' ? 'STRIPE_LIVE_PUBLISHABLE_KEY' : 'STRIPE_TEST_PUBLISHABLE_KEY';
  if (!PUBLISHABLE_KEY[mode].test(key))
    throw new Error(`${name} must be a Stripe ${mode}-mode key (pk_${mode}_...)`);
  const configuration = rawConfiguration?.trim() ?? '';
  if (!PAYMENT_METHOD_CONFIGURATION.test(configuration))
    throw new Error(
      "STRIPE_PAYMENT_METHOD_CONFIGURATION must be the API's payment method configuration (pmc_...) when a Stripe publishable key is set",
    );
  return { kind: 'stripe', publishableKey: key, paymentMethodConfiguration: configuration };
}

/**
 * The Card tile's setup from the API's answer (`GET checkout/card-form`): a key saved on the
 * Connections page counts from there, without a restart of this site. `environment` serves only an
 * API that knows no key of its own. Taken away there, or an answer that is not a set of this site's mode: off.
 */
export function cardSetupOf(
  read:
    | { readonly kind: 'ok'; readonly body: unknown }
    | { readonly kind: 'off' }
    | { readonly kind: 'failed' },
  environment: CardSetup,
  mode: StripeMode = 'test',
): CardSetup {
  // Without the API's word this site's own key may be one that an admin took away, and nothing could be
  // paid without the API anyway.
  if (read.kind === 'failed') return { kind: 'off' };
  if (read.kind === 'off') return environment;
  const { state, publishableKey, paymentMethodConfiguration } = (read.body ?? {}) as Readonly<
    Record<string, unknown>
  >;
  if (state === 'unknown') return environment;
  return state === 'ready' &&
    typeof publishableKey === 'string' &&
    PUBLISHABLE_KEY[mode].test(publishableKey) &&
    typeof paymentMethodConfiguration === 'string' &&
    PAYMENT_METHOD_CONFIGURATION.test(paymentMethodConfiguration)
    ? { kind: 'stripe', publishableKey, paymentMethodConfiguration }
    : { kind: 'off' };
}

let cachedCard: CardSetup | undefined;

/** This site's own environment, read once; {@link cardSetupOf} says whether it counts. */
export function cardSetup(): CardSetup {
  const mode = stripeMode();
  cachedCard ??= parseCardSetup(
    mode === 'live'
      ? process.env.STRIPE_LIVE_PUBLISHABLE_KEY
      : process.env.STRIPE_TEST_PUBLISHABLE_KEY,
    process.env.STRIPE_PAYMENT_METHOD_CONFIGURATION,
    mode,
  );
  return cachedCard;
}

/** The mode of this site's own environment; {@link cardSetupOf} refuses keys of the other one. */
export const stripeMode = (): StripeMode => parseStripeMode(process.env.STRIPE_MODE);
