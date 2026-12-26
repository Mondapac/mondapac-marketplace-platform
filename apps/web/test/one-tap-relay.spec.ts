import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontApiConfig } from '../src/storefront/config.ts';
import { ONE_TAP_TIMEOUT_MS, relaySession } from '../src/storefront/session-relay.ts';

// The four routes of Google One Tap through the buyer site's relay (guest sign-up PR 4.1c): their
// own cookies, the buyer's consent checked again, a cart merged only after a log-in, nothing logged.

const ORIGIN = 'http://storefront.localhost:3003';
const config: StorefrontApiConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: ORIGIN, host: 'storefront.localhost:3003', marketId: 'AU' }],
  clientAddressKey: null,
  imageOrigin: null,
};
const BASE = 'identity/customer/social/google/one-tap';
const AGREED = 'sf-consent=v2.p0.a0.g1';
const FLOW = '__Host-one-tap-customer-AU=f';
const TICKET = '__Host-one-tap-ticket-customer-AU=t';
const SESSION = '__Host-session-customer-AU=s';
const CART = '__Host-cart-guest-AU=g';

const answerWith = (body: object, cookies: string[] = []) => {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status: 200, headers });
};
const send = async (
  path: string,
  upstream: typeof fetch,
  headers: Record<string, string> = {},
  method = 'POST',
  without?: string,
) => {
  const log: object[] = [];
  const all = new Headers({
    host: 'storefront.localhost:3003',
    origin: ORIGIN,
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/json',
    cookie: AGREED,
    ...headers,
  });
  if (without !== undefined) all.delete(without);
  const answer = await relaySession(
    config,
    new Request(`${ORIGIN}/api/${path}`, {
      method,
      headers: all,
      ...(method === 'GET' ? {} : { body: '{"credential":"secret.credential"}' }),
    }),
    path.split('/'),
    upstream,
    (line) => log.push(line),
  );
  return { answer, log };
};
const cookieSent = (upstream: ReturnType<typeof vi.fn<typeof fetch>>, call = 0) =>
  new Headers(upstream.mock.calls[call]![1]?.headers).get('cookie');

afterEach(() => vi.restoreAllMocks());

describe('One Tap relay', () => {
  it.each([`${BASE}/start`, BASE, `${BASE}/confirm`, `${BASE}/dismiss`])(
    'relays POST %s with its own cookies and the session',
    async (path) => {
      const upstream = vi.fn<typeof fetch>(() => Promise.resolve(answerWith({ code: 'x' })));
      const cookie = [SESSION, CART, FLOW, TICKET, '__Host-code-customer-AU=c', AGREED].join('; ');
      const { answer } = await send(path, upstream, { cookie });
      expect(answer.status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(upstream.mock.calls[0]![0]).toBe(`http://api.test/${path}`);
      expect(cookieSent(upstream)).toBe([SESSION, FLOW, TICKET].join('; '));
      expect((await send(path, upstream, {}, 'GET')).answer.status).toBe(404);
      expect(upstream).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the One Tap cookies away from every other route', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(answerWith({}, [`${FLOW}; Path=/`])),
    );
    const cookie = [SESSION, FLOW, TICKET].join('; ');
    const { answer } = await send('identity/customer/sign-out', upstream, { cookie });
    expect(cookieSent(upstream)).toBe(SESSION);
    expect(answer.headers.getSetCookie()).toEqual([]);
  });

  it.each([
    ['no choice', { cookie: '' }],
    ['a choice made before it was asked', { cookie: 'sf-consent=v2.p1.a1.c1' }],
    ['a no', { cookie: 'sf-consent=v2.p1.a1.c1.g0' }],
    ['Global Privacy Control', { 'sec-gpc': '1' }],
  ])('refuses all but "Not now" with %s', async (_, headers) => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    for (const path of [`${BASE}/start`, BASE, `${BASE}/confirm`]) {
      const { answer } = await send(path, upstream, headers);
      expect(answer.status).toBe(403);
      expect(await answer.json()).toMatchObject({ code: 'one-tap.not-allowed' });
    }
    expect(upstream).not.toHaveBeenCalled();
    expect((await send(`${BASE}/dismiss`, upstream, headers)).answer.status).toBe(204);
  });

  it('refuses a request from another site', async () => {
    const upstream = vi.fn<typeof fetch>();
    const others: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { origin: 'https://evil.example' },
    ];
    for (const headers of others)
      expect((await send(BASE, upstream, headers)).answer.status).toBe(403);
    // The API lets a request without these two headers through, so the relay is the only guard.
    for (const missing of ['origin', 'sec-fetch-site'])
      expect((await send(BASE, upstream, {}, 'POST', missing)).answer.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([BASE, `${BASE}/confirm`])('merges the guest cart after a log-in on %s', async (path) => {
    const session = `${SESSION}-new; Path=/; Secure; HttpOnly`;
    const upstream = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        (url as string).endsWith('/cart/merge')
          ? answerWith({}, ['__Host-cart-guest-AU=; Max-Age=0; Path=/'])
          : answerWith({ code: 'signed-in', csrfToken: 'x' }, [session, 'stray=1']),
      ),
    );
    const { answer } = await send(path, upstream, { cookie: [CART, FLOW, AGREED].join('; ') });
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([
      `http://api.test/${path}`,
      'http://api.test/cart/merge',
    ]);
    expect(answer.headers.getSetCookie()).toEqual([
      session,
      '__Host-cart-guest-AU=; Max-Age=0; Path=/',
    ]);
  });

  it.each(['confirm-needed', 'link-required'])('merges nothing after %s', async (code) => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(answerWith({ code }, [`${TICKET}; Path=/`])),
    );
    const { answer } = await send(BASE, upstream, { cookie: [CART, AGREED].join('; ') });
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(answer.headers.getSetCookie()).toEqual([`${TICKET}; Path=/`]);
  });

  it('waits longer for the API, and logs no credential when it does not come', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { answer, log } = await send(BASE, () => Promise.reject(new Error('down')));
    expect(timeout).toHaveBeenCalledWith(ONE_TAP_TIMEOUT_MS);
    expect(ONE_TAP_TIMEOUT_MS).toBe(15_000);
    expect(answer.status).toBe(503);
    expect(JSON.stringify(log)).toContain(BASE);
    expect(JSON.stringify(log)).not.toContain('secret');
  });
});
