import { describe, expect, it, vi } from 'vitest';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import {
  isSessionPathAllowed,
  personalizationAccepted,
  relaySession,
  type RelayLog,
} from '../src/storefront/session-relay.ts';

// The behaviour route through the buyer site's relay (personal showcases, phase 5): the session
// and the engagement guest cookie cross both ways and nothing else; the relay adds the consent
// header only from the site's own consent cookie; another site never reaches it.

const CONFIG = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU,http://nz.localhost:3003=NZ',
  BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
  BFF_CLIENT_ADDRESS_SECRET: Buffer.alloc(32, 7).toString('base64'),
}) as StorefrontApiConfig;

const MARKETS = [
  { marketId: 'AU', host: 'storefront.localhost:3003', origin: 'http://storefront.localhost:3003' },
  { marketId: 'NZ', host: 'nz.localhost:3003', origin: 'http://nz.localhost:3003' },
] as const;
const silent: RelayLog = () => undefined;
const EVENT = JSON.stringify({
  kind: 'product-viewed',
  productId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
});

function api(answer: () => Response) {
  const calls: { url: string; headers: Headers; body: string | undefined }[] = [];
  const fetchImpl = vi.fn((url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : undefined,
    });
    return Promise.resolve(answer());
  });
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

describe.each(MARKETS)('engagement events relay in $marketId', (market) => {
  const guest = `__Host-engagement-guest-${market.marketId}`;
  const session = `__Host-session-customer-${market.marketId}`;
  const cart = `__Host-cart-guest-${market.marketId}`;
  const post = (cookie: string, extra: Record<string, string> = {}) =>
    new Request(`${market.origin}/api/engagement/events`, {
      method: 'POST',
      headers: {
        host: market.host,
        'x-mp-client-address': '203.0.113.9',
        origin: market.origin,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        cookie,
        ...extra,
      },
      body: EVENT,
    });

  it('allows the route for POST only', () => {
    expect(isSessionPathAllowed('POST', ['engagement', 'events'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['engagement', 'events'])).toBe(false);
  });

  it('passes the session and the guest cookie, never the cart, and adds consent from sf-consent', async () => {
    const { calls, fetchImpl } = api(
      () =>
        new Response(JSON.stringify({ recorded: true }), {
          status: 200,
          headers: [
            ['content-type', 'application/json'],
            [
              'set-cookie',
              `${guest}=new-token; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`,
            ],
            ['set-cookie', `${cart}=x; Path=/; Secure; HttpOnly; SameSite=Lax`],
            ['set-cookie', `${session}=other; Path=/; Secure; HttpOnly; SameSite=Lax`],
          ],
        }),
    );
    const answer = await relaySession(
      CONFIG,
      post(`sf-consent=v2.p1.a0; ${session}=s1; ${cart}=c1; ${guest}=g1; other=1`, {
        // A consent header from the page is never trusted.
        'engagement-consent': 'granted',
        'sec-gpc': '0',
      }),
      ['engagement', 'events'],
      fetchImpl,
      silent,
    );
    expect(answer.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:3000/engagement/events');
    expect(calls[0]!.headers.get('cookie')).toBe(`${session}=s1; ${guest}=g1`);
    expect(calls[0]!.headers.get('engagement-consent')).toBe('granted');
    expect(calls[0]!.headers.get('x-market-id')).toBe(market.marketId);
    expect(calls[0]!.body).toBe(EVENT);
    // Only the guest cookie comes back; neither the cart's nor the session's.
    expect(answer.headers.getSetCookie()).toEqual([
      `${guest}=new-token; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`,
    ]);
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
  });

  it('sends no consent without Personalization in sf-consent, whatever the page sends', async () => {
    for (const consent of ['', 'sf-consent=v2.p0.a1; ', 'sf-consent=v1.p1; ']) {
      const { calls, fetchImpl } = api(() => new Response('{"recorded":false}', { status: 200 }));
      await relaySession(
        CONFIG,
        post(`${consent}${guest}=g1`, { 'engagement-consent': 'granted' }),
        ['engagement', 'events'],
        fetchImpl,
        silent,
      );
      expect(calls[0]!.headers.has('engagement-consent')).toBe(false);
    }
  });

  it('passes Global Privacy Control on, so the API records nothing', async () => {
    const { calls, fetchImpl } = api(() => new Response('{"recorded":false}', { status: 200 }));
    await relaySession(
      CONFIG,
      post(`sf-consent=v2.p1.a1; ${guest}=g1`, { 'sec-gpc': '1' }),
      ['engagement', 'events'],
      fetchImpl,
      silent,
    );
    expect(calls[0]!.headers.get('sec-gpc')).toBe('1');
    // And no consent goes with it, whatever sf-consent says.
    expect(calls[0]!.headers.has('engagement-consent')).toBe(false);
  });

  it('refuses another site (CSRF), sending nothing', async () => {
    const { calls, fetchImpl } = api(() => new Response('{}', { status: 200 }));
    const crossSite = await relaySession(
      CONFIG,
      post(`sf-consent=v2.p1.a1; ${guest}=g1`, {
        'sec-fetch-site': 'cross-site',
        origin: 'https://evil.example',
      }),
      ['engagement', 'events'],
      fetchImpl,
      silent,
    );
    expect(crossSite.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe('personalizationAccepted', () => {
  it('reads only the current version with Personalization on, once', () => {
    expect(personalizationAccepted('sf-consent=v2.p1.a0')).toBe(true);
    expect(personalizationAccepted('a=1; sf-consent=v2.p1.a1')).toBe(true);
    expect(personalizationAccepted('sf-consent=v2.p0.a1')).toBe(false);
    expect(personalizationAccepted('sf-consent=v1.p1')).toBe(false);
    expect(personalizationAccepted('sf-consent=v2.p1.a0; sf-consent=v2.p1.a0')).toBe(false);
    expect(personalizationAccepted(null)).toBe(false);
  });
});
