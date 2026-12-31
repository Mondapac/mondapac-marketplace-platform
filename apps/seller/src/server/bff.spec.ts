import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { relay, upstreamHeaders } from './bff.ts';
import type { PanelConfig } from './config.ts';

const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [
    { origin: 'http://seller.localhost:3001', host: 'seller.localhost:3001', marketId: 'AU' },
  ],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  storefrontAddress: null,
  storefrontOrigin: null,
  clientAddressKey: null,
};

const sameOrigin = {
  host: 'seller.localhost:3001',
  origin: 'http://seller.localhost:3001',
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};

function post(path: string, headers: Record<string, string> = sameOrigin, body = '{}') {
  return new Request(`http://seller.localhost:3001/api/${path}`, { method: 'POST', headers, body });
}

const upstreamOk = () =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"code":"signed-in"}', { status: 200 })));

describe('relay second-factor paths', () => {
  it.each([
    'identity/seller/sign-in/second-factor',
    'identity/seller/second-factor/enrolment',
    'identity/seller/second-factor/enrolment/confirm',
    'identity/seller/second-factor/remove',
    'identity/seller/second-factor/recovery-codes',
    'identity/seller/second-factor/reset/confirm',
    'sellers/application-reminders/stop',
    'identity/seller/step-up/verify',
  ])('forwards POST %s', async (path) => {
    const upstream = upstreamOk();
    const response = await relay(config, post(path), path.split('/'), upstream);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('refuses other second-factor shapes', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      post('identity/seller/second-factor/other'),
      ['identity', 'seller', 'second-factor', 'other'],
      upstream,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay sign-up paths', () => {
  const CODE = 'identity/seller/sign-up/code';
  const PATHS = [CODE, ...['open', 'resend', 'verify', 'password'].map((s) => `${CODE}/${s}`)];
  const send = (method: string, path: string, upstream: typeof fetch) =>
    relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      path.split('/'),
      upstream,
    );

  it.each(PATHS)('forwards POST %s and no other method', async (path) => {
    const upstream = upstreamOk();
    expect((await send('POST', path, upstream)).status).toBe(200);
    for (const method of ['GET', 'PUT', 'DELETE'])
      expect((await send(method, path, upstream)).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('no longer forwards the sign-up that takes a password', async () => {
    const upstream = upstreamOk();
    expect((await send('POST', 'identity/seller/sign-up', upstream)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay logging', () => {
  it('logs the status and the API correlation id for an error answer, and nothing secret', async () => {
    const log = vi.fn();
    const upstream = new Response('{"code":"credentials.invalid"}', {
      status: 401,
      headers: { 'x-correlation-id': 'abc-123' },
    });
    await relay(
      config,
      post(
        'identity/seller/sign-in',
        { ...sameOrigin, cookie: 'secret=1' },
        '{"password":"hunter2"}',
      ),
      ['identity', 'seller', 'sign-in'],
      () => Promise.resolve(upstream),
      log,
    );
    expect(log).toHaveBeenCalledWith({
      msg: 'panel.relay.error-answer',
      method: 'POST',
      path: 'identity/seller/sign-in',
      status: 401,
      marketId: 'AU',
      correlationId: 'abc-123',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('hunter2');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret=1');
  });

  it('logs an unreachable API and stays quiet on success', async () => {
    const log = vi.fn();
    await relay(
      config,
      post('identity/seller/sign-in'),
      ['identity', 'seller', 'sign-in'],
      () => Promise.reject(new Error('down')),
      log,
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ msg: 'panel.relay.upstream-unreachable' }),
    );
    const quiet = vi.fn();
    await relay(
      config,
      post('identity/seller/sign-in'),
      ['identity', 'seller', 'sign-in'],
      () => Promise.resolve(new Response('{}', { status: 200 })),
      quiet,
    );
    expect(quiet).not.toHaveBeenCalled();
  });
});

describe('relay allowlist for the seller file', () => {
  const put = (path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method: 'PUT',
      headers: sameOrigin,
      body: '{}',
    });

  it('relays the POSTs of submit and withdraw, same-origin only, and nothing near them', async () => {
    const post = (path: string, headers: Record<string, string> = sameOrigin) =>
      new Request(`http://seller.localhost:3001/api/${path}`, {
        method: 'POST',
        headers,
        body: '{}',
      });
    for (const name of ['submit', 'withdraw']) {
      const upstream = upstreamOk();
      const path = ['sellers', 'my-file', name];
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
      const blocked = upstreamOk();
      const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
      const refused = await relay(config, post(path.join('/'), crossSite), path, blocked);
      expect(refused.status).toBe(403);
      expect(blocked).not.toHaveBeenCalled();
    }
    for (const path of [
      ['sellers', 'my-file', 'submit', 'extra'],
      ['sellers', 'my-file', 'approve'],
    ]) {
      const upstream = upstreamOk();
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });

  it('relays the setup PUTs and refuses a PUT elsewhere', async () => {
    const upstream = upstreamOk();
    for (const name of ['slug', 'tax-registration']) {
      const path = ['sellers', 'my-file', name];
      expect((await relay(config, put(path.join('/')), path, upstream)).status).toBe(200);
    }
    const no = await relay(
      config,
      put('sellers/my-file/submit'),
      ['sellers', 'my-file', 'submit'],
      upstream,
    );
    expect(no.status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});

describe('relay allowlist for the own profile', () => {
  const send = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path}`, { method, headers, body: '{}' }),
      path.split('/'),
      upstreamOk(),
    );

  it('relays the display name write on its exact path and method, same-origin only', async () => {
    const path = 'identity/seller/profile/display-name';
    expect((await send('PUT', path)).status).toBe(200);
    expect((await send('POST', path)).status).toBe(404);
    expect((await send('PUT', `${path}/extra`)).status).toBe(404);
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    expect((await send('PUT', path, crossSite)).status).toBe(403);
  });

  it('relays the password change by POST only', async () => {
    const path = 'identity/seller/change-password';
    expect((await send('POST', path)).status).toBe(200);
    expect((await send('PUT', path)).status).toBe(404);
  });
});

describe('relay', () => {
  it('answers 404 for a host that is not listed', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/seller/sign-in', { ...sameOrigin, host: 'evil.test' }),
      ['identity', 'seller', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers 404 for a path outside the allowlist', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/admin/sign-in'),
      ['identity', 'admin', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses an unsafe request that is not same-origin', async () => {
    const fetchImpl = upstreamOk();
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    expect(
      (
        await relay(
          config,
          post('identity/seller/sign-in', crossSite),
          ['identity', 'seller', 'sign-in'],
          fetchImpl,
        )
      ).status,
    ).toBe(403);
    const otherOrigin = { ...sameOrigin, origin: 'http://evil.test' };
    expect(
      (
        await relay(
          config,
          post('identity/seller/sign-in', otherOrigin),
          ['identity', 'seller', 'sign-in'],
          fetchImpl,
        )
      ).status,
    ).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses an Authorization header', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/seller/sign-in', { ...sameOrigin, authorization: 'Bearer x' }),
      ['identity', 'seller', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses a body over 16 KB', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/seller/sign-in', sameOrigin, 'x'.repeat(16 * 1024 + 1)),
      ['identity', 'seller', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(413);
  });

  it('refuses a streamed body over the cap without a Content-Length', async () => {
    const fetchImpl = upstreamOk();
    const big = new Uint8Array(16 * 1024 + 1).fill(120);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(big.slice(0, 8000));
        controller.enqueue(big.slice(8000));
        controller.close();
      },
    });
    const request = new Request('http://seller.localhost:3001/api/identity/seller/sign-in', {
      method: 'POST',
      headers: sameOrigin,
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await relay(config, request, ['identity', 'seller', 'sign-in'], fetchImpl);
    expect(response.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses at once when Content-Length is over the cap', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/seller/sign-in', { ...sameOrigin, 'content-length': '99999' }),
      ['identity', 'seller', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends only allowlisted headers and the Market of the host', async () => {
    const fetchImpl = upstreamOk();
    await relay(
      config,
      post('identity/seller/sign-in', {
        ...sameOrigin,
        cookie: 'a=b',
        'x-market-id': 'NZ',
        'x-forwarded-for': '1.2.3.4',
        'x-csrf-token': 't',
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/143.0',
      }),
      ['identity', 'seller', 'sign-in'],
      fetchImpl,
    );
    const init = fetchImpl.mock.calls[0]![1]!;
    const sent = init.headers as Headers;
    expect(sent.get('x-market-id')).toBe('AU');
    expect(sent.get('cookie')).toBe('a=b');
    expect(sent.get('x-csrf-token')).toBe('t');
    // The API reduces it to a browser and system code on a new session (profile).
    expect(sent.get('user-agent')).toBe('Mozilla/5.0 (X11; Linux x86_64) Firefox/143.0');
    expect(sent.has('x-forwarded-for')).toBe(false);
    expect(sent.has('host')).toBe(false);
  });

  it("passes on that a read is the frame's own for its two reads, and nowhere else", async () => {
    const fetchImpl = upstreamOk();
    const sent = async (path: string, value = '1') => {
      fetchImpl.mockClear();
      const request = new Request(`https://${sameOrigin.host}/api/${path}`, {
        headers: { host: sameOrigin.host, 'x-background-poll': value },
      });
      expect((await relay(config, request, path.split('/'), fetchImpl)).status).toBe(200);
      return new Headers(fetchImpl.mock.calls[0]![1]!.headers).get('x-background-poll');
    };
    expect(await sent('dashboard/seller/tasks')).toBe('1');
    expect(await sent('sellers/store-status')).toBe('1');
    expect(await sent('sellers/store-status', 'yes')).toBeNull();
    expect(await sent('identity/seller/session')).toBeNull();
  });

  it('relays every Set-Cookie and defaults to no-store', async () => {
    const upstream = new Response('{}', { status: 200 });
    upstream.headers.append('set-cookie', '__Host-session-seller-AU=abc; Path=/; Secure; HttpOnly');
    upstream.headers.append('set-cookie', 'other=1; Path=/');
    const response = await relay(
      config,
      post('identity/seller/sign-in'),
      ['identity', 'seller', 'sign-in'],
      () => Promise.resolve(upstream),
    );
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('always sets nosniff, because the proxy does not run on the relay', async () => {
    const response = await relay(
      config,
      post('identity/seller/sign-in'),
      ['identity', 'seller', 'sign-in'],
      () => Promise.resolve(new Response('{}', { status: 200 })),
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('answers 503 when the API is unreachable', async () => {
    const response = await relay(
      config,
      post('identity/seller/sign-in'),
      ['identity', 'seller', 'sign-in'],
      () => Promise.reject(new Error('down')),
    );
    expect(response.status).toBe(503);
  });
});

describe('signed client address (ADR-0037)', () => {
  const key = {
    keyId: 'panel',
    secret: Buffer.from('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=', 'base64'),
  };
  const signing: PanelConfig = { ...config, clientAddressKey: key };
  const host = config.hosts[0]!;
  const at = () => 1791417600_000;
  const signed =
    'v1;k=panel;t=1791417600;a=203.0.113.7;s=VBHNrLXY_bKDvCMXHp-hfnqKb98sQZ90DnvOVDTYIj8';

  it('sends no header when no key is set', () => {
    const request = new Request('http://seller.localhost:3001/', {
      headers: { 'x-mp-client-address': '203.0.113.7', 'x-client-address': 'forged' },
    });
    expect(upstreamHeaders(request, host, config, at).has('x-client-address')).toBe(false);
  });

  it('signs the address set by the panel server and overwrites a browser-sent header', () => {
    const request = new Request('http://seller.localhost:3001/', {
      headers: { 'x-mp-client-address': '203.0.113.7', 'x-client-address': 'forged' },
    });
    const headers = upstreamHeaders(request, host, signing, at);
    expect(headers.get('x-client-address')).toBe(signed);
    expect(headers.has('x-mp-client-address')).toBe(false);
  });

  it('refuses to relay without x-mp-client-address, and the API is never called', async () => {
    const upstream = upstreamOk();
    const log = vi.fn();
    const response = await relay(
      signing,
      post('identity/seller/sign-in', { ...sameOrigin, 'x-client-address': 'forged' }),
      ['identity', 'seller', 'sign-in'],
      upstream,
      log,
    );
    expect(response.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('sends the signed header on a relayed request', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      signing,
      post('identity/seller/sign-in', { ...sameOrigin, 'x-mp-client-address': '203.0.113.7' }),
      ['identity', 'seller', 'sign-in'],
      upstream,
      vi.fn(),
    );
    expect(response.status).toBe(200);
    // The vectors fix t, so only the shape is checked here; the signature has its own vectors.
    const sent = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect(sent.get('x-client-address')).toMatch(/^v1;k=panel;t=\d+;a=203\.0\.113\.7;s=/);
  });
});

describe('relay allowlist for the store settings', () => {
  const request = (method: string, path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it('relays the settings read (GET) on its exact path, and no longer the delivery write', async () => {
    const upstream = upstreamOk();
    const read = await relay(
      config,
      request('GET', 'sellers/store-settings'),
      ['sellers', 'store-settings'],
      upstream,
    );
    const write = await relay(
      config,
      request('PUT', 'sellers/store-settings/delivery'),
      ['sellers', 'store-settings', 'delivery'],
      upstream,
    );
    expect([read.status, write.status]).toEqual([200, 404]);
  });

  it('relays the minimum order save', async () => {
    const response = await relay(
      config,
      request('PUT', 'sellers/store-settings/minimum-order'),
      ['sellers', 'store-settings', 'minimum-order'],
      upstreamOk(),
    );
    expect(response.status).toBe(200);
  });

  it('refuses every other method and shape near them', async () => {
    const upstream = upstreamOk();
    for (const [method, path] of [
      ['POST', ['sellers', 'store-settings']],
      ['PUT', ['sellers', 'store-settings']],
      ['GET', ['sellers', 'store-settings', 'delivery']],
      ['POST', ['sellers', 'store-settings', 'delivery']],
      ['DELETE', ['sellers', 'store-settings', 'delivery']],
      ['PUT', ['sellers', 'store-settings', 'delivery', 'x']],
      ['GET', ['sellers', 'store-settings', 'minimum-order']],
      ['POST', ['sellers', 'store-settings', 'minimum-order']],
    ] as const) {
      const response = await relay(config, request(method, path.join('/')), [...path], upstream);
      expect([method, path.join('/'), response.status]).toEqual([method, path.join('/'), 404]);
    }
  });
});

describe('relay allowlist for stock locations', () => {
  const put = (path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method: 'PUT',
      headers: sameOrigin,
      body: '{}',
    });
  const ID = '0190a000-0000-7000-8000-0000000000a1';

  it('relays the list read (GET) so a page can re-read it after a stale write', async () => {
    const read = new Request('http://seller.localhost:3001/api/inventory/seller/sources', {
      headers: sameOrigin,
    });
    expect(
      (await relay(config, read, ['inventory', 'seller', 'sources'], upstreamOk())).status,
    ).toBe(200);
    for (const tail of ['extra', ID]) {
      const other = new Request(
        `http://seller.localhost:3001/api/inventory/seller/sources/${tail}`,
        {
          headers: sameOrigin,
        },
      );
      expect(
        (await relay(config, other, ['inventory', 'seller', 'sources', tail], upstreamOk())).status,
      ).toBe(404);
    }
  });

  it('relays the category picker read (GET) on its exact path, without a query, and no write', async () => {
    const upstream = upstreamOk();
    const path = ['catalog', 'seller', 'products', 'category-picker'];
    const read = (init: RequestInit = {}, query = '') =>
      new Request(
        `http://seller.localhost:3001/api/catalog/seller/products/category-picker${query}`,
        {
          headers: sameOrigin,
          ...init,
        },
      );
    expect((await relay(config, read(), path, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/seller/products/category-picker',
    );
    // A query never crosses.
    await relay(config, read({}, '?includeHidden=true'), path, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe(
      'http://api.test/catalog/seller/products/category-picker',
    );
    // Not a write, and not a longer path.
    const post = await relay(config, read({ method: 'POST' }), path, upstreamOk());
    expect(post.status).toBe(404);
    const longer = await relay(config, read(), [...path, 'extra'], upstreamOk());
    expect(longer.status).toBe(404);
  });

  it('relays a location edit by UUID and the order, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, put(`inventory/seller/sources/${ID}`), [], upstream)).status).toBe(
      404,
    );
    const ok = await relay(
      config,
      put(`inventory/seller/sources/${ID}`),
      ['inventory', 'seller', 'sources', ID],
      upstream,
    );
    expect(ok.status).toBe(200);
    expect(
      (await relay(config, put('x'), ['inventory', 'seller', 'sources-order'], upstream)).status,
    ).toBe(200);
    for (const path of [
      ['inventory', 'seller', 'sources', 'not-a-uuid'],
      ['inventory', 'seller', 'sources', ID, 'stock'],
      ['inventory', 'seller', 'offers', ID],
    ]) {
      expect((await relay(config, put('x'), path, upstream)).status).toBe(404);
    }
  });
  it('relays a product draft save and submit by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const base = ['catalog', 'seller', 'products', ID];
    const post = (path: string[]) =>
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method: 'POST',
        headers: sameOrigin,
        body: '{}',
      });
    const draft = [...base, 'draft'];
    const submit = [...base, 'submit'];
    expect((await relay(config, put(draft.join('/')), draft, upstream)).status).toBe(200);
    expect((await relay(config, post(submit), submit, upstream)).status).toBe(200);
    expect((await relay(config, post(draft), draft, upstream)).status).toBe(404);
    expect((await relay(config, put(submit.join('/')), submit, upstream)).status).toBe(404);
    const bad = ['catalog', 'seller', 'products', 'x', 'draft'];
    expect((await relay(config, put(bad.join('/')), bad, upstream)).status).toBe(404);
  });
  it('relays add-sizes as a POST by UUID only, and neither a GET of it nor an impact read', async () => {
    const upstream = upstreamOk();
    const send = (method: string, path: string[]) =>
      relay(
        config,
        new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
          method,
          headers: sameOrigin,
          ...(method === 'GET' ? {} : { body: '{}' }),
        }),
        path,
        upstream,
      );
    const sizes = ['catalog', 'seller', 'products', ID, 'add-sizes'];
    expect((await send('POST', sizes)).status).toBe(200);
    expect((await send('GET', sizes)).status).toBe(404);
    expect((await send('PUT', sizes)).status).toBe(404);
    expect((await send('POST', ['catalog', 'seller', 'products', 'x', 'add-sizes'])).status).toBe(
      404,
    );
    // The seller route never asks for a count, so there is no impact read to relay.
    const impact = ['catalog', 'seller', 'products', ID, 'add-sizes-impact'];
    expect((await send('POST', impact)).status).toBe(404);
    expect((await send('GET', impact)).status).toBe(404);
  });
  it('relays an offer edit and a stock level write by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const offer = ['catalog', 'seller', 'offers', ID];
    const stock = ['inventory', 'seller', 'offers', ID, 'variants', ID, 'sources', ID, 'stock'];
    expect((await relay(config, put(offer.join('/')), offer, upstream)).status).toBe(200);
    expect((await relay(config, put(stock.join('/')), stock, upstream)).status).toBe(200);
    const bad = [
      ['catalog', 'seller', 'offers', 'x'],
      ['inventory', 'seller', 'offers', ID, 'variants', 'x', 'sources', ID, 'stock'],
      ['inventory', 'seller', 'offers', ID, 'variants', ID, 'sources', ID],
    ];
    for (const path of bad) {
      expect((await relay(config, put(path.join('/')), path, upstream)).status).toBe(404);
    }
  });
  it('relays a sell-units write by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const units = ['catalog', 'seller', 'offers', ID, 'sell-units'];
    expect((await relay(config, put(units.join('/')), units, upstream)).status).toBe(200);
    const bad = [
      ['catalog', 'seller', 'offers', 'x', 'sell-units'],
      ['catalog', 'seller', 'offers', ID, 'sell-units', 'x'],
    ];
    for (const path of bad) {
      expect((await relay(config, put(path.join('/')), path, upstream)).status).toBe(404);
    }
    // The Offer list reads the size names of an Offer whose sizes are opened (Offer page PR 8):
    // the read crosses by UUID only, with no query.
    const read = new Request(`http://seller.localhost:3001/api/${units.join('/')}?x=1`, {
      method: 'GET',
      headers: sameOrigin,
    });
    expect((await relay(config, read, units, upstream)).status).toBe(200);
    expect(upstream).toHaveBeenLastCalledWith(expect.not.stringContaining('?'), expect.anything());
    const badRead = ['catalog', 'seller', 'offers', 'x', 'sell-units'];
    const wrong = new Request(`http://seller.localhost:3001/api/${badRead.join('/')}`, {
      method: 'GET',
      headers: sameOrigin,
    });
    expect((await relay(config, wrong, badRead, upstream)).status).toBe(404);
  });
  it('relays the page reads of the Offer list with at most 100 Offer ids (Offer page PR 8)', async () => {
    for (const target of ['pricing/seller/offer-prices', 'inventory/seller/offer-stock']) {
      const upstream = upstreamOk();
      const path = target.split('/');
      const ids = Array.from({ length: 100 }, () => ID).join(',');
      const ok = new Request(`http://seller.localhost:3001/api/${target}?offerIds=${ids}&other=1`, {
        method: 'GET',
        headers: sameOrigin,
      });
      expect((await relay(config, ok, path, upstream)).status).toBe(200);
      expect(upstream).toHaveBeenLastCalledWith(
        `http://api.test/${target}?offerIds=${encodeURIComponent(ids)}`,
        expect.anything(),
      );
      const tooMany = new Request(
        `http://seller.localhost:3001/api/${target}?offerIds=${ids},${ID}`,
        { method: 'GET', headers: sameOrigin },
      );
      await relay(config, tooMany, path, upstream);
      expect(upstream).toHaveBeenLastCalledWith(`http://api.test/${target}`, expect.anything());
    }
  });
  it('relays the badge writes of an offer by UUID and type code, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const del = (path: string) =>
      new Request(`http://seller.localhost:3001/api/${path}`, {
        method: 'DELETE',
        headers: sameOrigin,
      });
    const add = ['catalog', 'seller', 'offers', ID, 'tags'];
    const sell = ['catalog', 'seller', 'offers', ID, 'tags', 'halal', 'sell-without-badge'];
    const remove = ['catalog', 'seller', 'offers', ID, 'tags', 'halal'];
    expect((await relay(config, post(add.join('/')), add, upstream)).status).toBe(200);
    expect((await relay(config, post(sell.join('/')), sell, upstream)).status).toBe(200);
    expect((await relay(config, del(remove.join('/')), remove, upstream)).status).toBe(200);
    const bad: [string[], 'post' | 'del'][] = [
      [['catalog', 'seller', 'offers', 'x', 'tags'], 'post'],
      [['catalog', 'seller', 'offers', ID, 'tags', 'ha/lal', 'sell-without-badge'], 'post'],
      [['catalog', 'seller', 'offers', ID, 'tags', 'halal', 'other'], 'post'],
      [['catalog', 'seller', 'offers', ID, 'tags', 'a'.repeat(65)], 'del'],
      [['catalog', 'seller', 'offers', ID, 'tags', '..'], 'del'],
      [['catalog', 'seller', 'offers', ID, 'tags', '.'], 'del'],
      [['catalog', 'seller', 'offers', ID, 'tags', '..', 'sell-without-badge'], 'post'],
      [['catalog', 'seller', 'offers', 'x', 'tags', 'halal'], 'del'],
    ];
    for (const [path, how] of bad) {
      const request = how === 'post' ? post(path.join('/')) : del(path.join('/'));
      expect((await relay(config, request, path, upstream)).status).toBe(404);
    }
  });
  it('relays a handling write by UUID only as a PUT, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const handling = ['catalog', 'seller', 'offers', ID, 'handling'];
    expect((await relay(config, put(handling.join('/')), handling, upstream)).status).toBe(200);
    const bad = [
      ['catalog', 'seller', 'offers', 'x', 'handling'],
      ['catalog', 'seller', 'offers', ID, 'handling', 'x'],
    ];
    for (const path of bad) {
      expect((await relay(config, put(path.join('/')), path, upstream)).status).toBe(404);
    }
    const read = new Request(`http://seller.localhost:3001/api/${handling.join('/')}`, {
      method: 'GET',
      headers: sameOrigin,
    });
    expect((await relay(config, read, handling, upstream)).status).toBe(404);
  });
  it('relays a size request by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const send = (path: string[]) =>
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method: 'POST',
        headers: { ...sameOrigin, 'content-type': 'application/json' },
        body: '{}',
      });
    const good = ['catalog', 'seller', 'offers', ID, 'variant-requests'];
    expect((await relay(config, send(good), good, upstream)).status).toBe(200);
    const bad = [
      ['catalog', 'seller', 'offers', 'x', 'variant-requests'],
      ['catalog', 'seller', 'offers', ID, 'variant-requests', 'x'],
    ];
    for (const path of bad) {
      expect((await relay(config, send(path), path, upstream)).status).toBe(404);
    }
  });
  it('relays a regular price write by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const price = ['pricing', 'seller', 'offers', ID, 'variants', ID, 'regular-price'];
    expect((await relay(config, put(price.join('/')), price, upstream)).status).toBe(200);
    const bad = [
      ['pricing', 'seller', 'offers', 'x', 'variants', ID, 'regular-price'],
      ['pricing', 'seller', 'offers', ID, 'variants', ID, 'special-price', 'x'],
      ['pricing', 'seller', 'offers', ID, 'prices'],
    ];
    for (const path of bad) {
      expect((await relay(config, put(path.join('/')), path, upstream)).status).toBe(404);
    }
  });
  it('relays special price set and withdraw by UUID', async () => {
    const upstream = upstreamOk();
    const special = ['pricing', 'seller', 'offers', ID, 'variants', ID, 'special-price'];
    const withdraw = [...special, 'withdraw'];
    expect((await relay(config, put(special.join('/')), special, upstream)).status).toBe(200);
    const withdrawal = new Request(`http://seller.localhost:3001/api/${withdraw.join('/')}`, {
      method: 'POST',
      headers: sameOrigin,
      body: '{}',
    });
    expect((await relay(config, withdrawal, withdraw, upstream)).status).toBe(200);
    const bad = ['pricing', 'seller', 'offers', 'x', 'variants', ID, 'special-price', 'withdraw'];
    const refused = new Request(`http://seller.localhost:3001/api/${bad.join('/')}`, {
      method: 'POST',
      headers: sameOrigin,
      body: '{}',
    });
    expect((await relay(config, refused, bad, upstream)).status).toBe(404);
  });
  it('relays the private Cost read and write by UUID only, with no query (Offer page PR 7-UI)', async () => {
    const upstream = upstreamOk();
    const costs = ['pricing', 'seller', 'offers', ID, 'costs'];
    const read = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${costs.join('/')}?variantId=${ID}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      }),
      costs,
      upstream,
    );
    expect(read.status).toBe(200);
    expect(read.headers.get('cache-control')).toBe('private, no-store');
    // No query crosses to the Cost read.
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/pricing/seller/offers/${ID}/costs`);
    const cost = ['pricing', 'seller', 'offers', ID, 'variants', ID, 'cost'];
    expect((await relay(config, put(cost.join('/')), cost, upstream)).status).toBe(200);
    const bad = [
      ['pricing', 'seller', 'offers', 'x', 'variants', ID, 'cost'],
      ['pricing', 'seller', 'offers', ID, 'variants', 'x', 'cost'],
      ['pricing', 'seller', 'offers', ID, 'variants', ID, 'cost', 'x'],
      ['pricing', 'seller', 'offers', ID, 'costs'],
    ];
    for (const path of bad) {
      expect((await relay(config, put(path.join('/')), path, upstream)).status).toBe(404);
    }
    for (const path of [
      ['pricing', 'seller', 'offers', 'x', 'costs'],
      ['pricing', 'seller', 'offers', ID, 'variants', ID, 'cost'],
    ]) {
      const get = new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      });
      expect((await relay(config, get, path, upstream)).status).toBe(404);
    }
  });
  it('relays the Typical price read by UUID only, with no query (Offer page PR 9-UI)', async () => {
    const upstream = upstreamOk();
    const typical = ['pricing', 'seller', 'offers', ID, 'typical-prices'];
    const read = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${typical.join('/')}?variantId=${ID}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      }),
      typical,
      upstream,
    );
    expect(read.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/pricing/seller/offers/${ID}/typical-prices`,
    );
    for (const path of [
      ['pricing', 'seller', 'offers', 'x', 'typical-prices'],
      ['pricing', 'seller', 'offers', ID, 'typical-prices', 'x'],
    ]) {
      const get = new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      });
      expect((await relay(config, get, path, upstream)).status).toBe(404);
    }
    expect((await relay(config, put(typical.join('/')), typical, upstream)).status).toBe(404);
  });
  it('relays an offer submit (POST) and delete (DELETE) by UUID only', async () => {
    const upstream = upstreamOk();
    const req = (method: string, path: string[]) =>
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method,
        headers: sameOrigin,
        ...(method === 'DELETE' ? {} : { body: '{}' }),
      });
    const submit = ['catalog', 'seller', 'offers', ID, 'submit'];
    const one = ['catalog', 'seller', 'offers', ID];
    expect((await relay(config, req('POST', submit), submit, upstream)).status).toBe(200);
    expect((await relay(config, req('DELETE', one), one, upstream)).status).toBe(200);
    const refused: [string, string[]][] = [
      ['POST', ['catalog', 'seller', 'offers', 'x', 'submit']],
      ['DELETE', ['catalog', 'seller', 'offers', 'x']],
      ['DELETE', ['catalog', 'seller', 'offers']],
      ['DELETE', submit],
      ['POST', one],
      ['DELETE', ['catalog', 'admin', 'products', ID]],
    ];
    for (const [method, path] of refused) {
      expect((await relay(config, req(method, path), path, upstream)).status).toBe(404);
    }
  });
});

describe('relay product photo paths', () => {
  const PRODUCT = '01990000-0000-7000-8000-00000000c001';
  const IMAGE = '01990000-0000-7000-8000-00000000d001';
  const uploadPath = ['catalog', 'seller', 'products', PRODUCT, 'images'];

  it('takes a photo upload of 1 MiB, where every other body stops at 16 KB', async () => {
    const upstream = upstreamOk();
    const photoBody = JSON.stringify({ data: 'A'.repeat(1024 * 1024) });
    const response = await relay(
      config,
      post(uploadPath.join('/'), sameOrigin, photoBody),
      uploadPath,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);

    const other = upstreamOk();
    const refused = await relay(
      config,
      post(`catalog/seller/products/${PRODUCT}/submit`, sameOrigin, photoBody),
      ['catalog', 'seller', 'products', PRODUCT, 'submit'],
      other,
    );
    expect(refused.status).toBe(413);
    expect(other).not.toHaveBeenCalled();
  });

  it('refuses a photo upload over 5.8 MiB', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      post(uploadPath.join('/'), sameOrigin, 'A'.repeat(5800 * 1024 + 1)),
      uploadPath,
      upstream,
    );
    expect(response.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('relays a photo read for the three sizes only, and a delete', async () => {
    const read = (size: string) =>
      new Request(
        `http://seller.localhost:3001/api/catalog/seller/products/${PRODUCT}/images/${IMAGE}/${size}`,
        { headers: { host: sameOrigin.host } },
      );
    for (const size of ['thumb', 'medium', 'large']) {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        read(size),
        ['catalog', 'seller', 'products', PRODUCT, 'images', IMAGE, size],
        upstream,
      );
      expect(response.status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(1);
    }
    const upstream = upstreamOk();
    const huge = await relay(
      config,
      read('huge'),
      ['catalog', 'seller', 'products', PRODUCT, 'images', IMAGE, 'huge'],
      upstream,
    );
    expect(huge.status).toBe(404);

    const remove = new Request(
      `http://seller.localhost:3001/api/catalog/seller/products/${PRODUCT}/images/${IMAGE}`,
      { method: 'DELETE', headers: sameOrigin },
    );
    const deleted = await relay(
      config,
      remove,
      ['catalog', 'seller', 'products', PRODUCT, 'images', IMAGE],
      upstream,
    );
    expect(deleted.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('refuses a photo path whose product id is not a UUID', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      post('catalog/seller/products/not-a-uuid/images'),
      ['catalog', 'seller', 'products', 'not-a-uuid', 'images'],
      upstream,
    );
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the platform product thumbnail', () => {
  const PRODUCT = '01990000-0000-7000-8000-00000000c002';
  const IMAGE = '01990000-0000-7000-8000-00000000d002';
  const read = (parts: readonly string[], method = 'GET') =>
    new Request(`http://seller.localhost:3001/api/${parts.join('/')}`, {
      method,
      headers: method === 'GET' ? { host: sameOrigin.host } : sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it("relays the medium size of the host's own Market only", async () => {
    const path = ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'medium'];
    const upstream = upstreamOk();
    const response = await relay(config, read(path), path, upstream);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    const other = ['catalog', 'public-images', 'NZ', PRODUCT, IMAGE, 'medium'];
    const refused = upstreamOk();
    expect((await relay(config, read(other), other, refused)).status).toBe(404);
    expect(refused).not.toHaveBeenCalled();
  });

  it("relays the thumb of the host's own Market to the public image route", async () => {
    const upstream = upstreamOk();
    const path = ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'thumb'];
    const response = await relay(config, read(path), path, upstream);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/public-images/AU/${PRODUCT}/${IMAGE}/thumb`,
    );
  });

  it('sends no session cookie or CSRF token, keeps the photo out of shared caches and keeps its sandbox', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('jpeg', {
          status: 200,
          headers: {
            'content-type': 'image/jpeg',
            'cache-control': 'public, max-age=300, s-maxage=300',
            'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
          },
        }),
      ),
    );
    const path = ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'thumb'];
    const request = new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
      headers: { host: sameOrigin.host, cookie: 'mp_seller_AU=secret', 'x-csrf-token': 't' },
    });
    const response = await relay(config, request, path, upstream);
    const sent = upstream.mock.calls[0]?.[1]?.headers as Headers;
    expect(sent.get('cookie')).toBeNull();
    expect(sent.get('x-csrf-token')).toBeNull();
    expect(sent.get('x-market-id')).toBe('AU');
    expect(response.headers.get('cache-control')).toBe('private, max-age=300');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );

    // A refusal is never cached.
    const refused = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('{"code":"image.not-found"}', {
          status: 404,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        }),
      ),
    );
    const missing = await relay(config, request, path, refused);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(missing.headers.get('content-security-policy')).toBeNull();
  });

  it("follows the host's own Market: a second Market's panel reaches only its own photos", async () => {
    const two: PanelConfig = {
      ...config,
      hosts: [
        ...config.hosts,
        {
          origin: 'http://seller.zz.localhost:3001',
          host: 'seller.zz.localhost:3001',
          marketId: 'ZZ',
        },
      ],
    };
    const at = (host: string, market: string) => {
      const path = ['catalog', 'public-images', market, PRODUCT, IMAGE, 'thumb'];
      return {
        path,
        request: new Request(`http://${host}/api/${path.join('/')}`, { headers: { host } }),
      };
    };
    for (const [host, market, status] of [
      ['seller.zz.localhost:3001', 'ZZ', 200],
      ['seller.zz.localhost:3001', 'AU', 404],
      ['seller.localhost:3001', 'ZZ', 404],
      // A percent-encoded Market is not the Market (the router decodes nothing for us here).
      ['seller.localhost:3001', '%41U', 404],
    ] as const) {
      const upstream = upstreamOk();
      const { path, request } = at(host, market);
      const response = await relay(two, request, path, upstream);
      expect(response.status, `${host} ${market}`).toBe(status);
      expect(upstream).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    }
  });

  it('refuses another Market, another size, a bad id, a longer path and any other method', async () => {
    const refused: { readonly path: readonly string[]; readonly method?: string }[] = [
      { path: ['catalog', 'public-images', 'NZ', PRODUCT, IMAGE, 'thumb'] },
      { path: ['catalog', 'public-images', 'au', PRODUCT, IMAGE, 'thumb'] },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'large'] },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'medium', 'x'] },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'large.webp'] },
      { path: ['catalog', 'public-images', 'AU', 'not-a-uuid', IMAGE, 'thumb'] },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, 'not-a-uuid', 'thumb'] },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'thumb', 'x'] },
      { path: ['catalog', 'public-images', PRODUCT, IMAGE, 'thumb'] },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'thumb'], method: 'POST' },
      { path: ['catalog', 'public-images', 'AU', PRODUCT, IMAGE, 'thumb'], method: 'DELETE' },
    ];
    for (const { path, method } of refused) {
      const upstream = upstreamOk();
      const response = await relay(config, read(path, method), path, upstream);
      expect(response.status, `${method ?? 'GET'} ${path.join('/')}`).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the payout account', () => {
  const get = (path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });

  it('reads the account and posts connect and link, and nothing else under it', async () => {
    const upstream = upstreamOk();
    const base = ['payments', 'seller', 'payout-account'];
    expect((await relay(config, get(base.join('/')), base, upstream)).status).toBe(200);
    expect((await relay(config, post(base.join('/')), base, upstream)).status).toBe(200);
    const link = [...base, 'link'];
    expect((await relay(config, post(link.join('/')), link, upstream)).status).toBe(200);
    expect((await relay(config, get(link.join('/')), link, upstream)).status).toBe(404);
    const other = [...base, 'other'];
    expect((await relay(config, post(other.join('/')), other, upstream)).status).toBe(404);
    const change = [...base, 'changes', '0190a000-0000-7000-8000-0000000000a1'];
    for (const [step, status] of [
      ['report', 200],
      ['withdraw', 200],
      ['resolve', 404],
    ] as const) {
      const path = [...change, step];
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(status);
    }
  });
});

describe('relay of the seller order routes', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const get = (query: string) =>
    new Request(`http://seller.localhost:3001/api/ordering/seller/orders${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });
  const list = ['ordering', 'seller', 'orders'];

  it('lists orders and forwards only limit and cursor', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, get('?limit=20&cursor=c1&x=1'), list, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/ordering/seller/orders?limit=20&cursor=c1',
    );
  });

  it('forwards the page mode and the filters of the list', async () => {
    const upstream = upstreamOk();
    const q =
      'page=2&pageSize=25&sort=total&direction=desc&status=shipped&to=2026-10-10T00%3A00%3A00.000Z';
    await relay(config, get(`?${q}&x=1`), list, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/ordering/seller/orders?${q}`);
  });

  it('posts the packing-slip selection to the documents route only', async () => {
    const upstream = upstreamOk();
    const path = [...list, 'documents'];
    expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
    const other = [...list, 'documents', 'x'];
    expect((await relay(config, post(other.join('/')), other, upstream)).status).toBe(404);
  });

  it('forwards the reference and the paging mode, and drops a paging mode it does not know', async () => {
    const upstream = upstreamOk();
    const q = 'page=1&paging=prev-next&q=0190a000-0000-7000-8000-000000000001';
    await relay(config, get(`?${q}&x=1`), list, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/ordering/seller/orders?${q}`);
    const refused = upstreamOk();
    await relay(config, get('?page=1&paging=infinite'), list, refused);
    expect(refused.mock.calls[0]?.[0]).not.toContain('paging=infinite');
  });

  it('relays the export with its own filter keys and drops the rest', async () => {
    const upstream = upstreamOk();
    const path = ['ordering', 'seller', 'orders', 'export'];
    const query = (q: string) =>
      new Request(`http://seller.localhost:3001/api/ordering/seller/orders/export${q}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      });
    expect(
      (
        await relay(
          config,
          query('?format=csv&status=shipped&from=2026-10-01T00:00:00.000Z&page=2&limit=5&x=1'),
          path,
          upstream,
        )
      ).status,
    ).toBe(200);
    await relay(config, query('?status=cancelled&format=pdf&to=yesterday'), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/ordering/seller/orders/export?format=csv&status=shipped&from=2026-10-01T00%3A00%3A00.000Z',
    );
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/ordering/seller/orders/export');
    // The file format, the optional columns and the selected ids are the export's own keys.
    const id = '0190a000-0000-7000-8000-000000000001';
    const own = `format=xlsx&columns=total%2Ccarrier&ids=${id}`;
    await relay(config, query(`?${own}`), path, upstream);
    expect(upstream.mock.calls[2]?.[0]).toBe(
      `http://api.test/ordering/seller/orders/export?${own}`,
    );
    await relay(config, query('?columns=buyer&ids=x'), path, upstream);
    expect(upstream.mock.calls[3]?.[0]).toBe('http://api.test/ordering/seller/orders/export');
  });

  it('posts ship and deliver by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    for (const action of ['ship', 'deliver']) {
      const path = [...list, ID, action];
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
    }
    for (const path of [[...list, 'x', 'ship'], [...list, ID, 'cancel'], [...list, ID], list]) {
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
    }
  });
});

describe('relay of the order unavailable and notes routes', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const list = ['ordering', 'seller', 'orders'];
  const send = (method: string, path: string[]) =>
    relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      path,
      upstreamOk(),
    );

  it('posts unavailable and notes by UUID only', async () => {
    for (const action of ['unavailable', 'notes']) {
      expect((await send('POST', [...list, ID, action])).status).toBe(200);
      expect((await send('POST', [...list, 'x', action])).status).toBe(404);
    }
  });

  it('does not relay the notes or activity reads, nor other methods', async () => {
    for (const action of ['notes', 'activity']) {
      expect((await send('GET', [...list, ID, action])).status).toBe(404);
    }
    expect((await send('POST', [...list, ID, 'activity'])).status).toBe(404);
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      expect((await send(method, [...list, ID, 'unavailable'])).status).toBe(404);
    }
  });
});

describe('relay of the seller ledger route', () => {
  const path = ['commission-payouts', 'seller', 'ledger'];
  const request = (method: string, query = '') =>
    new Request(`http://seller.localhost:3001/api/${path.join('/')}${query}`, {
      method,
      headers: { host: 'seller.localhost:3001' },
    });

  it('reads the ledger forwarding only limit and cursor', async () => {
    const upstream = upstreamOk();
    const answer = await relay(config, request('GET', '?limit=20&cursor=c1&x=1'), path, upstream);
    expect(answer.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/commission-payouts/seller/ledger?limit=20&cursor=c1',
    );
  });

  it('refuses every other method and path under it', async () => {
    expect((await relay(config, request('POST'), path, upstreamOk())).status).toBe(404);
    const other = [...path, 'x'];
    expect((await relay(config, request('GET'), other, upstreamOk())).status).toBe(404);
  });
});

describe('relay of the shop order alerts', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const request = (method: string, path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
  const path = ['sellers', 'store-settings', 'order-alerts'];
  const send = async (method: string, extra: readonly string[] = [], query = '') => {
    const upstream = upstreamOk();
    const full = [...path, ...extra];
    const answer = await relay(
      config,
      request(method, `${full.join('/')}${query}`),
      full,
      upstream,
    );
    return { status: answer.status, target: upstream.mock.calls[0]?.[0] };
  };

  it('reads and saves them, and pages their history', async () => {
    const base = `http://api.test/${path.join('/')}`;
    expect(await send('GET')).toEqual({ status: 200, target: base });
    expect((await send('PUT')).status).toBe(200);
    const page = `?after=${ID}&limit=20`;
    expect((await send('GET', ['history'], page)).target).toBe(`${base}/history${page}`);
    expect((await send('GET', ['history'], '?after=x&limit=999&sellerId=y')).target).toBe(
      `${base}/history`,
    );
  });

  it('has no other method', async () => {
    expect((await send('POST')).status).toBe(404);
    expect((await send('DELETE')).status).toBe(404);
    expect((await send('PUT', ['history'])).status).toBe(404);
  });
});

describe("relay of the store's opening hours", () => {
  it.each([
    ['GET', 'store-hours', 200],
    ['PUT', 'store-hours', 200],
    ['POST', 'store-hours', 404],
    ['DELETE', 'store-hours', 404],
    ['GET', 'store-status', 200],
    ['POST', 'store-status/closing/preview', 200],
    ['POST', 'store-status/closing', 200],
    ['POST', 'store-status/end', 200],
    ['POST', 'store-status/busy', 200],
    ['POST', 'store-status/pause', 200],
    ['POST', 'store-status', 404],
    ['DELETE', 'store-status/closing', 404],
  ])('%s %s answers %i', async (method, path, status) => {
    const upstream = upstreamOk();
    const answer = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/sellers/${path}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      ['sellers', ...path.split('/')],
      upstream,
    );
    expect(answer.status).toBe(status);
    expect(upstream).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});

describe('relay of phone notifications', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const send = async (method: string, extra: readonly string[] = []) => {
    const upstream = upstreamOk();
    const path = ['notifications', 'seller', 'push', ...extra];
    const answer = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method,
        headers: sameOrigin,
        ...(method === 'POST' ? { body: '{}' } : {}),
      }),
      path,
      upstream,
    );
    return { status: answer.status, target: upstream.mock.calls[0]?.[0] };
  };

  it('reads the devices, turns this one on and any own one off', async () => {
    const base = 'http://api.test/notifications/seller/push';
    expect(await send('GET')).toEqual({ status: 200, target: base });
    expect(await send('POST', ['devices'])).toEqual({ status: 200, target: `${base}/devices` });
    expect(await send('DELETE', ['devices', ID])).toEqual({
      status: 200,
      target: `${base}/devices/${ID}`,
    });
  });

  it('has no other route', async () => {
    expect((await send('POST')).status).toBe(404);
    expect((await send('GET', ['devices'])).status).toBe(404);
    expect((await send('DELETE', ['devices'])).status).toBe(404);
    expect((await send('DELETE', ['devices', 'x'])).status).toBe(404);
  });
});

describe('relay of the seller payout routes', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const read = (route: string, query = '') =>
    relay(
      config,
      new Request(`http://seller.localhost:3001/api/commission-payouts/seller/${route}${query}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      }),
      ['commission-payouts', 'seller', ...route.split('/')],
      upstreamOk(),
    );

  it.each(['payouts/next', 'payouts', 'payout-holds'])('reads %s', async (route) => {
    expect((await read(route)).status).toBe(200);
  });

  it('forwards the history limit and a cursor in the API shape, and nothing else', async () => {
    const upstream = upstreamOk();
    const cursor = `slot.1790000000000.${ID}`;
    await relay(
      config,
      new Request(
        `http://seller.localhost:3001/api/commission-payouts/seller/payouts?limit=20&cursor=${cursor}&sellerId=x`,
        { method: 'GET', headers: { host: 'seller.localhost:3001' } },
      ),
      ['commission-payouts', 'seller', 'payouts'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/seller/payouts?limit=20&cursor=${encodeURIComponent(cursor)}`,
    );
    const bad = upstreamOk();
    await relay(
      config,
      new Request(
        'http://seller.localhost:3001/api/commission-payouts/seller/payouts?limit=99999&cursor=a%20b',
        { method: 'GET', headers: { host: 'seller.localhost:3001' } },
      ),
      ['commission-payouts', 'seller', 'payouts'],
      bad,
    );
    expect(bad.mock.calls[0]?.[0]).toBe('http://api.test/commission-payouts/seller/payouts');
    // An older cursor without its sort is out of shape; a created cursor goes with its sort.
    const old = upstreamOk();
    await relay(
      config,
      new Request(
        `http://seller.localhost:3001/api/commission-payouts/seller/payouts?limit=20&cursor=1790000000000.${ID}`,
        { method: 'GET', headers: { host: 'seller.localhost:3001' } },
      ),
      ['commission-payouts', 'seller', 'payouts'],
      old,
    );
    expect(old.mock.calls[0]?.[0]).toBe(
      'http://api.test/commission-payouts/seller/payouts?limit=20',
    );
    const created = upstreamOk();
    const createdCursor = `created.1790000000000.${ID}`;
    await relay(
      config,
      new Request(
        `http://seller.localhost:3001/api/commission-payouts/seller/payouts?limit=20&sort=created&cursor=${createdCursor}`,
        { method: 'GET', headers: { host: 'seller.localhost:3001' } },
      ),
      ['commission-payouts', 'seller', 'payouts'],
      created,
    );
    expect(created.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/seller/payouts?limit=20&cursor=${encodeURIComponent(createdCursor)}&sort=created`,
    );
  });

  it('forwards the receive-estimate lines of an offer in their shape only (Offer page PR 4)', async () => {
    const send = async (query: string) => {
      const upstream = upstreamOk();
      const path = ['pricing', 'seller', 'offers', ID, 'receive-estimates'];
      await relay(
        config,
        new Request(`http://seller.localhost:3001/api/${path.join('/')}?${query}`, {
          method: 'GET',
          headers: { host: 'seller.localhost:3001' },
        }),
        path,
        upstream,
      );
      return upstream.mock.calls[0]?.[0];
    };
    const base = `http://api.test/pricing/seller/offers/${ID}/receive-estimates`;
    // Twenty pairs are longer than the usual cap and still cross.
    const twenty = Array.from({ length: 20 }, () => `${ID}:9999999999999`).join(',');
    expect(await send(`lines=${twenty}&rateBps=1`)).toBe(
      `${base}?lines=${encodeURIComponent(twenty)}`,
    );
    // Out of shape, or more than twenty pairs: dropped (the API then refuses the missing key).
    expect(await send(`lines=${ID}:0`)).toBe(base);
    expect(await send(`lines=${ID}:15.90`)).toBe(base);
    expect(await send(`lines=${twenty},${ID}:1`)).toBe(base);
  });

  it('forwards the earnings list filters, sort and page, and the export keys, in their shapes only', async () => {
    const send = async (path: string[], query: string) => {
      const upstream = upstreamOk();
      await relay(
        config,
        new Request(`http://seller.localhost:3001/api/${path.join('/')}?${query}`, {
          method: 'GET',
          headers: { host: 'seller.localhost:3001' },
        }),
        path,
        upstream,
      );
      return upstream.mock.calls[0]?.[0];
    };
    const list = ['commission-payouts', 'seller', 'payouts'];
    const from = '2026-11-01T00:00:00Z';
    expect(
      await send(
        list,
        `status=paid&q=${ID}&from=${from}&minAmount=100&maxAmount=900&sort=amount&direction=asc&page=2&pageSize=25&sellerId=x`,
      ),
    ).toBe(
      `http://api.test/commission-payouts/seller/payouts?page=2&pageSize=25&status=paid&q=${ID}&from=${encodeURIComponent(from)}&minAmount=100&maxAmount=900&sort=amount&direction=asc`,
    );
    // A value out of shape is dropped (the API answers for the rest).
    expect(await send(list, 'status=voided&sort=fee&q=x&minAmount=-1')).toBe(
      'http://api.test/commission-payouts/seller/payouts',
    );
    const file = ['commission-payouts', 'seller', 'payouts', 'export'];
    expect(
      await send(
        file,
        `format=xlsx&columns=gross,created,updated&ids=${ID},${ID}&status=failed&sort=slot&page=3`,
      ),
    ).toBe(
      `http://api.test/commission-payouts/seller/payouts/export?format=xlsx&columns=${encodeURIComponent('gross,created,updated')}&ids=${encodeURIComponent(`${ID},${ID}`)}&status=failed&sort=slot`,
    );
    // The export is strict: a known key out of shape refuses (400) and nothing goes upstream, so a
    // filter is never dropped into a wider file. The old `slot` column is gone.
    const strict = async (query: string) => {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        new Request(`http://seller.localhost:3001/api/${file.join('/')}?${query}`, {
          method: 'GET',
          headers: { host: 'seller.localhost:3001' },
        }),
        file,
        upstream,
      );
      return { response, upstream };
    };
    const many = Array.from({ length: 201 }, () => ID).join(',');
    for (const [query, key] of [
      ['columns=gross,slot', 'columns'],
      [`ids=${many}`, 'ids'],
      [`ids=${ID},nope`, 'ids'],
      ['status=voided', 'status'],
      ['from=yesterday', 'from'],
      ['to=2026-11-01', 'to'],
      ['minAmount=-1', 'minAmount'],
      ['maxAmount=1.5', 'maxAmount'],
      ['format=pdf', 'format'],
      ['sort=fee', 'sort'],
      ['direction=up', 'direction'],
      ['q=x', 'q'],
      [`ids=${ID}&ids=${ID}`, 'ids'],
      ['format=csv&format=xlsx', 'format'],
    ] as const) {
      const { response, upstream } = await strict(query);
      expect(response.status, query).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: key }] },
      });
      expect(upstream, query).not.toHaveBeenCalled();
    }
    // A key the export does not take is dropped, not refused.
    expect(await send(file, 'format=csv&page=2&sellerId=x')).toBe(
      'http://api.test/commission-payouts/seller/payouts/export?format=csv',
    );
  });

  it('relays the orders of a payout and its statement, and refuses a file asked for wrongly', async () => {
    const send = async (path: string, method = 'GET') => {
      const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
      const response = await relay(
        config,
        new Request(`http://seller.localhost:3001/api/${path}`, {
          method,
          headers: method === 'GET' ? { host: 'seller.localhost:3001' } : sameOrigin,
          ...(method === 'GET' ? {} : { body: '{}' }),
        }),
        path.split('?')[0]!.split('/'),
        upstream,
      );
      return { status: response.status, url: upstream.mock.calls[0]?.[0] };
    };
    const payout = `commission-payouts/seller/payouts/${ID}`;
    const orders = `${payout}/orders`;
    expect(
      (
        await send(
          `${orders}?view=refunded&q=MP-7K3D&minAmount=5000&sort=net&direction=asc&page=2&pageSize=25&paging=pages&sellerId=x`,
        )
      ).url,
    ).toBe(
      `http://api.test/${orders}?view=refunded&q=MP-7K3D&minAmount=5000&sort=net&direction=asc&page=2&pageSize=25&paging=pages`,
    );
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    expect((await send(`${orders}/export?format=xlsx&columns=rate,paid&ids=${ids}`)).url).toBe(
      `http://api.test/${orders}/export?format=xlsx&columns=rate%2Cpaid&ids=${encodeURIComponent(ids)}`,
    );
    expect((await send(`${payout}/statement?format=csv`)).url).toBe(
      `http://api.test/${payout}/statement?format=csv`,
    );
    // Neither the list nor a file answers another question than the one asked.
    for (const bad of [
      `${orders}?view=lost`,
      `${orders}?q=${'x'.repeat(600)}`,
      `${orders}/export?format=xls`,
      `${orders}/export?columns=secret`,
      `${orders}/export?ids=${ids},${ID}`,
      `${orders}/export?view=lost`,
      `${orders}/export?minAmount=1.5`,
      `${payout}/statement?format=pdf`,
      `${payout}/statement?format=csv&format=xlsx`,
    ]) {
      expect(await send(bad), bad).toEqual({ status: 400, url: undefined });
    }
    expect((await send(`commission-payouts/seller/payouts/nope/orders`)).status).toBe(404);
    expect((await send(orders, 'POST')).status).toBe(404);
    expect((await send(`${payout}/statement`, 'POST')).status).toBe(404);
  });

  it('does not relay the admin routes, a write or any other path under it', async () => {
    for (const path of [
      ['commission-payouts', 'admin', 'payouts'],
      ['commission-payouts', 'seller', 'payouts', ID, 'items'],
      ['commission-payouts', 'seller', 'payouts', 'next', 'x'],
    ]) {
      const upstream = upstreamOk();
      const request = new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method: 'GET',
        headers: { host: 'seller.localhost:3001' },
      });
      expect((await relay(config, request, path, upstream)).status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
    const upstream = upstreamOk();
    const path = ['commission-payouts', 'seller', 'payouts'];
    expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the seller team routes', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const team = ['identity', 'seller', 'team'];
  const get = (path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });

  it('lists the team forwarding only `after`, and reads the roles without a query', async () => {
    const upstream = upstreamOk();
    expect(
      (await relay(config, get(`${team.join('/')}?after=${ID}&limit=1`), team, upstream)).status,
    ).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/identity/seller/team?after=${ID}`);
    await relay(config, get(`${team.join('/')}?after=not-a-uuid`), team, upstream);
    expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://api.test/identity/seller/team');
    const roles = ['identity', 'seller', 'roles'];
    expect((await relay(config, get('identity/seller/roles?x=1'), roles, upstream)).status).toBe(
      200,
    );
    expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://api.test/identity/seller/roles');
    expect((await relay(config, post('identity/seller/roles'), roles, upstream)).status).toBe(404);
  });

  it('reads and confirms the team access update, without a query, and nothing near it', async () => {
    const upstream = upstreamOk();
    const path = 'identity/seller/team-access-update';
    expect((await relay(config, get(`${path}?x=1`), path.split('/'), upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    expect((await relay(config, post(path), path.split('/'), upstream)).status).toBe(200);
    expect(upstream.mock.calls.at(-1)?.[0]).toBe(`http://api.test/${path}`);
    for (const near of [`${path}/x`, `${path}s`]) {
      expect((await relay(config, post(near), near.split('/'), upstream)).status).toBe(404);
    }
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('posts an invitation and the anonymous acceptance, and nothing near them', async () => {
    const upstream = upstreamOk();
    for (const path of [
      [...team, 'invitations'],
      ['identity', 'seller', 'accept-invitation'],
    ]) {
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
    }
    for (const path of [
      [...team, 'invitations', 'x'],
      [...team, 'accounts'],
      ['identity', 'seller', 'accept-invitation', 'x'],
      team,
    ]) {
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
    }
    const list = [...team, 'invitations'];
    expect((await relay(config, get(list.join('/')), list, upstream)).status).toBe(404);
  });

  it('posts resend, revoke, role and remove by UUID only', async () => {
    const upstream = upstreamOk();
    for (const tail of [
      ['invitations', ID, 'resend'],
      ['invitations', ID, 'revoke'],
      ['accounts', ID, 'role'],
      ['accounts', ID, 'remove'],
    ]) {
      const path = [...team, ...tail];
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
    }
    for (const tail of [
      ['invitations', 'x', 'resend'],
      ['accounts', 'x', 'remove'],
      ['invitations', ID, 'remove'],
      ['accounts', ID, 'resend'],
      ['accounts', ID],
      ['accounts', ID, 'role', 'x'],
    ]) {
      const path = [...team, ...tail];
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
    }
    const path = [...team, 'accounts', ID, 'remove'];
    expect((await relay(config, get(path.join('/')), path, upstream)).status).toBe(404);
  });
});

describe('relay of the seller notice routes', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const notices = ['notifications', 'seller', 'notices'];
  const get = (path: readonly string[], query = '') =>
    new Request(`http://seller.localhost:3001/api/${path.join('/')}${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });

  it('lists notices forwarding only a valid `show` and `before`, and reads the count', async () => {
    const upstream = upstreamOk();
    const query = `?show=read&before=${ID}&x=1`;
    expect((await relay(config, get(notices, query), notices, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/notifications/seller/notices?show=read&before=${ID}`,
    );
    await relay(config, get(notices, '?show=everything&before=x'), notices, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/notifications/seller/notices');
    const count = [...notices, 'unread-count'];
    expect((await relay(config, get(count), count, upstream)).status).toBe(200);
  });

  it('reads the waiting orders the panel rings for, without a query, and never posts there', async () => {
    const upstream = upstreamOk();
    const waiting = ['ordering', 'seller', 'orders', 'waiting'];
    expect((await relay(config, get(waiting, '?x=1'), waiting, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/ordering/seller/orders/waiting');
    expect((await relay(config, post(waiting.join('/')), waiting, upstream)).status).toBe(404);
  });

  it('reads the orders of the Counter screen and answers one, and nothing near them', async () => {
    const upstream = upstreamOk();
    const counter = ['ordering', 'seller', 'orders', 'counter'];
    expect((await relay(config, get(counter, '?x=1'), counter, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/ordering/seller/orders/counter');
    const send = (path: string[], headers?: Record<string, string>) =>
      relay(config, post(path.join('/'), headers), path, upstream);
    for (const answer of ['accept', 'reject']) {
      expect((await send([...counter, ID, answer])).status).toBe(200);
      const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
      expect((await send([...counter, ID, answer], crossSite)).status).toBe(403);
    }
    for (const path of [
      counter,
      [...counter, ID],
      [...counter, 'x', 'accept'],
      [...counter, ID, 'ready'],
    ]) {
      expect((await send(path)).status).toBe(404);
    }
  });

  it('posts read-all and one read by UUID, same-origin only, and nothing near them', async () => {
    const upstream = upstreamOk();
    for (const path of [
      [...notices, 'read-all'],
      [...notices, ID, 'read'],
    ]) {
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
      const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
      expect((await relay(config, post(path.join('/'), crossSite), path, upstream)).status).toBe(
        403,
      );
    }
    for (const path of [
      [...notices, 'x', 'read'],
      [...notices, ID, 'delete'],
      [...notices, ID],
      notices,
      [...notices, 'unread-count'],
    ]) {
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
    }
  });
});

describe('relay of the store profile', () => {
  const IMAGE = '01990000-0000-7000-8000-00000000d001';
  const call = (
    method: string,
    path: string,
    body?: string,
    headers: Record<string, string> = sameOrigin,
  ) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
    });
  const send = (method: string, path: string, body?: string) =>
    relay(config, call(method, path, body), path.split('/'), upstreamOk());

  it('relays the read, the About save, the two image saves and the two removes', async () => {
    expect((await send('GET', 'sellers/store-profile')).status).toBe(200);
    expect((await send('PUT', 'sellers/store-profile/about', '{}')).status).toBe(200);
    expect((await send('PUT', 'sellers/store-profile', '{}')).status).toBe(200);
    for (const kind of ['logo', 'banner']) {
      expect((await send('PUT', `sellers/store-profile/${kind}`, '{}')).status).toBe(200);
      expect((await send('DELETE', `sellers/store-profile/${kind}`)).status).toBe(200);
    }
  });

  it('refuses other shapes under it: the wrong method, an unknown image kind, a seller id', async () => {
    const refused: [string, string][] = [
      ['POST', 'sellers/store-profile'],
      ['DELETE', 'sellers/store-profile'],
      ['POST', 'sellers/store-profile/about'],
      ['DELETE', 'sellers/store-profile/about'],
      ['PUT', 'sellers/store-profile/avatar'],
      ['DELETE', 'sellers/store-profile/avatar'],
      ['GET', `sellers/store-profile/${IMAGE}`],
      ['GET', 'sellers/store-profile/logo'],
    ];
    for (const [method, path] of refused) {
      const upstream = upstreamOk();
      const body = method === 'GET' ? undefined : '{}';
      const response = await relay(config, call(method, path, body), path.split('/'), upstream);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });

  it('takes a logo or banner body of 1 MiB, where the About save stops at 16 KB', async () => {
    const big = JSON.stringify({ data: 'A'.repeat(1024 * 1024) });
    expect((await send('PUT', 'sellers/store-profile/logo', big)).status).toBe(200);
    expect((await send('PUT', 'sellers/store-profile/banner', big)).status).toBe(200);
    expect((await send('PUT', 'sellers/store-profile/about', big)).status).toBe(413);
    expect(
      (await send('PUT', 'sellers/store-profile/logo', 'A'.repeat(5800 * 1024 + 1))).status,
    ).toBe(413);
  });

  it('takes the whole-profile save up to two photo bodies, and no more', async () => {
    const two = JSON.stringify({ about: {}, logo: { data: 'A'.repeat(5000 * 1024) } });
    expect((await send('PUT', 'sellers/store-profile', two)).status).toBe(200);
    expect(
      (await send('PUT', 'sellers/store-profile', 'A'.repeat(2 * 5800 * 1024 + 1))).status,
    ).toBe(413);
    // Only the whole-profile route gets that room: the About save stays at 16 KB.
    expect((await send('PUT', 'sellers/store-profile/about', two)).status).toBe(413);
  });

  it('relays an image read for small and large by UUID, and refuses other sizes and ids', async () => {
    for (const size of ['small', 'large']) {
      const path = `sellers/store-profile/images/${IMAGE}/${size}`;
      expect((await send('GET', path)).status).toBe(200);
    }
    for (const path of [
      `sellers/store-profile/images/${IMAGE}/huge`,
      'sellers/store-profile/images/not-a-uuid/small',
    ]) {
      expect((await send('GET', path)).status).toBe(404);
    }
  });

  it('refuses an unsafe request that is not same-origin', async () => {
    const upstream = upstreamOk();
    const path = 'sellers/store-profile/about';
    const response = await relay(
      config,
      call('PUT', path, '{}', { ...sameOrigin, 'sec-fetch-site': 'cross-site' }),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay allowlist for the seller tag list', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const send = (method: string, path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it('relays the read with search, afterId and limit, and drops other query keys', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      send('GET', `catalog/seller/topics?search=eid&afterId=${ID}&limit=100&status=archived&x=1`),
      ['catalog', 'seller', 'topics'],
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/seller/topics?search=eid&afterId=${ID}&limit=100`,
    );
  });

  it('drops a malformed afterId and limit', async () => {
    const bad = upstreamOk();
    await relay(
      config,
      send('GET', 'catalog/seller/topics?afterId=nope&limit=abc'),
      ['catalog', 'seller', 'topics'],
      bad,
    );
    expect(bad.mock.calls[0]?.[0]).toBe('http://api.test/catalog/seller/topics');
  });

  it('relays no write and no id path', async () => {
    for (const [method, path] of [
      ['POST', 'catalog/seller/topics'],
      ['PUT', `catalog/seller/topics/${ID}`],
      ['GET', `catalog/seller/topics/${ID}`],
      ['DELETE', 'catalog/seller/topics'],
    ] as const) {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, path), path.split('/'), upstream);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(upstream).not.toHaveBeenCalled();
    }
  });
});

describe('relay allowlist for the seller brand picker', () => {
  const send = (method: string, path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it('relays the read with search and limit, and drops other query keys', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      send('GET', 'catalog/seller/brand-picker?search=Acme%20Tea&limit=20&status=draft'),
      ['catalog', 'seller', 'brand-picker'],
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/seller/brand-picker?search=Acme+Tea&limit=20',
    );
  });

  it('relays no write', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      send('POST', 'catalog/seller/brand-picker'),
      ['catalog', 'seller', 'brand-picker'],
      upstream,
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay allowlist for the seller discounts', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const relayed = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, url: upstream.mock.calls[0]?.[0] };
  };

  it('relays the list and its counts with their own query keys only', async () => {
    const list = 'promotions/seller/list';
    const query =
      'q=honey&type=SELLER_SALE%2CGIFT_WITH_PURCHASE&status=PENDING_APPROVAL&budget=warning&view=waiting&sort=ends&direction=asc&page=2&pageSize=50&paging=prev-next';
    expect((await relayed('GET', `${list}?${query}&sellerId=${ID}&owner=SELLER`)).url).toBe(
      `http://api.test/${list}?${query}`,
    );
    expect(
      (await relayed('GET', `${list}?type=FREE_SHIPPING&status=x&view=needs-review&page=0`)).url,
    ).toBe(`http://api.test/${list}`);
    expect((await relayed('GET', `${list}/counts?q=honey&view=waiting&page=2`)).url).toBe(
      `http://api.test/${list}/counts?q=honey`,
    );
  });

  it('refuses an export whose filter or ids are out of shape, and never widens it', async () => {
    const file = 'promotions/seller/list/export';
    const many = Array.from({ length: 200 }, () => ID).join(',');
    expect((await relayed('GET', `${file}?format=xlsx&columns=status,uses&ids=${many}`)).url).toBe(
      `http://api.test/${file}?format=xlsx&columns=status%2Cuses&ids=${encodeURIComponent(many)}`,
    );
    for (const query of [
      `ids=${many},${ID}`,
      'ids=nope',
      'type=REFERRAL',
      'status=active',
      'columns=funding',
      'format=pdf',
    ]) {
      expect(await relayed('GET', `${file}?${query}`), query).toEqual({
        status: 400,
        url: undefined,
      });
    }
  });

  it('relays one discount, the form options, the sample sale and the products of a discount', async () => {
    for (const [method, path] of [
      ['GET', `promotions/seller/promotions/${ID}`],
      ['GET', 'promotions/seller/form-options'],
      ['POST', 'promotions/seller/preview'],
      ['PATCH', `promotions/seller/promotions/${ID}`],
    ] as const) {
      expect((await relayed(method, path)).url, path).toBe(`http://api.test/${path}`);
    }
    const ids = Array.from({ length: 100 }, () => ID).join(',');
    expect((await relayed('GET', `catalog/seller/offers?productIds=${ids}`)).url).toBe(
      `http://api.test/catalog/seller/offers?productIds=${encodeURIComponent(ids)}`,
    );
  });

  it('relays no admin route, no delete and no other path', async () => {
    for (const [method, path] of [
      ['GET', 'promotions/admin/list'],
      ['GET', 'promotions/admin/form-options'],
      ['POST', 'promotions/admin/preview-quote'],
      ['POST', `promotions/seller/promotions/${ID}/approve`],
      ['DELETE', `promotions/seller/promotions/${ID}`],
      ['GET', 'promotions/seller/preview'],
    ] as const) {
      expect((await relayed(method, path)).url, `${method} ${path}`).toBeUndefined();
    }
  });
});

describe('relay allowlist for the shared campaigns', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const relayed = async (method: string, target: string) => {
    const upstream = upstreamOk();
    await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return upstream.mock.calls[0]?.[0];
  };

  it('relays the list, the opt-in and the preview with its own query keys only', async () => {
    expect(await relayed('GET', 'promotions/seller/campaigns?sellerId=x')).toBe(
      'http://api.test/promotions/seller/campaigns',
    );
    const optIn = `promotions/seller/campaigns/${ID}/opt-in`;
    expect(await relayed('PUT', optIn)).toBe(`http://api.test/${optIn}`);
    const preview = 'promotions/seller/payout-preview';
    const query = `priceMinor=2000&promotionId=${ID}&offerId=${ID}&variantId=${ID}`;
    expect(await relayed('GET', `${preview}?${query}&taxRateBps=0`)).toBe(
      `http://api.test/${preview}?${query}`,
    );
  });

  it('relays no other method or campaign path', async () => {
    for (const [method, path] of [
      ['POST', 'promotions/seller/campaigns'],
      ['DELETE', `promotions/seller/campaigns/${ID}/opt-in`],
      ['GET', `promotions/admin/promotions/${ID}/sellers`],
    ] as const) {
      expect(await relayed(method, path), `${method} ${path}`).toBeUndefined();
    }
  });
});

describe('relay allowlist for the seller reviews', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const send = (method: string, path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it('relays the list read with its cursor and drops other query keys', async () => {
    const upstream = upstreamOk();
    const cursor = `1760000000000_${ID}`;
    const response = await relay(
      config,
      send('GET', `reviews/seller?cursor=${cursor}&limit=500&x=1`),
      ['reviews', 'seller'],
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/reviews/seller?cursor=${cursor}`);
    const bad = upstreamOk();
    await relay(config, send('GET', 'reviews/seller?cursor=nonsense'), ['reviews', 'seller'], bad);
    expect(bad.mock.calls[0]?.[0]).toBe('http://api.test/reviews/seller');
  });

  it('relays the statistics and the saved reply texts (reviews v2 phase 7)', async () => {
    const TEMPLATE = '0190a000-0000-7000-8000-0000000000b2';
    for (const [method, path, parts] of [
      ['GET', 'reviews/seller/stats', ['reviews', 'seller', 'stats']],
      ['GET', 'reviews/seller/reply-templates', ['reviews', 'seller', 'reply-templates']],
      ['POST', 'reviews/seller/reply-templates', ['reviews', 'seller', 'reply-templates']],
      [
        'PATCH',
        `reviews/seller/reply-templates/${TEMPLATE}`,
        ['reviews', 'seller', 'reply-templates', TEMPLATE],
      ],
      [
        'DELETE',
        `reviews/seller/reply-templates/${TEMPLATE}`,
        ['reviews', 'seller', 'reply-templates', TEMPLATE],
      ],
    ] as const) {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, path), [...parts], upstream);
      expect(response.status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    }
    // A made-up path under the same prefix is still refused.
    const refused = upstreamOk();
    const other = await relay(
      config,
      send('GET', 'reviews/seller/reply-templates/extra/path'),
      ['reviews', 'seller', 'reply-templates', 'extra', 'path'],
      refused,
    );
    expect(other.status).toBeGreaterThanOrEqual(400);
    expect(refused).not.toHaveBeenCalled();
  });

  it('relays the super list and its export with their own query keys only', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      send(
        'GET',
        'reviews/seller/list?view=unanswered&minRating=2&sort=rating&direction=asc&paging=prev-next&page=2&pageSize=50&x=1&sellerId=7',
      ),
      ['reviews', 'seller', 'list'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/reviews/seller/list?view=unanswered&minRating=2&sort=rating&direction=asc&paging=prev-next&page=2&pageSize=50',
    );
    const bad = upstreamOk();
    await relay(
      config,
      send('GET', 'reviews/seller/list?view=other&minRating=9&pageSize=500&page=0'),
      ['reviews', 'seller', 'list'],
      bad,
    );
    expect(bad.mock.calls[0]?.[0]).toBe('http://api.test/reviews/seller/list');
    const exported = upstreamOk();
    await relay(
      config,
      send(
        'GET',
        `reviews/seller/export?format=xlsx&columns=order-ref,reply&ids=${ID}&reply=none&x=1`,
      ),
      ['reviews', 'seller', 'export'],
      exported,
    );
    expect(exported.mock.calls[0]?.[0]).toBe(
      `http://api.test/reviews/seller/export?format=xlsx&columns=order-ref%2Creply&ids=${ID}&reply=none`,
    );
  });

  it.each(['seller.catalog.attribute-suggestions', 'seller.catalog.topic-suggestions'])(
    'relays the saved filters of %s on the generic route (BUG-008)',
    async (key) => {
      const read = upstreamOk();
      await relay(
        config,
        send('GET', `lists/seller/saved-filters?listKey=${key}&x=1`),
        ['lists', 'seller', 'saved-filters'],
        read,
      );
      expect(read.mock.calls[0]?.[0]).toBe(
        `http://api.test/lists/seller/saved-filters?listKey=${key}`,
      );
    },
  );

  it('relays the saved filters of the Reviews list on the generic routes, for its list key only', async () => {
    const key = 'seller.reviews.list';
    const read = upstreamOk();
    await relay(
      config,
      send('GET', `lists/seller/saved-filters?listKey=${key}&x=1`),
      ['lists', 'seller', 'saved-filters'],
      read,
    );
    expect(read.mock.calls[0]?.[0]).toBe(
      `http://api.test/lists/seller/saved-filters?listKey=${key}`,
    );
    const other = upstreamOk();
    await relay(
      config,
      send('GET', 'lists/seller/saved-filters?listKey=admin.catalog.products'),
      ['lists', 'seller', 'saved-filters'],
      other,
    );
    expect(other.mock.calls[0]?.[0]).toBe('http://api.test/lists/seller/saved-filters');
    const removed = upstreamOk();
    await relay(
      config,
      send('DELETE', `lists/seller/saved-filters/${ID}?listKey=${key}&x=1`),
      ['lists', 'seller', 'saved-filters', ID],
      removed,
    );
    expect(removed.mock.calls[0]?.[0]).toBe(
      `http://api.test/lists/seller/saved-filters/${ID}?listKey=${key}`,
    );
    const status = async (method: string, path: string) =>
      (await relay(config, send(method, path), path.split('/'), upstreamOk())).status;
    expect(await status('POST', 'lists/seller/saved-filters')).toBe(200);
    expect(await status('PUT', `lists/seller/saved-filters/${ID}`)).toBe(200);
    expect(await status('PUT', 'lists/seller/saved-filters/order')).toBe(404);
  });

  it('relays reply (POST and PATCH) and report (POST) by UUID, and refuses other shapes', async () => {
    const upstream = upstreamOk();
    const ok = [
      ['POST', ['reviews', 'seller', ID, 'reply']],
      ['PATCH', ['reviews', 'seller', ID, 'reply']],
      ['POST', ['reviews', 'seller', ID, 'report']],
    ] as const;
    for (const [method, path] of ok) {
      expect((await relay(config, send(method, 'x'), [...path], upstream)).status).toBe(200);
    }
    for (const [method, path] of [
      ['PUT', ['reviews', 'seller', ID, 'reply']],
      ['DELETE', ['reviews', 'seller', ID, 'reply']],
      ['PATCH', ['reviews', 'seller', ID, 'report']],
      ['POST', ['reviews', 'seller', 'not-a-uuid', 'reply']],
      ['POST', ['reviews', 'seller', ID, 'hide']],
      ['POST', ['reviews', 'admin', 'settings']],
      ['POST', ['reviews', 'products']],
    ] as const) {
      expect((await relay(config, send(method, 'x'), [...path], upstream)).status).toBe(404);
    }
  });

  it.each(['attribute-suggestions', 'topic-suggestions'])(
    'forwards the sent range of %s as instants, and drops other text',
    async (name) => {
      const target = ['catalog', 'seller', name];
      const from = '2026-11-14T00:00:00+10:00';
      const to = '2026-11-21T00:00:00+10:00';
      const request = (q: string) =>
        new Request(`http://seller.localhost:3001/api/catalog/seller/${name}${q}`, {
          method: 'GET',
          headers: { host: 'seller.localhost:3001' },
        });
      const list = upstreamOk();
      await relay(
        config,
        request(
          `?status=open&createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}`,
        ),
        target,
        list,
      );
      const sent = new URL(list.mock.calls[0]?.[0] as string).searchParams;
      expect(sent.get('createdFrom')).toBe(from);
      expect(sent.get('createdTo')).toBe(to);
      const refused = upstreamOk();
      await relay(config, request('?createdFrom=yesterday&createdTo=2026-11-21'), target, refused);
      expect(refused.mock.calls[0]?.[0]).toBe(`http://api.test/catalog/seller/${name}`);
    },
  );

  it('relays the delete of an own product by its id only', async () => {
    const upstream = upstreamOk();
    const path = ['catalog', 'seller', 'products', ID];
    expect((await relay(config, send('DELETE', 'x'), path, upstream)).status).toBe(200);
    for (const bad of [
      ['catalog', 'seller', 'products', 'not-a-uuid'],
      ['catalog', 'seller', 'products'],
      ['catalog', 'admin', 'products', ID],
    ]) {
      expect((await relay(config, send('DELETE', 'x'), bad, upstream)).status).toBe(404);
    }
  });

  it("relays only the seller's own value suggestion write", async () => {
    const upstream = upstreamOk();
    const path = ['catalog', 'seller', 'products', ID, 'attribute-suggestions'];
    expect((await relay(config, send('POST', 'x'), path, upstream)).status).toBe(200);
    for (const [method, bad] of [
      ['GET', path],
      ['PUT', path],
      ['POST', ['catalog', 'seller', 'products', 'not-a-uuid', 'attribute-suggestions']],
      ['POST', ['catalog', 'admin', 'attribute-suggestions']],
      ['POST', [...path, 'approve']],
    ] as const) {
      expect((await relay(config, send(method, 'x'), [...bad], upstream)).status).toBe(404);
    }
  });

  it("relays only the seller's own tag suggestion write", async () => {
    const upstream = upstreamOk();
    const path = ['catalog', 'seller', 'products', ID, 'topic-suggestions'];
    expect((await relay(config, send('POST', 'x'), path, upstream)).status).toBe(200);
    for (const [method, bad] of [
      ['GET', path],
      ['PUT', path],
      ['POST', ['catalog', 'seller', 'products', 'not-a-uuid', 'topic-suggestions']],
      ['POST', ['catalog', 'admin', 'topic-suggestions']],
      ['POST', [...path, 'approve']],
    ] as const) {
      expect((await relay(config, send(method, 'x'), [...bad], upstream)).status).toBe(404);
    }
  });

  it('refuses a cross-site PATCH of a reply', async () => {
    const request = new Request(`http://seller.localhost:3001/api/reviews/seller/${ID}/reply`, {
      method: 'PATCH',
      headers: { ...sameOrigin, 'sec-fetch-site': 'cross-site' },
      body: '{}',
    });
    const response = await relay(config, request, ['reviews', 'seller', ID, 'reply'], upstreamOk());
    expect(response.status).toBe(403);
  });
});

describe('relay of the seller assistant price list routes (seller assistant phase 1, PR 6)', () => {
  const ID = '0190a000-0000-7000-8000-0000000000c1';
  const BASE = 'assistant/own/seller-assistant';
  const run = async (method: string, path: string, body = '{}') => {
    const upstream = upstreamOk();
    const request = new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' || method === 'HEAD' ? {} : { body }),
    });
    const response = await relay(config, request, path.split('/'), upstream);
    return { response, upstream };
  };

  it.each([
    ['POST', `${BASE}/price-lists`],
    // Phase 4: a picture or PDF read into a table to check.
    ['POST', `${BASE}/price-files`],
    ['GET', `${BASE}/change-sets/${ID}`],
    ['DELETE', `${BASE}/change-sets/${ID}`],
    // PR 7: the pricing dry-run of the suggested prices.
    ['POST', 'pricing/seller/regular-price-previews'],
  ])('relays %s %s', async (method, path) => {
    const { response, upstream } = await run(method, path);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['GET', `${BASE}/price-lists`],
    ['PUT', `${BASE}/price-lists`],
    ['GET', `${BASE}/price-files`],
    ['PUT', `${BASE}/price-files`],
    ['PUT', `${BASE}/change-sets/${ID}`],
    ['POST', `${BASE}/change-sets/${ID}`],
    ['GET', `${BASE}/change-sets`],
    ['GET', `${BASE}/change-sets/not-a-uuid`],
    ['DELETE', `${BASE}/change-sets/${ID}/rows`],
    ['GET', 'pricing/seller/regular-price-previews'],
    ['PUT', 'pricing/seller/regular-price-previews'],
  ])('refuses %s %s', async (method, path) => {
    const { response, upstream } = await run(method, path);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('takes a price list file up to 7200 KiB and no other assistant body above 16 KB', async () => {
    const file = JSON.stringify({ source: 'file', data: 'A'.repeat(6 * 1024 * 1024) });
    expect((await run('POST', `${BASE}/price-lists`, file)).response.status).toBe(200);
    const over = await run('POST', `${BASE}/price-lists`, 'A'.repeat(7200 * 1024 + 1));
    expect(over.response.status).toBe(413);
    expect(over.upstream).not.toHaveBeenCalled();
    const photo = await run('POST', `${BASE}/price-files`, 'A'.repeat(7200 * 1024 + 1));
    expect(photo.response.status).toBe(413);
    const message = await run('POST', `${BASE}/messages`, 'A'.repeat(17 * 1024));
    expect(message.response.status).toBe(413);
  });
});

describe('relay of the seller import routes (catalog design 14c)', () => {
  const ID = '0190a000-0000-7000-8000-0000000000b1';
  const BASE = 'catalog/seller/imports';
  const send = (method: string, path: string, body = '{}') =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' || method === 'HEAD' ? {} : { body }),
    });
  const run = async (method: string, path: string, body?: string) => {
    const upstream = upstreamOk();
    const segments = (path.split('?')[0] ?? '').split('/');
    const response = await relay(config, send(method, path, body), segments, upstream);
    return { response, upstream };
  };

  it.each([
    ['GET', `${BASE}/template`],
    ['GET', `${BASE}/current`],
    ['GET', `${BASE}/${ID}`],
    ['GET', `${BASE}/${ID}/report?kind=errors`],
    ['POST', BASE],
    ['POST', `${BASE}/${ID}/start`],
    ['POST', `${BASE}/${ID}/resume`],
    ['POST', `${BASE}/${ID}/discard`],
    ['POST', `${BASE}/${ID}/photos`],
  ])('relays %s %s', async (method, path) => {
    const { response, upstream } = await run(method, path);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['PUT', BASE],
    ['DELETE', BASE],
    ['PATCH', `${BASE}/${ID}`],
    ['PUT', `${BASE}/${ID}`],
    ['DELETE', `${BASE}/${ID}`],
    ['POST', `${BASE}/${ID}`],
    ['POST', `${BASE}/template`],
    ['POST', `${BASE}/current`],
    ['GET', BASE],
    ['GET', `${BASE}/${ID}/start`],
    ['GET', `${BASE}/${ID}/resume`],
    ['GET', `${BASE}/${ID}/discard`],
    ['GET', `${BASE}/${ID}/photos`],
    ['POST', `${BASE}/${ID}/report`],
    ['PUT', `${BASE}/${ID}/photos`],
    ['DELETE', `${BASE}/${ID}/photos`],
    ['PUT', `${BASE}/${ID}/start`],
    ['GET', `${BASE}/not-a-uuid`],
    ['POST', `${BASE}/not-a-uuid/start`],
    ['POST', `${BASE}/${ID}/photos/extra`],
    ['POST', `${BASE}/${ID}/other`],
  ])('refuses %s %s', async (method, path) => {
    const { response, upstream } = await run(method, path);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards only a valid report kind', async () => {
    for (const kind of ['errors', 'full']) {
      const { upstream } = await run('GET', `${BASE}/${ID}/report?kind=${kind}&x=1`);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${BASE}/${ID}/report?kind=${kind}`);
    }
    const bad = await run('GET', `${BASE}/${ID}/report?kind=everything`);
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${BASE}/${ID}/report`);
    const poll = await run('GET', `${BASE}/${ID}?kind=full`);
    expect(poll.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${BASE}/${ID}`);
  });

  it('takes the file upload up to its cap and the photo body up to 5.8 MiB, and no other body above 16 KB', async () => {
    const file = JSON.stringify({ mode: 'my-products', data: 'A'.repeat(13 * 1024 * 1024) });
    const uploaded = await run('POST', BASE, file);
    expect(uploaded.response.status).toBe(200);
    const over = await run('POST', BASE, 'A'.repeat(14500 * 1024 + 1));
    expect(over.response.status).toBe(413);
    expect(over.upstream).not.toHaveBeenCalled();

    const photo = await run(
      'POST',
      `${BASE}/${ID}/photos`,
      JSON.stringify({ data: 'A'.repeat(5 * 1024 * 1024) }),
    );
    expect(photo.response.status).toBe(200);
    const tooBig = await run('POST', `${BASE}/${ID}/photos`, 'A'.repeat(5800 * 1024 + 1));
    expect(tooBig.response.status).toBe(413);

    const start = await run('POST', `${BASE}/${ID}/start`, 'A'.repeat(17 * 1024));
    expect(start.response.status).toBe(413);
    expect(start.upstream).not.toHaveBeenCalled();
  });

  it('refuses an unsafe import request that is not same-origin', async () => {
    const upstream = upstreamOk();
    const cross = new Request(`http://seller.localhost:3001/api/${BASE}/${ID}/start`, {
      method: 'POST',
      headers: { ...sameOrigin, 'sec-fetch-site': 'cross-site' },
      body: '{}',
    });
    const response = await relay(config, cross, [...BASE.split('/'), ID, 'start'], upstream);
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the CSV report back with its type and nosniff', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('row,code\n1,ok\n', {
          status: 200,
          headers: { 'content-type': 'text/csv; charset=utf-8' },
        }),
      ),
    );
    const response = await relay(
      config,
      send('GET', `${BASE}/${ID}/report?kind=full`),
      [...BASE.split('/'), ID, 'report'],
      upstream,
    );
    expect(response.headers.get('content-type')).toContain('text/csv');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe('row,code\n1,ok\n');
  });
});

describe('relay of the seller Offer list', () => {
  const list = ['catalog', 'seller', 'offers'];
  const get = (query: string) =>
    new Request(`http://seller.localhost:3001/api/catalog/seller/offers${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });

  it('forwards the list parameters, the paging mode included, and drops everything else', async () => {
    const upstream = upstreamOk();
    const query =
      '?view=drafts&q=olive&status=draft&listed=false&sort=sku&direction=asc&page=2&pageSize=50' +
      '&paging=prev-next&extra=1';
    expect((await relay(config, get(query), list, upstream)).status).toBe(200);
    const sent = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(sent.pathname).toBe('/catalog/seller/offers');
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      view: 'drafts',
      q: 'olive',
      status: 'draft',
      listed: 'false',
      sort: 'sku',
      direction: 'asc',
      page: '2',
      pageSize: '50',
      paging: 'prev-next',
    });
  });

  it('drops a value of the wrong shape', async () => {
    const upstream = upstreamOk();
    await relay(config, get('?view=bogus&sort=name&paging=infinite&page=1'), list, upstream);
    const sent = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(Object.fromEntries(sent.searchParams)).toEqual({ page: '1' });
  });
});

describe('relay of the seller product list', () => {
  const CATEGORY = '0190a000-0000-7000-8000-0000000000c1';
  const list = ['catalog', 'seller', 'products'];
  const get = (query: string) =>
    new Request(`http://seller.localhost:3001/api/catalog/seller/products${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });

  it('forwards the list parameters and drops everything else, keyset ones included', async () => {
    const upstream = upstreamOk();
    const query =
      `?view=in-review&q=olive%20oil&status=draft&categoryId=${CATEGORY}&paused=true` +
      '&typeCode=grocery&sort=name&direction=asc&page=2&pageSize=50&afterId=x&limit=5&extra=1';
    expect((await relay(config, get(query), list, upstream)).status).toBe(200);
    const sent = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(sent.pathname).toBe('/catalog/seller/products');
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      view: 'in-review',
      q: 'olive oil',
      status: 'draft',
      categoryId: CATEGORY,
      paused: 'true',
      typeCode: 'grocery',
      sort: 'name',
      direction: 'asc',
      page: '2',
      pageSize: '50',
    });
  });

  it('drops a parameter with a value of the wrong shape, so the API never sees it', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      get('?view=everything&status=withdrawn&categoryId=x&paused=1&sort=price&page=-1&pageSize=30'),
      list,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/seller/products');
  });

  it('still relays a product photo thumbnail for the list', async () => {
    const upstream = upstreamOk();
    const path = ['catalog', 'seller', 'products', CATEGORY, 'images', CATEGORY, 'thumb'];
    const request = get(`/${CATEGORY}/images/${CATEGORY}/thumb`);
    expect((await relay(config, request, path, upstream)).status).toBe(200);
  });
});

describe('relay of the Offers export', () => {
  const OFFER = '0190a000-0000-7000-8000-0000000000b1';
  const EXPORT = ['catalog', 'seller', 'offers', 'export'];
  const get = (query: string) =>
    new Request(`http://seller.localhost:3001/api/catalog/seller/offers/export${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });

  it('forwards the selector, format, columns and ids, and drops the page and everything else', async () => {
    const upstream = upstreamOk();
    const query =
      `?format=xlsx&columns=sku,code,listed&offerIds=${OFFER}&view=live&q=olive%20oil` +
      '&status=published&listed=true&sort=sku&direction=asc&page=2&pageSize=50&paging=pages&x=1';
    expect((await relay(config, get(query), EXPORT, upstream)).status).toBe(200);
    const sent = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(sent.pathname).toBe('/catalog/seller/offers/export');
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      format: 'xlsx',
      columns: 'sku,code,listed',
      offerIds: OFFER,
      view: 'live',
      q: 'olive oil',
      status: 'published',
      listed: 'true',
      sort: 'sku',
      direction: 'asc',
    });
  });

  it('drops values that do not fit instead of forwarding them', async () => {
    const upstream = upstreamOk();
    await relay(config, get('?format=pdf&columns=price&offerIds=x&sort=name'), EXPORT, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/seller/offers/export');
  });
});

describe('relay of the Products export and saved filters (catalog design 9.2c, 9.2d)', () => {
  const PRODUCT = '0190a000-0000-7000-8000-0000000000b1';
  const CATEGORY = '0190a000-0000-7000-8000-0000000000c1';
  const FILTER = '0190a000-0000-7000-8000-0000000000f1';
  const EXPORT = ['catalog', 'seller', 'products', 'export'];
  const FILTERS = ['catalog', 'seller', 'saved-filters'];
  const get = (query: string, path = 'catalog/seller/products/export') =>
    new Request(`http://seller.localhost:3001/api/${path}${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });
  const write = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers,
      ...(method === 'DELETE' ? {} : { body: '{"name":"x"}' }),
    });

  it('forwards the export selector, format, columns and ids, and drops the page and everything else', async () => {
    const upstream = upstreamOk();
    const ids = `${PRODUCT},${CATEGORY}`;
    const query =
      `?format=xlsx&columns=product,code,offers&productIds=${ids}&view=in-review&q=olive%20oil` +
      `&status=draft&categoryId=${CATEGORY}&paused=true&typeCode=grocery&sort=name&direction=asc` +
      '&page=2&pageSize=50&afterId=x&limit=5&extra=1';
    expect((await relay(config, get(query), EXPORT, upstream)).status).toBe(200);
    const sent = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(sent.pathname).toBe('/catalog/seller/products/export');
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      format: 'xlsx',
      columns: 'product,code,offers',
      productIds: ids,
      view: 'in-review',
      q: 'olive oil',
      status: 'draft',
      categoryId: CATEGORY,
      paused: 'true',
      typeCode: 'grocery',
      sort: 'name',
      direction: 'asc',
    });
  });

  it('passes 100 product ids and drops 101, or a malformed one', async () => {
    const ids = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `0190a000-0000-7000-8000-${String(index).padStart(12, '0')}`,
      ).join(',');
    const upstream = upstreamOk();
    await relay(config, get(`?productIds=${ids(100)}`), EXPORT, upstream);
    expect(new URL(upstream.mock.calls[0]?.[0] as string).searchParams.get('productIds')).toBe(
      ids(100),
    );
    await relay(config, get(`?productIds=${ids(101)}`), EXPORT, upstream);
    await relay(config, get(`?productIds=${PRODUCT},not-an-id`), EXPORT, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/catalog/seller/products/export');
    expect(upstream.mock.calls[2]?.[0]).toBe('http://api.test/catalog/seller/products/export');
  });

  it('drops a parameter with a value of the wrong shape, so the API never sees it', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      get(
        '?format=pdf&columns=product,price&view=everything&status=withdrawn&categoryId=x&paused=1&sort=price&direction=up',
      ),
      EXPORT,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/seller/products/export');
  });

  it('passes the file back byte for byte, with its type and without its internal headers', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00]);
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(bytes, {
          status: 200,
          headers: {
            'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'content-disposition': 'attachment; filename="products-2026-11-07.xlsx"',
            'cache-control': 'no-store',
            'x-internal': 'secret',
          },
        }),
      ),
    );
    const response = await relay(config, get('?format=xlsx'), EXPORT, upstream);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    // The panel names the file itself, so the API's file name header is not passed on.
    expect(response.headers.get('content-disposition')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-internal')).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it('passes the export refusals back with their status and code', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('{"code":"batch.too-large","details":{"max":10000,"total":12500}}', {
          status: 413,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const response = await relay(config, get(''), EXPORT, upstream);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      code: 'batch.too-large',
      details: { max: 10000, total: 12500 },
    });
  });

  it('refuses a write to the export, and the export of another population', async () => {
    const upstream = upstreamOk();
    expect(
      (await relay(config, write('POST', 'catalog/seller/products/export'), EXPORT, upstream))
        .status,
    ).toBe(404);
    expect(
      (
        await relay(
          config,
          get('', 'catalog/admin/products/export'),
          ['catalog', 'admin', 'products', 'export'],
          upstream,
        )
      ).status,
    ).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards the list of saved filters with its listKey only', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get('?listKey=seller.catalog.products&extra=1', 'catalog/seller/saved-filters'),
      FILTERS,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/seller/saved-filters?listKey=seller.catalog.products',
    );
    await relay(
      config,
      get('?listKey=Bad Key!', 'catalog/seller/saved-filters'),
      FILTERS,
      upstream,
    );
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/catalog/seller/saved-filters');
  });

  it.each([
    ['POST', 'catalog/seller/saved-filters'],
    ['PUT', `catalog/seller/saved-filters/${FILTER}`],
    ['DELETE', `catalog/seller/saved-filters/${FILTER}`],
  ])('relays %s %s as a seller write: same origin, with the CSRF token', async (method, path) => {
    const upstream = upstreamOk();
    const headers = { ...sameOrigin, 'x-csrf-token': 'tok' };
    const response = await relay(config, write(method, path, headers), path.split('/'), upstream);
    expect(response.status).toBe(200);
    const sent = upstream.mock.calls[0]?.[1]?.headers as Headers;
    expect(sent.get('x-csrf-token')).toBe('tok');
    expect(upstream.mock.calls[0]?.[1]?.method).toBe(method);
  });

  it.each([
    ['POST', 'catalog/seller/saved-filters'],
    ['PUT', `catalog/seller/saved-filters/${FILTER}`],
    ['DELETE', `catalog/seller/saved-filters/${FILTER}`],
  ])('refuses %s %s from another origin, before the API', async (method, path) => {
    const upstream = upstreamOk();
    const headers = {
      ...sameOrigin,
      origin: 'http://evil.example',
      'sec-fetch-site': 'cross-site',
    };
    const response = await relay(config, write(method, path, headers), path.split('/'), upstream);
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['PUT', 'catalog/seller/saved-filters'],
    ['DELETE', 'catalog/seller/saved-filters'],
    ['PATCH', `catalog/seller/saved-filters/${FILTER}`],
    ['POST', `catalog/seller/saved-filters/${FILTER}`],
    ['GET', `catalog/seller/saved-filters/${FILTER}`],
    ['PUT', 'catalog/seller/saved-filters/not-a-uuid'],
    ['DELETE', 'catalog/seller/saved-filters/not-a-uuid'],
    ['PUT', `catalog/seller/saved-filters/${FILTER}/extra`],
    ['POST', 'catalog/admin/saved-filters'],
    ['GET', 'catalog/admin/saved-filters'],
  ])('refuses %s %s', async (method, path) => {
    const upstream = upstreamOk();
    const request =
      method === 'GET'
        ? get('', path)
        : write(method, path, { ...sameOrigin, 'x-csrf-token': 'tok' });
    const response = await relay(config, request, path.split('/'), upstream);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay allowlist for category proposals and shelves (categories C9b)', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const send = (method: string, path: string[]) =>
    relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      path,
      upstreamOk(),
    );

  it('relays the read, the propose POST, the cancel POST by UUID and the shelf PUT by UUID', async () => {
    const list = ['catalog', 'seller', 'category-proposals'];
    expect((await send('GET', list)).status).toBe(200);
    expect((await send('POST', list)).status).toBe(200);
    expect((await send('POST', [...list, ID, 'cancel'])).status).toBe(200);
    expect((await send('PUT', ['catalog', 'seller', 'offers', ID, 'shelf'])).status).toBe(200);
  });

  it('refuses other methods and shapes near them', async () => {
    const list = ['catalog', 'seller', 'category-proposals'];
    for (const [method, path] of [
      ['PUT', list],
      ['DELETE', list],
      ['GET', [...list, ID]],
      ['POST', [...list, 'x', 'cancel']],
      ['POST', [...list, ID, 'approve']],
      ['GET', [...list, ID, 'cancel']],
      ['POST', ['catalog', 'seller', 'offers', ID, 'shelf']],
      ['PUT', ['catalog', 'seller', 'offers', 'x', 'shelf']],
      ['PUT', ['catalog', 'seller', 'offers', ID, 'shelf', 'x']],
    ] as const) {
      expect((await send(method, [...path])).status, `${method} ${path.join('/')}`).toBe(404);
    }
  });
});

describe('relay allowlist for Write with AI (AIS-03)', () => {
  const send = (method: string, path: string[]) =>
    relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      path,
      upstreamOk(),
    );
  const base = ['catalog', 'own', 'description-writer'];

  it('relays the status read and the draft POST', async () => {
    expect((await send('GET', base)).status).toBe(200);
    expect((await send('POST', [...base, 'drafts'])).status).toBe(200);
  });

  it('refuses other methods, other paths and any admin-only read', async () => {
    for (const [method, path] of [
      ['POST', base],
      ['PUT', [...base, 'drafts']],
      ['GET', [...base, 'drafts']],
      ['GET', [...base, 'model-setup']],
      ['POST', [...base, 'drafts', 'x']],
      ['GET', ['catalog', 'admin', 'description-writer']],
      ['GET', ['settings', 'admin', 'ai']],
    ] as const) {
      expect((await send(method, [...path])).status, `${method} ${path.join('/')}`).toBe(404);
    }
  });
});

describe('relay of the seller order list views', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const request = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers,
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
    });

  it('relays the saved views with the seller list key only', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', 'ordering/seller/saved-filters?listKey=seller.ordering.orders&extra=1'),
      ['ordering', 'seller', 'saved-filters'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/ordering/seller/saved-filters?listKey=seller.ordering.orders',
    );
    for (const [method, path] of [
      ['POST', 'ordering/seller/saved-filters'],
      ['PUT', `ordering/seller/saved-filters/${ID}`],
      ['DELETE', `ordering/seller/saved-filters/${ID}`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
      expect(ok.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    }
  });

  it('refuses other methods and ids on the saved views', async () => {
    for (const [method, path] of [
      ['PUT', 'ordering/seller/saved-filters'],
      ['DELETE', 'ordering/seller/saved-filters'],
      ['PUT', 'ordering/seller/saved-filters/not-a-uuid'],
      ['POST', `ordering/seller/saved-filters/${ID}`],
      ['GET', `ordering/seller/saved-filters/${ID}`],
    ] as const) {
      const fetchImpl = upstreamOk();
      const response = await relay(config, request(method, path), path.split('/'), fetchImpl);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe('the seller order steps', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const request = (path: string) =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method: 'POST',
      headers: sameOrigin,
      body: '{}',
    });

  it('relays accept, reject, mark ready, confirm pickup and mark delivered of one order', async () => {
    for (const step of ['accept', 'reject', 'ready', 'confirm-pickup', 'deliver']) {
      const path = `ordering/seller/orders/${ID}/${step}`;
      const upstream = upstreamOk();
      const response = await relay(config, request(path), path.split('/'), upstream);
      expect(response.status, step).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    }
  });

  it('refuses a step no order has', async () => {
    const path = `ordering/seller/orders/${ID}/cancel`;
    const upstream = upstreamOk();
    const response = await relay(config, request(path), path.split('/'), upstream);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the dashboard report download', () => {
  const path = ['reporting', 'seller', 'daily', 'export'];
  const get = async (query: string, method = 'GET') => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('a,b\n', { headers: { 'content-type': 'text/csv' } })),
    );
    const response = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/reporting/seller/daily/export${query}`, {
        method,
        headers: sameOrigin,
      }),
      path,
      upstream,
    );
    return { response, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it('relays a preset and a custom range with the format', async () => {
    expect((await get('?period=7d&format=csv')).url).toBe(
      'http://api.test/reporting/seller/daily/export?period=7d&format=csv',
    );
    const custom = await get('?period=custom&from=2026-09-01&to=2026-11-23&format=xlsx');
    expect(custom.response.status).toBe(200);
    expect(custom.url).toBe(
      'http://api.test/reporting/seller/daily/export?period=custom&from=2026-09-01&to=2026-11-23&format=xlsx',
    );
  });

  it('refuses a malformed period, day or format instead of exporting the default', async () => {
    for (const query of [
      '?period=year&format=csv',
      '?period=custom&from=2026-9-1&to=2026-11-23&format=csv',
      '?period=7d&format=pdf',
    ]) {
      const bad = await get(query);
      expect([query, bad.response.status]).toEqual([query, 400]);
      expect(bad.url).toBeUndefined();
    }
  });

  it('refuses a repeated key and an over-long value', async () => {
    for (const query of [
      '?period=7d&period=30d&format=csv',
      `?period=7d&format=csv&from=${'1'.repeat(300)}`,
    ]) {
      const bad = await get(query);
      expect([query.slice(0, 40), bad.response.status]).toEqual([query.slice(0, 40), 400]);
      expect(bad.url).toBeUndefined();
    }
  });

  it('relays a custom period without its days as it is: the API refuses it, never the relay', async () => {
    const lone = await get('?period=custom&format=csv');
    expect(lone.url).toBe('http://api.test/reporting/seller/daily/export?period=custom&format=csv');
  });

  it('drops a key it does not know and takes only GET', async () => {
    const dropped = await get('?period=7d&format=csv&sellerId=x&x=1');
    expect(dropped.url).toBe('http://api.test/reporting/seller/daily/export?period=7d&format=csv');
    expect((await get('?period=7d&format=csv', 'POST')).response.status).toBe(404);
  });
});

describe('relay Add offer create settings', () => {
  const get = (path: string, method = 'GET') =>
    new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
  const okJson = () =>
    vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"conditions":["new","used"]}', { status: 200 })),
    );

  it('forwards GET catalog/seller/products/options', async () => {
    const upstream = okJson();
    const path = 'catalog/seller/products/options';
    const response = await relay(config, get(path), path.split('/'), upstream);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not forward a write to it or a sibling path', async () => {
    const upstream = okJson();
    for (const [method, path] of [
      ['POST', 'catalog/seller/products/options'],
      ['GET', 'catalog/seller/products/options/extra'],
    ] as const) {
      const response = await relay(config, get(path, method), path.split('/'), upstream);
      expect(response.status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the own certificate routes (seller certificates PR 2)', () => {
  const CERT = '01990000-0000-7000-8000-00000000e001';
  const DOC = '01990000-0000-7000-8000-00000000e101';
  const base = 'certification/seller';
  const send = async (
    method: string,
    path: string,
    body?: string,
    fetchImpl: typeof fetch = upstreamOk(),
  ) => {
    const url = `http://seller.localhost:3001/api/${path}`;
    const request = new Request(url, {
      method,
      headers: method === 'GET' ? { host: 'seller.localhost:3001' } : sameOrigin,
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? '{}' }),
    });
    const bare = path.split('?')[0] ?? path;
    return relay(config, request, bare.split('/'), fetchImpl);
  };

  it('relays all twelve routes on their exact paths and methods', async () => {
    const routes: [string, string][] = [
      ['GET', `${base}/certificate-options`],
      ['GET', `${base}/certificates`],
      ['POST', `${base}/certificates`],
      ['GET', `${base}/certificates/${CERT}`],
      ['PUT', `${base}/certificates/${CERT}`],
      ['DELETE', `${base}/certificates/${CERT}`],
      ['POST', `${base}/certificates/${CERT}/submit`],
      ['POST', `${base}/certificates/${CERT}/withdraw`],
      ['POST', `${base}/certificates/${CERT}/documents`],
      ['GET', `${base}/certificates/${CERT}/documents/${DOC}`],
      ['DELETE', `${base}/certificates/${CERT}/documents/${DOC}`],
      ['POST', `${base}/issuer-requests`],
    ];
    for (const [method, path] of routes) {
      const upstream = upstreamOk();
      const response = await send(method, path, '{}', upstream);
      expect(response.status, `${method} ${path}`).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    }
  });

  it('refuses other methods, ids that are not UUIDs and paths near them', async () => {
    const refused: [string, string][] = [
      ['PUT', `${base}/certificates`],
      ['DELETE', `${base}/certificates`],
      ['PATCH', `${base}/certificates/${CERT}`],
      ['GET', `${base}/certificates/not-a-uuid`],
      ['PUT', `${base}/certificates/${CERT}/documents`],
      ['GET', `${base}/certificates/${CERT}/documents`],
      ['POST', `${base}/certificates/${CERT}/documents/${DOC}`],
      ['GET', `${base}/certificates/${CERT}/submit`],
      ['GET', `${base}/issuer-requests`],
      ['GET', 'certification/admin/review-queue'],
      ['GET', `${base}/certificates/${CERT}/history`],
    ];
    for (const [method, path] of refused) {
      const upstream = upstreamOk();
      const response = await send(method, path, '{}', upstream);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });

  it('refuses a certificate write that is not same-origin', async () => {
    const upstream = upstreamOk();
    const path = `${base}/certificates/${CERT}`;
    const response = await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path}`, {
        method: 'PUT',
        headers: { ...sameOrigin, 'sec-fetch-site': 'cross-site' },
        body: '{}',
      }),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('takes a 10 MiB file (as base64) on the upload and the issuer request only', async () => {
    // The API's own limit: 10 MiB of bytes is 13.4 MiB of base64 text.
    const file = JSON.stringify({ data: 'A'.repeat(Math.ceil((10 * 1024 * 1024 * 4) / 3)) });
    expect((await send('POST', `${base}/certificates/${CERT}/documents`, file)).status).toBe(200);
    const request = JSON.stringify({
      typeCode: 'halal',
      issuerName: 'Sample Halal Certifier',
      data: 'A'.repeat(Math.ceil((10 * 1024 * 1024 * 4) / 3)),
    });
    expect((await send('POST', `${base}/issuer-requests`, request)).status).toBe(200);
    // Every other certificate write keeps the 16 KiB cap.
    const big = JSON.stringify({ certificateNumber: 'A'.repeat(17 * 1024) });
    expect((await send('PUT', `${base}/certificates/${CERT}`, big)).status).toBe(413);
    expect((await send('POST', `${base}/certificates`, big)).status).toBe(413);
    expect((await send('POST', `${base}/certificates/${CERT}/submit`, big)).status).toBe(413);
  });

  it('refuses an upload over the certificate file cap before the API sees it', async () => {
    const upstream = upstreamOk();
    const response = await send(
      'POST',
      `${base}/certificates/${CERT}/documents`,
      'A'.repeat(13700 * 1024 + 1),
      upstream,
    );
    expect(response.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the withdraw confirmation on the three writes that take it, and nothing else', async () => {
    const cases: [string, string][] = [
      ['PUT', `${base}/certificates/${CERT}`],
      ['POST', `${base}/certificates/${CERT}/documents`],
      ['DELETE', `${base}/certificates/${CERT}/documents/${DOC}`],
    ];
    for (const [method, path] of cases) {
      const upstream = upstreamOk();
      await send(method, `${path}?withdrawPending=true&other=1`, '{}', upstream);
      expect(upstream.mock.calls[0]?.[0], method).toBe(
        `http://api.test/${path}?withdrawPending=true`,
      );
      const bad = upstreamOk();
      await send(method, `${path}?withdrawPending=yes`, '{}', bad);
      expect(bad.mock.calls[0]?.[0], method).toBe(`http://api.test/${path}`);
    }
    const submit = upstreamOk();
    await send('POST', `${base}/certificates/${CERT}/submit?withdrawPending=true`, '{}', submit);
    expect(submit.mock.calls[0]?.[0]).toBe(`http://api.test/${base}/certificates/${CERT}/submit`);
    const remove = upstreamOk();
    await send('DELETE', `${base}/certificates/${CERT}?withdrawPending=true`, undefined, remove);
    expect(remove.mock.calls[0]?.[0]).toBe(`http://api.test/${base}/certificates/${CERT}`);
  });

  it('forwards the list page request in its shape only', async () => {
    const upstream = upstreamOk();
    await send(
      'GET',
      `${base}/certificates?limit=50&afterId=${CERT}&status=approved`,
      '',
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/${base}/certificates?afterId=${CERT}&limit=50`,
    );
    const odd = upstreamOk();
    await send('GET', `${base}/certificates?limit=lots&afterId=x`, '', odd);
    expect(odd.mock.calls[0]?.[0]).toBe(`http://api.test/${base}/certificates`);
  });

  it('serves a certificate file as an attachment in a sandbox, whatever the API sent', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: { 'content-type': 'application/pdf', 'content-disposition': 'inline' },
        }),
      ),
    );
    const response = await send(
      'GET',
      `${base}/certificates/${CERT}/documents/${DOC}`,
      '',
      upstream,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe('attachment');
    expect(response.headers.get('content-security-policy')).toBe('sandbox');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('private, no-store');

    // A refusal stays a JSON answer, with no attachment header.
    const refused = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"code":"document.not-found"}', { status: 404 })),
    );
    const missing = await send('GET', `${base}/certificates/${CERT}/documents/${DOC}`, '', refused);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-disposition')).toBeNull();
    // The certificate read itself is no attachment.
    const read = await send('GET', `${base}/certificates/${CERT}`);
    expect(read.headers.get('content-disposition')).toBeNull();
  });
});

describe('relay of the product revision history', () => {
  const PRODUCT = '0190a000-0000-7000-8000-0000000000b1';
  const path = ['catalog', 'seller', 'products', PRODUCT, 'revision-history'];
  const get = (query: string) =>
    new Request(`http://seller.localhost:3001/api/${path.join('/')}${query}`, {
      method: 'GET',
      headers: { host: 'seller.localhost:3001' },
    });
  const base = `http://api.test/catalog/seller/products/${PRODUCT}/revision-history`;

  it('forwards only a `before` from 2 and a `limit` from 1 to 50', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, get('?limit=50&before=2&x=1'), path, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`${base}?before=2&limit=50`);
    await relay(config, get('?limit=51&before=1'), path, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe(base);
  });
});

describe('relay of one own product read (Copy food facts, diet and allergen DA3)', () => {
  const ID = '0190a000-0000-7000-8000-0000000000d1';
  const run = async (method: string, path: string) => {
    const upstream = upstreamOk();
    const request = new Request(`http://seller.localhost:3001/api/${path}`, {
      method,
      headers: sameOrigin,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    const response = await relay(config, request, path.split('/'), upstream);
    return { response, upstream };
  };

  it('relays GET of one product by its id', async () => {
    const { response, upstream } = await run('GET', `catalog/seller/products/${ID}`);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['GET', 'catalog/seller/products/not-a-uuid'],
    ['PUT', `catalog/seller/products/${ID}`],
    ['DELETE', `catalog/admin/products/${ID}`],
    ['GET', `catalog/admin/products/${ID}`],
  ])('refuses %s %s', async (method, path) => {
    const { response, upstream } = await run(method, path);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay food label paths (diet and allergen DA3 part 5b)', () => {
  const PRODUCT = '01990000-0000-7000-8000-00000000c001';
  const labelPath = ['catalog', 'seller', 'food-facts', 'label-read'];
  const get = (path: readonly string[]) =>
    new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
      method: 'GET',
      headers: sameOrigin,
    });

  it('takes a label photo body of 1 MiB on the label-read route only', async () => {
    const upstream = upstreamOk();
    const body = JSON.stringify({ data: 'A'.repeat(1024 * 1024) });
    const response = await relay(
      config,
      post(labelPath.join('/'), sameOrigin, body),
      labelPath,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    const other = upstreamOk();
    const confirmPath = ['catalog', 'seller', 'products', PRODUCT, 'food-verification', 'confirm'];
    const refused = await relay(
      config,
      post(confirmPath.join('/'), sameOrigin, body),
      confirmPath,
      other,
    );
    expect(refused.status).toBe(413);
    expect(other).not.toHaveBeenCalled();
  });

  it('refuses a label photo body over 5.8 MiB', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      post(labelPath.join('/'), sameOrigin, 'A'.repeat(5800 * 1024 + 1)),
      labelPath,
      upstream,
    );
    expect(response.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses other methods and shapes of the same routes', async () => {
    const refused: [string, string[]][] = [
      ['PUT', labelPath],
      ['DELETE', labelPath],
      ['POST', ['catalog', 'seller', 'products', PRODUCT, 'food-verification']],
      ['PUT', ['catalog', 'seller', 'products', PRODUCT, 'food-verification', 'confirm']],
      ['GET', ['catalog', 'seller', 'products', PRODUCT, 'food-verification', 'confirm']],
    ];
    for (const [method, path] of refused) {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        new Request(`http://seller.localhost:3001/api/${path.join('/')}`, {
          method,
          headers: sameOrigin,
          ...(method === 'GET' ? {} : { body: '{}' }),
        }),
        path,
        upstream,
      );
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });

  it('passes the category presets read with at most 10 category ids and no other key', async () => {
    const id = (n: number) => `01990000-0000-7000-8000-0000000000${String(10 + n)}`;
    const path = ['catalog', 'seller', 'food-facts', 'category-presets'];
    const ten = Array.from({ length: 10 }, (_, n) => id(n)).join(',');
    const url = (query: string) => `http://seller.localhost:3001/api/${path.join('/')}?${query}`;
    const ok = upstreamOk();
    expect(
      (
        await relay(
          config,
          new Request(url(`categoryIds=${ten}`), { headers: sameOrigin }),
          path,
          ok,
        )
      ).status,
    ).toBe(200);
    expect(String((ok.mock.calls[0] as unknown[])[0])).toContain('categoryIds=');
    const eleven = `${ten},${id(10)}`;
    const refused = upstreamOk();
    const answered = await relay(
      config,
      new Request(url(`categoryIds=${eleven}`), { headers: sameOrigin }),
      path,
      refused,
    );
    expect(answered.status).toBe(200);
    expect(String((refused.mock.calls[0] as unknown[])[0])).not.toContain('categoryIds');
  });

  it('passes the status read and both "Still correct?" calls', async () => {
    const read = upstreamOk();
    expect((await relay(config, get(labelPath), labelPath, read)).status).toBe(200);
    const verification = ['catalog', 'seller', 'products', PRODUCT, 'food-verification'];
    const view = upstreamOk();
    expect((await relay(config, get(verification), verification, view)).status).toBe(200);
    const confirm = [...verification, 'confirm'];
    const sent = upstreamOk();
    const answer = await relay(
      config,
      post(confirm.join('/'), sameOrigin, '{"factsHash":"x"}'),
      confirm,
      sent,
    );
    expect(answer.status).toBe(200);
  });
});

describe('relay of the store profile history', () => {
  const ID = '01990000-0000-7000-8000-00000000d001';
  const asked = async (query: string) => {
    const upstream = upstreamOk();
    const path = 'sellers/store-profile/history';
    await relay(
      config,
      new Request(`http://seller.localhost:3001/api/${path}?${query}`, {
        headers: { host: 'seller.localhost:3001' },
      }),
      path.split('/'),
      upstream,
    );
    return upstream.mock.calls[0]?.[0];
  };

  it('forwards the older page and drops everything else', async () => {
    expect(await asked(`limit=20&after=${ID}`)).toBe(
      `http://api.test/sellers/store-profile/history?after=${ID}&limit=20`,
    );
    expect(await asked('limit=500&after=1&sellerId=x')).toBe(
      'http://api.test/sellers/store-profile/history',
    );
  });
});

describe('the area answer of the setup (seller sign-up 1.6)', () => {
  const ask = async (query: string) => {
    const upstream = upstreamOk();
    const request = new Request(
      `http://seller.localhost:3001/api/sellers/onboarding-area${query}`,
      { headers: { ...sameOrigin, cookie: '__Host-session-seller-AU=secret' } },
    );
    await relay(config, request, ['sellers', 'onboarding-area'], upstream);
    return upstream.mock.calls[0]!;
  };

  it('asks the public read with the postcode, the Market and no session cookie', async () => {
    const [url, init] = await ask('?postcode=4119&other=1');
    expect(url).toBe('http://api.test/sellers/onboarding-area?postcode=4119');
    const sent = new Headers(init?.headers);
    expect(sent.get('cookie')).toBeNull();
    expect(sent.get('x-market-id')).toBe('AU');
  });

  it('drops a value that is no postcode', async () => {
    expect((await ask('?postcode=%3Cscript%3E'))[0]).toBe(
      'http://api.test/sellers/onboarding-area',
    );
  });
});

it('has one page number shape for every list, so none stops short of its last page', () => {
  const source = readFileSync(new URL('./bff.ts', import.meta.url), 'utf8');
  expect(source.match(/\bpage: \/.*/g)).toBeNull();
  expect(source.match(/\bpage: PAGE_NUMBER\b/g)?.length).toBeGreaterThan(5);
});
