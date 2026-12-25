import type { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import type { SignInProviderName } from '../../application/ports/sign-in-providers';

// What the sign-in provider adapters share: one bounded request to a provider, and the reading of
// its untrusted answers.

/** The client credentials of one provider. */
export interface ProviderClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** The subset of `fetch` the adapters use, so tests pass a fake. */
export type FetchLike = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ readonly status: number; text(): Promise<string> }>;

/** The real one: a provider's answer is never a redirect. */
export const providerFetch: FetchLike = (url, init) => fetch(url, { ...init, redirect: 'error' });

const REQUEST_TIMEOUT_MS = 5000;
/** The largest response read from a provider. */
const MAX_RESPONSE_CHARS = 100_000;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One base64url JSON part of a token, or null. */
export const decodeJson = (part: string): unknown => {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
  } catch {
    return null;
  }
};

/**
 * One request, five seconds at most. A failure is logged with the provider and the Market only:
 * never the URL, which can carry the code, a token or the client secret, nor the error, which can
 * quote it.
 */
export async function requestProvider(
  fetchImpl: FetchLike,
  logger: Logger,
  market: MarketContext,
  provider: SignInProviderName,
  url: string,
  init: Parameters<FetchLike>[1],
): Promise<Result<{ readonly status: number; readonly json: unknown }, 'provider.unavailable'>> {
  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    if (text.length > MAX_RESPONSE_CHARS) throw new Error('response too large');
    let json: unknown = null;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = null;
    }
    return ok({ status: response.status, json });
  } catch {
    logger.warn({
      msg: 'identity.sign-in-provider.unavailable',
      provider,
      marketId: market.marketId,
    });
    return err('provider.unavailable');
  }
}
