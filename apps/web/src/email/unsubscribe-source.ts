import 'server-only';
import { headers } from 'next/headers';
import { apiSendWith, type ApiRead } from '../storefront/api.ts';
import { storefrontApiConfig, storefrontHostFor } from '../storefront/config.ts';

// The unsubscribe link of a marketing mail (personalization 1b, marketing plan PR 5.1): the public
// API route `notifications/unsubscribe/<MARKET>?token=`, called by this server only. The Market is
// the one of the host asked, never of the address. The token is in the query, which no log names.

/** `invalid`: the API refused the link; `failed`: it could not say (down, slow or throttled). */
export type LinkAnswer = 'ok' | 'invalid' | 'failed';

/** The shape of every token the API issues (`u1.<account id>.<mac>`); anything else never leaves. */
const TOKEN_SHAPE = /^u1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/u;

async function ask(method: 'GET' | 'POST', token: unknown): Promise<LinkAnswer> {
  if (typeof token !== 'string' || !TOKEN_SHAPE.test(token)) return 'invalid';
  const config = storefrontApiConfig();
  // The sample store sends no mail, so it has no link to honour.
  if (config === null) return 'invalid';
  const incoming = await headers();
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) return 'failed';
  const path = `notifications/unsubscribe/${host.marketId}?token=${encodeURIComponent(token)}`;
  const answer: ApiRead<unknown> = await apiSendWith(config, incoming, path, { method });
  if (answer.kind === 'ok') return 'ok';
  return answer.kind === 'failed' && answer.status === 400 ? 'invalid' : 'failed';
}

/** Whether the link is a real one. Changes nothing: a mail scanner that opens it stops no mail. */
export const checkUnsubscribeLink = (token: unknown): Promise<LinkAnswer> => ask('GET', token);

/** Withdraws the consent the link names, for every kind of marketing email. */
export const unsubscribe = (token: unknown): Promise<LinkAnswer> => ask('POST', token);
