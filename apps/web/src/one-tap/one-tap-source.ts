import 'server-only';
import { headers } from 'next/headers';
import { PROXY_READ_TIMEOUT_MS, apiGet, apiGetWith } from '../storefront/api.ts';
import type { StorefrontApiConfig } from '../storefront/config.ts';
import type { KeepRule } from '../storefront/page-read-cache.ts';
import { oneTapClientIdIn } from './document-mark.ts';

const PROVIDERS = 'identity/customer/social/providers';
/** A failure is kept too: it means "off", and a slow API then holds up a page only once in a while. */
const keep: KeepRule = () => true;

/** A browser that sends Global Privacy Control never gets One Tap and is never asked about it. */
const optedOut = (incoming: { get(name: string): string | null }): boolean =>
  incoming.get('sec-gpc') === '1';

/**
 * Google's client id while One Tap is on in the request's Market, for the proxy. The read is made
 * for every page, so it is shared for a few seconds; a failure is "off".
 */
export async function readOneTapClientIdWith(
  config: StorefrontApiConfig | null,
  incoming: Headers,
): Promise<string | null> {
  if (optedOut(incoming)) return null;
  try {
    const read = await apiGetWith<unknown>(config, incoming, PROVIDERS, Date.now, {
      share: keep,
      timeoutMs: PROXY_READ_TIMEOUT_MS,
    });
    return read.kind === 'ok' ? oneTapClientIdIn(read.body) : null;
  } catch {
    // An extra way to log in never breaks a page.
    return null;
  }
}

/** Whether One Tap is on for this visitor, so the cookie bar asks about it (the same shared read). */
export async function loadOneTapAvailable(): Promise<boolean> {
  if (optedOut(await headers())) return false;
  const read = await apiGet<unknown>(PROVIDERS, { share: keep });
  return read.kind === 'ok' && oneTapClientIdIn(read.body) !== null;
}
