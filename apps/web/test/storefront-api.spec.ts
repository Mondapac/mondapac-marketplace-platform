import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  apiGetBytesWith,
  apiGetWith,
  MAIN_READ_TIMEOUT_MS,
  READ_TIMEOUT_MS,
} from '../src/storefront/api.ts';
import { checkDeliveryArea, deliveryAreaAnswer } from '../src/storefront/source.ts';
import {
  assertApiConfiguredInProduction,
  assertClientAddressForwarding,
  parseStorefrontApiConfig,
  storefrontHostFor,
  type StorefrontApiConfig,
} from '../src/storefront/config.ts';

const SECRET = Buffer.alloc(32, 7).toString('base64');
const LOCAL = {
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU,http://nz.localhost:3003=NZ',
};
const SIGNED = {
  ...LOCAL,
  BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
  BFF_CLIENT_ADDRESS_SECRET: SECRET,
};

const config = (env: Readonly<Record<string, string>>) =>
  parseStorefrontApiConfig(env) as StorefrontApiConfig;

const incoming = (values: Readonly<Record<string, string>>) => new Headers(values);

function serve(status = 200, body: unknown = { items: [] }) {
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
  vi.restoreAllMocks();
});

describe('storefront API configuration', () => {
  it('is off while API_BASE_URL is empty, so every page keeps its sample', () => {
    expect(parseStorefrontApiConfig({})).toBeNull();
    expect(parseStorefrontApiConfig({ API_BASE_URL: '  ' })).toBeNull();
  });

  it('maps each listed host to its Market and has no default Market', () => {
    const parsed = config(LOCAL);
    expect(parsed.apiBaseUrl).toBe('http://localhost:3000');
    expect(storefrontHostFor(parsed, 'storefront.localhost:3003')?.marketId).toBe('AU');
    expect(storefrontHostFor(parsed, 'NZ.localhost:3003')?.marketId).toBe('NZ');
    expect(storefrontHostFor(parsed, 'storefront.localhost.:3003')?.marketId).toBe('AU');
    expect(storefrontHostFor(parsed, 'localhost:3003')).toBeUndefined();
    expect(storefrontHostFor(parsed, null)).toBeUndefined();
  });

  it('refuses a malformed configuration at start-up', () => {
    expect(() => parseStorefrontApiConfig({ API_BASE_URL: 'http://localhost:3000' })).toThrow(
      /STOREFRONT_HOSTS is required/,
    );
    expect(() => parseStorefrontApiConfig({ ...LOCAL, API_BASE_URL: 'http://api/v1' })).toThrow(
      /origin with no path/,
    );
    expect(() => parseStorefrontApiConfig({ ...LOCAL, API_BASE_URL: 'ftp://api' })).toThrow(
      /origin with no path/,
    );
    expect(() =>
      parseStorefrontApiConfig({ ...LOCAL, STOREFRONT_HOSTS: 'http://a.localhost=au' }),
    ).toThrow(/not a Market code/);
    expect(() =>
      parseStorefrontApiConfig({ ...LOCAL, STOREFRONT_HOSTS: 'http://a.localhost/x=AU' }),
    ).toThrow(/no path/);
    expect(() =>
      parseStorefrontApiConfig({
        ...LOCAL,
        STOREFRONT_HOSTS: 'http://a.localhost=AU,http://a.localhost=NZ',
      }),
    ).toThrow(/listed twice/);
    expect(() =>
      parseStorefrontApiConfig({ ...LOCAL, BFF_CLIENT_ADDRESS_KEY_ID: 'storefront' }),
    ).toThrow(/must be set together/);
  });

  it('takes http only on *.localhost and a storefront key id only', () => {
    expect(() =>
      parseStorefrontApiConfig({ ...LOCAL, STOREFRONT_HOSTS: 'http://mondapac.com.au=AU' }),
    ).toThrow(/must use https/);
    expect(() =>
      parseStorefrontApiConfig({ ...SIGNED, BFF_CLIENT_ADDRESS_KEY_ID: 'panel' }),
    ).toThrow(/storefront or storefront-<suffix>/);
    expect(
      parseStorefrontApiConfig({ ...SIGNED, BFF_CLIENT_ADDRESS_KEY_ID: 'storefront-2' })
        ?.clientAddressKey?.keyId,
    ).toBe('storefront-2');
  });

  it('needs a signing key on a real host, never on *.localhost', () => {
    expect(() => assertClientAddressForwarding(config(LOCAL))).not.toThrow();
    const real = { ...LOCAL, STOREFRONT_HOSTS: 'https://mondapac.com.au=AU' };
    expect(() => assertClientAddressForwarding(config(real))).toThrow(/must sign/);
    expect(() =>
      assertClientAddressForwarding(config({ ...SIGNED, STOREFRONT_HOSTS: real.STOREFRONT_HOSTS })),
    ).not.toThrow();
  });
});

describe('production tripwire', () => {
  it('refuses to start in production without API_BASE_URL', () => {
    expect(() => assertApiConfiguredInProduction({ NODE_ENV: 'production' })).toThrow(
      /API_BASE_URL is empty in production/,
    );
    expect(() =>
      assertApiConfiguredInProduction({ NODE_ENV: 'production', API_BASE_URL: '  ' }),
    ).toThrow(/API_BASE_URL/);
  });

  it('passes with the API set, in the build, and outside production', () => {
    expect(() =>
      assertApiConfiguredInProduction({ NODE_ENV: 'production', API_BASE_URL: LOCAL.API_BASE_URL }),
    ).not.toThrow();
    expect(() =>
      assertApiConfiguredInProduction({
        NODE_ENV: 'production',
        NEXT_PHASE: 'phase-production-build',
      }),
    ).not.toThrow();
    expect(() => assertApiConfiguredInProduction({ NODE_ENV: 'development' })).not.toThrow();
    expect(() => assertApiConfiguredInProduction({})).not.toThrow();
  });
});

describe('storefront API read', () => {
  it('answers off without calling anything when the API is not configured', async () => {
    const calls = serve();
    expect(await apiGetWith(null, incoming({}), 'catalog/categories')).toEqual({ kind: 'off' });
    expect(calls).toHaveLength(0);
  });

  it("sends the host's Market and never the buyer's cookie", async () => {
    const calls = serve(200, { ok: 1 });
    const read = await apiGetWith(
      config(LOCAL),
      incoming({ host: 'nz.localhost:3003', cookie: 'mp_session=secret' }),
      'search/specials?limit=4',
    );
    expect(read).toEqual({ kind: 'ok', body: { ok: 1 } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:3000/search/specials?limit=4');
    expect(calls[0]!.headers.get('x-market-id')).toBe('NZ');
    expect(calls[0]!.headers.get('cookie')).toBeNull();
    expect(calls[0]!.headers.get('x-client-address')).toBeNull();
  });

  it('signs the address server.mjs set, for the Market of the host', async () => {
    const calls = serve();
    await apiGetWith(
      config(SIGNED),
      incoming({ host: 'storefront.localhost:3003', 'x-mp-client-address': '203.0.113.9' }),
      'catalog/categories',
      () => 1_760_000_000_000,
    );
    expect(calls[0]!.headers.get('x-client-address')).toMatch(
      /^v1;k=storefront;t=1760000000;a=203\.0\.113\.9;s=[A-Za-z0-9_-]+$/,
    );
  });

  it('sends nothing unsigned when the request did not come through server.mjs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const calls = serve();
    const read = await apiGetWith(
      config(SIGNED),
      incoming({ host: 'storefront.localhost:3003' }),
      'catalog/categories',
    );
    expect(read).toEqual({ kind: 'failed' });
    expect(calls).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        msg: 'storefront.api-read-failed',
        path: 'catalog/categories',
        error: 'client-address-missing',
      }),
    );
  });

  it('reads nothing for a host that is not listed', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const calls = serve();
    const read = await apiGetWith(
      config(LOCAL),
      incoming({ host: 'evil.test' }),
      'catalog/categories',
    );
    expect(read).toEqual({ kind: 'failed' });
    expect(calls).toHaveLength(0);
  });

  it('turns a refusal, a network error and a timeout into failed', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const host = incoming({ host: 'storefront.localhost:3003' });
    serve(503);
    expect(await apiGetWith(config(LOCAL), host, 'search/bestsellers')).toEqual({
      kind: 'failed',
      status: 503,
    });
    serve(404, { statusCode: 404, code: 'sellers.store-not-found' });
    expect(await apiGetWith(config(LOCAL), host, 'sellers/stores/x')).toEqual({
      kind: 'failed',
      status: 404,
      code: 'sellers.store-not-found',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );
    expect(await apiGetWith(config(LOCAL), host, 'search/bestsellers')).toEqual({
      kind: 'failed',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('timed out', 'TimeoutError'))),
    );
    expect(await apiGetWith(config(LOCAL), host, 'search/bestsellers')).toEqual({
      kind: 'failed',
    });
    expect(log.mock.calls.map((c): unknown => c[0])).toEqual([
      JSON.stringify({
        msg: 'storefront.api-read-refused',
        path: 'search/bestsellers',
        status: 503,
      }),
      JSON.stringify({
        msg: 'storefront.api-read-refused',
        path: 'sellers/stores/x',
        status: 404,
      }),
      JSON.stringify({
        msg: 'storefront.api-read-failed',
        path: 'search/bestsellers',
        error: 'TypeError',
      }),
      JSON.stringify({
        msg: 'storefront.api-read-failed',
        path: 'search/bestsellers',
        error: 'TimeoutError',
      }),
    ]);
  });

  it('replaces an x-client-address the browser sent with the signed one', async () => {
    const calls = serve();
    await apiGetWith(
      config(SIGNED),
      incoming({
        host: 'storefront.localhost:3003',
        'x-mp-client-address': '203.0.113.9',
        'x-client-address': 'v1;k=storefront;t=1;a=198.51.100.1;s=forged',
      }),
      'catalog/categories',
    );
    expect(calls[0]!.headers.get('x-client-address')).toMatch(/;a=203\.0\.113\.9;/);
    expect(calls[0]!.headers.get('x-client-address')).not.toContain('forged');
  });

  it.each([
    '/catalog/categories',
    '../admin/x',
    'storefront/pages/%2e%2e/%2E%2E/admin',
    'storefront/pages/../../admin',
    'storefront\\pages',
    'storefront/pages/home#x',
    'storefront/pages/a b',
  ])('reads nothing for a path that could leave its route: %s', async (path) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const calls = serve();
    expect(
      await apiGetWith(config(LOCAL), incoming({ host: 'storefront.localhost:3003' }), path),
    ).toEqual({ kind: 'failed' });
    expect(calls).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ msg: 'storefront.api-read-bad-path' }));
  });

  it('logs the route without its query', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    serve(500);
    await apiGetWith(
      config(LOCAL),
      incoming({ host: 'storefront.localhost:3003' }),
      'search/products?q=private%20words',
    );
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ msg: 'storefront.api-read-refused', path: 'search/products', status: 500 }),
    );
  });
});

describe('delivery area read', () => {
  it('answers in or out from the API, and failed for anything else', () => {
    expect(deliveryAreaAnswer({ kind: 'ok', body: { delivers: true, region: 'QLD' } })).toEqual({
      kind: 'in',
      region: 'QLD',
    });
    expect(deliveryAreaAnswer({ kind: 'ok', body: { delivers: false, region: null } })).toEqual({
      kind: 'out',
      region: null,
    });
    // An API that does not send the region yet, or something that is not a region code.
    for (const region of [undefined, 7, 'Queensland', 'qld', ''])
      expect(deliveryAreaAnswer({ kind: 'ok', body: { delivers: true, region } })).toEqual({
        kind: 'in',
        region: null,
      });
    expect(deliveryAreaAnswer({ kind: 'ok', body: { delivers: 'yes' } })).toEqual({
      kind: 'failed',
    });
    expect(deliveryAreaAnswer({ kind: 'ok', body: {} })).toEqual({ kind: 'failed' });
    expect(deliveryAreaAnswer({ kind: 'failed' })).toEqual({ kind: 'failed' });
    expect(deliveryAreaAnswer({ kind: 'off' })).toEqual({ kind: 'off' });
  });

  it('refuses a postcode the API would refuse without asking it', async () => {
    const calls = serve();
    expect(await checkDeliveryArea('')).toEqual({ kind: 'out', region: null });
    expect(await checkDeliveryArea('4000\u0000')).toEqual({ kind: 'out', region: null });
    expect(await checkDeliveryArea('x'.repeat(17))).toEqual({ kind: 'out', region: null });
    expect(calls).toEqual([]);
  });

  it('asks the encoded route without the query in its logs', async () => {
    const calls = serve(200, { delivers: true });
    const logged = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const read = await apiGetWith<{ delivers?: unknown }>(
      config(LOCAL),
      incoming({ host: 'storefront.localhost:3003' }),
      `shipping/delivery-area?postcode=${encodeURIComponent('40 31&x=1')}`,
    );
    expect(deliveryAreaAnswer(read)).toEqual({ kind: 'in', region: null });
    expect(calls[0]?.url).toBe(
      'http://localhost:3000/shipping/delivery-area?postcode=40%2031%26x%3D1',
    );
    expect(logged).not.toHaveBeenCalled();
  });
});

describe('reading a picture from the API', () => {
  const host = incoming({ host: 'storefront.localhost:3003' });

  it('asks for a JPEG, with the Market, and returns the bytes and their type', async () => {
    const calls: { headers: Headers }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        calls.push({ headers: new Headers(init.headers) });
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }),
        );
      }),
    );
    const read = await apiGetBytesWith(config(LOCAL), host, 'sellers/stores/x/images/y/small');
    expect(read).toEqual({
      kind: 'ok',
      body: { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/jpeg' },
    });
    expect(calls[0]?.headers.get('accept')).toBe('image/jpeg');
    expect(calls[0]?.headers.get('x-market-id')).toBe('AU');
  });

  it('refuses a picture over the size cap and keeps a refusal code', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(new Uint8Array(2 * 1024 * 1024 + 1), {
            headers: { 'content-type': 'image/jpeg' },
          }),
        ),
      ),
    );
    expect(await apiGetBytesWith(config(LOCAL), host, 'sellers/stores/x/images/y/small')).toEqual({
      kind: 'failed',
    });
    serve(404, { statusCode: 404, code: 'image.not-found' });
    expect(await apiGetBytesWith(config(LOCAL), host, 'sellers/stores/x/images/y/small')).toEqual({
      kind: 'failed',
      status: 404,
      code: 'image.not-found',
    });
  });

  /** A response whose body is a stream of `chunks` of `size` bytes, with no Content-Length. */
  const streamed = (chunks: number, size: number, onPull: () => void, onCancel: () => void) => {
    let sent = 0;
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          onPull();
          if (sent === chunks) return controller.close();
          sent += 1;
          controller.enqueue(new Uint8Array(size));
        },
        cancel: onCancel,
      }),
      { headers: { 'content-type': 'image/jpeg' } },
    );
  };

  it('stops reading and cancels the stream once a body without Content-Length passes 2 MiB', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const pulls = vi.fn();
    const cancelled = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(streamed(1000, 256 * 1024, pulls, cancelled))),
    );

    const read = await apiGetBytesWith(config(LOCAL), host, 'sellers/stores/x/images/y/small');

    expect(read).toEqual({ kind: 'failed' });
    // 2 MiB is eight 256 KiB chunks; the ninth tips it over and the rest is never pulled.
    expect(pulls.mock.calls.length).toBeLessThanOrEqual(12);
    expect(cancelled).toHaveBeenCalled();
  });

  it('refuses a body that lies about a small Content-Length', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const cancelled = vi.fn();
    const lying = streamed(100, 256 * 1024, () => undefined, cancelled);
    lying.headers.set('content-length', '10');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(lying)),
    );

    expect(await apiGetBytesWith(config(LOCAL), host, 'sellers/stores/x/images/y/small')).toEqual({
      kind: 'failed',
    });
    expect(cancelled).toHaveBeenCalled();
  });

  it('reads a streamed body up to the cap in order', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new Uint8Array([1, 2]));
                controller.enqueue(new Uint8Array([3]));
                controller.close();
              },
            }),
            { headers: { 'content-type': 'image/jpeg' } },
          ),
        ),
      ),
    );

    expect(await apiGetBytesWith(config(LOCAL), host, 'sellers/stores/x/images/y/small')).toEqual({
      kind: 'ok',
      body: { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/jpeg' },
    });
  });
});

describe('how long a read may take', () => {
  const host = incoming({ host: 'storefront.localhost:3003' });
  const limitOf = async (path: string, options?: { timeoutMs: number }) => {
    serve();
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await apiGetWith(config(LOCAL), host, path, Date.now, options);
    return timeout.mock.calls.at(-1)?.[0];
  };

  it.each([
    'catalog/categories',
    'catalog/categories?language=fa',
    'search/products?category=1&page=2',
    'search/offers?page=1',
    'search/product-detail/01a2ca34-b680-7137-9ef1-26e10bb9c873',
    'search/stores/directory?page=1',
    'sellers/stores?pageSize=8',
    'sellers/stores/sunny-farm',
    'catalog/brands',
    'catalog/brands/sunny',
    'storefront/pages/home',
    'storefront/landing/ramadan',
    'blog/posts?page=2',
    'blog/posts/dates',
  ])('waits longer for %s, which its page cannot be drawn without', async (path) => {
    expect(await limitOf(path)).toBe(MAIN_READ_TIMEOUT_MS);
  });

  it.each([
    'catalog/categories/resolve?slug=produce',
    'storefront/menus',
    'storefront/pages/category',
    'settings/public/footer',
    'search/suggest?q=search/products',
    'search/products/other',
    'shipping/delivery-area-map',
  ])('keeps the short limit for %s, which a page leaves out', async (path) => {
    expect(await limitOf(path)).toBe(READ_TIMEOUT_MS);
  });

  it("keeps the caller's own limit", async () => {
    expect(await limitOf('catalog/brands/sunny', { timeoutMs: 1000 })).toBe(1000);
  });

  it('gives the product list that takes four seconds, as just after a start', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const stop = new AbortController();
        setTimeout(() => stop.abort(new DOMException('slow', 'TimeoutError')), ms);
        return stop.signal;
      });
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
        return new Promise((resolve, reject) => {
          setTimeout(() => resolve(Response.json({ items: [] })), 4000);
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        });
      });
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const list = apiGetWith(config(LOCAL), host, 'search/products?category=1');
      const menus = apiGetWith(config(LOCAL), host, 'storefront/menus');
      await vi.advanceTimersByTimeAsync(4000);
      expect((await list).kind).toBe('ok');
      expect((await menus).kind).toBe('failed');
    } finally {
      vi.useRealTimers();
    }
  });
});
