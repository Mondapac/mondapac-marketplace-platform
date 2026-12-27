import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { sessionGetWith } from '../src/storefront/session.ts';
import {
  isListPhotoUpload,
  isReviewPhotoUpload,
  LIST_PHOTO_TIMEOUT_MS,
  isSessionPathAllowed,
  MAX_PHOTO_BODY_BYTES,
  earningQuery,
  noticesQuery,
  PHOTO_TIMEOUT_MS,
  PAYMENT_TIMEOUT_MS,
  RELAY_TIMEOUT_MS,
  relaySession,
  upstreamCookie,
  type RelayLog,
} from '../src/storefront/session-relay.ts';

const SECRET = Buffer.alloc(32, 7).toString('base64');
const CONFIG = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU,http://nz.localhost:3003=NZ',
  BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
  BFF_CLIENT_ADDRESS_SECRET: SECRET,
}) as StorefrontApiConfig;

const MARKETS = [
  { marketId: 'AU', host: 'storefront.localhost:3003', origin: 'http://storefront.localhost:3003' },
  { marketId: 'NZ', host: 'nz.localhost:3003', origin: 'http://nz.localhost:3003' },
] as const;

const LINE = '0f8fad5b-d9cb-469f-a165-70867728950e';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string | undefined;
}

/** A fake API: answers by `METHOD path`, records every call. */
function api(answers: Readonly<Record<string, () => Response>>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn((url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    calls.push({
      url,
      method,
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : undefined,
    });
    const answer = answers[`${method} ${new URL(url).pathname.slice(1)}`];
    return Promise.resolve(answer === undefined ? new Response(null, { status: 404 }) : answer());
  });
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function browser(
  market: (typeof MARKETS)[number],
  method: string,
  path: string,
  init: { headers?: Record<string, string>; body?: BodyInit } = {},
): Request {
  const unsafe = method !== 'GET';
  return new Request(`${market.origin}/api/${path}`, {
    method,
    headers: {
      host: market.host,
      'x-mp-client-address': '203.0.113.9',
      ...(unsafe
        ? {
            origin: market.origin,
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          }
        : {}),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: init.body, duplex: 'half' }),
  });
}

const silent: RelayLog = () => undefined;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('storefront session relay: what may cross', () => {
  it('allows only the cart and customer-session paths, each with its own method', () => {
    expect(isSessionPathAllowed('GET', ['cart'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['identity', 'customer', 'session'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['cart', 'items'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['cart', 'merge'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'sign-in'])).toBe(true);
    expect(isSessionPathAllowed('PUT', ['cart', 'items', LINE])).toBe(true);
    expect(isSessionPathAllowed('DELETE', ['cart', 'items', LINE])).toBe(true);
    expect(isSessionPathAllowed('GET', ['cart', 'saved'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['cart', 'saved'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['cart', 'saved', LINE, 'move-to-cart'])).toBe(true);
    expect(isSessionPathAllowed('DELETE', ['cart', 'saved', LINE])).toBe(true);

    expect(isSessionPathAllowed('POST', ['orders', 'delivery-quotes'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['orders', 'delivery-quotes'])).toBe(false);
    // Pay: POST only (the hosted Checkout route is gone).
    expect(isSessionPathAllowed('POST', ['orders', 'checkout'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['orders', 'pay'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['orders', 'pay'])).toBe(false);
    // The code before store credit is spent: ask and check, POST only.
    const confirmation = ['identity', 'customer', 'credit-confirmation'];
    expect(isSessionPathAllowed('POST', confirmation)).toBe(true);
    expect(isSessionPathAllowed('POST', [...confirmation, 'verify'])).toBe(true);
    expect(isSessionPathAllowed('GET', confirmation)).toBe(false);
    expect(isSessionPathAllowed('POST', [...confirmation, 'verify', 'x'])).toBe(false);
    // The checkout summary (BUG-054): POST only.
    expect(isSessionPathAllowed('POST', ['orders', 'summary'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['orders', 'summary'])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['orders', 'checkout'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['orders'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['cart'])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['cart', 'items', 'not-a-uuid'])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['cart', 'items', LINE, 'x'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['identity', 'seller', 'session'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['identity', 'customer', 'change-password'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['ordering', 'orders'])).toBe(false);
    expect(isSessionPathAllowed('PATCH', ['cart', 'items', LINE])).toBe(false);
    expect(isSessionPathAllowed('GET', ['cart', 'saved', LINE])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['cart', 'saved', LINE])).toBe(false);
    expect(isSessionPathAllowed('POST', ['cart', 'saved', 'not-a-uuid', 'move-to-cart'])).toBe(
      false,
    );
    expect(isSessionPathAllowed('DELETE', ['cart', 'saved'])).toBe(false);
  });

  it("allows reading one of the buyer's own orders, and nothing else on it (BUG-044)", () => {
    expect(isSessionPathAllowed('GET', ['orders', LINE])).toBe(true);
    expect(isSessionPathAllowed('GET', ['orders', LINE.toUpperCase()])).toBe(true);
    expect(isSessionPathAllowed('GET', ['orders'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['orders', 'not-a-uuid'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['orders', LINE, 'document'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['orders', LINE])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['orders', LINE])).toBe(false);
    expect(isSessionPathAllowed('PATCH', ['orders', LINE])).toBe(false);
    expect(isSessionPathAllowed('DELETE', ['orders', LINE])).toBe(false);
  });

  it.each(MARKETS)(
    "passes only the status and references of the buyer's own order to the browser, and logs no order id ($marketId)",
    async (market) => {
      const full = {
        orderId: LINE,
        status: 'pending-payment',
        paymentState: 'authorised',
        shipTo: { recipientFirstName: 'Sam', line1: '1 Hidden St', phone: '+61400000000' },
        sellerOrders: [{ lines: [{ productName: 'Brisket' }] }],
      };
      const { calls, fetchImpl } = api({
        [`GET orders/${LINE}`]: () =>
          new Response(JSON.stringify(full), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      });
      const response = await relaySession(
        CONFIG,
        browser(market, 'GET', `orders/${LINE}`, { headers: { 'sec-fetch-site': 'same-origin' } }),
        ['orders', LINE],
        fetchImpl,
        silent,
      );
      expect(calls).toHaveLength(1);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('{"status":"pending-payment"}');

      // BUG-059: the order's references cross too (the confirmation page reads them late), and
      // only they: each part keeps its seller id and reference, nothing else of it.
      const SELLER = '3a1c2b4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
      const referenced = api({
        [`GET orders/${LINE}`]: () =>
          Response.json({
            ...full,
            status: 'confirmed',
            reference: 'MP-4MJB-AYT7',
            sellerOrders: [
              {
                sellerOrderId: LINE,
                sellerId: SELLER,
                reference: 'MP-4MJB-AYT7-1',
                lines: [{ productName: 'Brisket' }],
                pickupCode: '123456',
              },
              // Parts not in the API's shape are dropped, never passed on as they came.
              { sellerId: 'not-a-uuid', reference: 'MP-4MJB-AYT7-2' },
              { sellerId: SELLER, reference: '<b>x</b>' },
              'odd',
            ],
          }),
      });
      const withRefs = await relaySession(
        CONFIG,
        browser(market, 'GET', `orders/${LINE}`, { headers: { 'sec-fetch-site': 'same-origin' } }),
        ['orders', LINE],
        referenced.fetchImpl,
        silent,
      );
      expect(await withRefs.json()).toEqual({
        status: 'confirmed',
        reference: 'MP-4MJB-AYT7',
        sellerOrders: [{ sellerId: SELLER, reference: 'MP-4MJB-AYT7-1' }],
      });
      // A reference not in the API's shape is not passed on, nor are its parts.
      const badRef = await relaySession(
        CONFIG,
        browser(market, 'GET', `orders/${LINE}`, { headers: { 'sec-fetch-site': 'same-origin' } }),
        ['orders', LINE],
        api({
          [`GET orders/${LINE}`]: () =>
            Response.json({
              status: 'confirmed',
              reference: 'MP-<x>',
              sellerOrders: [{ sellerId: SELLER, reference: 'MP-4MJB-AYT7-1' }],
            }),
        }).fetchImpl,
        silent,
      );
      expect(await badRef.text()).toBe('{"status":"confirmed"}');

      // A status it does not know is not passed on either; an error answer stays as it was.
      const odd = api({
        [`GET orders/${LINE}`]: () =>
          new Response(JSON.stringify({ ...full, status: '<b>x</b>' }), { status: 200 }),
      });
      const cut = await relaySession(
        CONFIG,
        browser(market, 'GET', `orders/${LINE}`, { headers: { 'sec-fetch-site': 'same-origin' } }),
        ['orders', LINE],
        odd.fetchImpl,
        silent,
      );
      expect(await cut.text()).toBe('{}');
      const logged: unknown[] = [];
      const missing = await relaySession(
        CONFIG,
        browser(market, 'GET', `orders/${LINE}`, { headers: { 'sec-fetch-site': 'same-origin' } }),
        ['orders', LINE],
        api({}).fetchImpl,
        (entry) => logged.push(entry),
      );
      expect(missing.status).toBe(404);
      expect(JSON.stringify(logged)).not.toContain(LINE);
      expect(JSON.stringify(logged)).toContain('orders/:id');
    },
  );

  it('allows Create account, "send it again" and the password rule, each with its own method', () => {
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'sign-up'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'verification-email'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['identity', 'customer', 'password-rules'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['identity', 'customer', 'sign-up'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'password-rules'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['identity', 'seller', 'sign-up'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'sign-up', 'x'])).toBe(false);
  });

  it('allows Forgot password and the reset with the link, by POST only and for customers only', () => {
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'password-reset-email'])).toBe(
      true,
    );
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'reset-password'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['identity', 'customer', 'reset-password'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['identity', 'seller', 'reset-password'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['identity', 'admin', 'password-reset-email'])).toBe(false);
  });

  it('allows confirming a new email with the mailed link, by POST only and for customers only', () => {
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'email-change', 'confirm'])).toBe(
      true,
    );
    expect(isSessionPathAllowed('GET', ['identity', 'customer', 'email-change', 'confirm'])).toBe(
      false,
    );
    expect(isSessionPathAllowed('POST', ['identity', 'customer', 'email-change'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['identity', 'seller', 'email-change', 'confirm'])).toBe(
      false,
    );
  });

  it("allows only the buyer's own reviews routes, each with its own method", () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(isSessionPathAllowed('GET', ['reviews', 'me'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['reviews', 'me', 'to-review'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['reviews', 'products'])).toBe(true);
    expect(isSessionPathAllowed('PATCH', ['reviews', 'products', ID])).toBe(true);
    expect(isSessionPathAllowed('DELETE', ['reviews', 'products', ID])).toBe(true);
    expect(isSessionPathAllowed('POST', ['reviews', 'seller-orders', ID, 'rating'])).toBe(true);
    expect(isSessionPathAllowed('PUT', ['reviews', 'products', ID, 'helpful'])).toBe(true);
    expect(isSessionPathAllowed('DELETE', ['reviews', 'products', ID, 'helpful'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['reviews', 'products', ID, 'helpful'])).toBe(false);

    // The admin routes, the public reads and the other methods do not cross.
    expect(isSessionPathAllowed('GET', ['reviews', 'admin', 'settings'])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['reviews', 'admin', 'settings'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['reviews', 'products', ID])).toBe(false);
    expect(isSessionPathAllowed('GET', ['reviews', 'sellers', ID, 'summary'])).toBe(false);
    expect(isSessionPathAllowed('PATCH', ['reviews', 'products', 'not-a-uuid'])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['reviews', 'products', ID])).toBe(false);
    expect(isSessionPathAllowed('POST', ['reviews', 'products', ID])).toBe(false);
  });

  it("allows only the buyer's own review photo routes (reviews v2 phase 6)", () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const PHOTO = '0190a000-0000-7000-8000-0000000000f1';
    expect(isSessionPathAllowed('POST', ['reviews', 'products', ID, 'photos'])).toBe(true);
    expect(isSessionPathAllowed('DELETE', ['reviews', 'products', ID, 'photos', PHOTO])).toBe(true);
    expect(isSessionPathAllowed('GET', ['reviews', 'me', 'photos', PHOTO, 'thumb'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['reviews', 'me', 'photos', PHOTO, 'large'])).toBe(true);
    // Another size, a bad id, the admin and public photo routes and other methods do not cross.
    expect(isSessionPathAllowed('GET', ['reviews', 'me', 'photos', PHOTO, 'medium'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['reviews', 'me', 'photos', 'x', 'thumb'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['reviews', 'products', ID, 'photos'])).toBe(false);
    expect(isSessionPathAllowed('PUT', ['reviews', 'products', ID, 'photos'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['reviews', 'products', ID, 'photos', PHOTO])).toBe(false);
    expect(
      isSessionPathAllowed('GET', ['reviews', 'admin', 'moderation', 'photos', PHOTO, 'large']),
    ).toBe(false);
    expect(isSessionPathAllowed('GET', ['reviews', 'public-photos', 'AU', PHOTO, 'large'])).toBe(
      false,
    );
    expect(isReviewPhotoUpload('POST', ['reviews', 'products', ID, 'photos'])).toBe(true);
    expect(isReviewPhotoUpload('PATCH', ['reviews', 'products', ID])).toBe(false);
    expect(isReviewPhotoUpload('POST', ['reviews', 'products', 'x', 'photos'])).toBe(false);
  });

  it("allows only the buyer's own notices routes, each with its own method (reviews v2 phase 5)", () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(isSessionPathAllowed('GET', ['notifications', 'me', 'notices'])).toBe(true);
    expect(isSessionPathAllowed('GET', ['notifications', 'me', 'notices', 'unread-count'])).toBe(
      true,
    );
    expect(isSessionPathAllowed('POST', ['notifications', 'me', 'notices', 'read-all'])).toBe(true);
    expect(isSessionPathAllowed('POST', ['notifications', 'me', 'notices', ID, 'read'])).toBe(true);
    // The panels' notices, other methods and a bad id do not cross.
    expect(isSessionPathAllowed('GET', ['notifications', 'seller', 'notices'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['notifications', 'admin', 'notices'])).toBe(false);
    expect(isSessionPathAllowed('POST', ['notifications', 'me', 'notices'])).toBe(false);
    expect(isSessionPathAllowed('GET', ['notifications', 'me', 'notices', 'read-all'])).toBe(false);
    expect(
      isSessionPathAllowed('POST', ['notifications', 'me', 'notices', 'not-a-uuid', 'read']),
    ).toBe(false);
  });

  it("allows only the buyer's own notification devices, each route with its method (PR 5.5)", () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const own = ['notifications', 'me', 'push'];
    for (const [method, route] of [
      ['GET', own],
      ['DELETE', own],
      ['POST', [...own, 'devices']],
      ['POST', [...own, 'devices', 'confirm']],
      ['DELETE', [...own, 'devices', ID]],
    ] as const) {
      expect(isSessionPathAllowed(method, route)).toBe(true);
    }
    for (const [method, route] of [
      ['POST', own],
      ['PUT', own],
      ['GET', [...own, 'devices']],
      ['DELETE', [...own, 'devices']],
      ['DELETE', [...own, 'devices', 'confirm']],
      ['POST', [...own, 'devices', ID]],
      ['GET', ['notifications', 'seller', 'push']],
      ['POST', ['notifications', 'seller', 'push', 'devices']],
    ] as const) {
      expect(isSessionPathAllowed(method, route)).toBe(false);
    }
  });

  it('passes on only a well shaped notices query', () => {
    const base = 'https://shop.example/api/notifications/me/notices';
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(noticesQuery(`${base}?before=${ID}&show=all`)).toBe(`?before=${ID}&show=all`);
    expect(noticesQuery(`${base}?before=x&show=everything&other=1`)).toBe('');
    expect(noticesQuery(base)).toBe('');
    expect(earningQuery(`${base}?shops=${ID},${ID}&other=1`)).toBe(`?shops=${ID},${ID}`);
    expect(earningQuery(`${base}?shops=${ID},x`)).toBe('');
    expect(earningQuery(base)).toBe('');
  });

  it("allows the buyer's own cancel route for one seller part, POST only", () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const PART = '6f1c2f4e-0d1b-4b43-9a53-2d2c5f2b9a10';
    const route = ['orders', ID, 'seller-orders', PART, 'cancel'];
    expect(isSessionPathAllowed('POST', route)).toBe(true);
    expect(isSessionPathAllowed('GET', route)).toBe(false);
    expect(isSessionPathAllowed('PUT', route)).toBe(false);
    expect(isSessionPathAllowed('DELETE', route)).toBe(false);
    expect(
      isSessionPathAllowed('POST', ['orders', 'not-a-uuid', 'seller-orders', PART, 'cancel']),
    ).toBe(false);
    expect(isSessionPathAllowed('POST', ['orders', ID, 'seller-orders', '..', 'cancel'])).toBe(
      false,
    );
    // The seller's own reject and accept routes never cross.
    expect(isSessionPathAllowed('POST', ['seller', 'orders', ID, 'reject'])).toBe(false);
  });

  it("allows the buyer's own Get a new code route for one pickup part, POST only (BUG-050)", () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
    const route = ['orders', ID, 'pickup', SELLER, 'regenerate'];
    expect(isSessionPathAllowed('POST', route)).toBe(true);
    expect(isSessionPathAllowed('GET', route)).toBe(false);
    expect(isSessionPathAllowed('PUT', route)).toBe(false);
    expect(
      isSessionPathAllowed('POST', ['orders', 'not-a-uuid', 'pickup', SELLER, 'regenerate']),
    ).toBe(false);
    expect(isSessionPathAllowed('POST', ['orders', ID, 'pickup', '..', 'regenerate'])).toBe(false);
    // The seller's and the admin's code routes never cross.
    expect(isSessionPathAllowed('POST', ['seller', 'orders', ID, 'confirm-pickup'])).toBe(false);
    expect(
      isSessionPathAllowed('POST', [
        'admin',
        'orders',
        ID,
        'seller-orders',
        SELLER,
        'pickup-code',
        'reissue',
      ]),
    ).toBe(false);
  });

  it('allows reading and changing the marketing email consent, and nothing else on it', () => {
    const own = ['customers', 'me', 'email-preferences'];
    expect(isSessionPathAllowed('GET', own)).toBe(true);
    expect(isSessionPathAllowed('PUT', own)).toBe(true);
    for (const method of ['POST', 'PATCH', 'DELETE'])
      expect(isSessionPathAllowed(method, own)).toBe(false);
  });

  it("allows only the buyer's own account deletion routes, each with its own method", () => {
    const own = ['customers', 'me'];
    expect(isSessionPathAllowed('GET', [...own, 'account-deletion'])).toBe(true);
    expect(isSessionPathAllowed('GET', [...own, 'deletion-requests', 'current'])).toBe(true);
    expect(isSessionPathAllowed('POST', [...own, 'deletion-requests'])).toBe(true);
    expect(isSessionPathAllowed('DELETE', [...own, 'deletion-requests', 'current'])).toBe(true);

    expect(isSessionPathAllowed('POST', [...own, 'account-deletion'])).toBe(false);
    expect(isSessionPathAllowed('PUT', [...own, 'account-deletion'])).toBe(false);
    expect(isSessionPathAllowed('GET', [...own, 'deletion-requests'])).toBe(false);
    expect(isSessionPathAllowed('POST', [...own, 'deletion-requests', 'current'])).toBe(false);
    expect(isSessionPathAllowed('DELETE', [...own, 'deletion-requests'])).toBe(false);
    expect(isSessionPathAllowed('DELETE', [...own, 'account-deletion'])).toBe(false);
    expect(
      isSessionPathAllowed('DELETE', ['customers', 'admin', 'account-deletion-settings']),
    ).toBe(false);
    expect(isSessionPathAllowed('GET', ['customers', 'admin', 'account-deletion-requests'])).toBe(
      false,
    );
  });

  it.each(MARKETS)(
    'answers 404 for a path off the list, without calling the API ($marketId)',
    async (market) => {
      const { calls, fetchImpl } = api({});
      const response = await relaySession(
        CONFIG,
        browser(market, 'GET', 'identity/customer/account'),
        ['identity', 'customer', 'account'],
        fetchImpl,
        silent,
      );
      expect(response.status).toBe(404);
      expect(calls).toHaveLength(0);
    },
  );

  it('answers 404 for a host that is not listed and 503 while the API is off', async () => {
    const { calls, fetchImpl } = api({});
    const unknown = new Request('http://evil.localhost:3003/api/cart', {
      headers: { host: 'evil.localhost:3003' },
    });
    expect((await relaySession(CONFIG, unknown, ['cart'], fetchImpl, silent)).status).toBe(404);
    const off = await relaySession(null, browser(MARKETS[0], 'GET', 'cart'), ['cart'], fetchImpl);
    expect(off.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it.each(MARKETS)(
    'sends only the Market session and guest-cart cookies, with the Market and signed address ($marketId)',
    async (market) => {
      const { calls, fetchImpl } = api({ 'GET cart': () => Response.json({ lineCount: 2 }) });
      const other = market.marketId === 'AU' ? 'NZ' : 'AU';
      await relaySession(
        CONFIG,
        browser(market, 'GET', 'cart', {
          headers: {
            cookie: [
              `sf-consent=v1.granted`,
              `__Host-session-customer-${market.marketId}=s1`,
              `__Host-session-customer-${other}=elsewhere`,
              `__Host-engagement-guest-${market.marketId}=e1`,
              `__Host-cart-guest-${market.marketId}=g1`,
              `__Host-session-seller-${market.marketId}=seller`,
            ].join('; '),
            'x-forwarded-for': '198.51.100.1',
          },
        }),
        ['cart'],
        fetchImpl,
        silent,
      );
      expect(calls).toHaveLength(1);
      const sent = calls[0] as Call;
      expect(sent.url).toBe('http://localhost:3000/cart');
      expect(sent.headers.get('cookie')).toBe(
        `__Host-session-customer-${market.marketId}=s1; __Host-cart-guest-${market.marketId}=g1`,
      );
      expect(sent.headers.get('x-market-id')).toBe(market.marketId);
      expect(sent.headers.get('x-client-address')).toMatch(/^v1;k=storefront;/u);
      expect(sent.headers.has('x-forwarded-for')).toBe(false);
      expect(sent.headers.has('x-mp-client-address')).toBe(false);
    },
  );

  it('sends no cookie header when the browser has neither cookie', () => {
    expect(upstreamCookie('sf-consent=v1; theme=b', 'AU')).toBeNull();
    expect(upstreamCookie(null, 'AU')).toBeNull();
  });

  it('drops a pair without a name or an equals sign, and keeps a repeated name repeated', () => {
    expect(upstreamCookie('__Host-cart-guest-AU; =__Host-cart-guest-AU=x', 'AU')).toBeNull();
    expect(upstreamCookie('__Host-cart-guest-AU=a; __Host-cart-guest-AU=b', 'AU')).toBe(
      '__Host-cart-guest-AU=a; __Host-cart-guest-AU=b',
    );
  });

  it.each([
    ['same-origin', 200],
    ['none', 200],
    [undefined, 200],
    ['same-site', 403],
    ['cross-site', 403],
  ])('a read with Sec-Fetch-Site %s answers %i', async (site, status) => {
    const { fetchImpl } = api({ 'GET cart': () => Response.json({ lineCount: 0 }) });
    const response = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'GET', 'cart', {
        headers: site === undefined ? {} : { 'sec-fetch-site': site },
      }),
      ['cart'],
      fetchImpl,
      silent,
    );
    expect(response.status).toBe(status);
  });

  it.each(MARKETS)(
    'passes back only the Set-Cookie of the two cookies, never cached ($marketId)',
    async (market) => {
      const { fetchImpl } = api({
        'GET cart': () => {
          const headers = new Headers({ 'content-type': 'application/json', 'x-powered-by': 'x' });
          headers.append('set-cookie', `__Host-cart-guest-${market.marketId}=; Max-Age=0; Path=/`);
          headers.append('set-cookie', 'tracker=1; Path=/');
          headers.append('set-cookie', `__Host-session-admin-${market.marketId}=a; Path=/`);
          return new Response('{"lineCount":0}', { status: 200, headers });
        },
      });
      const response = await relaySession(
        CONFIG,
        browser(market, 'GET', 'cart'),
        ['cart'],
        fetchImpl,
        silent,
      );
      expect(response.headers.getSetCookie()).toEqual([
        `__Host-cart-guest-${market.marketId}=; Max-Age=0; Path=/`,
      ]);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.has('x-powered-by')).toBe(false);
      expect(await response.json()).toEqual({ lineCount: 0 });
    },
  );

  it('refuses a request that carries an Authorization header', async () => {
    const { calls, fetchImpl } = api({});
    const response = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'GET', 'cart', { headers: { authorization: 'Bearer x' } }),
      ['cart'],
      fetchImpl,
      silent,
    );
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe('storefront session relay: writes', () => {
  const add = JSON.stringify({ offerId: LINE, variantId: LINE, quantity: 1 });

  it.each(MARKETS)(
    'passes a same-origin write with its CSRF token and origin headers ($marketId)',
    async (market) => {
      const { calls, fetchImpl } = api({ 'POST cart/items': () => Response.json({ ok: true }) });
      const response = await relaySession(
        CONFIG,
        browser(market, 'POST', 'cart/items', {
          headers: { 'x-csrf-token': 'csrf-1' },
          body: add,
        }),
        ['cart', 'items'],
        fetchImpl,
        silent,
      );
      expect(response.status).toBe(200);
      const sent = calls[0] as Call;
      expect(sent.method).toBe('POST');
      expect(sent.body).toBe(add);
      expect(sent.headers.get('x-csrf-token')).toBe('csrf-1');
      expect(sent.headers.get('origin')).toBe(market.origin);
      expect(sent.headers.get('sec-fetch-site')).toBe('same-origin');
    },
  );

  it.each([
    ['a cross-site request', { 'sec-fetch-site': 'cross-site' }],
    ['a same-site request', { 'sec-fetch-site': 'same-site' }],
    ['another origin', { origin: 'http://nz.localhost:3003' }],
    ['the same host on another scheme', { origin: 'https://storefront.localhost:3003' }],
  ])('refuses %s with request.csrf before the API is called', async (_label, headers) => {
    const { calls, fetchImpl } = api({});
    const response = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'cart/items', { headers, body: add }),
      ['cart', 'items'],
      fetchImpl,
      silent,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ statusCode: 403, code: 'request.csrf' });
    expect(calls).toHaveLength(0);
  });

  it('refuses a write without origin headers', async () => {
    const { calls, fetchImpl } = api({});
    const request = new Request('http://storefront.localhost:3003/api/cart/items', {
      method: 'POST',
      headers: { host: 'storefront.localhost:3003', 'content-type': 'application/json' },
      body: add,
    });
    const response = await relaySession(CONFIG, request, ['cart', 'items'], fetchImpl, silent);
    expect(response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('refuses a body over 16 KiB, declared or streamed', async () => {
    const { calls, fetchImpl } = api({});
    const big = 'x'.repeat(16 * 1024 + 1);
    const declared = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'cart/items', {
        headers: { 'content-length': String(big.length) },
        body: big,
      }),
      ['cart', 'items'],
      fetchImpl,
      silent,
    );
    expect(declared.status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const streamed = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'cart/items', { body: stream }),
      ['cart', 'items'],
      fetchImpl,
      silent,
    );
    expect(streamed.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it('answers 503 when the API cannot be reached, and logs no cookie', async () => {
    const lines: Record<string, string | number>[] = [];
    const fetchImpl = vi.fn(() => Promise.reject(new Error('down'))) as unknown as typeof fetch;
    const response = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'GET', 'cart', { headers: { cookie: '__Host-cart-guest-AU=secret' } }),
      ['cart'],
      fetchImpl,
      (line) => lines.push(line),
    );
    expect(response.status).toBe(503);
    expect(JSON.stringify(lines)).not.toContain('secret');
  });
});

describe('storefront session relay: a Pay whose answer is lost (BUG-041)', () => {
  const payBody = JSON.stringify({ addressId: LINE, confirmationToken: 'ctoken_1' });
  const pay = () => browser(MARKETS[0], 'POST', 'orders/pay', { body: payBody });

  it('answers 504 payment.outcome-unknown, never "unavailable", when Pay timed out or the API dropped', async () => {
    for (const failure of [
      new DOMException('The operation timed out.', 'TimeoutError'),
      new TypeError('fetch failed'),
    ]) {
      const fetchImpl = vi.fn(() => Promise.reject(failure)) as unknown as typeof fetch;
      const response = await relaySession(CONFIG, pay(), ['orders', 'pay'], fetchImpl, silent);
      expect(response.status).toBe(504);
      expect(await response.json()).toMatchObject({ code: 'payment.outcome-unknown' });
    }
  });

  it('tells Pay the campaign link only of a buyer who agreed, from our own cookies', async () => {
    const LINK = 'eid-bread.1766570400';
    const headerOf = async (cookie: string, target = 'orders/pay', gpc = false) => {
      const { calls, fetchImpl } = api({
        'POST orders/pay': () => Response.json({}),
        'POST orders/summary': () => Response.json({}),
      });
      const asked = browser(MARKETS[0], 'POST', target, { body: payBody });
      const headers = new Headers(asked.headers);
      headers.set('cookie', cookie);
      headers.set('campaign-link', 'forged-link.1766570400');
      if (gpc) headers.set('sec-gpc', '1');
      const request = new Request(asked.url, { method: 'POST', headers, body: payBody });
      await relaySession(CONFIG, request, target.split('/'), fetchImpl, silent);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.headers.get('cookie')).toBeNull();
      return calls[0]?.headers.get('campaign-link');
    };
    const agreed = `sf-consent=v2.p0.a0.c1; sf-campaign=${LINK}`;
    expect(await headerOf(agreed)).toBe(LINK);
    for (const consent of ['v2.p1.a1', 'v2.p1.a1.c0', 'v1.p1'])
      expect(await headerOf(`sf-consent=${consent}; sf-campaign=${LINK}`)).toBeNull();
    expect(await headerOf('sf-consent=v2.p0.a0.c1; sf-campaign=x')).toBeNull();
    expect(await headerOf('sf-consent=v2.p0.a0.c1')).toBeNull();
    expect(await headerOf(agreed, 'orders/summary')).toBeNull();
    expect(await headerOf(agreed, 'orders/pay', true)).toBeNull();
  });

  it('answers 504 when the API answered Pay but the body was lost on the way', async () => {
    const broken = new ReadableStream({
      start(controller) {
        controller.error(new Error('reset'));
      },
    });
    const fetchImpl = vi.fn(() =>
      Promise.resolve(new Response(broken, { status: 200 })),
    ) as unknown as typeof fetch;
    const response = await relaySession(CONFIG, pay(), ['orders', 'pay'], fetchImpl, silent);
    expect(response.status).toBe(504);
  });

  it('takes a photo body up to 3 MiB on the photo route only, and waits 20 s for it', async () => {
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const photoPath = ['reviews', 'products', ID, 'photos'];
    const data = JSON.stringify({ data: 'A'.repeat(2 * 1024 * 1024) });
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { calls, fetchImpl } = api({
      [`POST reviews/products/${ID}/photos`]: () => Response.json({ id: ID }, { status: 201 }),
    });
    const sent = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', photoPath.join('/'), {
        headers: { 'x-csrf-token': 'csrf-1' },
        body: data,
      }),
      photoPath,
      fetchImpl,
      silent,
    );
    expect(sent.status).toBe(201);
    expect((calls[0] as Call).body).toBe(data);
    expect(timeout.mock.calls.at(-1)?.[0]).toBe(PHOTO_TIMEOUT_MS);
    const over = 'x'.repeat(MAX_PHOTO_BODY_BYTES + 1);
    const tooBig = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', photoPath.join('/'), { body: over }),
      photoPath,
      fetchImpl,
      silent,
    );
    expect(tooBig.status).toBe(413);
    // The same 2 MB on any other write is refused before the API is called.
    const elsewhere = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', `reviews/products/${ID}/report`, { body: data }),
      ['reviews', 'products', ID, 'report'],
      fetchImpl,
      silent,
    );
    expect(elsewhere.status).toBe(413);
    expect(calls).toHaveLength(1);
  });

  it('takes the photo body on the assistant list photo route too, and waits 40 s for it', async () => {
    const path = ['assistant', 'list-photos'];
    expect(isListPhotoUpload('POST', path)).toBe(true);
    expect(isListPhotoUpload('GET', path)).toBe(false);
    expect(isListPhotoUpload('POST', ['assistant', 'list-photos', 'x'])).toBe(false);
    expect(isSessionPathAllowed('POST', path)).toBe(true);
    expect(isSessionPathAllowed('GET', path)).toBe(false);
    const data = JSON.stringify({ data: 'A'.repeat(2 * 1024 * 1024) });
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { calls, fetchImpl } = api({
      'POST assistant/list-photos': () => Response.json({ items: [], truncated: false }),
    });
    const sent = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', path.join('/'), { body: data }),
      path,
      fetchImpl,
      silent,
    );
    expect(sent.status).toBe(200);
    expect((calls[0] as Call).body).toBe(data);
    expect(timeout.mock.calls.at(-1)?.[0]).toBe(LIST_PHOTO_TIMEOUT_MS);
    const tooBig = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', path.join('/'), { body: 'x'.repeat(MAX_PHOTO_BODY_BYTES + 1) }),
      path,
      fetchImpl,
      silent,
    );
    expect(tooBig.status).toBe(413);
    // An assistant message is still held to the small body.
    const CONVERSATION = '0192f000-0000-7000-8000-00000000000a';
    const message = ['assistant', 'conversations', CONVERSATION, 'messages'];
    const elsewhere = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', message.join('/'), { body: data }),
      message,
      fetchImpl,
      silent,
    );
    expect(elsewhere.status).toBe(413);
    expect(calls).toHaveLength(1);
  });

  it('waits a minute for Pay and 5 s for the other routes, the summary included', async () => {
    expect(PAYMENT_TIMEOUT_MS).toBe(60_000);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { fetchImpl } = api({
      'POST orders/pay': () => Response.json({}),
      'POST orders/summary': () => Response.json({}),
      'GET cart': () => Response.json({}),
    });
    await relaySession(CONFIG, pay(), ['orders', 'pay'], fetchImpl, silent);
    await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'orders/summary', { body: payBody }),
      ['orders', 'summary'],
      fetchImpl,
      silent,
    );
    await relaySession(CONFIG, browser(MARKETS[0], 'GET', 'cart'), ['cart'], fetchImpl, silent);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([
      PAYMENT_TIMEOUT_MS,
      RELAY_TIMEOUT_MS,
      RELAY_TIMEOUT_MS,
    ]);
  });

  it('keeps 503 for a route that moves no money (the summary), whether the API dropped or the body broke', async () => {
    const broken = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('reset'));
          },
        }),
        { status: 200 },
      );
    const brokenImpl = vi.fn(() => Promise.resolve(broken())) as unknown as typeof fetch;
    const brokenAnswer = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'orders/summary', { body: payBody }),
      ['orders', 'summary'],
      brokenImpl,
      silent,
    );
    expect(brokenAnswer.status).toBe(503);
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError('down'))) as unknown as typeof fetch;
    const summary = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'orders/summary', { body: payBody }),
      ['orders', 'summary'],
      fetchImpl,
      silent,
    );
    expect(summary.status).toBe(503);
  });

  it.each(MARKETS)(
    'no longer relays the removed hosted Checkout route ($marketId)',
    async (market) => {
      const { calls, fetchImpl } = api({ 'POST orders/checkout': () => Response.json({}) });
      expect(isSessionPathAllowed('POST', ['orders', 'checkout'])).toBe(false);
      const response = await relaySession(
        CONFIG,
        browser(market, 'POST', 'orders/checkout', { body: payBody }),
        ['orders', 'checkout'],
        fetchImpl,
        silent,
      );
      expect(response.status).toBe(404);
      expect(calls).toHaveLength(0);
    },
  );
});

describe('storefront session relay: guest cart merge after sign-in', () => {
  const signIn = JSON.stringify({ email: 'buyer@example.test', password: 'pw' });

  function signedIn(marketId: string): Response {
    const headers = new Headers({ 'content-type': 'application/json' });
    headers.append(
      'set-cookie',
      `__Host-session-customer-${marketId}=new-token; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
    return new Response(JSON.stringify({ code: 'signed-in', csrfToken: 'csrf-new' }), {
      status: 200,
      headers,
    });
  }

  it.each(MARKETS)(
    'merges the guest cart into the new session and returns both cookies ($marketId)',
    async (market) => {
      const { calls, fetchImpl } = api({
        'POST identity/customer/sign-in': () => signedIn(market.marketId),
        'POST cart/merge': () => {
          const headers = new Headers({ 'content-type': 'application/json' });
          headers.append(
            'set-cookie',
            `__Host-cart-guest-${market.marketId}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`,
          );
          return new Response('{"merged":2,"clamped":[],"notAdded":[]}', { headers });
        },
      });
      const response = await relaySession(
        CONFIG,
        browser(market, 'POST', 'identity/customer/sign-in', {
          headers: { cookie: `sf-consent=v1; __Host-cart-guest-${market.marketId}=guest-token` },
          body: signIn,
        }),
        ['identity', 'customer', 'sign-in'],
        fetchImpl,
        silent,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ code: 'signed-in', csrfToken: 'csrf-new' });
      expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
        'POST /identity/customer/sign-in',
        'POST /cart/merge',
      ]);
      const merge = calls[1] as Call;
      expect(merge.headers.get('cookie')).toBe(
        `__Host-session-customer-${market.marketId}=new-token; __Host-cart-guest-${market.marketId}=guest-token`,
      );
      expect(merge.headers.get('x-csrf-token')).toBe('csrf-new');
      expect(merge.headers.get('origin')).toBe(market.origin);
      expect(merge.headers.get('sec-fetch-site')).toBe('same-origin');
      expect(merge.headers.get('x-market-id')).toBe(market.marketId);
      expect(merge.headers.has('content-type')).toBe(false);
      expect(merge.body).toBeUndefined();
      const cookies = response.headers.getSetCookie();
      expect(cookies).toHaveLength(2);
      expect(cookies[0]).toMatch(
        new RegExp(`^__Host-session-customer-${market.marketId}=new-token;`),
      );
      expect(cookies[1]).toMatch(new RegExp(`^__Host-cart-guest-${market.marketId}=;`));
    },
  );

  it('also merges after the email confirmation link signs in', async () => {
    const { calls, fetchImpl } = api({
      'POST identity/customer/confirm-email': () => signedIn('AU'),
      'POST cart/merge': () => Response.json({ merged: 0 }),
    });
    await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'identity/customer/confirm-email', {
        headers: { cookie: '__Host-cart-guest-AU=guest-token' },
        body: JSON.stringify({ token: 't', password: 'pw' }),
      }),
      ['identity', 'customer', 'confirm-email'],
      fetchImpl,
      silent,
    );
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      '/identity/customer/confirm-email',
      '/cart/merge',
    ]);
  });

  it.each([
    ['refuses', () => Response.json({ code: 'conflict.stale' }, { status: 409 })],
    [
      'fails',
      () => {
        throw new Error('down');
      },
    ],
  ])('keeps the sign-in when the merge %s, and logs it', async (_label, merge) => {
    const lines: Record<string, string | number>[] = [];
    const { fetchImpl } = api({
      'POST identity/customer/sign-in': () => signedIn('AU'),
      'POST cart/merge': merge,
    });
    const response = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'identity/customer/sign-in', {
        headers: { cookie: '__Host-cart-guest-AU=guest-token' },
        body: signIn,
      }),
      ['identity', 'customer', 'sign-in'],
      fetchImpl,
      (line) => lines.push(line),
    );
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toHaveLength(1);
    expect(response.headers.getSetCookie()[0]).toMatch(/^__Host-session-customer-AU=new-token;/u);
    expect(lines.map((line) => line['msg'])).toEqual([
      expect.stringMatching(/^storefront\.session\.merge-(refused|failed)$/u),
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/guest-token|new-token|csrf-new/u);
  });

  it('does not merge without a guest cart, or when the sign-in is refused', async () => {
    const { calls, fetchImpl } = api({
      'POST identity/customer/sign-in': () => signedIn('AU'),
    });
    await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'identity/customer/sign-in', { body: signIn }),
      ['identity', 'customer', 'sign-in'],
      fetchImpl,
      silent,
    );
    expect(calls).toHaveLength(1);

    const refused = api({
      'POST identity/customer/sign-in': () =>
        Response.json({ code: 'credentials.invalid' }, { status: 401 }),
    });
    const response = await relaySession(
      CONFIG,
      browser(MARKETS[0], 'POST', 'identity/customer/sign-in', {
        headers: { cookie: '__Host-cart-guest-AU=guest-token' },
        body: signIn,
      }),
      ['identity', 'customer', 'sign-in'],
      refused.fetchImpl,
      silent,
    );
    expect(response.status).toBe(401);
    expect(refused.calls).toHaveLength(1);
  });
});

describe('storefront session read from a page', () => {
  function serve(status: number, body: unknown) {
    const calls: { url: string; headers: Headers }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        calls.push({ url, headers: new Headers(init.headers) });
        return Promise.resolve(Response.json(body, { status }));
      }),
    );
    return calls;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(MARKETS)('reads with only the two cookies of the Market ($marketId)', async (market) => {
    const calls = serve(200, { lineCount: 3 });
    const read = await sessionGetWith(
      CONFIG,
      new Headers({ host: market.host, 'x-mp-client-address': '203.0.113.9' }),
      `sf-consent=v1; __Host-cart-guest-${market.marketId}=g; __Host-session-admin-${market.marketId}=a`,
      'cart',
    );
    expect(read).toEqual({ kind: 'ok', body: { lineCount: 3 } });
    expect(calls[0]?.url).toBe('http://localhost:3000/cart');
    expect(calls[0]?.headers.get('cookie')).toBe(`__Host-cart-guest-${market.marketId}=g`);
    expect(calls[0]?.headers.get('x-market-id')).toBe(market.marketId);
  });

  it('never logs what a buyer searched for or filters by', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    serve(503, { code: 'search.unavailable' });
    await sessionGetWith(
      CONFIG,
      new Headers({ host: MARKETS[0].host, 'x-mp-client-address': '203.0.113.9' }),
      '__Host-session-customer-AU=s',
      'search/stores/directory/me?q=private-text&following=1',
    );
    const lines = log.mock.calls.map((call) => String(call[0])).join('');
    log.mockRestore();
    expect(lines).toContain('"path":"search/stores/directory/me"');
    expect(lines).not.toMatch(/private-text|following/);
  });

  it('is off while the API is off, and failed for an ended session', async () => {
    expect(await sessionGetWith(null, new Headers(), null, 'cart')).toEqual({ kind: 'off' });
    serve(401, { code: 'session.invalid' });
    const read = await sessionGetWith(
      CONFIG,
      new Headers({ host: MARKETS[0].host, 'x-mp-client-address': '203.0.113.9' }),
      '__Host-session-customer-AU=old',
      'identity/customer/session',
    );
    expect(read).toEqual({ kind: 'failed', status: 401 });
  });
});
