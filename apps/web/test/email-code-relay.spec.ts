import { describe, expect, it, vi } from 'vitest';
import { relaySession as relay } from '../src/storefront/session-relay.ts';
import type { StorefrontApiConfig } from '../src/storefront/config.ts';

// The three email-code routes through the buyer site's relay (buyer sign-in phase 2): the code
// cookie crosses on these paths only, a sign-in merges the guest cart, a Welcome answer does not.

const ORIGIN = 'http://storefront.localhost:3003';
const config: StorefrontApiConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: ORIGIN, host: 'storefront.localhost:3003', marketId: 'AU' }],
  clientAddressKey: null,
  imageOrigin: null,
};
const sameOrigin = {
  host: 'storefront.localhost:3003',
  origin: ORIGIN,
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};
const CODE = 'mc1_' + 'A'.repeat(43);
const quiet = () => undefined;
const post = (path: string, headers: Record<string, string> = {}, body = '{}') =>
  new Request(`${ORIGIN}/api/${path}`, {
    method: 'POST',
    headers: { ...sameOrigin, ...headers },
    body,
  });
const PATHS = ['email-code', 'email-code/verify', 'email-code/sign-up'] as const;

describe('email-code relay', () => {
  it.each(PATHS)('relays POST identity/customer/%s', async (tail) => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"code":"email-code.sent"}', { status: 202 })),
    );
    const answer = await relay(
      config,
      post(`identity/customer/${tail}`),
      ['identity', 'customer', ...tail.split('/')],
      upstream,
      quiet,
    );
    expect(answer.status).toBe(202);
    expect(upstream.mock.calls[0]![0]).toBe(`http://api.test/identity/customer/${tail}`);
  });

  it('refuses GET and other methods on the code routes', async () => {
    const upstream = vi.fn<typeof fetch>();
    const answer = await relay(
      config,
      new Request(`${ORIGIN}/api/identity/customer/email-code`, {
        method: 'GET',
        headers: sameOrigin,
      }),
      ['identity', 'customer', 'email-code'],
      upstream,
      quiet,
    );
    expect(answer.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('sends only the code cookie upstream on a code route, and never on another route', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"code":"email-code.sent"}', { status: 202 })),
    );
    const cookie = `__Host-code-customer-AU=${CODE}; __Host-session-customer-AU=s; __Host-cart-guest-AU=g; other=1`;
    await relay(
      config,
      post('identity/customer/email-code/verify', { cookie }),
      ['identity', 'customer', 'email-code', 'verify'],
      upstream,
      quiet,
    );
    expect(new Headers(upstream.mock.calls[0]![1]?.headers).get('cookie')).toBe(
      `__Host-code-customer-AU=${CODE}`,
    );
    // Any other route never carries it.
    await relay(
      config,
      post('identity/customer/sign-out', { cookie }),
      ['identity', 'customer', 'sign-out'],
      upstream,
      quiet,
    );
    expect(new Headers(upstream.mock.calls[1]![1]?.headers).get('cookie')).toBe(
      '__Host-session-customer-AU=s; __Host-cart-guest-AU=g',
    );
  });

  it('passes the code cookie back, and no other cookie the API sets', async () => {
    const headers = new Headers({ 'content-type': 'application/json' });
    headers.append(
      'set-cookie',
      `__Host-code-customer-AU=${CODE}; Max-Age=2100; Path=/; Secure; HttpOnly; SameSite=Strict`,
    );
    headers.append('set-cookie', '__Host-assistant-guest-AU=x; Path=/; Secure');
    headers.append('set-cookie', 'stray=1');
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"code":"email-code.sent"}', { status: 202, headers })),
    );
    const answer = await relay(
      config,
      post('identity/customer/email-code'),
      ['identity', 'customer', 'email-code'],
      upstream,
      quiet,
    );
    expect(answer.headers.getSetCookie()).toEqual([
      `__Host-code-customer-AU=${CODE}; Max-Age=2100; Path=/; Secure; HttpOnly; SameSite=Strict`,
    ]);
  });

  it('does not pass the code cookie back from any other route', async () => {
    const headers = new Headers();
    headers.append('set-cookie', `__Host-code-customer-AU=${CODE}; Path=/`);
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{}', { status: 200, headers })),
    );
    const answer = await relay(
      config,
      post('identity/customer/sign-out'),
      ['identity', 'customer', 'sign-out'],
      upstream,
      quiet,
    );
    expect(answer.headers.getSetCookie()).toEqual([]);
  });

  it('refuses a cross-site code request like any unsafe request', async () => {
    const upstream = vi.fn<typeof fetch>();
    const answer = await relay(
      config,
      post('identity/customer/email-code', { 'sec-fetch-site': 'cross-site' }),
      ['identity', 'customer', 'email-code'],
      upstream,
      quiet,
    );
    expect(answer.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  describe('guest cart after a code sign-in', () => {
    const signedInHeaders = () => {
      const h = new Headers({ 'content-type': 'application/json' });
      h.append('set-cookie', '__Host-session-customer-AU=sess-new; Path=/; Secure; HttpOnly');
      h.append('set-cookie', '__Host-code-customer-AU=; Max-Age=0; Path=/; Secure; HttpOnly');
      return h;
    };
    const mergeHeaders = () => {
      const h = new Headers({ 'content-type': 'application/json' });
      h.append('set-cookie', '__Host-cart-guest-AU=; Max-Age=0; Path=/; Secure; HttpOnly');
      return h;
    };

    it.each(['email-code/verify', 'email-code/sign-up'])(
      'merges the guest cart after a signed-in answer of %s',
      async (tail) => {
        const urls: string[] = [];
        const upstream = vi.fn<typeof fetch>((url) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          urls.push(href);
          return Promise.resolve(
            href.endsWith('/cart/merge')
              ? new Response('{"merged":1}', { status: 200, headers: mergeHeaders() })
              : new Response('{"code":"signed-in","csrfToken":"csrf-new"}', {
                  status: 200,
                  headers: signedInHeaders(),
                }),
          );
        });
        const answer = await relay(
          config,
          post(`identity/customer/${tail}`, {
            cookie: `__Host-code-customer-AU=${CODE}; __Host-cart-guest-AU=g1`,
          }),
          ['identity', 'customer', ...tail.split('/')],
          upstream,
          quiet,
        );
        expect(urls).toEqual([
          `http://api.test/identity/customer/${tail}`,
          'http://api.test/cart/merge',
        ]);
        const merge = upstream.mock.calls[1]![1]!;
        expect(new Headers(merge.headers).get('cookie')).toBe(
          '__Host-session-customer-AU=sess-new; __Host-cart-guest-AU=g1',
        );
        expect(new Headers(merge.headers).get('x-csrf-token')).toBe('csrf-new');
        const cookies = answer.headers.getSetCookie().map((c) => c.split('=')[0]);
        expect(cookies).toEqual([
          '__Host-session-customer-AU',
          '__Host-code-customer-AU',
          '__Host-cart-guest-AU',
        ]);
      },
    );

    it('does not touch the cart on a welcome-required answer', async () => {
      const upstream = vi.fn<typeof fetch>(() =>
        Promise.resolve(
          new Response('{"code":"welcome-required","email":"a@b.co","windowSeconds":1800}', {
            status: 200,
          }),
        ),
      );
      const logged: unknown[] = [];
      await relay(
        config,
        post('identity/customer/email-code/verify', {
          cookie: `__Host-code-customer-AU=${CODE}; __Host-cart-guest-AU=g1`,
        }),
        ['identity', 'customer', 'email-code', 'verify'],
        upstream,
        (line) => logged.push(line),
      );
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(logged).toEqual([]);
    });
  });
});
