import type { LoggerService } from '@nestjs/common';
import type { AppConfig } from './platform/config/app-config';
import type { DatabaseProbe } from './platform/persistence/database-probe';

/** The only call of this check: a GET to Stripe. */
export type StripeFetch = (
  url: string,
  init: {
    readonly method: 'GET';
    readonly headers: Readonly<Record<string, string>>;
    readonly redirect: 'error';
    readonly signal: AbortSignal;
  },
) => Promise<Response>;

const CONTEXT = 'StripeModeCheck';
const RUNBOOK = 'docs/security/runbooks/stripe-live.md';
const ACCOUNT_URL = 'https://api.stripe.com/v1/account';

/** How often a start asks Stripe whose key it holds, how long one try and the pause after it take. */
export const ACCOUNT_TRIES = 5;
const TRY_TIMEOUT_MS = 5_000;
const PAUSE_MS = 3_000;

export interface StripeCheckOptions {
  readonly fetch?: StripeFetch;
  readonly pause?: () => Promise<void>;
}

type KeyAccount =
  | { readonly kind: 'account'; readonly id: string }
  /** Stripe refuses the key itself (cancelled): it can move no money. */
  | { readonly kind: 'key-refused' }
  /** The key works and may not say whose it is. */
  | { readonly kind: 'not-allowed' }
  | { readonly kind: 'no-answer' };

/** Asks Stripe once whose key this is. The key is never logged; an error may quote it, so it is dropped. */
async function askOnce(key: string, fetchImpl: StripeFetch): Promise<KeyAccount> {
  try {
    const response = await fetchImpl(ACCOUNT_URL, {
      method: 'GET',
      headers: { authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TRY_TIMEOUT_MS),
    });
    if (response.status === 401) return { kind: 'key-refused' };
    if (response.status === 403) return { kind: 'not-allowed' };
    if (response.status !== 200) return { kind: 'no-answer' };
    const body = (await response.json()) as { object?: unknown; id?: unknown } | null;
    return body?.object === 'account' && typeof body.id === 'string'
      ? { kind: 'account', id: body.id }
      : { kind: 'no-answer' };
  } catch {
    return { kind: 'no-answer' };
  }
}

async function accountOfKey(key: string, options: StripeCheckOptions): Promise<KeyAccount> {
  const fetchImpl: StripeFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const pause = options.pause ?? (() => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)));
  let answer = await askOnce(key, fetchImpl);
  // A refused key starts the server, so only the same answer at every try is enough for it.
  let everyRefused = answer.kind === 'key-refused';
  const unsure = () => answer.kind === 'no-answer' || answer.kind === 'key-refused';
  for (let tries = 1; unsure() && tries < ACCOUNT_TRIES; tries += 1) {
    await pause();
    answer = await askOnce(key, fetchImpl);
    everyRefused &&= answer.kind === 'key-refused';
  }
  return answer.kind === 'key-refused' && !everyRefused ? { kind: 'no-answer' } : answer;
}

/**
 * ADR-0086 decision 5, at the start of every role and before anything runs. One database has one mode of
 * Stripe: it is written at the first start and compared ever after, so a live server never works on
 * test orders, nor a test server on real ones. A live server also asks Stripe whose key it holds and
 * compares that with `STRIPE_ACCOUNT_ID`, so that buyers' money cannot go to another account.
 *
 * What cannot be answered refuses the start, and the process starts again by itself. Two exceptions
 * take no money and start: a live server without a key, and one whose key Stripe refuses. Such a
 * start marks no database. Nothing logged here holds a key.
 */
export async function stripeModeAccepted(
  probe: Pick<DatabaseProbe, 'stripeServerMode' | 'recordStripeServerMode'>,
  config: Pick<AppConfig, 'stripeLiveMode' | 'stripeAccountId' | 'stripeSecretKey'>,
  logger: LoggerService,
  options: StripeCheckOptions = {},
): Promise<boolean> {
  const refuse = (reason: string): false => {
    logger.error(`The start was refused by the Stripe self-check: ${reason} (${RUNBOOK})`, CONTEXT);
    return false;
  };
  const mode = config.stripeLiveMode ? 'live' : 'test';
  // loadAppConfig requires it in live mode.
  const accountId = config.stripeLiveMode ? config.stripeAccountId : null;
  if (config.stripeLiveMode && accountId === null) return refuse('STRIPE_ACCOUNT_ID is not set');

  const differs = (stored: Awaited<ReturnType<DatabaseProbe['stripeServerMode']>>) => {
    if (stored === null) return null;
    if (stored.mode !== mode) {
      return `STRIPE_MODE is ${mode}, and this database belongs to ${stored.mode} mode`;
    }
    return stored.accountId === accountId
      ? null
      : 'STRIPE_ACCOUNT_ID is not the account this database belongs to';
  };
  const stored = await probe.stripeServerMode();
  const problem = differs(stored);
  if (problem !== null) return refuse(problem);

  if (config.stripeLiveMode) {
    if (config.stripeSecretKey === null) {
      logger.warn('Live mode without a Stripe key: no payment can be taken', CONTEXT);
      return true;
    }
    const answer = await accountOfKey(config.stripeSecretKey, options);
    switch (answer.kind) {
      case 'account':
        if (answer.id === accountId) break;
        return refuse('STRIPE_SECRET_KEY belongs to another account than STRIPE_ACCOUNT_ID');
      case 'key-refused':
        logger.error('Stripe refuses STRIPE_SECRET_KEY: no payment can be taken', CONTEXT);
        return true;
      case 'not-allowed':
        return refuse('STRIPE_SECRET_KEY has no right to read its own account');
      default:
        return refuse('Stripe did not say whose STRIPE_SECRET_KEY is');
    }
  }
  if (stored !== null) return true;
  await probe.recordStripeServerMode({ mode, accountId });
  // Another process may have been first, with another mode.
  const written = differs(await probe.stripeServerMode());
  return written === null ? true : refuse(written);
}
