import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { parseStorefrontApiConfig } from '../src/storefront/config.ts';

// `POST /api/popup/sign-up-step`: a count without a cookie, and nothing at all under Global Privacy
// Control.

vi.mock('../src/storefront/config.ts', async (original) => {
  const real = await original<{ parseStorefrontApiConfig: typeof parseStorefrontApiConfig }>();
  return {
    ...real,
    storefrontApiConfig: () =>
      real.parseStorefrontApiConfig({
        API_BASE_URL: 'http://localhost:3000',
        STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
        BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
        BFF_CLIENT_ADDRESS_SECRET: Buffer.alloc(32, 7).toString('base64'),
      }),
  };
});
const { POST } = await import('../app/api/popup/sign-up-step/route.ts');

const ORIGIN = 'http://storefront.localhost:3003';
const BODY = JSON.stringify({ arm: 'A', step: 'shown' });
const post = (headers: Record<string, string> = {}) =>
  POST(
    new Request(`${ORIGIN}/api/popup/sign-up-step`, {
      method: 'POST',
      headers: {
        host: 'storefront.localhost:3003',
        origin: ORIGIN,
        'sec-fetch-site': 'same-origin',
        'x-mp-client-address': '203.0.113.9',
        'content-type': 'application/json',
        cookie: '__Host-session-customer-AU=s; __Host-cart-guest-AU=c; sf-consent=v2.p1.a0',
        ...headers,
      },
      body: BODY,
    }),
  );

const upstream = vi.fn<typeof fetch>();
beforeEach(() => {
  upstream.mockReset().mockImplementation(() =>
    Promise.resolve(
      new Response(null, {
        status: 204,
        headers: { 'set-cookie': '__Host-cart-guest-AU=x; Path=/; Secure; HttpOnly' },
      }),
    ),
  );
  vi.stubGlobal('fetch', upstream);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/popup/sign-up-step', () => {
  it('passes the step on with no cookie either way', async () => {
    const answer = await post();
    expect(answer.status).toBe(204);
    expect(answer.headers.getSetCookie()).toEqual([]);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('http://localhost:3000/engagement/sign-up-steps');
    expect(init?.body).toBe(BODY);
    expect(new Headers(init?.headers).has('cookie')).toBe(false);
  });

  it('is answered here under Global Privacy Control', async () => {
    expect((await post({ 'sec-gpc': '1' })).status).toBe(204);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('takes nothing from another site', async () => {
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
});
