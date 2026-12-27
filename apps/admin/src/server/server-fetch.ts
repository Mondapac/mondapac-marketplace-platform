import 'server-only';
import { headers } from 'next/headers';
import { INTERNAL_ADDRESS_HEADER, MissingClientAddressError } from '@mondapac/panel-server';
import { panelConfig } from './config.ts';
import { panelHostFor, upstreamHeaders } from './bff.ts';

export type ServerGet<T> =
  | { readonly kind: 'ok'; readonly body: T }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'forbidden' }
  /** `details` is the `details` object of the API's refusal, when it sent one. */
  | { readonly kind: 'not-found'; readonly details?: Readonly<Record<string, unknown>> }
  | { readonly kind: 'conflict' }
  /** A 400 `validation.failed`: the refused fields, as the API names them (`path` and `code`). */
  | {
      readonly kind: 'invalid';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly kind: 'unavailable' };

interface ServerCall {
  /** The request's headers where `next/headers` has none: in the proxy. */
  readonly incoming?: Headers;
  /** A public route: the visitor's session cookie stays here. */
  readonly anonymous?: boolean;
  readonly timeoutMs?: number;
  /** More headers of our own, such as `if-none-match`; never one the browser sent. */
  readonly headers?: Readonly<Record<string, string>>;
  /** A POST with a JSON body (null: no body), as the panel's own page would send it. */
  readonly post?: unknown;
}

/** The API's answer as it is, or null when the host is unknown. Throws what `fetch` throws. */
async function callFromServer(path: string, call: ServerCall): Promise<Response | null> {
  const config = panelConfig();
  const incoming = call.incoming ?? (await headers());
  const host = panelHostFor(config, incoming.get('host'));
  if (host === undefined) return null;
  const request = new Request(`${host.origin}/`, {
    headers: {
      // An anonymous read (a public route) never carries the visitor's session cookie.
      cookie: call.anonymous === true ? '' : (incoming.get('cookie') ?? ''),
      accept: 'application/json',
      // Set by server.mjs on every request; the signer reads only this name (ADR-0037).
      ...(incoming.has(INTERNAL_ADDRESS_HEADER)
        ? { [INTERNAL_ADDRESS_HEADER]: incoming.get(INTERNAL_ADDRESS_HEADER) ?? '' }
        : {}),
    },
  });
  const outgoing = upstreamHeaders(request, host, config);
  for (const [name, value] of Object.entries(call.headers ?? {})) outgoing.set(name, value);
  if (call.post !== undefined) {
    // The API refuses an unsafe method of a panel route without both headers a browser of the
    // panel's own host would send.
    outgoing.set('origin', host.origin);
    outgoing.set('sec-fetch-site', 'same-origin');
    if (call.post !== null) outgoing.set('content-type', 'application/json');
  }
  return fetch(`${config.apiBaseUrl}/${path}`, {
    headers: outgoing,
    cache: 'no-store',
    redirect: 'manual',
    method: call.post === undefined ? 'GET' : 'POST',
    ...(call.post === undefined || call.post === null ? {} : { body: JSON.stringify(call.post) }),
    ...(call.timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(call.timeoutMs) }),
  });
}

function logFailure(error: unknown, path: string): void {
  if (error instanceof MissingClientAddressError) {
    console.log(JSON.stringify({ msg: 'panel.server-get.client-address-missing' }));
  }
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    console.log(JSON.stringify({ msg: 'panel.server-get.timeout', path: path.split('?')[0] }));
  }
}

/** Status, ETag and the body of a 200, for a caller that reads them itself; null: no answer. */
export async function serverCall(
  path: string,
  call: ServerCall & { readonly timeoutMs: number },
): Promise<{
  readonly status: number;
  readonly etag: string | null;
  readonly body: unknown;
} | null> {
  try {
    const response = await callFromServer(path, call);
    if (response === null) return null;
    const { status } = response;
    if (status === 200) {
      return { status, etag: response.headers.get('etag'), body: await response.json() };
    }
    await response.body?.cancel();
    return { status, etag: null, body: null };
  } catch (error) {
    logFailure(error, path);
    return null;
  }
}

/**
 * A GET from a server component to the API, with the same mapping and header code as the relay
 * (ADR-0034 decision 4): the browser's cookie, the Market of the host and the signed client
 * address. It never sets a cookie: a rejected session is cleared through `/session-ended`.
 */
export async function serverGet<T>(
  path: string,
  options: {
    /** The request's headers, when the proxy asks. */
    readonly incoming?: Headers;
    readonly anonymous?: boolean;
    /**
     * A read the API takes as a POST (the search term is a body field): the JSON body and the
     * session's CSRF token, which an unsafe method needs although nothing changes.
     */
    readonly post?: { readonly body: unknown; readonly csrfToken: string };
    /** Gives up after this many milliseconds and answers `unavailable`; no limit when left out. */
    readonly timeoutMs?: number;
  } = {},
): Promise<ServerGet<T>> {
  const { post, ...call } = options;
  try {
    const response = await callFromServer(path, {
      ...call,
      ...(post === undefined
        ? {}
        : { post: post.body, headers: { 'x-csrf-token': post.csrfToken } }),
    });
    if (response === null) return { kind: 'unavailable' };
    if (response.status === 401) return { kind: 'signed-out' };
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 404) {
      const refusal = (await response.json().catch((): unknown => null)) as {
        details?: Record<string, unknown>;
      } | null;
      return refusal?.details === undefined
        ? { kind: 'not-found' }
        : { kind: 'not-found', details: refusal.details };
    }
    if (response.status === 409) return { kind: 'conflict' };
    if (response.status === 400) {
      const refusal = (await response.json().catch((): unknown => null)) as {
        code?: string;
        details?: { fields?: { path?: unknown; code?: unknown }[] };
      } | null;
      if (refusal?.code === 'validation.failed') {
        const fields = (refusal.details?.fields ?? []).flatMap((field) =>
          typeof field.path === 'string' && typeof field.code === 'string'
            ? [{ path: field.path, code: field.code }]
            : [],
        );
        return { kind: 'invalid', fields };
      }
      return { kind: 'unavailable' };
    }
    if (!response.ok) return { kind: 'unavailable' };
    return { kind: 'ok', body: (await response.json()) as T };
  } catch (error) {
    logFailure(error, path);
    return { kind: 'unavailable' };
  }
}
