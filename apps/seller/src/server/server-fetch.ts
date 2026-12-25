import 'server-only';
import { headers } from 'next/headers';
import { INTERNAL_ADDRESS_HEADER, MissingClientAddressError } from '@mondapac/panel-server';
import { panelConfig } from './config.ts';
import { panelHostFor, upstreamHeaders } from './bff.ts';

export type ServerGet<T> =
  | { readonly kind: 'ok'; readonly body: T }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'forbidden' }
  /** `code` is the API's own code when the body holds one: it tells which thing is missing. */
  | { readonly kind: 'not-found'; readonly code?: string }
  | { readonly kind: 'unavailable' };

/**
 * A GET from a server component to the API, with the same mapping and header code as the relay
 * (ADR-0034 decision 4): the browser's cookie, the Market of the host and the signed client
 * address. It never sets a cookie: a rejected session is cleared through `/session-ended`.
 */
export async function serverGet<T>(
  path: string,
  options: {
    readonly anonymous?: boolean;
    /** Gives up after this many milliseconds and answers `unavailable`; no limit when left out. */
    readonly timeoutMs?: number;
  } = {},
): Promise<ServerGet<T>> {
  const config = panelConfig();
  const incoming = await headers();
  const host = panelHostFor(config, incoming.get('host'));
  if (host === undefined) return { kind: 'unavailable' };
  const request = new Request(`${host.origin}/`, {
    headers: {
      // An anonymous read (a public route) never carries the visitor's session cookie.
      cookie: options.anonymous === true ? '' : (incoming.get('cookie') ?? ''),
      accept: 'application/json',
      // Set by server.mjs on every request; the signer reads only this name (ADR-0037).
      ...(incoming.has(INTERNAL_ADDRESS_HEADER)
        ? { [INTERNAL_ADDRESS_HEADER]: incoming.get(INTERNAL_ADDRESS_HEADER) ?? '' }
        : {}),
    },
  });
  try {
    const response = await fetch(`${config.apiBaseUrl}/${path}`, {
      headers: upstreamHeaders(request, host, config),
      cache: 'no-store',
      redirect: 'manual',
      ...(options.timeoutMs === undefined
        ? {}
        : { signal: AbortSignal.timeout(options.timeoutMs) }),
    });
    if (response.status === 401) return { kind: 'signed-out' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 404) {
      const body = (await response.json().catch((error: unknown) => {
        // A body that is not JSON names nothing; a deadline that passed is still a deadline.
        if (error instanceof SyntaxError) return null;
        throw error;
      })) as { code?: unknown } | null;
      return typeof body?.code === 'string'
        ? { kind: 'not-found', code: body.code }
        : { kind: 'not-found' };
    }
    if (!response.ok) return { kind: 'unavailable' };
    return { kind: 'ok', body: (await response.json()) as T };
  } catch (error) {
    if (error instanceof MissingClientAddressError) {
      console.log(JSON.stringify({ msg: 'panel.server-get.client-address-missing' }));
    }
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      console.log(JSON.stringify({ msg: 'panel.server-get.timeout', path: path.split('?')[0] }));
    }
    return { kind: 'unavailable' };
  }
}
