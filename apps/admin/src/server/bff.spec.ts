import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_QUERY, queryString as ordersQueryString } from '../orders/orders-query.ts';
import { pictureUrlOf } from '../content/sliders/slider-tools.ts';
import { CHECKS } from '../money-checks/types.ts';
import { REVIEW_REASONS } from '../offer-review/types.ts';
import { HOLD_REASONS } from '../referrals/types.ts';
import { CLOSED_FOR, HELD_FOR } from '../seller-referral/types.ts';
import { relay, upstreamHeaders } from './bff.ts';
import type { PanelConfig } from './config.ts';

const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'AU' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
};

const sameOrigin = {
  host: 'admin.localhost:3002',
  origin: 'http://admin.localhost:3002',
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};

function post(path: string, headers: Record<string, string> = sameOrigin, body = '{}') {
  return new Request(`http://admin.localhost:3002/api/${path}`, { method: 'POST', headers, body });
}

const upstreamOk = () =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"code":"signed-in"}', { status: 200 })));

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
        'identity/admin/sign-in',
        { ...sameOrigin, cookie: 'secret=1' },
        '{"password":"hunter2"}',
      ),
      ['identity', 'admin', 'sign-in'],
      () => Promise.resolve(upstream),
      log,
    );
    expect(log).toHaveBeenCalledWith({
      msg: 'panel.relay.error-answer',
      method: 'POST',
      path: 'identity/admin/sign-in',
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
      post('identity/admin/sign-in'),
      ['identity', 'admin', 'sign-in'],
      () => Promise.reject(new Error('down')),
      log,
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ msg: 'panel.relay.upstream-unreachable' }),
    );
    const quiet = vi.fn();
    await relay(
      config,
      post('identity/admin/sign-in'),
      ['identity', 'admin', 'sign-in'],
      () => Promise.resolve(new Response('{}', { status: 200 })),
      quiet,
    );
    expect(quiet).not.toHaveBeenCalled();
  });
});

describe('relay', () => {
  it('answers 404 for a host that is not listed', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/admin/sign-in', { ...sameOrigin, host: 'evil.test' }),
      ['identity', 'admin', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sets nosniff on every answer itself, because the panel proxy does not run for /api/', async () => {
    const ok = await relay(
      config,
      post('identity/admin/sign-in'),
      ['identity', 'admin', 'sign-in'],
      upstreamOk(),
    );
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    const refused = await relay(
      config,
      post('identity/admin/sign-in', { ...sameOrigin, origin: 'http://evil.test' }),
      ['identity', 'admin', 'sign-in'],
      upstreamOk(),
    );
    expect(refused.status).toBe(403);
    expect(refused.headers.get('x-content-type-options')).toBe('nosniff');
    const unlisted = await relay(config, post('nothing/here'), ['nothing', 'here'], upstreamOk());
    expect(unlisted.status).toBe(404);
    expect(unlisted.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('answers 404 for a path outside the allowlist', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/seller/sign-in'),
      ['identity', 'seller', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(404);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    'identity/admin/password-reset-email',
    'identity/admin/reset-password',
    'identity/admin/second-factor/enrolment',
    'identity/admin/second-factor/enrolment/confirm',
    'identity/admin/invitation/enrolment',
    'identity/admin/invitation/accept',
  ])('relays the anonymous password routes (%s)', async (path) => {
    const response = await relay(config, post(path), path.split('/'), upstreamOk());
    expect(response.status).toBe(200);
  });

  it.each([
    'identity/admin/password-reset-email',
    'identity/admin/reset-password',
    'identity/admin/second-factor/enrolment',
    'identity/admin/second-factor/enrolment/confirm',
    'identity/admin/invitation/enrolment',
    'identity/admin/invitation/accept',
  ])('refuses a cross-site POST to %s', async (path) => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post(path, { ...sameOrigin, 'sec-fetch-site': 'cross-site' }),
      path.split('/'),
      fetchImpl,
    );
    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('relays the id paths of the team commands, and only with a UUID id', async () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    const ok = upstreamOk();
    const allowed = await relay(
      config,
      post(`identity/admin/accounts/${id}/disable`),
      ['identity', 'admin', 'accounts', id, 'disable'],
      ok,
    );
    expect(allowed.status).toBe(200);
    for (const path of [
      ['identity', 'admin', 'accounts', 'not-a-uuid', 'disable'],
      ['identity', 'admin', 'accounts', id, 'password'],
      ['identity', 'admin', 'accounts', id, 'disable', 'extra'],
      ['identity', 'admin', 'sessions', id, 'disable'],
      ['identity', 'admin', 'accounts', `${id}%2F..`, 'disable'],
      ['identity', 'admin', 'accounts', '..', 'disable'],
      ['identity', 'admin', 'accounts', id, 'disable', ''],
    ]) {
      const fetchImpl = upstreamOk();
      const response = await relay(config, post(path.join('/')), path, fetchImpl);
      expect(response.status).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('relays the customer commands and the owner two-step reset, and only with a UUID id', async () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    for (const path of [
      ['identity', 'admin', 'customers', 'lookup'],
      ['identity', 'admin', 'customers', id, 'disable'],
      ['identity', 'admin', 'customers', id, 'enable'],
      ['identity', 'admin', 'sellers', id, 'second-factor', 'reset'],
      ['identity', 'admin', 'sellers', id, 'panel'],
    ]) {
      const ok = upstreamOk();
      expect((await relay(config, post(path.join('/')), path, ok)).status).toBe(200);
    }
    for (const path of [
      ['identity', 'admin', 'customers'],
      ['identity', 'admin', 'customers', 'not-a-uuid', 'disable'],
      ['identity', 'admin', 'customers', id],
      ['identity', 'admin', 'customers', 'lookup', 'extra'],
      ['identity', 'admin', 'customers', id, 'disable', 'extra'],
      ['identity', 'admin', 'sellers', 'not-a-uuid', 'second-factor', 'reset'],
      ['identity', 'admin', 'sellers', id, 'second-factor'],
    ]) {
      const fetchImpl = upstreamOk();
      expect((await relay(config, post(path.join('/')), path, fetchImpl)).status).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('relays change-role and invite, and refuses near misses and cross-site posts', async () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    for (const path of [
      ['identity', 'admin', 'accounts', id, 'role'],
      ['identity', 'admin', 'invitations'],
    ]) {
      const ok = upstreamOk();
      expect((await relay(config, post(path.join('/')), path, ok)).status).toBe(200);
      const blocked = upstreamOk();
      const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
      const response = await relay(config, post(path.join('/'), crossSite), path, blocked);
      expect(response.status).toBe(403);
      expect(blocked).not.toHaveBeenCalled();
    }
    for (const path of [
      ['identity', 'admin', 'invitations', id],
      ['identity', 'admin', 'invitations', 'x'],
      ['identity', 'admin', 'accounts', 'not-a-uuid', 'role'],
      ['identity', 'admin', 'accounts', id, 'role', 'extra'],
      ['identity', 'admin', 'accounts', `${id}%2F..`, 'role'],
    ]) {
      const fetchImpl = upstreamOk();
      const response = await relay(config, post(path.join('/')), path, fetchImpl);
      expect(response.status).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('refuses an unsafe request that is not same-origin', async () => {
    const fetchImpl = upstreamOk();
    const crossSite = { ...sameOrigin, 'sec-fetch-site': 'cross-site' };
    expect(
      (
        await relay(
          config,
          post('identity/admin/sign-in', crossSite),
          ['identity', 'admin', 'sign-in'],
          fetchImpl,
        )
      ).status,
    ).toBe(403);
    const otherOrigin = { ...sameOrigin, origin: 'http://evil.test' };
    expect(
      (
        await relay(
          config,
          post('identity/admin/sign-in', otherOrigin),
          ['identity', 'admin', 'sign-in'],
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
      post('identity/admin/sign-in', { ...sameOrigin, authorization: 'Bearer x' }),
      ['identity', 'admin', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe('role delete carries its version in the body', () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    const path = ['identity', 'admin', 'roles', id];
    const del = (headers: Record<string, string>, body: string) =>
      new Request(`http://admin.localhost:3002/api/${path.join('/')}`, {
        method: 'DELETE',
        headers,
        body,
      });

    it('forwards the JSON body and its content type', async () => {
      const fetchImpl = upstreamOk();
      const response = await relay(
        config,
        del(sameOrigin, '{"expectedVersion":1}'),
        path,
        fetchImpl,
      );
      expect(response.status).toBe(200);
      const init = fetchImpl.mock.calls[0]?.[1];
      expect(init?.method).toBe('DELETE');
      expect(init?.body).toBe('{"expectedVersion":1}');
      expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    });

    it('refuses a cross-site delete without calling the API', async () => {
      const fetchImpl = upstreamOk();
      const response = await relay(
        config,
        del({ ...sameOrigin, 'sec-fetch-site': 'cross-site' }, '{"expectedVersion":1}'),
        path,
        fetchImpl,
      );
      expect(response.status).toBe(403);
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses a delete body over 16 KB', async () => {
      const fetchImpl = upstreamOk();
      const response = await relay(
        config,
        del(sameOrigin, 'x'.repeat(16 * 1024 + 1)),
        path,
        fetchImpl,
      );
      expect(response.status).toBe(413);
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  it('refuses a body over 16 KB', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/admin/sign-in', sameOrigin, 'x'.repeat(16 * 1024 + 1)),
      ['identity', 'admin', 'sign-in'],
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
    const request = new Request('http://admin.localhost:3002/api/identity/admin/sign-in', {
      method: 'POST',
      headers: sameOrigin,
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await relay(config, request, ['identity', 'admin', 'sign-in'], fetchImpl);
    expect(response.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses at once when Content-Length is over the cap', async () => {
    const fetchImpl = upstreamOk();
    const response = await relay(
      config,
      post('identity/admin/sign-in', { ...sameOrigin, 'content-length': '99999' }),
      ['identity', 'admin', 'sign-in'],
      fetchImpl,
    );
    expect(response.status).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends only allowlisted headers and the Market of the host', async () => {
    const fetchImpl = upstreamOk();
    await relay(
      config,
      post('identity/admin/sign-in', {
        ...sameOrigin,
        cookie: 'a=b',
        'x-market-id': 'NZ',
        'x-forwarded-for': '1.2.3.4',
        'x-csrf-token': 't',
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/143.0',
      }),
      ['identity', 'admin', 'sign-in'],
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

  it('relays every Set-Cookie and defaults to no-store', async () => {
    const upstream = new Response('{}', { status: 200 });
    upstream.headers.append('set-cookie', '__Host-session-admin-AU=abc; Path=/; Secure; HttpOnly');
    upstream.headers.append('set-cookie', 'other=1; Path=/');
    const response = await relay(
      config,
      post('identity/admin/sign-in'),
      ['identity', 'admin', 'sign-in'],
      () => Promise.resolve(upstream),
    );
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('answers 503 when the API is unreachable', async () => {
    const response = await relay(
      config,
      post('identity/admin/sign-in'),
      ['identity', 'admin', 'sign-in'],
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
    const request = new Request('http://admin.localhost:3002/', {
      headers: { 'x-mp-client-address': '203.0.113.7', 'x-client-address': 'forged' },
    });
    expect(upstreamHeaders(request, host, config, at).has('x-client-address')).toBe(false);
  });

  it('signs the address set by the panel server and overwrites a browser-sent header', () => {
    const request = new Request('http://admin.localhost:3002/', {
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
      post('identity/admin/sign-in', { ...sameOrigin, 'x-client-address': 'forged' }),
      ['identity', 'admin', 'sign-in'],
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
      post('identity/admin/sign-in', { ...sameOrigin, 'x-mp-client-address': '203.0.113.7' }),
      ['identity', 'admin', 'sign-in'],
      upstream,
      vi.fn(),
    );
    expect(response.status).toBe(200);
    // The vectors fix t, so only the shape is checked here; the signature has its own vectors.
    const sent = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect(sent.get('x-client-address')).toMatch(/^v1;k=panel;t=\d+;a=203\.0\.113\.7;s=/);
  });

  it('relays the role editor routes, with a UUID id for edit and delete only', async () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    const request = (method: string, path: string) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        ...(method === 'DELETE' ? {} : { body: '{}' }),
      });
    for (const [method, path] of [
      ['POST', 'identity/admin/roles'],
      ['PUT', `identity/admin/roles/${id}`],
      ['DELETE', `identity/admin/roles/${id}`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
    }
    for (const [method, path] of [
      ['PUT', 'identity/admin/roles'],
      ['DELETE', 'identity/admin/roles'],
      ['DELETE', 'identity/admin/roles/not-a-uuid'],
      ['POST', `identity/admin/roles/${id}`],
      ['PUT', `identity/admin/roles/${id}/extra`],
    ] as const) {
      const fetchImpl = upstreamOk();
      const response = await relay(config, request(method, path), path.split('/'), fetchImpl);
      expect(response.status).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('relays the seller list read, a POST only, and refuses it cross-site', async () => {
    const ok = upstreamOk();
    expect(
      (await relay(config, post('sellers/admin/list'), ['sellers', 'admin', 'list'], ok)).status,
    ).toBe(200);
    const getList = new Request('http://admin.localhost:3002/api/sellers/admin/list', {
      method: 'GET',
      headers: sameOrigin,
    });
    const fetchImpl = upstreamOk();
    expect((await relay(config, getList, ['sellers', 'admin', 'list'], fetchImpl)).status).toBe(
      404,
    );
    const crossSite = post('sellers/admin/list', { ...sameOrigin, 'sec-fetch-site': 'cross-site' });
    expect((await relay(config, crossSite, ['sellers', 'admin', 'list'], fetchImpl)).status).toBe(
      403,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('relay of the Sellers super list (list 15)', () => {
  it.each([
    'sellers/admin/sellers/list',
    'sellers/admin/sellers/export',
    'dashboard/admin/seller-map/sellers/list',
    'dashboard/admin/seller-map/sellers/export',
    'dashboard/admin/seller-map/totals',
    'dashboard/admin/seller-map/postcode',
    'dashboard/admin/seller-map/coverage',
    'dashboard/admin/seller-map/postcodes/list',
    'dashboard/admin/seller-map/postcodes/export',
    'reporting/admin/tax-report/sellers/list',
    'reporting/admin/tax-report/sellers/export',
  ])('relays %s as a same-origin POST with its body, and nothing else', async (path) => {
    const fetchImpl = upstreamOk();
    const body = JSON.stringify({ view: 'awaiting-review', q: 'al', page: 2, pageSize: 50 });
    const relayed = await relay(config, post(path, sameOrigin, body), path.split('/'), fetchImpl);
    expect(relayed.status).toBe(200);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });

    const refused = upstreamOk();
    const get = new Request(`http://admin.localhost:3002/api/${path}?view=all`, {
      method: 'GET',
      headers: sameOrigin,
    });
    expect((await relay(config, get, path.split('/'), refused)).status).toBe(404);
    const crossSite = post(path, { ...sameOrigin, 'sec-fetch-site': 'cross-site' });
    expect((await relay(config, crossSite, path.split('/'), refused)).status).toBe(403);
    const near = `${path}/x`;
    expect((await relay(config, post(near), near.split('/'), refused)).status).toBe(404);
    expect(refused).not.toHaveBeenCalled();
  });

  it('relays the filters of the seller map as a GET only', async () => {
    const path = 'dashboard/admin/seller-map/filters';
    const read = new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin });
    const fetchImpl = upstreamOk();
    expect((await relay(config, read, path.split('/'), fetchImpl)).status).toBe(200);
    expect((await relay(config, post(path), path.split('/'), fetchImpl)).status).toBe(404);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('carries an export of 200 ticked ids under the body cap', async () => {
    const fetchImpl = upstreamOk();
    const ids = Array.from(
      { length: 200 },
      (_, i) => `01990000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    ).join(',');
    const path = 'sellers/admin/sellers/export';
    const body = JSON.stringify({ format: 'xlsx', columns: 'seller-id', ids });
    expect(
      (await relay(config, post(path, sameOrigin, body), path.split('/'), fetchImpl)).status,
    ).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('relay allowlist for seller decisions', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const call = (method: string, path: string) =>
    relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        body: '{}',
      }),
      path.split('/'),
      vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 }))),
    );

  it('relays the support email read and write on their exact path and method only', async () => {
    const path = 'notifications/admin/support-contact';
    const read = new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, path.split('/'), fetchImpl)).status).toBe(200);
    const extra = new Request(`http://admin.localhost:3002/api/${path}/x`, { headers: sameOrigin });
    expect((await relay(config, extra, [...path.split('/'), 'x'], fetchImpl)).status).toBe(404);
    expect((await call('PUT', path)).status).toBe(200);
    expect((await call('POST', path)).status).toBe(404);
    expect((await call('DELETE', path)).status).toBe(404);
    expect((await call('PUT', `${path}/extra`)).status).toBe(404);
  });

  it('forwards the note of a reviewed role edit, role change and enabling unchanged', async () => {
    const body = '{"note":"Covers nights"}';
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['PUT', `identity/admin/roles/${ID}`],
      ['POST', `identity/admin/accounts/${ID}/role`],
      ['POST', `identity/admin/accounts/${ID}/enable`],
    ];
    for (const [method, path] of cases) {
      const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
      const request = new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        body,
      });
      expect((await relay(config, request, path.split('/'), fetchImpl)).status).toBe(200);
      const sent = fetchImpl.mock.calls[0]?.[1]?.body;
      const text =
        sent instanceof ArrayBuffer ? new TextDecoder().decode(sent) : JSON.stringify(sent);
      expect(text).toContain('Covers nights');
    }
  });

  it('relays the category editor on its exact paths and methods only (categories C3)', async () => {
    const id = ID;
    const base = 'catalog/admin/categories';
    expect((await call('POST', base)).status).toBe(200);
    expect((await call('PATCH', `${base}/${id}`)).status).toBe(200);
    for (const action of ['reorder', 'hide', 'show', 'change-slug', 'discard']) {
      expect((await call('POST', `${base}/${id}/${action}`)).status).toBe(200);
      expect((await call('PUT', `${base}/${id}/${action}`)).status).toBe(404);
    }
    expect((await call('PUT', `${base}/${id}`)).status).toBe(404);
    expect((await call('DELETE', `${base}/${id}`)).status).toBe(404);
    expect((await call('POST', `${base}/${id}`)).status).toBe(404);
    expect((await call('PATCH', `${base}/not-a-uuid`)).status).toBe(404);
    expect((await call('POST', `${base}/${id}/restore`)).status).toBe(404);
  });

  it('relays move, merge and archive on their exact paths and methods only (categories C4a)', async () => {
    const id = ID;
    const base = 'catalog/admin/categories';
    for (const action of ['move', 'merge', 'archive']) {
      expect((await call('POST', `${base}/${id}/${action}`)).status).toBe(200);
      expect((await call('PUT', `${base}/${id}/${action}`)).status).toBe(404);
      expect((await call('PATCH', `${base}/${id}/${action}`)).status).toBe(404);
      expect((await call('DELETE', `${base}/${id}/${action}`)).status).toBe(404);
      expect((await call('POST', `${base}/not-a-uuid/${action}`)).status).toBe(404);
      expect((await call('POST', `${base}/${id}/${action}/extra`)).status).toBe(404);
    }
  });

  it('relays Move products as a POST and its progress as a GET on the exact path only (categories C5a)', async () => {
    const path = `catalog/admin/categories/${ID}/move-products`;
    const read = new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, path.split('/'), fetchImpl)).status).toBe(200);
    expect((await call('POST', path)).status).toBe(200);
    expect((await call('PUT', path)).status).toBe(404);
    expect((await call('DELETE', path)).status).toBe(404);
    expect((await call('POST', `${path}/extra`)).status).toBe(404);
    expect((await call('POST', 'catalog/admin/categories/not-a-uuid/move-products')).status).toBe(
      404,
    );
  });

  it('relays the platform product category picker as a GET on its exact path only (categories C5a)', async () => {
    const path = 'catalog/admin/platform-products/category-picker';
    const read = new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, path.split('/'), fetchImpl)).status).toBe(200);
    expect((await call('POST', path)).status).toBe(404);
    const extra = new Request(`http://admin.localhost:3002/api/${path}/extra`, {
      headers: sameOrigin,
    });
    expect((await relay(config, extra, [...path.split('/'), 'extra'], fetchImpl)).status).toBe(404);
  });

  it('relays the assistant settings read and write on their exact path only', async () => {
    const path = 'assistant/admin/settings';
    const read = new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, path.split('/'), fetchImpl)).status).toBe(200);
    expect((await call('PUT', path)).status).toBe(200);
    expect((await call('POST', path)).status).toBe(404);
    expect((await call('DELETE', path)).status).toBe(404);
    expect((await call('PUT', `${path}/extra`)).status).toBe(404);
  });

  it('relays the assistant insights read on its exact path, with only its own query keys', async () => {
    const path = 'assistant/admin/insights';
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const upstream = () => {
      const target = fetchImpl.mock.calls.at(-1)?.[0];
      return target instanceof Request ? target.url : String(target);
    };
    const ask = (query: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}${query}`, { headers: sameOrigin }),
        path.split('/'),
        fetchImpl,
      );
    expect((await ask('?from=2026-11-01&to=2026-11-20&page=2&pageSize=100')).status).toBe(200);
    expect(upstream()).toContain('from=2026-11-01&to=2026-11-20&page=2&pageSize=100');
    // A key the route does not take, and a value of the wrong shape, are dropped.
    expect((await ask('?secret=1')).status).toBe(200);
    expect(upstream()).not.toContain('secret');
    expect((await ask('?from=yesterday')).status).toBe(200);
    expect(upstream()).not.toContain('yesterday');
    expect((await call('POST', path)).status).toBe(404);
    expect((await call('PUT', path)).status).toBe(404);
    const extra = new Request(`http://admin.localhost:3002/api/${path}/extra`, {
      headers: sameOrigin,
    });
    expect((await relay(config, extra, [...path.split('/'), 'extra'], fetchImpl)).status).toBe(404);
  });

  it('relays the brand picker read with its search and limit only (brands v2 phase 4)', async () => {
    const path = 'catalog/admin/brand-picker';
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const upstream = () => {
      const target = fetchImpl.mock.calls.at(-1)?.[0];
      return target instanceof Request ? target.url : String(target);
    };
    const ask = (query: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}${query}`, { headers: sameOrigin }),
        path.split('/'),
        fetchImpl,
      );
    expect((await ask('?search=Acme+Tea&limit=20&status=draft')).status).toBe(200);
    expect(upstream()).toBe('http://api.test/catalog/admin/brand-picker?search=Acme+Tea&limit=20');
    expect((await ask('?limit=abc')).status).toBe(200);
    expect(upstream()).toBe('http://api.test/catalog/admin/brand-picker');
    expect((await call('POST', path)).status).toBe(404);
  });

  it('relays the AI Gateway history with its code and limit, and drops anything else', async () => {
    const path = 'settings/admin/ai-gateway/history';
    const modelsPath = 'settings/admin/ai-models/history';
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const upstream = () => {
      const target = fetchImpl.mock.calls.at(-1)?.[0];
      return target instanceof Request ? target.url : String(target);
    };
    const ask = (query: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}${query}`, { headers: sameOrigin }),
        path.split('/'),
        fetchImpl,
      );
    expect((await ask('?code=ai-cap-market-day&limit=50')).status).toBe(200);
    expect(upstream()).toContain('code=ai-cap-market-day&limit=50');
    expect((await ask('?code=ai-cap-market-day&secret=1')).status).toBe(200);
    expect(upstream()).not.toContain('secret');
    expect((await ask('?code=../x')).status).toBe(200);
    expect(upstream()).not.toContain('code=');
    const models = new Request(
      `http://admin.localhost:3002/api/${modelsPath}?code=ai-models-chat`,
      {
        headers: sameOrigin,
      },
    );
    expect((await relay(config, models, modelsPath.split('/'), fetchImpl)).status).toBe(200);
    expect(upstream()).toContain('code=ai-models-chat');
    const bad = new Request(
      `http://admin.localhost:3002/api/${modelsPath}?code=ai-models-chat&secret=1`,
      { headers: sameOrigin },
    );
    expect((await relay(config, bad, modelsPath.split('/'), fetchImpl)).status).toBe(200);
    expect(upstream()).not.toContain('secret');
  });

  it.each(['order-alerts', 'admin-alerts'])(
    'relays the %s settings, and their history with its paging',
    async (page) => {
      const path = `settings/admin/${page}`;
      const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
      const ask = async (query: string) => {
        const history = `${path}/history`;
        const request = new Request(`http://admin.localhost:3002/api/${history}${query}`, {
          headers: sameOrigin,
        });
        expect((await relay(config, request, history.split('/'), fetchImpl)).status).toBe(200);
        const target = fetchImpl.mock.calls.at(-1)?.[0];
        return new URL(target instanceof Request ? target.url : String(target)).search;
      };
      expect(await ask(`?code=${page}-x&limit=21&before=22`)).toBe(
        `?code=${page}-x&limit=21&before=22`,
      );
      // Another page's code, a malformed version and any other key stay here.
      expect(await ask('?code=reviews-status&before=-1&secret=1')).toBe('');
      const read = async (target: string) =>
        relay(
          config,
          new Request(`http://admin.localhost:3002/api/${target}`, { headers: sameOrigin }),
          target.split('/'),
          fetchImpl,
        );
      expect((await read(path)).status).toBe(200);
      expect((await call('PUT', path)).status).toBe(200);
      expect((await call('POST', path)).status).toBe(404);
      expect((await call('PUT', `${path}/history`)).status).toBe(404);
      // What is in force is read by the panel's server only.
      expect((await read(`${path}/in-force`)).status).toBe(404);
    },
  );

  it('relays the buyer reviews history with its code and limit, and drops anything else', async () => {
    const path = 'settings/admin/reviews/history';
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const upstream = () => {
      const target = fetchImpl.mock.calls.at(-1)?.[0];
      return target instanceof Request ? target.url : String(target);
    };
    const ask = (query: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}${query}`, { headers: sameOrigin }),
        path.split('/'),
        fetchImpl,
      );
    expect((await ask('?code=reviews-status&limit=50')).status).toBe(200);
    expect(upstream()).toContain('code=reviews-status&limit=50');
    expect((await ask('?code=reviews-status&secret=1')).status).toBe(200);
    expect(upstream()).not.toContain('secret');
    // Only a reviews code passes; another area's code never reaches the API through this route.
    expect((await ask('?code=ai-cap-market-day')).status).toBe(200);
    expect(upstream()).not.toContain('code=');
    expect((await call('PUT', path)).status).toBe(404);
    expect((await call('PUT', 'settings/admin/reviews')).status).toBe(200);
    expect((await call('PUT', 'settings/admin/reviews/emergency-stop')).status).toBe(200);
    // Reviews v2 phase 0 PR 1b: the blocked words, read, added, and one removed by its UUID.
    const words = 'settings/admin/reviews/blocked-words';
    const read = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${words}`, { headers: sameOrigin }),
      words.split('/'),
      fetchImpl,
    );
    expect(read.status).toBe(200);
    expect((await call('POST', words)).status).toBe(200);
    expect((await call('PUT', words)).status).toBe(404);
    const one = `${words}/0190a000-0000-7000-8000-0000000000b1/remove`;
    expect((await call('POST', one)).status).toBe(200);
    expect((await call('POST', `${words}/not-a-uuid/remove`)).status).toBe(404);
  });

  it('relays the evaluation queries with their own keys only, and drops anything else', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const upstream = () => {
      const target = fetchImpl.mock.calls.at(-1)?.[0];
      return target instanceof Request ? target.url : String(target);
    };
    const ask = (path: string, query: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}${query}`, { headers: sameOrigin }),
        path.split('/'),
        fetchImpl,
      );
    const list = 'settings/admin/ai-models/evaluations';
    const cursor = '1790000000000.0190a000-0000-7000-8000-0000000000a1';
    expect((await ask(list, `?family=claude-haiku-5-5&cursor=${cursor}&x=1`)).status).toBe(200);
    expect(upstream()).toContain(`family=claude-haiku-5-5&cursor=${cursor}`);
    expect(upstream()).not.toContain('x=1');
    expect((await ask(list, '?family=../x&cursor=nope')).status).toBe(200);
    expect(upstream()).not.toContain('family=');
    expect(upstream()).not.toContain('cursor=');
    const estimate = `${list}/estimate`;
    expect((await ask(estimate, '?provider=anthropic&family=claude-opus-5-5&q=1')).status).toBe(
      200,
    );
    expect(upstream()).toContain('provider=anthropic&family=claude-opus-5-5');
    expect(upstream()).not.toContain('q=1');
    expect((await ask(estimate, '?provider=A B&cursor=1')).status).toBe(200);
    expect(upstream()).not.toContain('provider=');
    expect(upstream()).not.toContain('cursor');
  });

  it('relays the own display name (PUT) and password change (POST) on their exact paths only', async () => {
    const name = 'identity/admin/profile/display-name';
    expect((await call('PUT', name)).status).toBe(200);
    expect((await call('POST', name)).status).toBe(404);
    expect((await call('PUT', `${name}/extra`)).status).toBe(404);
    const password = 'identity/admin/change-password';
    expect((await call('POST', password)).status).toBe(200);
    expect((await call('PUT', password)).status).toBe(404);
  });

  it('relays the own authenticator replacement (POST) on its two exact paths only', async () => {
    for (const path of [
      'identity/admin/second-factor/replacement',
      'identity/admin/second-factor/replacement/confirm',
    ]) {
      expect((await call('POST', path)).status, path).toBe(200);
      expect((await call('PUT', path)).status, path).toBe(404);
      expect((await call('DELETE', path)).status, path).toBe(404);
      expect((await call('POST', `${path}/extra`)).status, path).toBe(404);
    }
    // Recovery codes are not part of this page.
    expect((await call('POST', 'identity/admin/second-factor/recovery-codes')).status).toBe(404);
  });

  it('no longer relays the retired flat delivery fee route', async () => {
    expect((await call('PUT', `shipping/admin/sellers/${ID}/flat-fee`)).status).toBe(404);
    expect((await call('PUT', `shipping/admin/sellers/${ID}/delivery-methods`)).status).toBe(200);
  });

  it('relays the fleet-selection routes on their exact paths and methods only', async () => {
    const base = 'shipping/admin/fleet-selection';
    const read = new Request(`http://admin.localhost:3002/api/${base}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, base.split('/'), fetchImpl)).status).toBe(200);
    expect((await call('POST', `${base}/models`)).status).toBe(200);
    expect((await call('PUT', `${base}/models/${ID}`)).status).toBe(200);
    expect((await call('PUT', `${base}/models/nope`)).status).toBe(404);
    // The page is saved in one batch; the per-method and per-fleet routes are gone.
    expect((await call('PUT', base)).status).toBe(200);
    expect((await call('PUT', `${base}/active/same_day`)).status).toBe(404);
    expect((await call('PUT', `${base}/fleets/zoom2u/reliability`)).status).toBe(404);
    expect((await call('DELETE', `${base}/models/${ID}`)).status).toBe(404);
    expect((await call('PUT', `${base}/models`)).status).toBe(404);
  });

  it('relays the Fleet board as a read only, with the period as its only query key', async () => {
    const base = 'shipping/admin/fleet-board';
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const read = (query: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${base}${query}`, { headers: sameOrigin }),
        base.split('/'),
        fetchImpl,
      );
    expect((await read('?range=7d&junk=1')).status).toBe(200);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`http://api.test/${base}?range=7d`);
    expect((await call('POST', base)).status).toBe(404);
    expect((await call('PUT', base)).status).toBe(404);
  });

  it('relays the service areas: a read, and the name edit as a POST on its exact path', async () => {
    const base = 'sellers/admin/service-areas';
    const read = new Request(`http://admin.localhost:3002/api/${base}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, base.split('/'), fetchImpl)).status).toBe(200);
    expect((await call('POST', `${base}/names`)).status).toBe(200);
    expect((await call('PUT', base)).status).toBe(404);
    expect((await call('DELETE', `${base}/names`)).status).toBe(404);
    expect((await call('DELETE', `${base}/names`)).status).toBe(404);
    expect((await call('POST', `${base}/names/extra`)).status).toBe(404);
  });

  it('relays add, check, form, save and archive of one service area on their exact paths', async () => {
    const base = 'sellers/admin/service-areas';
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const form = new Request(`http://admin.localhost:3002/api/${base}/brisbane/form`, {
      headers: sameOrigin,
    });
    expect((await relay(config, form, `${base}/brisbane/form`.split('/'), fetchImpl)).status).toBe(
      200,
    );
    expect((await call('POST', base)).status).toBe(200);
    expect((await call('POST', `${base}/check`)).status).toBe(200);
    expect((await call('PUT', `${base}/brisbane`)).status).toBe(200);
    expect((await call('POST', `${base}/brisbane/archive`)).status).toBe(200);
    // The area code is checked as a segment: upper case, a leading hyphen or a dot never pass.
    expect((await call('PUT', `${base}/Brisbane`)).status).toBe(404);
    expect((await call('PUT', `${base}/-x`)).status).toBe(404);
    expect((await call('POST', `${base}/a.b/archive`)).status).toBe(404);
    expect((await call('DELETE', `${base}/brisbane`)).status).toBe(404);
    expect((await call('POST', `${base}/brisbane/archive/extra`)).status).toBe(404);
  });

  it('relays the delivery settings of the Market and of a seller on their exact paths only', async () => {
    const base = 'shipping/admin/delivery-settings';
    const read = new Request(`http://admin.localhost:3002/api/${base}`, { headers: sameOrigin });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    expect((await relay(config, read, base.split('/'), fetchImpl)).status).toBe(200);
    expect((await call('PUT', base)).status).toBe(200);
    expect((await call('POST', base)).status).toBe(404);
    expect((await call('DELETE', base)).status).toBe(404);
    expect((await call('PUT', `${base}/extra`)).status).toBe(404);
    expect((await call('PUT', `shipping/admin/sellers/${ID}/delivery-methods`)).status).toBe(200);
    const readSeller = new Request(
      `http://admin.localhost:3002/api/shipping/admin/sellers/${ID}/delivery-methods`,
      { headers: sameOrigin },
    );
    expect(
      (
        await relay(
          config,
          readSeller,
          ['shipping', 'admin', 'sellers', ID, 'delivery-methods'],
          fetchImpl,
        )
      ).status,
    ).toBe(200);
    expect((await call('PUT', 'shipping/admin/sellers/nope/delivery-methods')).status).toBe(404);
    expect((await call('POST', `shipping/admin/sellers/${ID}/delivery-methods`)).status).toBe(404);
    expect((await call('DELETE', `shipping/admin/sellers/${ID}/delivery-methods`)).status).toBe(
      404,
    );
  });

  it.each(['shipping/admin/delivery-limits', 'sellers/admin/minimum-order-limit'])(
    'relays the limits of %s: read, history, change and cancel',
    async (base) => {
      const read = async (path: string) =>
        relay(
          config,
          new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
          path.split('/'),
          vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}'))),
        );
      expect((await read(base)).status).toBe(200);
      expect((await read(`${base}/history`)).status).toBe(200);
      expect((await call('POST', base)).status).toBe(200);
      expect((await call('POST', `${base}/${ID}/cancel`)).status).toBe(200);
      expect((await call('POST', `${base}/nope/cancel`)).status).toBe(404);
      // No limit here needs a second admin.
      expect((await call('POST', `${base}/${ID}/approve`)).status).toBe(404);
      expect((await call('PUT', base)).status).toBe(404);
      expect((await call('DELETE', `${base}/${ID}`)).status).toBe(404);
    },
  );

  it.each(['promotions/admin/limits', 'loyalty/admin/limits'])(
    'relays %s, the approval by a second admin included',
    async (base) => {
      expect((await call('POST', base)).status).toBe(200);
      for (const step of ['approve', 'cancel']) {
        expect((await call('POST', `${base}/${ID}/${step}`)).status).toBe(200);
        expect((await call('POST', `${base}/nope/${step}`)).status).toBe(404);
      }
      expect((await call('PUT', base)).status).toBe(404);
    },
  );

  it('relays the commission rate for a seller UUID (GET, PUT, DELETE) and the ledger (GET)', async () => {
    const send = (method: string, path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, {
          method,
          headers: method === 'GET' ? { host: 'admin.localhost:3002' } : sameOrigin,
          ...(method === 'PUT' ? { body: '{}' } : {}),
        }),
        path.split('/'),
        vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 }))),
      );
    const rate = `commission-payouts/admin/sellers/${ID}/commission-rate`;
    expect((await send('GET', rate)).status).toBe(200);
    // A rate only changes on a day, through its versions: nothing sets or removes it at once.
    for (const method of ['PUT', 'DELETE', 'POST']) {
      expect((await send(method, rate)).status).toBe(404);
    }
    expect(
      (await send('GET', 'commission-payouts/admin/sellers/nope/commission-rate')).status,
    ).toBe(404);
    const ledger = `commission-payouts/admin/sellers/${ID}/ledger`;
    expect((await send('GET', ledger)).status).toBe(200);
    expect((await send('PUT', ledger)).status).toBe(404);
    expect((await send('DELETE', ledger)).status).toBe(404);
  });

  it('relays the recalculate request of one seller, by POST only', async () => {
    const send = (method: string, path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, {
          method,
          headers: method === 'GET' ? { host: 'admin.localhost:3002' } : sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        path.split('/'),
        vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 202 }))),
      );
    const recalculate = `sellers/admin/${ID}/health/recalculate`;
    expect((await send('POST', recalculate)).status).toBe(202);
    expect((await send('GET', recalculate)).status).toBe(404);
    expect((await send('POST', 'sellers/admin/nope/health/recalculate')).status).toBe(404);
  });

  it('forwards the seller page lists and their exports only in the shapes the API takes', async () => {
    const send = async (path: string) => {
      const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
      const [route] = path.split('?');
      const response = await relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, {
          method: 'GET',
          headers: { host: 'admin.localhost:3002' },
        }),
        route!.split('/'),
        upstream,
      );
      return { status: response.status, url: upstream.mock.calls[0]?.[0] };
    };
    const ledger = `commission-payouts/admin/sellers/${ID}/ledger`;
    const holds = `commission-payouts/admin/sellers/${ID}/payout-holds`;
    const cursor = `1762041600000.${ID}`;
    expect((await send(`${ledger}?limit=20&cursor=${cursor}&x=1`)).url).toBe(
      `http://api.test/${ledger}?limit=20&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(
      (await send(`${ledger}?cursor=c1&kind=tip&side=debit&q=${ID}&sort=amount&page=2`)).url,
    ).toBe(`http://api.test/${ledger}?side=debit&q=${ID}&sort=amount&page=2`);
    expect((await send(`${ledger}?kind=cashback-seller&side=debit`)).url).toBe(
      `http://api.test/${ledger}?kind=cashback-seller&side=debit`,
    );
    for (const kind of [
      'refund-cashback-seller',
      'commission-tax',
      'refund-commission-tax',
      'seller-points',
      'refund-seller-points-tax',
    ]) {
      expect((await send(`${ledger}?kind=${kind}`)).url).toBe(
        `http://api.test/${ledger}?kind=${kind}`,
      );
    }
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const file = await send(`${ledger}/export?format=xlsx&columns=rate,entry-id&ids=${ids}`);
    expect(file.status).toBe(200);
    expect(file.url).toBe(
      `http://api.test/${ledger}/export?format=xlsx&columns=rate%2Centry-id&ids=${encodeURIComponent(ids)}`,
    );
    expect(
      (
        await send(
          `${holds}?status=active&scope=order&reason=dispute&origin=system&sort=active-first&page=1&pageSize=100&x=1`,
        )
      ).url,
    ).toBe(
      `http://api.test/${holds}?status=active&reason=dispute&origin=system&scope=order&sort=active-first&page=1&pageSize=100`,
    );
    expect((await send(`${holds}?status=lost&pageSize=500`)).url).toBe(`http://api.test/${holds}`);
    expect((await send(`${holds}/export?columns=hold-id&sellerOrderId=${ID}`)).url).toBe(
      `http://api.test/${holds}/export?columns=hold-id&sellerOrderId=${ID}`,
    );
    expect((await send(`commission-payouts/admin/sellers/nope/ledger/export`)).status).toBe(404);
  });

  it.each([
    ['ledger', 'q'],
    ['payout-holds', 'sellerOrderId'],
  ])(
    'refuses a malformed order key of the seller %s list and its export, never dropping it',
    async (list, key) => {
      const base = `commission-payouts/admin/sellers/${ID}/${list}`;
      const many = Array.from({ length: 201 }, () => ID).join(',');
      const cases = [
        `${base}?${key}=someone`,
        `${base}?${key}=nope&${key}=${ID}`,
        `${base}/export?${key}=someone`,
        `${base}/export?format=csv&${key}=`,
        `${base}/export?ids=${many}`,
        `${base}/export?ids=not-an-id`,
        `${base}/export?format=xls`,
        `${base}/export?columns=secret`,
        `${base}/export?from=yesterday&${key}=${ID}`,
        `${base}/export?sort=secret`,
      ];
      for (const target of cases) {
        const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
        const response = await relay(
          config,
          new Request(`http://admin.localhost:3002/api/${target}`, {
            method: 'GET',
            headers: { host: 'admin.localhost:3002' },
          }),
          target.split('?')[0]!.split('/'),
          upstream,
        );
        const isList = !target.includes('/export');
        // The list drops a value that is not its own shape, except the order key it is scoped by.
        if (isList && !target.includes(`${key}=`)) continue;
        expect(response.status, target).toBe(400);
        expect(upstream, target).not.toHaveBeenCalled();
      }
      // A good order id crosses on both.
      const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
      const good = `${base}/export?${key}=${ID}&format=csv`;
      const response = await relay(
        config,
        new Request(`http://admin.localhost:3002/api/${good}`, {
          method: 'GET',
          headers: { host: 'admin.localhost:3002' },
        }),
        good.split('?')[0]!.split('/'),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(upstream).toHaveBeenCalledOnce();
    },
  );

  it('relays the orders of a payout and its statement, and refuses a file asked for wrongly', async () => {
    const send = async (path: string, method = 'GET') => {
      const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
      const response = await relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, {
          method,
          headers: method === 'GET' ? { host: 'admin.localhost:3002' } : sameOrigin,
          ...(method === 'GET' ? {} : { body: '{}' }),
        }),
        path.split('?')[0]!.split('/'),
        upstream,
      );
      return { status: response.status, url: upstream.mock.calls[0]?.[0] };
    };
    const payout = `commission-payouts/admin/payouts/${ID}`;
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
    expect((await send(`commission-payouts/admin/payouts/nope/orders`)).status).toBe(404);
    expect((await send(orders, 'POST')).status).toBe(404);
    expect((await send(`${payout}/statement`, 'POST')).status).toBe(404);
  });

  it('relays the GST card of a seller: its routes only, for UUIDs only', async () => {
    const base = `sellers/admin/${ID}/tax-registration`;
    const ask = (method: string, target: string) =>
      method === 'GET'
        ? relay(
            config,
            new Request(`http://admin.localhost:3002/api/${target}`, { headers: sameOrigin }),
            target.split('/'),
            upstreamOk(),
          )
        : call(method, target);
    for (const [method, target] of [
      ['GET', base],
      ['POST', `${base}/check`],
      ['POST', `${base}/evidence`],
      ['POST', `${base}/drafts`],
      ['POST', `${base}/changes`],
      ['GET', `${base}/evidence/${ID}`],
      ['DELETE', `${base}/evidence/${ID}`],
    ] as const) {
      expect((await ask(method, target)).status).toBe(200);
    }
    for (const [method, target] of [
      ['GET', 'sellers/admin/nope/tax-registration'],
      ['POST', base],
      ['DELETE', base],
      ['GET', `${base}/drafts`],
      ['GET', `${base}/evidence/nope`],
      ['PUT', `${base}/evidence/${ID}`],
    ] as const) {
      expect((await ask(method, target)).status).toBe(404);
    }
  });

  it('relays Ask for changes as POST for a seller UUID only (seller sign-up PR 2.4b)', async () => {
    const path = `sellers/admin/${ID}/review/request-changes`;
    expect((await call('POST', path)).status).toBe(200);
    expect((await call('PUT', path)).status).toBe(404);
    expect((await call('POST', `${path}/extra`)).status).toBe(404);
    expect((await call('POST', 'sellers/admin/nope/review/request-changes')).status).toBe(404);
  });

  it('relays approve, reject and the manual check for a seller UUID only', async () => {
    expect((await call('POST', `sellers/admin/${ID}/review/approve`)).status).toBe(200);
    expect((await call('POST', `sellers/admin/${ID}/review/reject`)).status).toBe(200);
    expect((await call('PUT', `sellers/admin/${ID}/review/manual-register-check`)).status).toBe(
      200,
    );
    expect((await call('POST', `sellers/admin/${ID}/register-check`)).status).toBe(200);
    expect((await call('POST', 'sellers/admin/nope/register-check')).status).toBe(404);
    expect((await call('PUT', `sellers/admin/${ID}/register-check`)).status).toBe(404);
    expect((await call('POST', 'sellers/admin/nope/review/approve')).status).toBe(404);
    expect((await call('PUT', `sellers/admin/${ID}/review/approve`)).status).toBe(404);
    expect((await call('POST', `sellers/admin/${ID}/review/suspend`)).status).toBe(404);
  });

  it('relays suspend and lift suspension as POST for a seller UUID only (SEL-07)', async () => {
    expect((await call('POST', `identity/admin/sellers/${ID}/suspend`)).status).toBe(200);
    expect((await call('POST', `identity/admin/sellers/${ID}/reinstate`)).status).toBe(200);
    expect((await call('POST', 'identity/admin/sellers/nope/suspend')).status).toBe(404);
    expect((await call('PUT', `identity/admin/sellers/${ID}/suspend`)).status).toBe(404);
    expect((await call('POST', `identity/admin/sellers/${ID}/suspend/extra`)).status).toBe(404);
  });

  it('relays one more application as POST for a seller UUID only (sellers R-7)', async () => {
    expect((await call('POST', `identity/admin/sellers/${ID}/allow-reapply`)).status).toBe(200);
    expect((await call('POST', 'identity/admin/sellers/nope/allow-reapply')).status).toBe(404);
    expect((await call('PUT', `identity/admin/sellers/${ID}/allow-reapply`)).status).toBe(404);
  });

  it('relays the category-proposals switch as PUT for a seller UUID only (C9-0)', async () => {
    expect((await call('PUT', `sellers/admin/${ID}/category-proposals`)).status).toBe(200);
    expect((await call('PUT', 'sellers/admin/nope/category-proposals')).status).toBe(404);
    expect((await call('POST', `sellers/admin/${ID}/category-proposals`)).status).toBe(404);
    expect((await call('DELETE', `sellers/admin/${ID}/category-proposals`)).status).toBe(404);
  });

  it('relays the Write with AI routes and the AI settings on their exact methods only (AIS-03)', async () => {
    const read = (path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
        path.split('/'),
        vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 }))),
      );
    const writer = 'catalog/admin/description-writer';
    expect((await read(writer)).status).toBe(200);
    expect((await read(`${writer}/model-setup`)).status).toBe(200);
    expect((await call('POST', `${writer}/drafts`)).status).toBe(200);
    expect((await call('PUT', `${writer}/drafts`)).status).toBe(404);
    expect((await call('PUT', `${writer}/model-setup`)).status).toBe(404);
    expect((await call('POST', `${writer}/model-setup`)).status).toBe(404);
    const gateway = 'settings/admin/ai-gateway';
    expect((await read(gateway)).status).toBe(200);
    expect((await read(`${gateway}/history`)).status).toBe(200);
    for (const part of ['limits', 'emergency-stop', 'capabilities']) {
      expect((await call('PUT', `${gateway}/${part}`)).status).toBe(200);
      expect((await call('POST', `${gateway}/${part}`)).status).toBe(404);
    }
    expect((await call('POST', `${gateway}/revert`)).status).toBe(200);
    expect((await call('PUT', `${gateway}/revert`)).status).toBe(404);
    expect((await call('PUT', gateway)).status).toBe(404);
    const models = 'settings/admin/ai-models';
    expect((await read(models)).status).toBe(200);
    expect((await read(`${models}/history`)).status).toBe(200);
    expect((await read(`${models}/playground/samples`)).status).toBe(200);
    expect((await read(`${models}/usage`)).status).toBe(200);
    expect((await call('POST', `${models}/usage`)).status).toBe(404);
    expect((await call('POST', `${models}/playground`)).status).toBe(200);
    expect((await call('PUT', `${models}/playground`)).status).toBe(404);
    expect((await call('PUT', models)).status).toBe(200);
    expect((await call('POST', models)).status).toBe(404);
    expect((await call('POST', `${models}/revert`)).status).toBe(200);
    expect((await call('PUT', `${models}/revert`)).status).toBe(404);
    // The in-house model (Mondapac Intelligence) settings: read and change, nothing else (G6e).
    expect((await read(`${models}/in-house`)).status).toBe(200);
    expect((await call('PUT', `${models}/in-house`)).status).toBe(200);
    expect((await call('POST', `${models}/in-house`)).status).toBe(404);
    expect((await call('DELETE', `${models}/in-house`)).status).toBe(404);
    // The evaluation runs: list and estimate by exact path, one run and its cancel by UUID only.
    const evaluations = `${models}/evaluations`;
    expect((await read(evaluations)).status).toBe(200);
    expect((await read(`${evaluations}/estimate`)).status).toBe(200);
    expect((await read(`${evaluations}/${ID}`)).status).toBe(200);
    expect((await read(`${evaluations}/nope`)).status).toBe(404);
    expect((await read(`${evaluations}/${ID}/cancel`)).status).toBe(404);
    expect((await call('POST', evaluations)).status).toBe(200);
    expect((await call('PUT', evaluations)).status).toBe(404);
    expect((await call('POST', `${evaluations}/${ID}/cancel`)).status).toBe(200);
    expect((await call('POST', `${evaluations}/nope/cancel`)).status).toBe(404);
    expect((await call('PUT', `${evaluations}/${ID}/cancel`)).status).toBe(404);
    expect((await call('POST', `${evaluations}/${ID}`)).status).toBe(404);
    expect((await call('POST', `${evaluations}/estimate`)).status).toBe(404);
    expect((await read('settings/admin/ai')).status).toBe(200);
    expect((await call('PUT', 'settings/admin/ai')).status).toBe(200);
    expect((await call('POST', 'settings/admin/ai')).status).toBe(404);
    expect((await call('DELETE', 'settings/admin/ai')).status).toBe(404);
    // The switches of the couriers: read and saved, nothing else.
    expect((await read('settings/admin/couriers')).status).toBe(200);
    expect((await call('PUT', 'settings/admin/couriers')).status).toBe(200);
    expect((await call('POST', 'settings/admin/couriers')).status).toBe(404);
    expect((await call('DELETE', 'settings/admin/couriers')).status).toBe(404);
    expect((await call('PUT', `sellers/admin/${ID}/ai-access`)).status).toBe(200);
    expect((await call('PUT', 'sellers/admin/nope/ai-access')).status).toBe(404);
    expect((await call('POST', `sellers/admin/${ID}/ai-access`)).status).toBe(404);
    expect((await read(`sellers/admin/${ID}/ai-access`)).status).toBe(404);
    expect((await call('PUT', `sellers/admin/${ID}/blog-access`)).status).toBe(200);
    expect((await call('PUT', 'sellers/admin/nope/blog-access')).status).toBe(404);
    expect((await call('POST', `sellers/admin/${ID}/blog-access`)).status).toBe(404);
    expect((await read(`sellers/admin/${ID}/blog-access`)).status).toBe(404);
    const activities = `sellers/admin/${ID}/business-activities`;
    expect((await call('PUT', activities)).status).toBe(200);
    expect((await call('PUT', 'sellers/admin/nope/business-activities')).status).toBe(404);
    expect((await call('POST', activities)).status).toBe(404);
    expect((await call('DELETE', activities)).status).toBe(404);
    expect((await read(activities)).status).toBe(404);
  });

  it.each(['ordering/admin/ship-to-retention', 'ordering/admin/payment-window'])(
    'relays %s on GET and PUT only, with no query',
    async (path) => {
      const fetcher = vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response('{}', { status: 200 })),
      );
      const send = (method: string, target: string) =>
        relay(
          config,
          new Request(`http://admin.localhost:3002/api/${target}`, { method, headers: sameOrigin }),
          target.split('?')[0]!.split('/'),
          fetcher,
        );
      expect((await send('GET', path)).status).toBe(200);
      expect((await send('PUT', path)).status).toBe(200);
      expect((await send('GET', `${path}?x=1`)).status).toBe(200);
      expect(fetcher.mock.calls[2]?.[0] as string).toBe(`http://api.test/${path}`);
      expect((await send('DELETE', path)).status).toBe(404);
      expect((await send('POST', path)).status).toBe(404);
    },
  );

  it('relays the membership routes on their exact methods and plans only', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
    const send = (method: string, path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, {
          method,
          headers: sameOrigin,
        }),
        path.split('?')[0]!.split('/'),
        fetcher,
      );
    const base = 'memberships/admin';
    expect((await send('GET', `${base}/plans`)).status).toBe(200);
    expect((await send('GET', `${base}/overrides`)).status).toBe(200);
    expect((await send('GET', `${base}/sellers/${ID}`)).status).toBe(200);
    expect((await send('POST', `${base}/overrides`)).status).toBe(200);
    expect((await send('POST', `${base}/sellers/${ID}/plan`)).status).toBe(200);
    expect((await send('POST', `${base}/overrides/${ID}/end`)).status).toBe(200);
    const calls = fetcher.mock.calls.length;
    // What a plan gives is edited and published in the plan builder.
    expect((await send('POST', `${base}/plans/pro/entitlements/assistant.seller`)).status).toBe(
      404,
    );
    expect((await send('POST', `${base}/sellers/not-a-uuid/plan`)).status).toBe(404);
    expect((await send('DELETE', `${base}/overrides/${ID}`)).status).toBe(404);
    expect((await send('PUT', `${base}/plans`)).status).toBe(404);
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it('relays the Members list and what an admin does to a member, and nothing next to it', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
    const base = 'memberships/admin/members';
    const send = (method: string, path: string, query = '') =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${base}${path}${query}`, {
          method,
          headers: sameOrigin,
        }),
        `${base}${path}`.split('/'),
        fetcher,
      );
    for (const [method, path] of [
      ['GET', ''],
      ['GET', `/${ID}`],
      ['GET', '/bulk-moves'],
      ['POST', '/export'],
      ['POST', '/bulk-move/preview'],
      ['POST', '/bulk-move'],
      ['POST', `/${ID}/grant`],
      ['POST', `/${ID}/pause`],
      ['POST', `/bulk-moves/${ID}/undo`],
    ] as const) {
      expect((await send(method, path)).status, `${method} ${path}`).toBe(200);
    }
    await send('GET', '', '?view=given&planId=not-an-id&minSpend=2500&sort=name&other=1');
    await send('GET', `/${ID}`, '?audience=buyer&view=all');
    const queries = fetcher.mock.calls.slice(-2).map(([url]) => new URL(url as string).search);
    expect(queries).toEqual(['?view=given&minSpend=2500', '?audience=buyer']);
    const calls = fetcher.mock.calls.length;
    for (const [method, path] of [
      ['GET', '/not-a-uuid'],
      ['DELETE', `/${ID}`],
      ['POST', ''],
      ['GET', '/export'],
      ['POST', '/bulk-moves/not-a-uuid/undo'],
    ] as const) {
      expect((await send(method, path)).status, `${method} ${path}`).toBe(404);
    }
    expect(fetcher.mock.calls).toHaveLength(calls);
  });

  it('relays the plan builder and its publishing on their exact methods', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
    const send = (method: string, path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/memberships/admin/${path}`, {
          method,
          headers: sameOrigin,
        }),
        `memberships/admin/${path.split('?')[0]}`.split('/'),
        fetcher,
      );
    expect((await send('POST', 'programs')).status).toBe(200);
    expect((await send('GET', `programs/${ID}`)).status).toBe(200);
    expect((await send('POST', `programs/${ID}/plans`)).status).toBe(200);
    expect((await send('PUT', `plans/${ID}/draft`)).status).toBe(200);
    for (const [method, path] of [
      ['GET', `plans/${ID}/publish-check`],
      ['GET', `plans/${ID}/versions`],
      ['GET', `versions/compare?a=${ID}&b=${ID}`],
      ['POST', `plans/${ID}/publish`],
      ['POST', `plans/${ID}/schedule/cancel`],
      ['POST', `plans/${ID}/estimate`],
      ['POST', `versions/${ID}/restore`],
      ['POST', `programs/${ID}/status`],
    ] as const) {
      expect((await send(method, path)).status, `${method} ${path}`).toBe(200);
    }
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(`/versions/compare?a=${ID}&b=${ID}`),
      expect.anything(),
    );
    const calls = fetcher.mock.calls.length;
    for (const [method, path] of [
      ['GET', 'programs/not-a-uuid'],
      ['PUT', `programs/${ID}`],
      ['DELETE', `programs/${ID}`],
      ['PUT', `programs/${ID}/status`],
      ['GET', `programs/${ID}/plans`],
      ['POST', 'programs/not-a-uuid/plans'],
      ['PUT', 'plans/pro/draft'],
      ['POST', `plans/${ID}/draft`],
      ['DELETE', `plans/${ID}/draft`],
      ['GET', `plans/${ID}/publish`],
      ['POST', 'plans/pro/publish'],
      ['POST', `versions/${ID}/publish`],
      ['DELETE', `versions/${ID}`],
    ] as const) {
      expect((await send(method, path)).status, `${method} ${path}`).toBe(404);
    }
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it('relays the refund caps on their exact methods, with only the seller id and version in a query', async () => {
    const caps = 'ordering/admin/refund-limits';
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
    const send = (method: string, path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, {
          method,
          headers: sameOrigin,
        }),
        path.split('?')[0]!.split('/'),
        fetcher,
      );
    expect((await send('GET', caps)).status).toBe(200);
    expect((await send('GET', `${caps}?sellerId=${ID}&other=1`)).status).toBe(200);
    expect(fetcher.mock.calls[1]?.[0] as string).toMatch(/refund-limits\?sellerId=[0-9a-f-]{36}$/);
    expect((await send('PUT', caps)).status).toBe(200);
    expect((await send('PUT', `${caps}/sellers/${ID}`)).status).toBe(200);
    expect((await send('DELETE', `${caps}/sellers/${ID}?expectedVersion=3&x=1`)).status).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0] as string).toMatch(
      /sellers\/[0-9a-f-]{36}\?expectedVersion=3$/,
    );
    expect((await send('PUT', `${caps}/sellers/nope`)).status).toBe(404);
    expect((await send('DELETE', caps)).status).toBe(404);
    expect((await send('POST', caps)).status).toBe(404);
  });

  it('relays approve and reject of a held price for a UUID only, and no other method', async () => {
    expect((await call('POST', `pricing/admin/price-holds/${ID}/approve`)).status).toBe(200);
    expect((await call('POST', `pricing/admin/price-holds/${ID}/reject`)).status).toBe(200);
    expect((await call('POST', 'pricing/admin/price-holds/nope/approve')).status).toBe(404);
    expect((await call('PUT', `pricing/admin/price-holds/${ID}/approve`)).status).toBe(404);
    expect((await call('POST', `pricing/admin/price-holds/${ID}/delete`)).status).toBe(404);
  });
  it('relays add-sizes as a POST and its impact read as a GET, each on its own method only', async () => {
    const base = `catalog/admin/platform-products/${ID}`;
    const read = (path: string) =>
      relay(
        config,
        new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
        path.split('/'),
        vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 }))),
      );
    expect((await call('POST', `${base}/add-sizes`)).status).toBe(200);
    expect((await read(`${base}/add-sizes`)).status).toBe(404);
    expect((await call('PUT', `${base}/add-sizes`)).status).toBe(404);
    expect((await read(`${base}/add-sizes-impact`)).status).toBe(200);
    expect((await call('POST', `${base}/add-sizes-impact`)).status).toBe(404);
    expect((await call('DELETE', `${base}/add-sizes-impact`)).status).toBe(404);
    expect((await call('POST', 'catalog/admin/platform-products/nope/add-sizes')).status).toBe(404);
    expect((await read('catalog/admin/platform-products/nope/add-sizes-impact')).status).toBe(404);
  });

  it('relays the product version decisions and the photo takedown by UUID, POST only', async () => {
    const id = '0190a000-0000-7000-8000-0000000000c1';
    const request = (method: string, path: string) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        body: '{}',
      });
    for (const path of [
      `catalog/admin/products/${id}/revisions/${id}/approve`,
      `catalog/admin/products/${id}/revisions/${id}/request-changes`,
      `catalog/admin/products/${id}/images/${id}/take-down`,
      `catalog/admin/products/${id}/images/${id}/studio-reprocess`,
    ]) {
      expect(
        (await relay(config, request('POST', path), path.split('/'), upstreamOk())).status,
        path,
      ).toBe(200);
    }
    for (const put of [
      `catalog/admin/products/${id}/images/${id}/original-forced`,
      `catalog/admin/products/${id}/images/${id}/looks-fine`,
    ]) {
      expect(
        (await relay(config, request('PUT', put), put.split('/'), upstreamOk())).status,
        put,
      ).toBe(200);
    }
    for (const [method, path] of [
      ['PUT', `catalog/admin/products/${id}/revisions/${id}/approve`],
      ['POST', `catalog/admin/products/nope/revisions/${id}/approve`],
      ['POST', `catalog/admin/products/${id}/revisions/nope/request-changes`],
      ['POST', `catalog/admin/products/${id}/revisions/${id}/delete`],
      ['DELETE', `catalog/admin/products/${id}/images/${id}/take-down`],
      ['POST', `catalog/admin/products/${id}/images/${id}`],
      ['POST', `catalog/admin/products/nope/images/${id}/studio-reprocess`],
      ['POST', `catalog/admin/products/${id}/images/${id}/original-forced`],
      ['PUT', `catalog/admin/products/${id}/images/nope/original-forced`],
      ['POST', `catalog/admin/products/${id}/images/${id}/looks-fine`],
      ['PUT', `catalog/admin/products/nope/images/${id}/looks-fine`],
    ] as const) {
      const fetchImpl = upstreamOk();
      expect(
        (await relay(config, request(method, path), path.split('/'), fetchImpl)).status,
        `${method} ${path}`,
      ).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('relays the offer decisions by UUID, POST only', async () => {
    const id = '0190a000-0000-7000-8000-0000000000c1';
    const request = (method: string, path: string) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        body: '{}',
      });
    for (const action of ['approve', 'request-changes']) {
      const path = `catalog/admin/offers/${id}/${action}`;
      expect(
        (await relay(config, request('POST', path), path.split('/'), upstreamOk())).status,
      ).toBe(200);
    }
    const bulk = 'catalog/admin/review-queue/bulk-decide';
    expect((await relay(config, request('POST', bulk), bulk.split('/'), upstreamOk())).status).toBe(
      200,
    );
    const notBulk = upstreamOk();
    expect((await relay(config, request('PUT', bulk), bulk.split('/'), notBulk)).status).toBe(404);
    expect(notBulk).not.toHaveBeenCalled();
    for (const [method, path] of [
      ['PUT', `catalog/admin/offers/${id}/approve`],
      ['POST', 'catalog/admin/offers/nope/approve'],
      ['POST', `catalog/admin/offers/${id}/delete`],
      ['POST', 'catalog/admin/review-queue'],
    ] as const) {
      const fetchImpl = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), fetchImpl)).status).toBe(
        404,
      );
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the brands list', () => {
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/catalog/admin/brands${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['catalog', 'admin', 'brands'];

  it('forwards the search text in its shape and drops control characters and long text', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      get(
        '?status=draft&originCountry=NZ&q=Halal%20Co&sort=name&direction=asc&page=2&pageSize=50&paging=pages&x=1',
      ),
      path,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/brands?status=draft&originCountry=NZ&q=Halal+Co&page=2&pageSize=50&paging=pages&sort=name&direction=asc',
    );
    const byIds = upstreamOk();
    const ids = (count: number) =>
      Array.from({ length: count }, () => '0190a000-0000-7000-8000-000000000001').join(',');
    await relay(config, get(`?ids=${ids(100)}`), path, byIds);
    await relay(config, get(`?ids=${ids(101)}`), path, byIds);
    expect(byIds.mock.calls.map(([url]) => new URL(url as string).searchParams.get('ids'))).toEqual(
      [ids(100), null],
    );
    const refused = upstreamOk();
    await relay(config, get(`?q=a%0Ab&search=${'x'.repeat(101)}&status=active`), path, refused);
    expect(refused.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/brands?status=active');
  });

  it('forwards the switch filters and the products sort, and drops other values', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      get(
        '?onlyWithoutLogo=true&onlyWithoutProducts=false&onlyProposedBySellers=yes&sort=products',
      ),
      path,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/brands?onlyWithoutLogo=true&onlyWithoutProducts=false&sort=products',
    );
  });

  it('forwards the created range as instants, on the list and the export, and drops other text', async () => {
    const from = '2026-11-14T00:00:00+10:00';
    const to = '2026-11-21T00:00:00+10:00';
    const list = upstreamOk();
    await relay(
      config,
      get(
        `?status=active&createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}`,
      ),
      path,
      list,
    );
    expect(new URL(list.mock.calls[0]?.[0] as string).searchParams.get('createdFrom')).toBe(from);
    expect(new URL(list.mock.calls[0]?.[0] as string).searchParams.get('createdTo')).toBe(to);
    const file = upstreamOk();
    await relay(
      config,
      new Request(
        `http://admin.localhost:3002/api/catalog/admin/brands/export?format=csv&createdFrom=${encodeURIComponent(from)}`,
        { method: 'GET', headers: { host: 'admin.localhost:3002' } },
      ),
      [...path, 'export'],
      file,
    );
    expect(new URL(file.mock.calls[0]?.[0] as string).searchParams.get('createdFrom')).toBe(from);
    const refused = upstreamOk();
    await relay(
      config,
      get('?status=active&createdFrom=yesterday&createdTo=2026-11-21'),
      path,
      refused,
    );
    expect(refused.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/brands?status=active');
  });

  it('forwards the missing language of a brand text as a code, on the list and the export', async () => {
    const read = async (query: string, to: readonly string[] = path) => {
      const upstream = upstreamOk();
      const url = `http://admin.localhost:3002/api/${to.join('/')}?${query}`;
      const headers = { host: 'admin.localhost:3002' };
      await relay(config, new Request(url, { method: 'GET', headers }), [...to], upstream);
      return new URL(upstream.mock.calls[0]?.[0] as string).searchParams.get('missingLocale');
    };
    expect(await read('missingLocale=fa')).toBe('fa');
    expect(await read('missingLocale=zh-Hant')).toBe('zh-Hant');
    expect(await read('format=csv&missingLocale=fa', [...path, 'export'])).toBe('fa');
    for (const bad of ['FA', 'f', 'fa%0A', 'fa,ar', '%2E%2E']) {
      expect(await read(`missingLocale=${bad}`)).toBeNull();
    }
  });

  it('refuses an origin country that is not two capital letters, on the list and the export', async () => {
    for (const bad of ['nz', 'NZL', 'N', 'N%0A']) {
      const list = upstreamOk();
      await relay(config, get(`?originCountry=${bad}&status=active`), path, list);
      expect(list.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/brands?status=active');
      const file = upstreamOk();
      await relay(
        config,
        new Request(
          `http://admin.localhost:3002/api/catalog/admin/brands/export?originCountry=${bad}&format=csv`,
          { method: 'GET', headers: { host: 'admin.localhost:3002' } },
        ),
        [...path, 'export'],
        file,
      );
      expect(file.mock.calls[0]?.[0]).toBe(
        'http://api.test/catalog/admin/brands/export?format=csv',
      );
    }
    const ok = upstreamOk();
    await relay(
      config,
      new Request(
        'http://admin.localhost:3002/api/catalog/admin/brands/export?format=xlsx&status=draft&originCountry=NZ&q=Halal&columns=similar',
        { method: 'GET', headers: { host: 'admin.localhost:3002' } },
      ),
      [...path, 'export'],
      ok,
    );
    expect(ok.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/brands/export?format=xlsx&status=draft&originCountry=NZ&q=Halal&columns=similar',
    );
  });
});

describe('relay of the created range on the activities and tags lists', () => {
  const from = '2026-11-14T00:00:00+10:00';
  const to = '2026-11-21T00:00:00+10:00';
  const get = (target: string, query: string) =>
    new Request(`http://admin.localhost:3002/api/${target}?${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });

  it.each([
    'business-activities',
    'topics',
    'category-proposals',
    'variant-requests',
    'attribute-suggestions',
    'topic-suggestions',
  ])('forwards createdFrom and createdTo of %s as instants and drops other text', async (name) => {
    const target = `catalog/admin/${name}`;
    const list = upstreamOk();
    await relay(
      config,
      get(target, `createdFrom=${encodeURIComponent(from)}&createdTo=${encodeURIComponent(to)}`),
      target.split('/'),
      list,
    );
    const asked = new URL(list.mock.calls[0]?.[0] as string).searchParams;
    expect(asked.get('createdFrom')).toBe(from);
    expect(asked.get('createdTo')).toBe(to);
    const refused = upstreamOk();
    await relay(
      config,
      get(target, 'createdFrom=yesterday&createdTo=2026-11-21'),
      target.split('/'),
      refused,
    );
    expect(refused.mock.calls[0]?.[0]).toBe(`http://api.test/${target}`);
  });
});

describe('relay of the review queue submitted range', () => {
  const from = '2026-11-14T00:00:00+10:00';
  const to = '2026-11-21T00:00:00+10:00';
  const get = (target: string, query: string) =>
    new Request(`http://admin.localhost:3002/api/${target}?${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });

  it.each(['catalog/admin/review-queue', 'catalog/admin/review-queue/export'])(
    'forwards submittedFrom and submittedTo of %s as instants and drops other text',
    async (target) => {
      const list = upstreamOk();
      await relay(
        config,
        get(
          target,
          `kind=product-revision&submittedFrom=${encodeURIComponent(from)}&submittedTo=${encodeURIComponent(to)}&createdFrom=${encodeURIComponent(from)}`,
        ),
        target.split('/'),
        list,
      );
      const asked = new URL(list.mock.calls[0]?.[0] as string).searchParams;
      expect(asked.get('submittedFrom')).toBe(from);
      expect(asked.get('submittedTo')).toBe(to);
      // The queue's own range is the submitted one; the created pair is not a key of this list.
      expect(asked.has('createdFrom')).toBe(false);
      const refused = upstreamOk();
      await relay(
        config,
        get(target, 'kind=offer-first-publication&submittedFrom=yesterday&submittedTo=2026-11-21'),
        target.split('/'),
        refused,
      );
      expect(refused.mock.calls[0]?.[0]).toBe(
        `http://api.test/${target}?kind=offer-first-publication`,
      );
    },
  );
});

describe('relay of the connected accounts list', () => {
  const get = (query: string, suffix = '') =>
    new Request(
      `http://admin.localhost:3002/api/payments/admin/connected-accounts${suffix}${query}`,
      { method: 'GET', headers: { host: 'admin.localhost:3002' } },
    );
  const path = ['payments', 'admin', 'connected-accounts'];
  const ID = '01990000-0000-7000-8000-000000000051';

  it('forwards the list keys in their shapes, and drops the rest', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(
        `?status=pending&ready=no&requirements=past-due&waiting=paused&q=Halal%20Corner&from=2026-11-01T00:00:00Z&sort=last-read&direction=asc&page=2&pageSize=50&paging=pages&limit=500&x=1`,
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/payments/admin/connected-accounts?status=pending&ready=no&requirements=past-due&waiting=paused&q=Halal+Corner&from=2026-11-01T00%3A00%3A00Z&sort=last-read&direction=asc&page=2&pageSize=50&paging=pages',
    );
    const cursor = `1790000000000.${ID}`;
    const older = upstreamOk();
    await relay(config, get(`?status=enabled&cursor=${cursor}&sort=name`), path, older);
    expect(older.mock.calls[0]?.[0]).toBe(
      `http://api.test/payments/admin/connected-accounts?status=enabled&cursor=${encodeURIComponent(cursor)}`,
    );
  });

  it('forwards the export keys, and refuses an export value out of shape instead of widening the file', async () => {
    const exportPath = [...path, 'export'];
    const upstream = upstreamOk();
    await relay(
      config,
      get(`?format=xlsx&columns=paused,seller-id&ids=${ID}&status=enabled&page=2`, '/export'),
      exportPath,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/payments/admin/connected-accounts/export?format=xlsx&columns=${encodeURIComponent('paused,seller-id')}&ids=${ID}&status=enabled`,
    );
    const many = Array.from({ length: 201 }, () => ID).join(',');
    for (const query of ['?status=open', '?ids=x', `?ids=${many}`, '?columns=stripe']) {
      const refused = upstreamOk();
      const response = await relay(config, get(query, '/export'), exportPath, refused);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'validation.failed' });
      expect(refused).not.toHaveBeenCalled();
    }
  });

  it('forwards no query when none is given, and refuses other paths and methods', async () => {
    const upstream = upstreamOk();
    await relay(config, get(''), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/payments/admin/connected-accounts');
    const other = ['payments', 'admin', 'connected-accounts', 'x'];
    expect((await relay(config, get(''), other, upstream)).status).toBe(404);
    expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
  });
});

describe('relay of the customers list and customer page', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const get = (target: string) =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const pathOf = (target: string) => target.split('?')[0]!.split('/');

  it("forwards one customer's orders (accountId, a UUID only)", async () => {
    const upstream = upstreamOk();
    const target = `ordering/admin/orders?accountId=${ID}&page=1`;
    await relay(config, get(target), pathOf(target), upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/ordering/admin/orders?accountId=${ID}&page=1`,
    );
    // A malformed scope is refused, never dropped (that would list the whole Market's orders).
    const bad = 'ordering/admin/orders?accountId=someone&page=1';
    const refused = await relay(config, get(bad), pathOf(bad), upstream);
    expect(refused.status).toBe(400);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('forwards the stage chip and the part filters of the Orders list and its export', async () => {
    // The Orders chips (Courier problems, Pickup waiting...) ask the API with `stage`; a relay that
    // dropped it listed every order under a chip that said "(0)".
    const query =
      'stage=courier-problems&deliveryMethod=instant&attention=any&cancelKind=admin' +
      '&paidFrom=2026-12-01T00%3A00%3A00.000Z&paidTo=2026-12-02T00%3A00%3A00.000Z' +
      '&shippedFrom=2026-12-01T00%3A00%3A00.000Z&shippedTo=2026-12-02T00%3A00%3A00.000Z' +
      '&paymentState=captured&fulfilment=to-ship&page=1&pageSize=25&paging=pages';
    for (const route of ['ordering/admin/orders', 'ordering/admin/orders/export']) {
      const upstream = upstreamOk();
      const target = `${route}?${query}&mode=parts`;
      await relay(config, get(target), pathOf(target), upstream);
      const sent = new URL(upstream.mock.calls[0]?.[0] as string).searchParams;
      for (const key of [
        'stage',
        'deliveryMethod',
        'attention',
        'cancelKind',
        'paidFrom',
        'shippedTo',
      ]) {
        expect(sent.get(key), `${route} keeps ${key}`).toBe(new URLSearchParams(query).get(key));
      }
    }
  });

  it('keeps every key the Orders list builds (a new filter must be allowlisted here)', async () => {
    const built = ordersQueryString(
      {
        ...DEFAULT_QUERY,
        tab: 'courier-problems',
        q: 'Al Noor',
        sellerId: ID,
        filters: {
          paymentState: 'captured',
          fulfilment: 'to-ship',
          placed: 'today',
          deliveryMethod: 'instant',
          attention: 'no-carrier',
          cancelKind: 'admin',
          paid: 'today',
          shipped: 'today',
        },
      },
      { paging: 'pages', zone: 'Australia/Brisbane', now: new Date('2026-12-04T05:00:00Z') },
    );
    const upstream = upstreamOk();
    const target = `ordering/admin/orders?${built}`;
    await relay(config, get(target), pathOf(target), upstream);
    const sent = new URL(upstream.mock.calls[0]?.[0] as string).searchParams;
    for (const key of new URLSearchParams(built).keys()) {
      expect(sent.has(key), `the relay drops "${key}" of the Orders list`).toBe(true);
    }
  });

  it('relays the Money tab reads that the client builds from a variable path', async () => {
    for (const target of [
      `ordering/admin/customers/${ID}/refunds`,
      `promotions/admin/customers/${ID}/credits`,
      `wallet/admin/customers/${ID}/history`,
    ]) {
      const upstream = upstreamOk();
      const response = await relay(config, get(target), pathOf(target), upstream);
      expect(response.status).toBe(200);
    }
  });

  it('forwards the wallet journal and promotion credit paging, and nothing else', async () => {
    const upstream = upstreamOk();
    const wallet = `wallet/admin/customers/${ID}/history?limit=20&cursor=abc.1&x=1`;
    await relay(config, get(wallet), pathOf(wallet), upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/wallet/admin/customers/${ID}/history?cursor=abc.1&limit=20`,
    );
    const credits = `promotions/admin/customers/${ID}/credits?limit=100&cursor=a%20b`;
    await relay(config, get(credits), pathOf(credits), upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe(
      `http://api.test/promotions/admin/customers/${ID}/credits?limit=100`,
    );
  });

  it('takes an export naming 1000 ticked ids, and still caps a larger body', async () => {
    const upstream = upstreamOk();
    const ids = Array.from({ length: 1000 }, () => ID);
    const body = JSON.stringify({ format: 'csv', columns: ['name'], ids });
    expect(body.length).toBeGreaterThan(16 * 1024);
    const path = ['customers', 'admin', 'export'];
    const ok = await relay(config, post(path.join('/'), sameOrigin, body), path, upstream);
    expect(ok.status).toBe(200);
    const big = await relay(
      config,
      post(path.join('/'), sameOrigin, 'x'.repeat(48 * 1024 + 1)),
      path,
      upstream,
    );
    expect(big.status).toBe(413);
    // The larger cap is the export's only.
    const list = ['customers', 'admin', 'list'];
    const other = await relay(config, post(list.join('/'), sameOrigin, body), list, upstream);
    expect(other.status).toBe(413);
  });

  it('takes a certificate type with its guide and requirements, and only on the two saves', async () => {
    const body = JSON.stringify({ content: { guide: 'x'.repeat(40 * 1024) } });
    const types = 'certification/admin/types';
    for (const target of [types, `${types}/${ID}/revisions`]) {
      const upstream = upstreamOk();
      const ok = await relay(config, post(target, sameOrigin, body), pathOf(target), upstream);
      expect(ok.status, target).toBe(200);
      const big = 'x'.repeat(60 * 1024 + 1);
      const refused = await relay(config, post(target, sameOrigin, big), pathOf(target), upstream);
      expect(refused.status, target).toBe(413);
    }
    const other = `${types}/${ID}/deactivate`;
    const small = await relay(config, post(other, sameOrigin, body), pathOf(other), upstreamOk());
    expect(small.status).toBe(413);
  });

  describe('customers phase 2b, part A: payments, disputes, refunds and promotion usages', () => {
    const send = (method: string, target: string, body = '{}') =>
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: {
          ...sameOrigin,
          host: 'admin.localhost:3002',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body }),
      });

    it.each([
      ['POST', `payments/admin/customers/${ID}/payments`],
      ['POST', `payments/admin/customers/${ID}/payments/export`],
      ['POST', `payments/admin/customers/${ID}/disputes`],
      ['POST', `payments/admin/customers/${ID}/disputes/export`],
      ['POST', `ordering/admin/customers/${ID}/refunds`],
      ['POST', `ordering/admin/customers/${ID}/refunds/export`],
      ['GET', `promotions/admin/customers/${ID}/usages?limit=50&cursor=abc.1`],
    ])('relays %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(200);
    });

    it.each([
      ['GET', `payments/admin/customers/${ID}/payments`],
      ['GET', `payments/admin/customers/${ID}/disputes`],
      ['PUT', `payments/admin/customers/${ID}/payments`],
      ['POST', `payments/admin/customers/${ID}/payments/purge`],
      ['POST', `promotions/admin/customers/${ID}/usages`],
      ['DELETE', `ordering/admin/customers/${ID}/refunds`],
      ['POST', `payments/admin/customers/not-a-uuid/payments`],
    ])('refuses %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('forwards only the usages paging keys', async () => {
      const upstream = upstreamOk();
      const target = `promotions/admin/customers/${ID}/usages?limit=50&cursor=abc.1&status=x`;
      await relay(config, send('GET', target), pathOf(target), upstream);
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/promotions/admin/customers/${ID}/usages?limit=50&cursor=abc.1`,
      );
    });
  });

  describe('customers phase 2b part C: shopping and reviews', () => {
    const SECTIONS = [
      'saved-items',
      'cart-reminders',
      'cart-additions',
      'assistant-conversations',
      'reviews',
      'seller-ratings',
      'helpful-votes',
      'review-reports',
    ];
    const send = (method: string, target: string, body = '{}') =>
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: {
          ...sameOrigin,
          host: 'admin.localhost:3002',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body }),
      });

    it.each([
      ...SECTIONS.flatMap((name) => [
        ['POST', `customers/admin/customers/${ID}/${name}`],
        ['POST', `customers/admin/customers/${ID}/${name}/export`],
      ]),
      ['GET', `customers/admin/customers/${ID}/cart`],
      ['GET', `customers/admin/customers/${ID}/behaviour`],
    ])('relays %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(200);
    });

    it.each([
      ...SECTIONS.flatMap((name) => [
        ['GET', `customers/admin/customers/${ID}/${name}`],
        ['PUT', `customers/admin/customers/${ID}/${name}`],
        ['GET', `customers/admin/customers/${ID}/${name}/export`],
      ]),
      ['POST', `customers/admin/customers/${ID}/cart`],
      ['DELETE', `customers/admin/customers/${ID}/behaviour`],
      ['POST', `customers/admin/customers/${ID}/reviews/purge`],
    ])('refuses %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('takes a list body under the 16 KB cap and refuses a larger one', async () => {
      const upstream = upstreamOk();
      const target = `customers/admin/customers/${ID}/reviews`;
      const big = JSON.stringify({ filters: { status: ['x'.repeat(17 * 1024)] } });
      expect(
        (await relay(config, send('POST', target, big), pathOf(target), upstream)).status,
      ).toBe(413);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('forwards no query string of the cart read', async () => {
      const upstream = upstreamOk();
      const target = `customers/admin/customers/${ID}/cart?x=1`;
      await relay(config, send('GET', target), pathOf(target), upstream);
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/customers/admin/customers/${ID}/cart`,
      );
    });
  });

  describe('customers phases 3 and 4a: seller customers and attributions', () => {
    const send = (method: string, target: string, body = '{}') =>
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: {
          ...sameOrigin,
          host: 'admin.localhost:3002',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body }),
      });
    const A = 'customers/admin/seller-attributions';
    const S = `customers/admin/sellers/${ID}/customers`;

    it.each([
      ['GET', `${S}/summary`],
      ['POST', `${S}/list`],
      ['POST', `${A}/list`],
      ['POST', `${A}/list/ids`],
      ['POST', `${A}/decide`],
      ['POST', `${A}/export`],
    ])('relays %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(200);
    });

    it.each([
      ['POST', `${S}/summary`],
      ['GET', `${S}/list`],
      ['PUT', `${S}/list`],
      ['GET', `${A}/list`],
      ['GET', `${A}/export`],
      ['DELETE', `${A}/decide`],
      ['POST', `${A}/other`],
      ['POST', 'customers/admin/sellers/not-an-id/customers/list'],
    ])('refuses %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('forwards no query string of the summary read', async () => {
      const upstream = upstreamOk();
      const target = `${S}/summary?x=1`;
      await relay(config, send('GET', target), pathOf(target), upstream);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${S}/summary`);
    });

    it('takes a 1000-id export body and a list body under 16 KB, and refuses a larger list body', async () => {
      const upstream = upstreamOk();
      const ids = JSON.stringify({ ids: Array.from({ length: 1000 }, () => ID) });
      expect(
        (await relay(config, send('POST', `${A}/export`, ids), pathOf(`${A}/export`), upstream))
          .status,
      ).toBe(200);
      const big = JSON.stringify({ q: 'x'.repeat(17 * 1024) });
      expect(
        (await relay(config, send('POST', `${A}/list`, big), pathOf(`${A}/list`), upstream)).status,
      ).toBe(413);
    });
  });

  describe('customers phase 2b, part B: account and security', () => {
    const A = '0190a000-0000-7000-8000-0000000000c1';
    const send = (method: string, target: string, body = '{}') =>
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: {
          ...sameOrigin,
          host: 'admin.localhost:3002',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body }),
      });
    const base = `customers/admin/customers/${ID}`;

    it.each([
      ['GET', `${base}/sessions`],
      ['GET', `${base}/addresses`],
      ['GET', `${base}/consent`],
      ['GET', `${base}/behaviour`],
      ['POST', `${base}/sign-ins`],
      ['POST', `${base}/sign-ins/${A}/reveal`],
      ['POST', `${base}/sessions/end`],
      ['POST', `${base}/password-reset`],
      ['POST', `${base}/addresses/${A}/reveal`],
      ['POST', `${base}/consent-history`],
      ['POST', `${base}/consent-history/export`],
    ])('relays %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(200);
    });

    it.each([
      ['POST', `${base}/sign-ins/export`],
      ['GET', `${base}/sign-ins`],
      ['POST', `${base}/sign-ins/not-a-uuid/reveal`],
      ['GET', `${base}/sessions/end`],
      ['PUT', `${base}/addresses/${A}/reveal`],
      ['DELETE', `${base}/sessions`],
    ])('refuses %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('drops query keys on the reads', async () => {
      const upstream = upstreamOk();
      const target = `${base}/sessions?limit=5`;
      await relay(config, send('GET', target), pathOf(target), upstream);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${base}/sessions`);
    });
  });

  describe('customers phase 2a: groups, notes, activity and the name edit', () => {
    const G = '0190a000-0000-7000-8000-0000000000b1';
    const send = (method: string, target: string, body = '{}') =>
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: {
          ...sameOrigin,
          host: 'admin.localhost:3002',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body }),
      });

    it.each([
      ['GET', 'customers/admin/groups'],
      ['GET', 'customers/admin/groups?counts=live'],
      ['POST', 'customers/admin/groups'],
      ['POST', 'customers/admin/groups/preview'],
      ['GET', `customers/admin/groups/${G}`],
      ['PUT', `customers/admin/groups/${G}`],
      ['POST', `customers/admin/groups/${G}/members/add`],
      ['POST', `customers/admin/groups/${G}/members/remove`],
      ['GET', `customers/admin/customers/${ID}/notes`],
      ['POST', `customers/admin/customers/${ID}/notes`],
      ['POST', `customers/admin/customers/${ID}/activity`],
      ['POST', `customers/admin/customers/${ID}/activity/export`],
      ['PUT', `customers/admin/customers/${ID}/display-name`],
      ['PUT', `customers/admin/customers/${ID}/email`],
      ['DELETE', `customers/admin/customers/${ID}/email-change`],
    ])('relays %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(200);
    });

    it.each([
      ['DELETE', `customers/admin/groups/${G}`],
      ['GET', 'customers/admin/groups/preview'],
      ['PUT', `customers/admin/groups/not-a-uuid`],
      ['POST', `customers/admin/groups/${G}/members/purge`],
      ['GET', `customers/admin/customers/${ID}/activity`],
      ['DELETE', `customers/admin/customers/${ID}/notes`],
      ['POST', `customers/admin/customers/${ID}/email`],
      ['GET', `customers/admin/customers/${ID}/email`],
      ['PATCH', `customers/admin/customers/${ID}/email`],
      ['PUT', `customers/admin/customers/${ID}/email-change`],
      ['POST', `customers/admin/customers/${ID}/email-change`],
      ['DELETE', `customers/admin/customers/${ID}/email`],
      ['PUT', 'customers/admin/customers/not-a-uuid/email'],
    ])('refuses %s %s', async (method, target) => {
      const upstream = upstreamOk();
      const response = await relay(config, send(method, target), pathOf(target), upstream);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('caps the email change body at 1 KB, and only on that path', async () => {
      const upstream = upstreamOk();
      const email = `customers/admin/customers/${ID}/email`;
      const small = JSON.stringify({ email: 'new@example.com' });
      expect((await relay(config, send('PUT', email, small), pathOf(email), upstream)).status).toBe(
        200,
      );
      const big = JSON.stringify({ email: `${'a'.repeat(1100)}@example.com` });
      expect((await relay(config, send('PUT', email, big), pathOf(email), upstream)).status).toBe(
        413,
      );
      // Another PUT of the same customer keeps the usual 16 KB cap.
      const name = `customers/admin/customers/${ID}/display-name`;
      const longer = JSON.stringify({ displayName: 'a'.repeat(1100) });
      expect((await relay(config, send('PUT', name, longer), pathOf(name), upstream)).status).toBe(
        200,
      );
    });

    it('forwards only the notes paging keys', async () => {
      const upstream = upstreamOk();
      const target = `customers/admin/customers/${ID}/notes?limit=20&cursor=abc.1&author=x`;
      await relay(config, send('GET', target), pathOf(target), upstream);
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/customers/admin/customers/${ID}/notes?limit=20&cursor=abc.1`,
      );
    });

    it('takes 1000 ticked ids for a members change, and nowhere else on the group', async () => {
      const ids = Array.from({ length: 1000 }, () => ID);
      const body = JSON.stringify({ ids });
      expect(body.length).toBeGreaterThan(16 * 1024);
      const add = `customers/admin/groups/${G}/members/add`;
      const upstream = upstreamOk();
      expect((await relay(config, send('POST', add, body), pathOf(add), upstream)).status).toBe(
        200,
      );
      const rename = `customers/admin/groups/${G}`;
      expect(
        (await relay(config, send('PUT', rename, body), pathOf(rename), upstream)).status,
      ).toBe(413);
    });
  });
});

describe('relay of the orders list', () => {
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/orders${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['ordering', 'admin', 'orders'];

  it('forwards only the status and cursor keys of the query', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get('?status=confirmed&cursor=abc&limit=500&x=1'),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/ordering/admin/orders?status=confirmed&cursor=abc',
    );
  });

  it('forwards the page mode and the filters', async () => {
    const upstream = upstreamOk();
    const q =
      'page=2&pageSize=25&sort=total&direction=desc&paymentState=paid&from=2026-10-01T00%3A00%3A00.000Z';
    await relay(config, get(`?${q}&x=1`), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/ordering/admin/orders?${q}`);
  });

  it('forwards the search, the reference, the customer account and the paging mode', async () => {
    const upstream = upstreamOk();
    const q =
      'status=confirmed&q=0190a000-0000-7000-8000-000000000001&search=rice&accountId=0190a000-0000-7000-8000-000000000002&page=1&paging=prev-next';
    await relay(config, get(`?${q}&x=1`), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/ordering/admin/orders?${q}`);
  });

  it('refuses other paths and methods', async () => {
    const upstream = upstreamOk();
    const other = ['ordering', 'admin', 'orders', '0190a000-0000-7000-8000-000000000001'];
    expect((await relay(config, get(''), other, upstream)).status).toBe(404);
    expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the shipments list', () => {
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/shipments${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['ordering', 'admin', 'shipments'];
  const SELLER = '0190a000-0000-7000-8000-0000000000b1';
  const CURSOR = '1763300000000.0190a000-0000-7000-8000-0000000000aa';
  const urlOf = (upstream: ReturnType<typeof upstreamOk>) => {
    const target = upstream.mock.calls[0]?.[0];
    return typeof target === 'string' ? target : '';
  };
  const sent = async (query: string) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(200);
    return new URL(urlOf(upstream)).searchParams;
  };

  it('forwards the page mode, the tab, the filters and the dates', async () => {
    const upstream = upstreamOk();
    const q =
      'page=2&pageSize=25&sort=paid&direction=desc&stage=shipped&deliveryMethod=same_day' +
      '&attention=no-carrier&search=Cedar+Lane&paidFrom=2026-11-16T14%3A00%3A00.000Z' +
      '&paidTo=2026-11-17T14%3A00%3A00.000Z&shippedFrom=2026-11-16T14%3A00%3A00%2B10%3A00' +
      `&shippedTo=2026-11-17T14%3A00%3A00.000Z&sellerId=${SELLER}`;
    await relay(config, get(`?${q}&x=1&fleet=swift`), path, upstream);
    const url = new URL(urlOf(upstream));
    expect(url.origin + url.pathname).toBe('http://api.test/ordering/admin/shipments');
    // The relay writes the keys in its own order; the values are what the panel asked for.
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(new URLSearchParams(q)),
    );
  });

  it('forwards the Previous and next mode: limit, cursor, and an exact q', async () => {
    const params = await sent(`?limit=25&cursor=${CURSOR}&q=SC+4471+99`);
    expect(Object.fromEntries(params)).toEqual({ limit: '25', cursor: CURSOR, q: 'SC 4471 99' });
  });

  it('drops a key the panel does not use, such as fleet, and every unknown key', async () => {
    const params = await sent('?stage=ready&fleet=swift&minAmount=1&x=1');
    expect(Object.fromEntries(params)).toEqual({ stage: 'ready' });
  });

  it('drops a value of the wrong shape and keeps the rest', async () => {
    const params = await sent(
      '?stage=lost&sort=name&direction=up&deliveryMethod=drone&attention=all' +
        '&sellerId=nope&page=0x&pageSize=1000&limit=-1&cursor=abc&paidFrom=yesterday' +
        '&shippedTo=2026-11-16&q=ok',
    );
    expect(Object.fromEntries(params)).toEqual({ q: 'ok' });
  });

  it('accepts each stage, sort, method and problem the API names', async () => {
    for (const stage of ['to-prepare', 'ready', 'shipped', 'delivered', 'refunded']) {
      expect((await sent(`?stage=${stage}`)).get('stage')).toBe(stage);
    }
    for (const sort of ['paid', 'shipped', 'delivered', 'total']) {
      expect((await sent(`?sort=${sort}`)).get('sort')).toBe(sort);
    }
    for (const method of ['pickup', 'instant', 'same_day', 'scheduled']) {
      expect((await sent(`?deliveryMethod=${method}`)).get('deliveryMethod')).toBe(method);
    }
    for (const attention of ['any', 'no-carrier', 'carrier-unknown', 'cancel-unknown']) {
      expect((await sent(`?attention=${attention}`)).get('attention')).toBe(attention);
    }
  });

  it('keeps free text up to 80 characters for q and search, and drops more', async () => {
    const eighty = 'x'.repeat(80);
    expect((await sent(`?q=${eighty}`)).get('q')).toBe(eighty);
    expect((await sent(`?search=${eighty}`)).get('search')).toBe(eighty);
    expect((await sent(`?q=${eighty}y`)).has('q')).toBe(false);
    expect((await sent(`?search=${eighty}y`)).has('search')).toBe(false);
    expect((await sent('?q=')).has('q')).toBe(false);
  });

  it('refuses other paths and methods', async () => {
    const upstream = upstreamOk();
    const other = ['ordering', 'admin', 'shipments', '0190a000-0000-7000-8000-000000000001'];
    expect((await relay(config, get(''), other, upstream)).status).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const request = new Request('http://admin.localhost:3002/api/ordering/admin/shipments', {
        method,
        headers: sameOrigin,
        body: '{}',
      });
      expect((await relay(config, request, path, upstream)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the refunds list', () => {
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/refunds${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['ordering', 'admin', 'refunds'];
  const SELLER = '0190a000-0000-7000-8000-0000000000b1';
  const CURSOR = '1763300000000.0190a000-0000-7000-8000-0000000000aa';
  const urlOf = (upstream: ReturnType<typeof upstreamOk>) => {
    const target = upstream.mock.calls[0]?.[0];
    return typeof target === 'string' ? target : '';
  };
  const sent = async (query: string) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(200);
    return new URL(urlOf(upstream)).searchParams;
  };

  it('forwards the page mode, the tab, the filters and the dates', async () => {
    const upstream = upstreamOk();
    const q =
      'page=2&pageSize=25&sort=amount&direction=desc&state=succeeded&reason=damaged' +
      '&actor=seller&lossBearer=platform&ledger=waiting&search=Cedar+Lane' +
      '&from=2026-11-16T14%3A00%3A00.000Z&to=2026-11-17T14%3A00%3A00%2B10%3A00' +
      `&sellerId=${SELLER}`;
    await relay(config, get(`?${q}&x=1&minAmount=1&maxAmount=9`), path, upstream);
    const url = new URL(urlOf(upstream));
    expect(url.origin + url.pathname).toBe('http://api.test/ordering/admin/refunds');
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(new URLSearchParams(q)),
    );
  });

  it('forwards the Previous and next mode: limit, cursor, and an exact Stripe id as q', async () => {
    const params = await sent(`?limit=25&cursor=${CURSOR}&q=re_3Pabc123`);
    expect(Object.fromEntries(params)).toEqual({ limit: '25', cursor: CURSOR, q: 're_3Pabc123' });
  });

  it('drops the amount filters the panel has no input for, and every unknown key', async () => {
    const params = await sent('?state=pending&minAmount=100&maxAmount=900&stage=ready&x=1');
    expect(Object.fromEntries(params)).toEqual({ state: 'pending' });
  });

  it('drops a value of the wrong shape and keeps the rest', async () => {
    const params = await sent(
      '?state=done&sort=name&direction=up&reason=broken&actor=buyer&lossBearer=carrier' +
        '&ledger=late&sellerId=nope&page=0x&pageSize=1000&limit=-1&cursor=abc&from=yesterday' +
        '&to=2026-11-16&q=ok',
    );
    expect(Object.fromEntries(params)).toEqual({ q: 'ok' });
  });

  it('accepts each state, sort, reason, actor, loss bearer and ledger the API names', async () => {
    for (const state of ['pending', 'succeeded', 'failed']) {
      expect((await sent(`?state=${state}`)).get('state')).toBe(state);
    }
    for (const sort of ['requested', 'settled', 'amount']) {
      expect((await sent(`?sort=${sort}`)).get('sort')).toBe(sort);
    }
    for (const reason of [
      'not-received',
      'damaged',
      'wrong-item',
      'not-as-described',
      'seller-cancelled',
      'item-unavailable',
      'other',
    ]) {
      expect((await sent(`?reason=${reason}`)).get('reason')).toBe(reason);
    }
    for (const actor of ['admin', 'seller']) {
      expect((await sent(`?actor=${actor}`)).get('actor')).toBe(actor);
    }
    for (const bearer of ['seller', 'platform']) {
      expect((await sent(`?lossBearer=${bearer}`)).get('lossBearer')).toBe(bearer);
    }
    for (const ledger of ['waiting', 'recorded']) {
      expect((await sent(`?ledger=${ledger}`)).get('ledger')).toBe(ledger);
    }
  });

  it('keeps free text up to 80 characters for q and search, and drops more', async () => {
    const eighty = 'x'.repeat(80);
    expect((await sent(`?q=${eighty}`)).get('q')).toBe(eighty);
    expect((await sent(`?search=${eighty}`)).get('search')).toBe(eighty);
    expect((await sent(`?q=${eighty}y`)).has('q')).toBe(false);
    expect((await sent(`?search=${eighty}y`)).has('search')).toBe(false);
    expect((await sent('?q=')).has('q')).toBe(false);
  });

  it('refuses other paths and methods', async () => {
    const upstream = upstreamOk();
    const other = ['ordering', 'admin', 'refunds', '0190a000-0000-7000-8000-000000000001'];
    expect((await relay(config, get(''), other, upstream)).status).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const request = new Request('http://admin.localhost:3002/api/ordering/admin/refunds', {
        method,
        headers: sameOrigin,
        body: '{}',
      });
      expect((await relay(config, request, path, upstream)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the invoices list (documents)', () => {
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/documents${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['ordering', 'admin', 'documents'];
  const SELLER = '0190a000-0000-7000-8000-0000000000b1';
  const CURSOR = '1763300000000.0190a000-0000-7000-8000-0000000000aa';
  const urlOf = (upstream: ReturnType<typeof upstreamOk>) => {
    const target = upstream.mock.calls[0]?.[0];
    return typeof target === 'string' ? target : '';
  };
  const sent = async (query: string) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(200);
    return new URL(urlOf(upstream)).searchParams;
  };

  it('forwards the page mode, the kind, the search, the seller and the dates', async () => {
    const upstream = upstreamOk();
    const q =
      'kind=credit-note&page=2&pageSize=25&sort=amount&direction=asc&search=Cedar+Lane' +
      '&from=2026-11-16T14%3A00%3A00.000Z&to=2026-11-17T14%3A00%3A00%2B10%3A00' +
      `&sellerId=${SELLER}`;
    await relay(config, get(`?${q}&x=1`), path, upstream);
    const url = new URL(urlOf(upstream));
    expect(url.origin + url.pathname).toBe('http://api.test/ordering/admin/documents');
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(new URLSearchParams(q)),
    );
  });

  it('forwards the Previous and next mode: limit, cursor, and an exact q', async () => {
    const params = await sent(`?kind=order-confirmation&limit=25&cursor=${CURSOR}&q=${SELLER}`);
    expect(Object.fromEntries(params)).toEqual({
      kind: 'order-confirmation',
      limit: '25',
      cursor: CURSOR,
      q: SELLER,
    });
  });

  it('drops the amount filters and every unknown key', async () => {
    const params = await sent('?kind=credit-note&minAmount=1&maxAmount=9&fleet=x&x=1');
    expect(Object.fromEntries(params)).toEqual({ kind: 'credit-note' });
  });

  it('drops a value of the wrong shape and keeps the rest', async () => {
    const params = await sent(
      '?kind=tax-invoice&sort=name&direction=up&sellerId=nope&page=0x&pageSize=1000' +
        '&limit=-1&cursor=abc&from=yesterday&to=2026-11-16&q=ok',
    );
    expect(Object.fromEntries(params)).toEqual({ q: 'ok' });
  });

  it('accepts each kind and sort the API names', async () => {
    for (const kind of ['order-confirmation', 'credit-note']) {
      expect((await sent(`?kind=${kind}`)).get('kind')).toBe(kind);
    }
    for (const sort of ['issued', 'amount']) {
      expect((await sent(`?sort=${sort}`)).get('sort')).toBe(sort);
    }
  });

  it('keeps free text up to 80 characters for q and search, and drops more', async () => {
    const eighty = 'x'.repeat(80);
    expect((await sent(`?q=${eighty}`)).get('q')).toBe(eighty);
    expect((await sent(`?search=${eighty}`)).get('search')).toBe(eighty);
    expect((await sent(`?q=${eighty}y`)).has('q')).toBe(false);
    expect((await sent(`?search=${eighty}y`)).has('search')).toBe(false);
  });

  it('refuses other paths and methods', async () => {
    const upstream = upstreamOk();
    const other = ['ordering', 'admin', 'documents', '0190a000-0000-7000-8000-000000000001'];
    expect((await relay(config, get(''), other, upstream)).status).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const request = new Request('http://admin.localhost:3002/api/ordering/admin/documents', {
        method,
        headers: sameOrigin,
        body: '{}',
      });
      expect((await relay(config, request, path, upstream)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the sellers without an owner', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/identity/admin/sellers${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['identity', 'admin', 'sellers'];

  it('forwards only the state, limit and after keys of the list query', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(`?state=orphaned&limit=25&after=${id}&email=a%40b.example`),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/identity/admin/sellers?state=orphaned&limit=25&after=${id}`,
    );
  });

  it('relays the owner invitation of one seller, only with a UUID id', async () => {
    const upstream = upstreamOk();
    const ok = await relay(
      config,
      post(`identity/admin/sellers/${id}/invitations`),
      ['identity', 'admin', 'sellers', id, 'invitations'],
      upstream,
    );
    expect(ok.status).toBe(200);
    for (const other of [
      ['identity', 'admin', 'sellers', 'not-a-uuid', 'invitations'],
      ['identity', 'admin', 'sellers', id, 'invitations', 'extra'],
      ['identity', 'admin', 'sellers', id, 'approve'],
    ]) {
      expect((await relay(config, post(other.join('/')), other, upstream)).status).toBe(404);
    }
    expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(404);
  });
});

describe('relay of the admin notice routes', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const notices = ['notifications', 'admin', 'notices'];
  const get = (path: readonly string[], query = '') =>
    new Request(`http://admin.localhost:3002/api/${path.join('/')}${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });

  it('lists notices forwarding only a valid `show` and `before`, and reads the count', async () => {
    const upstream = upstreamOk();
    const query = `?show=read&before=${ID}&x=1`;
    expect((await relay(config, get(notices, query), notices, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/notifications/admin/notices?show=read&before=${ID}`,
    );
    await relay(config, get(notices, '?show=everything&before=x'), notices, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/notifications/admin/notices');
    const count = [...notices, 'unread-count'];
    expect((await relay(config, get(count, '?show=all'), count, upstream)).status).toBe(200);
    expect(upstream.mock.calls[2]?.[0]).toBe(
      'http://api.test/notifications/admin/notices/unread-count',
    );
  });

  it("passes on that a read is a hidden tab's poll for the two notice reads, and nowhere else", async () => {
    const upstream = upstreamOk();
    const sent = async (path: readonly string[], method = 'GET', value = '1') => {
      upstream.mockClear();
      const request = method === 'GET' ? get(path) : post(path.join('/'));
      request.headers.set('x-background-poll', value);
      expect((await relay(config, request, path, upstream)).status).toBe(200);
      return new Headers(upstream.mock.calls[0]?.[1]?.headers).get('x-background-poll');
    };
    expect(await sent(notices)).toBe('1');
    expect(await sent([...notices, 'unread-count'])).toBe('1');
    expect(await sent([...notices, 'unread-count'], 'GET', 'yes')).toBeNull();
    expect(await sent([...notices, 'read-all'], 'POST')).toBeNull();
    expect(await sent(['identity', 'admin', 'session'])).toBeNull();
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
    const read = [...notices, ID, 'read'];
    expect((await relay(config, get(read), read, upstream)).status).toBe(404);
  });
});

describe('relay of the blog editor', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const put = (path: string, body: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method: 'PUT',
      headers: { ...sameOrigin, 'content-type': 'application/json' },
      body,
    });

  it('takes a draft of up to 60 KB, more than the usual 16 KB, and refuses more', async () => {
    const path = `blog/admin/posts/${id}/draft`;
    const upstream = upstreamOk();
    const ok = JSON.stringify({ content: { pad: 'x'.repeat(40 * 1024) } });
    expect((await relay(config, put(path, ok), path.split('/'), upstream)).status).toBe(200);
    const big = JSON.stringify({ content: { pad: 'x'.repeat(61 * 1024) } });
    expect((await relay(config, put(path, big), path.split('/'), upstream)).status).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('keeps the usual 16 KB cap on the submit and create routes', async () => {
    const upstream = upstreamOk();
    const big = JSON.stringify({ pad: 'x'.repeat(17 * 1024) });
    for (const path of ['blog/admin/posts', `blog/admin/posts/${id}/submit`]) {
      const request = new Request(`http://admin.localhost:3002/api/${path}`, {
        method: 'POST',
        headers: { ...sameOrigin, 'content-type': 'application/json' },
        body: big,
      });
      expect((await relay(config, request, path.split('/'), upstream)).status).toBe(413);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of Check a photo (photo studio 3g)', () => {
  const path = 'catalog/admin/photo-studio/check-photo';
  const send = (method: string, body?: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: { ...sameOrigin, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body }),
    });

  it('takes a 4 MiB picture as base64 (about 5.6 MB) by POST and refuses a larger body', async () => {
    const upstream = upstreamOk();
    const ok = JSON.stringify({ data: 'A'.repeat(5_600 * 1024) });
    expect((await relay(config, send('POST', ok), path.split('/'), upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    const big = JSON.stringify({ data: 'A'.repeat(5_900 * 1024) });
    expect((await relay(config, send('POST', big), path.split('/'), upstream)).status).toBe(413);
    expect((await relay(config, send('GET'), path.split('/'), upstream)).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe('relay of the import photo step (photo studio 3h)', () => {
  const path = 'catalog/admin/platform-imports/0190a000-0000-7000-8000-000000000001/photos';
  const send = (method: string, body?: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: { ...sameOrigin, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body }),
    });

  it('takes a 4 MiB picture as base64 by POST, refuses a larger body and lets GET through', async () => {
    const upstream = upstreamOk();
    const ok = JSON.stringify({ name: 'a.jpg', data: 'A'.repeat(5_600 * 1024) });
    expect((await relay(config, send('POST', ok), path.split('/'), upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    const big = JSON.stringify({ name: 'a.jpg', data: 'A'.repeat(5_900 * 1024) });
    expect((await relay(config, send('POST', big), path.split('/'), upstream)).status).toBe(413);
    expect((await relay(config, send('GET'), path.split('/'), upstream)).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});

describe('relay of the blog media library', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const send = (method: string, path: string, body?: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: { ...sameOrigin, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body }),
    });

  it('takes an upload of a 4 MiB picture as base64 (about 5.6 MB) and refuses a larger body', async () => {
    const path = 'blog/admin/media';
    const upstream = upstreamOk();
    const ok = JSON.stringify({ data: 'A'.repeat(5_600 * 1024) });
    expect((await relay(config, send('POST', path, ok), path.split('/'), upstream)).status).toBe(
      200,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/blog/admin/media');
    const big = JSON.stringify({ data: 'A'.repeat(5_900 * 1024) });
    expect((await relay(config, send('POST', path, big), path.split('/'), upstream)).status).toBe(
      413,
    );
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('keeps the usual 16 KB cap on the other blog POST routes', async () => {
    const upstream = upstreamOk();
    const path = 'blog/admin/posts';
    const big = JSON.stringify({ pad: 'x'.repeat(17 * 1024) });
    expect((await relay(config, send('POST', path, big), path.split('/'), upstream)).status).toBe(
      413,
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes only a numeric page of the list and drops the rest', async () => {
    const upstream = upstreamOk();
    const list = ['blog', 'admin', 'media'];
    await relay(config, send('GET', 'blog/admin/media?page=3&x=1'), list, upstream);
    await relay(config, send('GET', 'blog/admin/media?page=0x1'), list, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/blog/admin/media?page=3');
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/blog/admin/media');
  });

  it("passes the tag picker's text and picked ids, and drops a malformed or stray key", async () => {
    const upstream = upstreamOk();
    const pick = ['blog', 'admin', 'taxonomy', 'tags', 'pick'];
    const a = '0a0b0c0d-0000-4000-8000-000000000001';
    const b = '0a0b0c0d-0000-4000-8000-000000000002';
    await relay(
      config,
      send('GET', `blog/admin/taxonomy/tags/pick?q=lamb&ids=${a},${b}&x=1`),
      pick,
      upstream,
    );
    await relay(
      config,
      send('GET', 'blog/admin/taxonomy/tags/pick?q=la%07&ids=nope'),
      pick,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/blog/admin/taxonomy/tags/pick?q=lamb&ids=${a}%2C${b}`,
    );
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/blog/admin/taxonomy/tags/pick');
  });

  it('relays the thumb and the large rendition, GET only, no other size', async () => {
    const upstream = upstreamOk();
    for (const size of ['thumb', 'large']) {
      const path = ['blog', 'admin', 'media', id, size];
      expect((await relay(config, send('GET', path.join('/')), path, upstream)).status).toBe(200);
    }
    for (const size of ['raw', 'medium']) {
      const path = ['blog', 'admin', 'media', id, size];
      expect((await relay(config, send('GET', path.join('/')), path, upstream)).status).toBe(404);
    }
    const post = ['blog', 'admin', 'media', id, 'thumb'];
    expect((await relay(config, send('POST', post.join('/'), '{}'), post, upstream)).status).toBe(
      404,
    );
    const bad = ['blog', 'admin', 'media', 'nope', 'thumb'];
    expect((await relay(config, send('GET', bad.join('/')), bad, upstream)).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});

describe('relay of the blog posts list', () => {
  const request = (path: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const list = ['blog', 'admin', 'posts'];

  it('passes the status, kind, owner and page of the query and nothing else', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('blog/admin/posts?status=in_review&kind=event&owner=seller&page=2&sellerId=x&x=1'),
      list,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/blog/admin/posts?status=in_review&kind=event&owner=seller&page=2',
    );
  });

  it('drops a value of another shape', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('blog/admin/posts?status=live%27--&kind=../x&owner=all&page=0x1'),
      list,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/blog/admin/posts');
  });

  it('passes the Blog posts super list query and its export only in the shapes the API takes', async () => {
    const seller = '0190a000-0000-7000-8000-0000000000aa';
    const upstream = upstreamOk();
    await relay(
      config,
      request(
        `blog/admin/posts?view=published&owner=seller&sellerId=${seller}&featured=true&q=eid%20sweets&from=2026-11-01T00:00:00Z&sort=published&direction=asc&page=2&pageSize=50&body=x`,
      ),
      list,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/blog/admin/posts?view=published&owner=seller&sellerId=${seller}&featured=true&q=eid+sweets&from=2026-11-01T00%3A00%3A00Z&sort=published&direction=asc&page=2&pageSize=50`,
    );
    const dropped = upstreamOk();
    await relay(
      config,
      request(
        `blog/admin/posts?view=live&featured=yes&q=${'a'.repeat(101)}&sort=title&pageSize=500&cursor=nope`,
      ),
      list,
      dropped,
    );
    expect(dropped.mock.calls[0]?.[0]).toBe('http://api.test/blog/admin/posts');
    // A ZWNJ (a format character, common in Persian) is forwarded; a control character is not.
    const zwnj = upstreamOk();
    await relay(
      config,
      request(`blog/admin/posts?q=${encodeURIComponent('می\u200Cخواهم')}`),
      list,
      zwnj,
    );
    expect(zwnj.mock.calls[0]?.[0]).toBe(
      `http://api.test/blog/admin/posts?q=${encodeURIComponent('می\u200Cخواهم')}`,
    );
    const control = upstreamOk();
    await relay(config, request('blog/admin/posts?q=eid%07'), list, control);
    expect(control.mock.calls[0]?.[0]).toBe('http://api.test/blog/admin/posts');
    const zwnjExport = upstreamOk();
    await relay(
      config,
      request(`blog/admin/posts/export?format=csv&q=${encodeURIComponent('می\u200Cخواهم')}`),
      [...list, 'export'],
      zwnjExport,
    );
    expect(zwnjExport.mock.calls[0]?.[0]).toBe(
      `http://api.test/blog/admin/posts/export?format=csv&q=${encodeURIComponent('می\u200Cخواهم')}`,
    );
    // The export is strict: a control character in the search refuses it (400), so the file is
    // never wider than the list that was asked for.
    const controlExport = upstreamOk();
    const refused = await relay(
      config,
      request('blog/admin/posts/export?format=csv&q=eid%07'),
      [...list, 'export'],
      controlExport,
    );
    // The export is strict: a malformed search refuses the file instead of widening it.
    expect(refused.status).toBe(400);
    expect(controlExport).not.toHaveBeenCalled();
    const file = upstreamOk();
    await relay(
      config,
      request(
        `blog/admin/posts/export?format=xlsx&columns=slug,published&ids=${seller}&view=all&page=2`,
      ),
      [...list, 'export'],
      file,
    );
    expect(file.mock.calls[0]?.[0]).toBe(
      `http://api.test/blog/admin/posts/export?format=xlsx&columns=slug%2Cpublished&ids=${seller}&view=all`,
    );
  });
});

describe('relay of the blog posts export (strict)', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const get = async (path: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method: 'GET',
        headers: { host: 'admin.localhost:3002' },
      }),
      path.split('?')[0]!.split('/'),
      upstream,
    );
    return { response, upstream };
  };

  it('refuses a malformed key with no upstream call, instead of widening the file', async () => {
    for (const query of [
      'view=live',
      'kind=podcast',
      'owner=all',
      'featured=yes',
      `q=${'a'.repeat(101)}`,
      'from=2026-11-01',
      'sort=title',
      'direction=up',
      'format=pdf',
      'columns=body',
      'ids=nope',
    ]) {
      const { response, upstream } = await get(`blog/admin/posts/export?${query}`);
      expect(response.status, query).toBe(400);
      expect(upstream, query).not.toHaveBeenCalled();
    }
  });

  it('relays 200 ids whole and refuses 201', async () => {
    const two = Array.from({ length: 200 }, () => ID).join(',');
    const ok = await get(`blog/admin/posts/export?ids=${two}`);
    expect(ok.response.status).toBe(200);
    expect(ok.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/blog/admin/posts/export?ids=${two.replaceAll(',', '%2C')}`,
    );
    const many = await get(`blog/admin/posts/export?ids=${two},${ID}`);
    expect(many.response.status).toBe(400);
    expect(many.upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the storefront pages super list', () => {
  const request = (path: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method: 'GET',
      headers: { ...sameOrigin, host: 'admin.localhost:3002' },
    });

  it('reads the list, the counts and the export with only their query keys', async () => {
    for (const [path, keep] of [
      ['storefront/admin/pages/list', 'view=draft&q=eid&template=info-page&draft=yes&page=2'],
      ['storefront/admin/pages/counts', 'q=eid&kind=dynamic&updatedFrom=2026-12-01T00%3A00%3A00Z'],
      ['storefront/admin/pages/export', 'format=xlsx&ids=home%2Chelp&view=all'],
    ] as const) {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        request(`${path}?${keep}&x=1`),
        path.split('/'),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    }
  });
});

describe('relay of the storefront popups', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const request = (method: string, path: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: { ...sameOrigin, host: 'admin.localhost:3002' },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it('reads the list, the counts and the export with only their query keys', async () => {
    for (const [path, keep] of [
      ['storefront/admin/popups', 'view=live&q=sale'],
      ['storefront/admin/popups/counts', 'q=sale&kind=modal'],
      ['storefront/admin/popups/export', 'format=csv&view=live'],
      ['storefront/admin/popups/offers', 'q=eid&offer=first-order'],
      ['storefront/admin/slide-images', 'before=0190a000-0000-7000-8000-0000000000a1&shape=popup'],
      [
        'storefront/admin/popups/calendar',
        'from=2026-12-19T14%3A00%3A00.000Z&to=2027-01-02T14%3A00%3A00.000Z',
      ],
    ] as const) {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        request('GET', `${path}?${keep}&x=1`),
        path.split('/'),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    }
  });

  it('refuses a calendar span that is not two instants', async () => {
    const path = 'storefront/admin/popups/calendar';
    const upstream = upstreamOk();
    const query = 'from=today&to=2027-01-02T14%3A00%3A00.000Z';
    const response = await relay(
      config,
      request('GET', `${path}?${query}`),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('creates, changes and moves a popup through its approval side', async () => {
    const base = `storefront/admin/popups/${id}`;
    for (const [method, path] of [
      ['POST', 'storefront/admin/popups'],
      ['POST', 'storefront/admin/popups/preview'],
      ['GET', 'storefront/admin/popup-settings'],
      ['PUT', 'storefront/admin/popup-settings'],
      ['POST', 'storefront/admin/popup-settings/turn-on'],
      ['POST', 'storefront/admin/popup-settings/turn-off'],
      ['GET', base],
      ['GET', `${base}/overlaps`],
      ['PUT', base],
      ['POST', `${base}/submit`],
      ['POST', `${base}/approve`],
      ['POST', `${base}/pause`],
      ['POST', `${base}/resume`],
      ['POST', `${base}/duplicate`],
      ['POST', `${base}/restore`],
      ['POST', `${base}/archive`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
    }
  });

  it('refuses a popup id that is not a UUID and an unknown action', async () => {
    for (const [method, path] of [
      ['PUT', 'storefront/admin/popups/not-an-id'],
      ['GET', 'storefront/admin/popups/not-an-id'],
      ['GET', 'storefront/admin/popups/preview'],
      ['GET', 'storefront/admin/popups/not-an-id/overlaps'],
      ['POST', `storefront/admin/popups/${id}/overlaps`],
      ['POST', 'storefront/admin/popup-settings'],
      ['GET', 'storefront/admin/popup-settings/turn-off'],
      ['POST', `storefront/admin/popups/${id}/delete`],
    ] as const) {
      const ok = upstreamOk();
      const response = await relay(config, request(method, path), path.split('/'), ok);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(ok).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the storefront mega menus', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const base = 'storefront/admin/mega-menus';
  const settings = 'storefront/admin/mega-menu-settings';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: { ...sameOrigin, host: 'admin.localhost:3002' },
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      target.split('?')[0]!.split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', base],
    ['POST', base],
    ['PUT', `${base}/${id}/draft`],
    ['PUT', `${base}/${id}/name`],
    ['POST', `${base}/${id}/publish`],
    ['POST', `${base}/${id}/restore`],
    ['POST', `${base}/${id}/archive`],
    ['GET', settings],
    ['PUT', settings],
    ['GET', `${settings}/pages?menuId=none`],
    ['GET', `${settings}/pages?menuId=${id}`],
    ['PUT', `${settings}/pages`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    ['DELETE', `${base}/${id}`],
    ['POST', `${base}/main/publish`],
    ['POST', `${base}/${id}/unpublish`],
    ['POST', settings],
    ['DELETE', `${settings}/pages`],
    ['GET', `${settings}/${id}`],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });

  it('reads the pages a link may go to by text or by ref, and refuses a malformed ref', async () => {
    const pages = 'storefront/admin/link-pages';
    const query = async (params: Record<string, string>) => {
      const { status, address } = await send('GET', `${pages}?${new URLSearchParams(params)}`);
      const sent = address === undefined ? null : new URL(address as string).searchParams;
      return { status, sent: sent === null ? null : Object.fromEntries(sent) };
    };
    expect(await query({ q: 'offers', pageSize: '20', x: '1' })).toEqual({
      status: 200,
      sent: { q: 'offers', pageSize: '20' },
    });
    const ids = Array.from(
      { length: 100 },
      (_, n) => `landing-page:0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    ).join(',');
    expect(await query({ ids })).toEqual({ status: 200, sent: { ids } });
    expect((await query({ ids: 'site-page:offers,info-page:help' })).status).toBe(200);
    for (const bad of ['offers', 'product:1', 'site-page:Offers', 'site-page:a,,']) {
      expect(await query({ ids: bad })).toEqual({ status: 400, sent: null });
    }
    expect((await query({ use: 'shown-on', q: 'cart' })).sent).toEqual({
      use: 'shown-on',
      q: 'cart',
    });
    expect((await query({ use: 'all' })).status).toBe(400);
  });

  it('reads the menu of up to 100 pages, and refuses a malformed target or menu', async () => {
    const read = (params: Record<string, string>) =>
      send('GET', `${settings}/pages?${new URLSearchParams(params)}`);
    const targets = [
      'group:all-products,site-page:home,info-page:help',
      Array.from({ length: 100 }, () => `landing-page:${id}`).join(','),
    ];
    for (const value of targets) {
      const { status, address } = await read({ targets: value });
      expect(status).toBe(200);
      expect(new URL(address as string).searchParams.get('targets')).toBe(value);
    }
    for (const bad of ['home', 'product:1', `category:${id},`, `category:${id} `]) {
      expect(await read({ targets: bad })).toEqual({ status: 400, address: undefined });
    }
    expect((await read({ menuId: 'main' })).status).toBe(400);
  });

  it('shows a library picture of this Market only, in the sizes the editors ask', async () => {
    for (const size of ['desktop-small', 'mobile-small', 'popup-small', 'popup'] as const) {
      // The address the slider editor builds after a reload, when nothing is just uploaded.
      const picture = pictureUrlOf(id, new Map(), 'AU', size).replace(/^\/api\//u, '');
      expect(await send('GET', picture)).toEqual({
        status: 200,
        address: `http://api.test/storefront/slide-images/AU/${id}/${size}`,
      });
      expect((await send('POST', picture)).status).toBe(404);
    }
    for (const other of [
      `storefront/slide-images/ZZ/${id}/desktop-small`,
      `storefront/slide-images/ZZ/${id}/mobile-small`,
      `storefront/slide-images/AU/${id}/desktop`,
      `storefront/slide-images/AU/${id}/mobile`,
      `storefront/slide-images/AU/${id}/mobile-small.webp`,
      `storefront/slide-images/AU/${id}/mobile-small/more`,
      `storefront/slide-images/AU/one/desktop-small`,
      `storefront/slide-images/AU/one/mobile-small`,
    ]) {
      expect(await send('GET', other)).toEqual({ status: 404, address: undefined });
    }
  });
});

describe('relay of the storefront site menus', () => {
  const base = 'storefront/admin/site-menus';
  const send = async (method: string, target: string, body = '{}') => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: { ...sameOrigin, host: 'admin.localhost:3002' },
        ...(method === 'GET' ? {} : { body }),
      }),
      target.split('?')[0]!.split('/'),
      upstream,
    );
    const address = (upstream.mock.calls[0] as unknown[] | undefined)?.[0];
    return { status: response.status, address };
  };
  const bodyOf = (kilobytes: number) => JSON.stringify({ a: 'x'.repeat(kilobytes * 1024) });

  it.each([
    ['GET', base],
    ['GET', `${base}/left`],
    ['PUT', `${base}/left/draft`],
    ['POST', `${base}/left/publish`],
    ['POST', `${base}/left/restore`],
    ['GET', `${base}/browse`],
    ['PUT', `${base}/browse/draft`],
    ['POST', `${base}/browse/publish`],
    ['POST', `${base}/browse/restore`],
  ])('relays %s %s as it is', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    ['GET', `${base}/popular`],
    ['PUT', `${base}/popular/draft`],
    ['PUT', `${base}/left/publish`],
    ['POST', `${base}/left/draft`],
    ['POST', `${base}/browse/draft`],
    ['DELETE', `${base}/left`],
    ['PUT', `${base}/browse`],
    ['POST', `${base}/browse/publish/extra`],
    // Both menus have their own editor (Menus PR 3.2): the older form's writes are closed.
    ['PUT', 'storefront/admin/navigation/draft'],
    ['POST', 'storefront/admin/navigation/restore'],
    ['POST', 'storefront/admin/navigation/approve'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });

  it("takes each menu's draft over 16 KB, and nothing over 60 KB", async () => {
    expect((await send('PUT', `${base}/browse/draft`, bodyOf(50))).status).toBe(200);
    expect((await send('PUT', `${base}/browse/draft`, bodyOf(60))).status).toBe(413);
    expect((await send('PUT', `${base}/left/draft`, bodyOf(20))).status).toBe(200);
    expect((await send('PUT', `${base}/left/draft`, bodyOf(50))).status).toBe(200);
    expect(await send('PUT', `${base}/left/draft`, bodyOf(60))).toEqual({
      status: 413,
      address: undefined,
    });
    // The larger body is the draft's only: a command still takes the default.
    expect((await send('POST', `${base}/left/publish`, bodyOf(20))).status).toBe(413);
  });

  it('reads the pages a link may go to by text or by ref, and refuses a malformed ref', async () => {
    const query = async (params: Record<string, string>) => {
      const { status, address } = await send(
        'GET',
        `${base}/link-pages?${new URLSearchParams(params)}`,
      );
      const sent = address === undefined ? null : new URL(address as string).searchParams;
      return { status, sent: sent === null ? null : Object.fromEntries(sent) };
    };
    expect(await query({ q: 'offers', pageSize: '20', x: '1' })).toEqual({
      status: 200,
      sent: { q: 'offers', pageSize: '20' },
    });
    expect((await query({ ids: 'site-page:offers,info-page:help' })).status).toBe(200);
    for (const bad of ['offers', 'product:1', 'site-page:Offers', 'site-page:a,,']) {
      expect(await query({ ids: bad })).toEqual({ status: 400, sent: null });
    }
    // The mega menus' `use` is not theirs: it is dropped, never sent.
    expect((await query({ use: 'shown-on', q: 'cart' })).sent).toEqual({ q: 'cart' });
  });
});

describe('relay of the storefront sliders', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const slide = '0190a000-0000-7000-8000-000000000002';
  const base = 'storefront/admin/sliders';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: { ...sameOrigin, host: 'admin.localhost:3002' },
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', base],
    ['GET', `${base}/${id}`],
    ['POST', base],
    ['PUT', `${base}/${id}/draft`],
    ['PUT', `${base}/${id}/name`],
    ...['submit', 'publish', 'restore', 'archive', 'pause', 'resume'].map((command) => [
      'POST',
      `${base}/${id}/${command}`,
    ]),
    ['POST', `${base}/${id}/slides/${slide}/turn-on`],
    ['POST', `${base}/${id}/slides/${slide}/turn-off`],
  ] as [string, string][])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    ['DELETE', `${base}/${id}`],
    ['GET', `${base}/home`],
    ['POST', `${base}/home/publish`],
    ['POST', `${base}/${id}/unpublish`],
    ['POST', `${base}/${id}/slides/first/turn-on`],
    ['PUT', `${base}/${id}/slides/${slide}/turn-on`],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });

  it('reads only the platform offers a slide may follow, and refuses a wider read (PR 1.5)', async () => {
    const list = 'promotions/admin/promotions';
    const query = async (params: Record<string, string>) => {
      const { status, address } = await send('GET', `${list}?${new URLSearchParams(params)}`);
      const sent = address === undefined ? null : new URL(address as string).searchParams;
      return { status, sent: sent === null ? null : Object.fromEntries(sent) };
    };
    const type = 'CART_DISCOUNT,CO_FUNDED_CAMPAIGN,FLASH_SALE,CUSTOMER_GROUP';
    expect(
      await query({ owner: 'PLATFORM', type, limit: '100', q: 'x', status: 'ACTIVE' }),
    ).toEqual({ status: 200, sent: { owner: 'PLATFORM', type, limit: '100' } });
    for (const bad of [
      {},
      { type },
      { owner: 'PLATFORM' },
      { owner: 'SELLER', type },
      { owner: 'PLATFORM', type: 'BUY_X_GET_Y' },
      { owner: 'PLATFORM', type: `${type},CART_DISCOUNT` },
      { owner: 'PLATFORM', type, limit: '101' },
    ] as Record<string, string>[]) {
      expect(await query(bad)).toEqual({ status: 400, sent: null });
    }
    // One promotion by its id is the Promotions page's own read; the list's keys do not cross to it.
    expect((await send('GET', `${list}/${id}?owner=PLATFORM&type=CART_DISCOUNT`)).address).toBe(
      `http://api.test/${list}/${id}`,
    );
    expect((await send('PUT', `${list}?owner=PLATFORM&type=CART_DISCOUNT`)).status).toBe(404);
  });
});

describe('relay of the slider editor, Preview page', () => {
  const id = '01990000-0000-7000-8000-0000000000f1';
  const ask = (method: string, path: string) =>
    relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: {
          ...sameOrigin,
          host: 'admin.localhost:3002',
          'content-type': 'application/json',
          'x-csrf-token': 'c1',
        },
        ...(method === 'POST' ? { body: '{}' } : {}),
      }),
      path.split('/'),
      upstreamOk(),
    ).then((response) => response.status);

  it('reads the pages of a slider and asks for a link, each by its own method and id only', async () => {
    const base = `storefront/admin/sliders/${id}`;
    expect(await ask('GET', `${base}/pages`)).toBe(200);
    expect(await ask('POST', `${base}/page-preview`)).toBe(200);
    expect(await ask('POST', `${base}/pages`)).toBe(404);
    expect(await ask('GET', `${base}/page-preview`)).toBe(404);
    expect(await ask('GET', 'storefront/admin/sliders/not-an-id/pages')).toBe(404);
    expect(await ask('POST', 'storefront/admin/sliders/not-an-id/page-preview')).toBe(404);
  });
});

describe('relay of the sliders super list (slider PR 3.1)', () => {
  const request = (path: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method: 'GET',
      headers: { ...sameOrigin, host: 'admin.localhost:3002' },
    });

  it('reads the list, the counts, the export and the Schedule with only their query keys', async () => {
    for (const [path, keep] of [
      ['storefront/admin/sliders/list', 'view=live&q=eid&kind=hero&used=used&changes=yes&page=2'],
      ['storefront/admin/sliders/counts', 'q=eid&kind=peek'],
      ['storefront/admin/sliders/export', 'format=xlsx&ids=a&view=paused'],
      ['storefront/admin/sliders/schedule', ''],
      ['storefront/admin/sliders/slide-choices', ''],
    ] as const) {
      const upstream = upstreamOk();
      const asked = keep === '' ? `${path}?x=1` : `${path}?${keep}&x=1`;
      const response = await relay(config, request(asked), path.split('/'), upstream);
      expect(response.status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/${path}${keep === '' ? '' : `?${keep}`}`,
      );
    }
  });
});

describe('relay of the storefront showcases', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const request = (method: string, path: string) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: { ...sameOrigin, host: 'admin.localhost:3002' },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });

  it('reads the list, the counts and the export with only their query keys', async () => {
    for (const [path, keep] of [
      ['storefront/admin/showcases', 'view=live&q=sale&content=brand&used=unused'],
      ['storefront/admin/showcases/counts', 'q=sale&layout=grid'],
      ['storefront/admin/showcases/export', 'format=csv&view=live&content=product'],
    ] as const) {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        request('GET', `${path}?${keep}&x=1`),
        path.split('/'),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    }
  });

  it('reads the showcase numbers with only ids, from and to, and refuses a malformed id', async () => {
    const ids = Array.from(
      { length: 100 },
      (_, n) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    ).join(',');
    const keep = new URLSearchParams({ ids, from: '2026-11-23', to: '2026-12-22' }).toString();
    const path = 'engagement/admin/showcase-stats';
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('GET', `${path}?${keep}&x=1`),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    const refused = upstreamOk();
    const bad = await relay(
      config,
      request('GET', `${path}?ids=${'-'.repeat(36)}&from=2026-11-23&to=2026-12-22`),
      path.split('/'),
      refused,
    );
    expect(bad.status).toBe(400);
    expect(refused).not.toHaveBeenCalled();
  });

  it('reads the slider numbers with only ids, from and to, and refuses a malformed id or day', async () => {
    const ids = Array.from(
      { length: 100 },
      (_, n) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    ).join(',');
    const keep = new URLSearchParams({ ids, from: '2026-11-26', to: '2026-12-23' }).toString();
    const path = 'engagement/admin/slider-stats';
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('GET', `${path}?${keep}&x=1`),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    for (const query of [
      `ids=${'-'.repeat(36)}&from=2026-11-26&to=2026-12-23`,
      'ids=0190a000-0000-7000-8000-000000000001&from=yesterday&to=2026-12-23',
    ]) {
      const refused = upstreamOk();
      const bad = await relay(config, request('GET', `${path}?${query}`), path.split('/'), refused);
      expect(bad.status).toBe(400);
      expect(refused).not.toHaveBeenCalled();
    }
  });

  it('reads the popup numbers with only ids, from and to, and refuses a malformed id or day', async () => {
    const ids = Array.from(
      { length: 100 },
      (_, n) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    ).join(',');
    const keep = new URLSearchParams({ ids, from: '2026-11-26', to: '2026-12-23' }).toString();
    const path = 'engagement/admin/popup-stats';
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('GET', `${path}?${keep}&x=1`),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    for (const query of [
      `ids=${'-'.repeat(36)}&from=2026-11-26&to=2026-12-23`,
      'ids=0190a000-0000-7000-8000-000000000001&from=yesterday&to=2026-12-23',
    ]) {
      const refused = upstreamOk();
      const bad = await relay(config, request('GET', `${path}?${query}`), path.split('/'), refused);
      expect(bad.status).toBe(400);
      expect(refused).not.toHaveBeenCalled();
    }
  });

  it('reads the campaigns of popups, slides or showcases, and refuses a malformed kind or id', async () => {
    const ids = Array.from(
      { length: 100 },
      (_, n) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    );
    const path = 'marketing/admin/content-campaigns';
    const send = async (query: string) => {
      const upstream = upstreamOk();
      const sent = request('GET', `${path}?${query}`);
      return { answer: await relay(config, sent, path.split('/'), upstream), upstream };
    };
    for (const kind of ['POPUP', 'SLIDE', 'SHOWCASE']) {
      const keep = new URLSearchParams({ kind, ids: ids.join(',') }).toString();
      const { answer, upstream } = await send(`${keep}&x=1`);
      expect(answer.status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    }
    for (const query of [
      `kind=PAGE&ids=${ids[0]}`,
      `kind=POPUP&ids=${'-'.repeat(36)}`,
      `kind=POPUP&ids=${[...ids, ids[0]].join(',')}`,
    ]) {
      const { answer, upstream } = await send(query);
      expect(answer.status).toBe(400);
      expect(upstream).not.toHaveBeenCalled();
    }
  });

  it('reads the module numbers of one page with only page, from and to, and refuses a malformed id', async () => {
    const page = '0190a000-0000-7000-8000-000000000001';
    const keep = new URLSearchParams({ page, from: '2026-11-23', to: '2026-12-22' }).toString();
    const path = 'engagement/admin/block-stats';
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('GET', `${path}?${keep}&x=1`),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?${keep}`);
    for (const query of [
      'page=nope&from=2026-11-23&to=2026-12-22',
      `page=${page}&from=yesterday&to=2026-12-22`,
    ]) {
      const refused = upstreamOk();
      const bad = await relay(config, request('GET', `${path}?${query}`), path.split('/'), refused);
      expect(bad.status).toBe(400);
      expect(refused).not.toHaveBeenCalled();
    }
    const write = upstreamOk();
    const post = await relay(config, request('POST', `${path}?${keep}`), path.split('/'), write);
    expect(post.status).not.toBe(200);
    expect(write).not.toHaveBeenCalled();
  });

  it('reads one showcase for the Publish dialog', async () => {
    const path = `storefront/admin/showcases/${id}`;
    const upstream = upstreamOk();
    expect((await relay(config, request('GET', path), path.split('/'), upstream)).status).toBe(200);
  });

  it('creates a showcase and moves it through its commands', async () => {
    const base = `storefront/admin/showcases/${id}`;
    for (const [method, path] of [
      ['POST', 'storefront/admin/showcases'],
      ['POST', `${base}/publish`],
      ['POST', `${base}/pause`],
      ['POST', `${base}/resume`],
      ['POST', `${base}/archive`],
      ['POST', `${base}/duplicate`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
    }
  });

  it('saves a showcase draft, changes its window, previews it and reads a page for Add to a page', async () => {
    const base = `storefront/admin/showcases/${id}`;
    for (const [method, path] of [
      ['PUT', base],
      ['PUT', `${base}/window`],
      ['POST', 'search/admin/showcase-preview'],
      ['GET', 'storefront/admin/pages'],
      ['GET', `storefront/admin/pages/${id}`],
      ['POST', `storefront/admin/pages/${id}/slots/main/modules`],
      // Saved page layouts (page editor PR 3.1): list, save a page as one, delete one.
      ['GET', 'storefront/admin/page-layouts'],
      ['POST', `storefront/admin/pages/${id}/save-as-layout`],
      ['DELETE', `storefront/admin/page-layouts/${id}`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
    }
  });

  it('refuses a showcase id that is not a UUID and an unknown action', async () => {
    for (const [method, path] of [
      ['GET', 'storefront/admin/showcases/not-an-id'],
      ['POST', `storefront/admin/showcases/${id}/delete`],
      ['DELETE', 'storefront/admin/page-layouts/not-an-id'],
      ['PUT', `storefront/admin/page-layouts/${id}`],
    ] as const) {
      const ok = upstreamOk();
      const response = await relay(config, request(method, path), path.split('/'), ok);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(ok).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the page editor', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const other = '0190a000-0000-7000-8000-000000000002';
  const send = async (method: string, target: string, body = '{}') => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body }),
      }),
      target.split('?')[0]!.split('/'),
      upstream,
    );
    const address = (upstream.mock.calls[0] as unknown[] | undefined)?.[0];
    return { status: response.status, address };
  };

  it('saves the layout (a section added, moved or set), names a version and discards the draft', async () => {
    for (const page of [id, 'home']) {
      const base = `storefront/admin/pages/${page}`;
      for (const [method, path] of [
        ['PUT', `${base}/draft/layout`],
        ['PUT', `${base}/versions/${other}/name`],
        ['POST', `${base}/discard-draft`],
      ] as const) {
        const sent = await send(method, path);
        expect([path, sent.status, sent.address]).toEqual([path, 200, `http://api.test/${path}`]);
      }
    }
  });

  it('deletes one landing page by its id, never a system page by its key', async () => {
    const path = `storefront/admin/pages/${id}`;
    expect(await send('DELETE', path)).toEqual({ status: 200, address: `http://api.test/${path}` });
    expect(await send('DELETE', 'storefront/admin/pages/home')).toEqual({
      status: 404,
      address: undefined,
    });
  });

  it('refuses the same routes under another method, page or version shape', async () => {
    for (const [method, path] of [
      ['POST', `storefront/admin/pages/${id}/draft/layout`],
      ['PUT', 'storefront/admin/pages/navigation/draft/layout'],
      ['PUT', `storefront/admin/pages/${id}/versions/3/name`],
      ['PUT', `storefront/admin/pages/${id}/discard-draft`],
      ['DELETE', 'storefront/admin/pages'],
      ['DELETE', 'storefront/admin/pages/not-a-page'],
      ['DELETE', `storefront/admin/pages/${id}/versions/${other}`],
    ] as const) {
      expect(await send(method, path)).toEqual({ status: 404, address: undefined });
    }
  });

  it('carries the layout revision of a removal, so the API can answer 409 to a stale editor', async () => {
    const path = `storefront/admin/pages/home/slots/main/modules/${id}`;
    expect((await send('DELETE', `${path}?layoutRevision=4&x=1`)).address).toBe(
      `http://api.test/${path}?layoutRevision=4`,
    );
    expect((await send('DELETE', path)).address).toBe(`http://api.test/${path}`);
    for (const query of [
      'layoutRevision=',
      'layoutRevision=x',
      'layoutRevision=4&layoutRevision=5',
    ])
      expect(await send('DELETE', `${path}?${query}`)).toEqual({ status: 400, address: undefined });
  });

  it('takes a whole layout, footer, brand page or claim term list over 16 KB, and nothing over 60 KB', async () => {
    const bodyOf = (kilobytes: number) => JSON.stringify({ a: 'x'.repeat(kilobytes * 1024) });
    for (const [method, path] of [
      ['PUT', `storefront/admin/pages/${id}/draft/layout`],
      ['PUT', 'storefront/admin/footer/draft'],
      ['PUT', `storefront/admin/mega-menus/${id}/draft`],
      ['PUT', 'storefront/admin/mega-menu-settings/pages'],
      ['PUT', `storefront/admin/sliders/${id}/draft`],
      ['POST', 'storefront/admin/sliders'],
      ['POST', 'catalog/admin/claim-terms/impact-count'],
      ['PUT', `catalog/admin/brands/${id}/page`],
    ] as const) {
      expect((await send(method, path, bodyOf(50))).status).toBe(200);
      expect(await send(method, path, bodyOf(60))).toEqual({ status: 413, address: undefined });
    }
    expect((await send('PUT', `storefront/admin/pages/${id}`, bodyOf(20))).status).toBe(413);
  });
});

describe('relay of the business activity page', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const base = 'catalog/admin/business-activities';
  const read = async (target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, { headers: sameOrigin }),
      target.split('?')[0]!.split('/'),
      upstream,
    );
    const address = (upstream.mock.calls[0] as unknown[] | undefined)?.[0];
    return { status: response.status, address };
  };

  it('reads the branches, the history with its paging, and the reach of up to 100 branches', async () => {
    expect((await read(`${base}/category-tree`)).status).toBe(200);
    expect((await read(`${base}/${id}/revisions?limit=20&after=7&x=1`)).address).toBe(
      `http://api.test/${base}/${id}/revisions?after=7&limit=20`,
    );
    const hundred = Array.from({ length: 100 }, () => id).join('%2C');
    expect((await read(`${base}/reach?categoryIds=${hundred}&activityId=${id}`)).address).toBe(
      `http://api.test/${base}/reach?categoryIds=${hundred}&activityId=${id}`,
    );
  });

  it('refuses a reach with a bad id instead of counting a narrower set', async () => {
    expect(await read(`${base}/reach?categoryIds=x`)).toEqual({ status: 400, address: undefined });
  });
});

describe('relay of the storefront slides', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const request = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
  const list = ['storefront', 'admin', 'slides'];

  it('reads the list with only the state and position keys of the query', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('GET', 'storefront/admin/slides?state=live&position=home.hero&limit=5&x=1', {
        host: 'admin.localhost:3002',
      }),
      list,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/storefront/admin/slides?state=live&position=home.hero',
    );
  });

  it('drops a state or position of another shape', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', 'storefront/admin/slides?state=live%27--&position=../x', {
        host: 'admin.localhost:3002',
      }),
      list,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/storefront/admin/slides');
  });

  it('creates a slide with a POST and replaces its draft with a PUT on a UUID', async () => {
    for (const [method, path] of [
      ['POST', 'storefront/admin/slides'],
      ['PUT', `storefront/admin/slides/${id}`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
    }
  });

  it('reads the page list and the template catalogue, and creates a page with a POST', async () => {
    for (const [method, path] of [
      ['GET', 'storefront/admin/pages'],
      ['GET', 'storefront/admin/catalogue'],
      ['POST', 'storefront/admin/pages'],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
    }
  });

  it('changes one page by its id or system key: settings, modules, order, restore, publish, archive, preview', async () => {
    const slot = 'storefront/admin/pages';
    for (const [method, path] of [
      ['PUT', `${slot}/${id}`],
      ['PUT', `${slot}/home`],
      ['POST', `${slot}/${id}/slots/main/modules`],
      ['POST', `${slot}/offers/slots/top/modules`],
      ['PUT', `${slot}/${id}/slots/no-results/modules/${id}`],
      ['DELETE', `${slot}/${id}/slots/main/modules/${id}`],
      ['PUT', `${slot}/${id}/slots/main/order`],
      ['POST', `${slot}/${id}/restore`],
      ['POST', `${slot}/${id}/publish`],
      ['POST', `${slot}/${id}/archive`],
      ['POST', `${slot}/home/publish`],
      ['POST', `${slot}/${id}/preview`],
      ['POST', `${slot}/home/preview`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
      expect(ok.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    }
  });

  it('keeps every other page shape closed', async () => {
    const base = 'storefront/admin/pages';
    for (const [method, path] of [
      // One page is read by the page server and, since the showcase page's Add to a page, by the
      // browser too (the reader of a showcase asks for its slots); it is never replaced as a
      // list. A landing page is deleted by its id, a system page never.
      ['DELETE', `${base}/home`],
      ['PUT', base],
      ['POST', 'storefront/admin/catalogue'],
      // The navigation has its own routes; a word that is no system page is no page.
      ['PUT', `${base}/navigation`],
      ['PUT', `${base}/Home`],
      ['PUT', `${base}/nope`],
      ['PUT', `${base}/${id}/extra`],
      // A slot is a plain key and a module is a UUID.
      ['POST', `${base}/${id}/slots/Main/modules`],
      ['POST', `${base}/${id}/slots/main%2F..%2Fmodules/modules`],
      ['POST', `${base}/${id}/slots/${'a'.repeat(33)}/modules`],
      ['PUT', `${base}/${id}/slots/main/modules/not-an-id`],
      ['DELETE', `${base}/${id}/slots/main/modules/home`],
      ['PUT', `${base}/${id}/slots/main/modules`],
      ['POST', `${base}/${id}/slots/main/order`],
      ['DELETE', `${base}/${id}/slots/main/order`],
      // Restore, publish and archive are POST only, on one page, and take no further segment.
      ['PUT', `${base}/${id}/publish`],
      ['GET', `${base}/${id}/archive`],
      ['DELETE', `${base}/${id}/restore`],
      ['POST', `${base}/navigation/publish`],
      ['POST', `${base}/${id}/publish/extra`],
      ['POST', `${base}/${id}/slots/main/publish`],
      // A preview link is minted by a POST only, of one page, with no further segment.
      ['GET', `${base}/${id}/preview`],
      ['PUT', `${base}/${id}/preview`],
      ['POST', `${base}/navigation/preview`],
      ['POST', `${base}/${id}/preview/extra`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(404);
      expect(ok).not.toHaveBeenCalled();
    }
  });

  it('passes no query to the page list', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', 'storefront/admin/pages?status=draft', { host: 'admin.localhost:3002' }),
      ['storefront', 'admin', 'pages'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/storefront/admin/pages');
  });

  it('saves the order of a position with a PUT on the fixed order path, not as a slide id', async () => {
    const path = 'storefront/admin/slides/order';
    const upstream = upstreamOk();
    expect((await relay(config, request('PUT', path), path.split('/'), upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/storefront/admin/slides/order');
    expect(upstream.mock.calls[0]?.[1]?.method).toBe('PUT');
    for (const [method, other] of [
      ['POST', path],
      ['DELETE', path],
      ['PUT', `${path}/extra`],
      ['PUT', 'storefront/admin/slides/Order'],
      ['PUT', 'storefront/admin/slides/order%2F..'],
    ] as const) {
      const refused = upstreamOk();
      const response = await relay(config, request(method, other), other.split('/'), refused);
      expect(response.status, `${method} ${other}`).toBe(404);
      expect(refused).not.toHaveBeenCalled();
    }
  });

  it('sends each approval, pause, resume, archive and restore command as a POST on a UUID', async () => {
    for (const action of ['submit', 'approve', 'pause', 'resume', 'archive', 'restore']) {
      const path = `storefront/admin/slides/${id}/${action}`;
      const upstream = upstreamOk();
      expect((await relay(config, request('POST', path), path.split('/'), upstream)).status).toBe(
        200,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
      expect(upstream.mock.calls[0]?.[1]?.method).toBe('POST');
    }
  });

  it('reads the copy package of a slide with a GET, with no query crossing', async () => {
    const path = `storefront/admin/slides/${id}/copy`;
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('GET', `${path}?market=NZ`, { host: 'admin.localhost:3002' }),
      path.split('/'),
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
  });

  it('refuses a command from another site before it reaches the API', async () => {
    const cross = { ...sameOrigin, origin: 'http://evil.test', 'sec-fetch-site': 'cross-site' };
    for (const action of ['submit', 'approve', 'pause', 'resume', 'archive', 'restore']) {
      const path = `storefront/admin/slides/${id}/${action}`;
      const upstream = upstreamOk();
      const response = await relay(config, request('POST', path, cross), path.split('/'), upstream);
      expect(response.status, action).toBe(403);
      expect(upstream).not.toHaveBeenCalled();
    }
  });

  it('reads the saved order of a position with a GET on the fixed order path and its three query keys', async () => {
    const path = ['storefront', 'admin', 'slides', 'order'];
    const category = '0190a000-0000-7000-8000-0000000000c1';
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request(
        'GET',
        `storefront/admin/slides/order?position=category.top&scope=category&scopeId=${category}&state=live&x=1`,
        { host: 'admin.localhost:3002' },
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/storefront/admin/slides/order?position=category.top&scope=category&scopeId=${category}`,
    );
    expect(upstream.mock.calls[0]?.[1]?.method).toBe('GET');
  });

  it('drops an order query value of another shape, and sends no query for none', async () => {
    const path = ['storefront', 'admin', 'slides', 'order'];
    const upstream = upstreamOk();
    await relay(
      config,
      request(
        'GET',
        'storefront/admin/slides/order?position=../x&scope=everything&scopeId=not-a-uuid',
        { host: 'admin.localhost:3002' },
      ),
      path,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/storefront/admin/slides/order');
  });

  it('never reads order as a slide id, and keeps the order read to its own path', async () => {
    for (const other of [
      'storefront/admin/slides/order/extra',
      'storefront/admin/slides/Order',
      'storefront/admin/slides/order%2F..',
    ]) {
      const refused = upstreamOk();
      const response = await relay(
        config,
        request('GET', other, { host: 'admin.localhost:3002' }),
        other.split('/'),
        refused,
      );
      expect(response.status, other).toBe(404);
      expect(refused).not.toHaveBeenCalled();
    }
  });

  it('refuses a write from another site, and every other slide route', async () => {
    const cross = { ...sameOrigin, origin: 'http://evil.test', 'sec-fetch-site': 'cross-site' };
    const blocked = upstreamOk();
    const crossResponse = await relay(
      config,
      request('POST', 'storefront/admin/slides', cross),
      list,
      blocked,
    );
    expect(crossResponse.status).toBeGreaterThanOrEqual(400);
    expect(blocked).not.toHaveBeenCalled();
    const crossOrder = await relay(
      config,
      request('PUT', 'storefront/admin/slides/order', cross),
      ['storefront', 'admin', 'slides', 'order'],
      blocked,
    );
    expect(crossOrder.status).toBeGreaterThanOrEqual(400);
    expect(blocked).not.toHaveBeenCalled();
    for (const [method, path] of [
      ['PUT', 'storefront/admin/slides'],
      ['PUT', 'storefront/admin/slides/not-a-uuid'],
      ['POST', `storefront/admin/slides/${id}`],
      ['POST', `storefront/admin/slides/${id}/publish`],
      ['POST', `storefront/admin/slides/not-a-uuid/pause`],
      ['GET', `storefront/admin/slides/${id}/approve`],
      ['PUT', `storefront/admin/slides/${id}/pause`],
      ['DELETE', `storefront/admin/slides/${id}`],
      ['GET', `storefront/admin/slides/${id}`],
    ] as const) {
      const upstream = upstreamOk();
      const response = await relay(config, request(method, path), path.split('/'), upstream);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the wallet and step-up routes', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const request = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
  const readHeaders = { host: 'admin.localhost:3002' };
  const run = (method: string, path: string, headers?: Record<string, string>) => {
    const upstream = upstreamOk();
    const url = path.split('?')[0] ?? path;
    return relay(config, request(method, path, headers), url.split('/'), upstream).then(
      (response) => ({ response, upstream }),
    );
  };

  it.each([
    ['GET', 'wallet/admin/settings'],
    ['PUT', 'wallet/admin/settings'],
    ['GET', 'promotions/admin/settings'],
    ['PUT', 'promotions/admin/settings'],
    ['GET', 'promotions/admin/first-order'],
    ['PUT', 'promotions/admin/first-order'],
    ['GET', 'promotions/admin/free-delivery'],
    ['PUT', 'promotions/admin/free-delivery'],
    ['GET', 'wallet/admin/credit-requests'],
    ['GET', 'wallet/admin/credit-requests/export'],
    ['GET', 'wallet/admin/credit-summary'],
    ['GET', `wallet/admin/credit-requests/${id}/take-back`],
    ['POST', `wallet/admin/credit-requests/${id}/take-back`],
    ['GET', `wallet/admin/promotion-credits/${id}/take-back`],
    ['POST', `wallet/admin/promotion-credits/${id}/take-back`],
    ['POST', 'wallet/admin/credits'],
    ['GET', 'wallet/admin/limits'],
    ['GET', 'wallet/admin/limits/history'],
    ['POST', 'wallet/admin/limits'],
    ['POST', `wallet/admin/limits/${id}/approve`],
    ['POST', `wallet/admin/limits/${id}/cancel`],
    ['GET', 'wallet/admin/settlements/waiting'],
    ['POST', `wallet/admin/settlements/${id}/approve`],
    ['POST', `wallet/admin/settlements/${id}/reject`],
    ['POST', 'identity/admin/step-up/verify'],
    ['GET', `wallet/admin/customers/${id}`],
    ['POST', `wallet/admin/credit-requests/${id}/approve`],
    ['POST', `wallet/admin/credit-requests/${id}/reject`],
    ['POST', `wallet/admin/customers/${id}/settlements`],
    ['GET', 'customers/admin/account-deletion-settings'],
    ['PUT', 'customers/admin/account-deletion-settings'],
    ['GET', 'customers/admin/deletion-requests'],
    ['POST', `customers/admin/buyers/${id}/deletion-requests`],
    ['DELETE', `customers/admin/deletion-requests/${id}`],
    ['GET', 'blog/admin/posts'],
    ['POST', 'blog/admin/posts'],
    ['GET', `blog/admin/posts/${id}`],
    ['GET', `blog/admin/posts/${id}/checks`],
    ['GET', `blog/admin/posts/${id}/draft-checks`],
    ['PUT', `blog/admin/posts/${id}/draft`],
    ['PUT', `blog/admin/posts/${id}/event-status`],
    ['POST', `blog/admin/posts/${id}/submit`],
    ['POST', `blog/admin/posts/${id}/approve`],
    ['POST', `blog/admin/posts/${id}/request-changes`],
    ['POST', `blog/admin/posts/${id}/publish`],
    ['POST', `blog/admin/posts/${id}/pause`],
    ['POST', `blog/admin/posts/${id}/resume`],
    ['POST', `blog/admin/posts/${id}/archive`],
    ['POST', `blog/admin/posts/${id}/preview`],
    ['PUT', `blog/admin/posts/${id}/schedule`],
    ['DELETE', `blog/admin/posts/${id}/schedule`],
    ['PUT', `blog/admin/posts/${id}/slug`],
    ['PUT', `blog/admin/posts/${id}/featured`],
    ['GET', 'blog/admin/taxonomy'],
    ['POST', 'blog/admin/taxonomy/categories'],
    ['PUT', `blog/admin/taxonomy/categories/${id}`],
    ['DELETE', `blog/admin/taxonomy/categories/${id}`],
    ['PUT', `blog/admin/taxonomy/categories/${id}/shown`],
    ['POST', 'blog/admin/taxonomy/categories/reorder'],
    ['POST', 'blog/admin/taxonomy/categories/merge'],
    ['POST', `blog/admin/taxonomy/categories/${id}/unmerge`],
    ['POST', `blog/admin/taxonomy/categories/${id}/archive`],
    ['POST', `blog/admin/taxonomy/categories/${id}/restore`],
    ['POST', 'blog/admin/taxonomy/tags'],
    ['GET', 'blog/admin/taxonomy/tags/pick'],
    ['POST', 'blog/admin/taxonomy/tags/inline'],
    ['DELETE', `blog/admin/taxonomy/tags/${id}`],
    ['GET', 'catalog/admin/brands'],
    ['GET', 'catalog/admin/brands/merge-queue'],
    ['GET', 'catalog/admin/brands/export'],
    ['POST', 'catalog/admin/brands'],
    ['POST', 'catalog/admin/brands/bulk'],
    ['PUT', `catalog/admin/brands/${id}`],
    ['POST', `catalog/admin/brands/${id}/approve`],
    ['POST', `catalog/admin/brands/${id}/archive`],
    ['POST', `catalog/admin/brands/${id}/merge`],
    ['POST', `catalog/admin/brands/${id}/restore`],
    ['POST', `catalog/admin/brands/merges/${id}/undo`],
    ['GET', 'catalog/admin/brands/archive-impact'],
    ['GET', `catalog/admin/brands/${id}/merge-impact`],
    ['GET', `catalog/admin/brands/${id}/merges`],
    ['GET', `catalog/admin/brands/${id}/similar`],
    ['POST', 'catalog/admin/brands/merge-queue/dismiss'],
    ['POST', 'catalog/admin/brands/images'],
    ['PUT', `catalog/admin/brands/${id}/aliases`],
    ['PUT', `catalog/admin/brands/${id}/page`],
    ['GET', 'catalog/admin/brands/languages'],
    ['GET', `catalog/admin/brands/images/${id}/l256`],
    ['GET', `catalog/admin/brands/images/${id}/h800`],
    ['GET', 'catalog/admin/categories'],
    ['GET', `catalog/admin/categories/${id}`],
    ['GET', `catalog/admin/categories/${id}/impact`],
    ['GET', `catalog/admin/categories/${id}/move-products`],
    ['POST', `catalog/admin/categories/${id}/move-products`],
    ['GET', 'catalog/admin/platform-products/category-picker'],
    ['GET', 'catalog/admin/business-activities'],
    ['GET', `catalog/admin/business-activities/${id}`],
    ['POST', 'catalog/admin/business-activities'],
    ['PUT', `catalog/admin/business-activities/${id}`],
    ['GET', `catalog/admin/business-activities/${id}/impact`],
    ['POST', `catalog/admin/business-activities/${id}/deactivate`],
    ['POST', `catalog/admin/business-activities/${id}/activate`],
    ['DELETE', `catalog/admin/business-activities/${id}`],
    ['POST', 'catalog/admin/business-activities/bulk/activate'],
    ['POST', 'catalog/admin/business-activities/bulk/deactivate'],
    ['POST', 'catalog/admin/business-activities/bulk/delete'],
    ['GET', 'catalog/admin/topics'],
    ['GET', `catalog/admin/topics/${id}`],
    ['POST', 'catalog/admin/topics'],
    ['PUT', `catalog/admin/topics/${id}`],
    ['GET', 'catalog/admin/attributes'],
    ['GET', `catalog/admin/attributes/${id}`],
    ['POST', 'catalog/admin/attributes'],
    ['PUT', `catalog/admin/attributes/${id}`],
    ['POST', `catalog/admin/attributes/${id}/publish`],
    ['POST', `catalog/admin/attributes/${id}/discard`],
    ['GET', 'catalog/admin/attribute-suggestions'],
    ['POST', `catalog/admin/attribute-suggestions/${id}/approve`],
    ['POST', `catalog/admin/attribute-suggestions/${id}/map`],
    ['POST', `catalog/admin/attribute-suggestions/${id}/reject`],
    ['GET', 'catalog/admin/variant-requests'],
    ['POST', `catalog/admin/variant-requests/${id}/approve`],
    ['POST', `catalog/admin/variant-requests/${id}/map`],
    ['POST', `catalog/admin/variant-requests/${id}/decline`],
    ['GET', 'catalog/admin/category-proposals'],
    ['POST', `catalog/admin/category-proposals/${id}/approve`],
    ['POST', `catalog/admin/category-proposals/${id}/reject`],
    ['GET', `catalog/admin/sellers/${id}/shelves`],
    ['POST', `catalog/admin/shelves/${id}/promote`],
    ['POST', `catalog/admin/shelves/${id}/merge`],
    ['GET', 'catalog/admin/topic-suggestions'],
    ['POST', `catalog/admin/topic-suggestions/${id}/approve`],
    ['POST', `catalog/admin/topic-suggestions/${id}/map`],
    ['POST', `catalog/admin/topic-suggestions/${id}/reject`],
    ['GET', 'catalog/admin/attribute-relaxations'],
    ['GET', 'catalog/admin/attribute-archive-requests'],
    ['GET', 'catalog/admin/reports/products-missing-details'],
    ['GET', 'catalog/admin/reports/products-missing-details/export'],
    ['POST', 'catalog/admin/reports/products-missing-details/email-sellers'],
    ['POST', `catalog/admin/attributes/${id}/relaxation-requests`],
    ['POST', `catalog/admin/attribute-relaxations/${id}/confirm`],
    ['POST', `catalog/admin/attribute-relaxations/${id}/cancel`],
    ['GET', `catalog/admin/attributes/${id}/impact`],
    ['POST', `catalog/admin/attributes/${id}/merge-values`],
    ['POST', `catalog/admin/attributes/${id}/merge`],
    ['POST', `catalog/admin/attributes/${id}/convert`],
    ['POST', `catalog/admin/attributes/${id}/archive`],
    ['POST', `catalog/admin/attributes/${id}/archive-requests`],
    ['POST', `catalog/admin/attribute-archive-requests/${id}/confirm`],
    ['GET', 'catalog/admin/feature-sets'],
    ['POST', 'catalog/admin/feature-sets'],
    ['GET', `catalog/admin/feature-sets/${id}`],
    ['PUT', `catalog/admin/feature-sets/${id}`],
    ['GET', `catalog/admin/categories/${id}/attribute-links`],
    ['PUT', `catalog/admin/categories/${id}/attribute-links`],
  ])('relays %s %s', async (method, path) => {
    const { response, upstream } = await run(
      method,
      path,
      method === 'GET' ? readHeaders : undefined,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
  });

  it.each([
    ['DELETE', 'wallet/admin/settings'],
    ['POST', 'wallet/admin/settings'],
    ['PUT', 'wallet/admin/limits'],
    ['GET', `wallet/admin/limits/${id}`],
    ['POST', 'promotions/admin/settings'],
    ['DELETE', 'promotions/admin/first-order'],
    ['POST', 'promotions/admin/free-delivery'],
    ['PUT', 'promotions/admin/free-delivery/logan'],
    ['GET', 'promotions/admin/free-shipping'],
    ['PUT', 'promotions/admin/free-shipping/logan'],
    ['PUT', 'promotions/admin/free-shipping-mode'],
    ['PUT', `promotions/admin/free-shipping-mode/sellers/${id}`],
    ['PUT', 'promotions/admin/preview-quote'],
    ['PUT', 'wallet/admin/credits'],
    ['GET', 'wallet/admin/credits'],
    ['GET', 'identity/admin/step-up/verify'],
    ['POST', 'wallet/admin/credit-requests'],
    ['GET', 'wallet/admin/customers'],
    ['GET', 'wallet/admin/customers/not-a-uuid'],
    ['POST', 'wallet/admin/credit-requests/not-a-uuid/approve'],
    ['POST', `wallet/admin/credit-requests/${id}/delete`],
    ['GET', `wallet/admin/customers/${id}/extra`],
    ['GET', `wallet/admin/customers/${id}/settlements`],
    ['POST', 'wallet/admin/customers/not-a-uuid/settlements'],
    ['GET', 'wallet/me'],
    ['DELETE', 'customers/admin/account-deletion-settings'],
    ['POST', 'customers/admin/account-deletion-settings'],
    ['POST', 'customers/admin/deletion-requests'],
    ['GET', `customers/admin/deletion-requests/${id}`],
    ['POST', 'customers/admin/buyers/not-a-uuid/deletion-requests'],
    ['DELETE', 'customers/admin/deletion-requests/not-a-uuid'],
    ['DELETE', `catalog/admin/brands/${id}`],
    ['GET', `catalog/admin/brands/${id}`],
    ['PUT', 'catalog/admin/brands'],
    ['PUT', 'catalog/admin/brands/not-a-uuid'],
    ['POST', 'catalog/admin/brands/not-a-uuid/approve'],
    ['POST', `catalog/admin/brands/${id}/delete`],
    ['GET', `catalog/admin/brands/${id}/restore`],
    ['POST', 'catalog/admin/brands/merges/not-a-uuid/undo'],
    ['DELETE', `catalog/admin/brands/merges/${id}/undo`],
    ['POST', 'catalog/admin/brands/merge-queue'],
    ['GET', 'catalog/admin/brands/merge-queue/dismiss'],
    ['PUT', `catalog/admin/categories/${id}`],
    ['DELETE', `catalog/admin/categories/${id}`],
    ['GET', 'catalog/admin/categories/not-a-uuid'],
    ['GET', `catalog/admin/categories/${id}/extra`],
    ['POST', `catalog/admin/categories/${id}/impact`],
    ['PUT', 'catalog/admin/business-activities'],
    ['PUT', 'catalog/admin/business-activities/not-a-uuid'],
    ['POST', `catalog/admin/business-activities/${id}`],
    ['GET', 'catalog/admin/business-activities/not-a-uuid'],
    ['DELETE', `catalog/admin/topics/${id}`],
    ['PUT', 'catalog/admin/topics'],
    ['POST', `catalog/admin/topics/${id}`],
    ['GET', 'catalog/admin/topics/not-a-uuid'],
    ['PUT', 'catalog/admin/attributes'],
    ['POST', 'catalog/admin/category-proposals'],
    ['POST', `catalog/admin/category-proposals/${id}`],
    ['PUT', `catalog/admin/category-proposals/${id}/approve`],
    ['GET', `catalog/admin/category-proposals/${id}/approve`],
    ['DELETE', `catalog/admin/shelves/${id}/promote`],
    ['POST', `catalog/admin/shelves/${id}`],
    ['GET', `catalog/admin/shelves/${id}/merge`],
    ['POST', 'catalog/admin/shelves/not-a-uuid/promote'],
    ['POST', `catalog/admin/sellers/${id}/shelves`],
    ['GET', 'catalog/admin/sellers/not-a-uuid/shelves'],
    ['POST', 'catalog/admin/attribute-suggestions'],
    ['POST', `catalog/admin/attribute-suggestions/${id}`],
    ['PUT', `catalog/admin/attribute-suggestions/${id}/approve`],
    ['POST', 'catalog/admin/topic-suggestions'],
    ['PUT', `catalog/admin/topic-suggestions/${id}/approve`],
    ['PUT', 'catalog/admin/attributes/not-a-uuid'],
    ['POST', `catalog/admin/attributes/${id}`],
    ['DELETE', `catalog/admin/attributes/${id}`],
    ['POST', 'catalog/admin/attribute-relaxations'],
    ['GET', `catalog/admin/attribute-relaxations/${id}/confirm`],
    ['POST', 'catalog/admin/attribute-relaxations/not-a-uuid/cancel'],
    ['POST', 'catalog/admin/attributes/not-a-uuid/relaxation-requests'],
    ['POST', 'catalog/admin/attribute-relaxations/not-a-uuid/confirm'],
    ['POST', 'catalog/admin/attributes/not-a-uuid/merge-values'],
    ['POST', 'catalog/admin/attributes/not-a-uuid/merge'],
    ['POST', 'catalog/admin/attributes/not-a-uuid/convert'],
    ['POST', 'catalog/admin/attributes/not-a-uuid/archive'],
    ['POST', 'catalog/admin/attribute-archive-requests/not-a-uuid/confirm'],
    ['GET', `catalog/admin/attribute-archive-requests/${id}/confirm`],
    ['POST', `catalog/admin/attributes/${id}/impact`],
    ['GET', `catalog/admin/attributes/${id}/relaxation-requests`],
    ['POST', `catalog/admin/attribute-relaxations/${id}`],
    ['POST', 'catalog/admin/attributes/not-a-uuid/publish'],
    ['GET', `catalog/admin/attributes/${id}/archive`],
    ['GET', `catalog/admin/attributes/${id}/publish`],
    ['GET', 'catalog/admin/attributes/not-a-uuid'],
    ['GET', 'catalog/admin/feature-sets/not-a-uuid'],
    ['PUT', 'catalog/admin/feature-sets/not-a-uuid'],
    ['PUT', 'catalog/admin/feature-sets'],
    ['DELETE', `catalog/admin/feature-sets/${id}`],
    ['POST', `catalog/admin/categories/${id}/attribute-links`],
    ['PUT', 'catalog/admin/categories/not-a-uuid/attribute-links'],
  ])('does not relay %s %s', async (method, path) => {
    const { response, upstream } = await run(
      method,
      path,
      method === 'GET' ? readHeaders : undefined,
    );
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes only limit and a well-formed cursor of the deletion request list', async () => {
    const { upstream } = await run(
      'GET',
      `customers/admin/deletion-requests?limit=50&cursor=1792000000000.${id}&status=executing&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/customers/admin/deletion-requests?cursor=1792000000000.${id}&limit=50`,
    );
    const bad = await run(
      'GET',
      'customers/admin/deletion-requests?cursor=nope&limit=abc',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/customers/admin/deletion-requests',
    );
  });

  it('refuses a malformed id search of the deletion request list instead of reading every request', async () => {
    const refused = await run('GET', 'customers/admin/deletion-requests?q=ada', readHeaders);
    expect(refused.response.status).toBe(400);
    expect(refused.upstream).not.toHaveBeenCalled();
  });

  it('passes the Account deletion requests super list query and its export only in the shapes the API takes', async () => {
    const listed = await run(
      'GET',
      `customers/admin/deletion-requests?view=cancelled&requestedBy=admin&cancelReason=sign-in&q=${id}&from=2026-11-01T00:00:00Z&scheduledBefore=2026-12-01T00:00:00Z&sort=cancelled&direction=asc&page=2&pageSize=25&ticket=x`,
      readHeaders,
    );
    expect(listed.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/customers/admin/deletion-requests?view=cancelled&requestedBy=admin&cancelReason=sign-in&q=${id}&from=2026-11-01T00%3A00%3A00Z&scheduledBefore=2026-12-01T00%3A00%3A00Z&sort=cancelled&direction=asc&page=2&pageSize=25`,
    );
    const dropped = await run(
      'GET',
      'customers/admin/deletion-requests?view=open&requestedBy=seller&sort=account&pageSize=500&from=2026-11-01',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/customers/admin/deletion-requests',
    );
    const file = await run(
      'GET',
      `customers/admin/deletion-requests/export?format=xlsx&columns=cancelled,completed&ids=${id}&view=all&page=2&reason=x`,
      readHeaders,
    );
    expect(file.response.status).toBe(200);
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/customers/admin/deletion-requests/export?format=xlsx&columns=cancelled%2Ccompleted&ids=${id}&view=all`,
    );
    const many = Array.from({ length: 200 }, () => id).join(',');
    const chosen = await run(
      'GET',
      `customers/admin/deletion-requests/export?ids=${many}`,
      readHeaders,
    );
    expect(chosen.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/customers/admin/deletion-requests/export?ids=${many.replaceAll(',', '%2C')}`,
    );
    // A malformed key refuses the file instead of widening it to the whole Market.
    const badFile = await run(
      'GET',
      'customers/admin/deletion-requests/export?format=pdf&columns=ticket&ids=x',
      readHeaders,
    );
    expect(badFile.response.status).toBe(400);
    expect(badFile.upstream).not.toHaveBeenCalled();
    const tooMany = await run(
      'GET',
      `customers/admin/deletion-requests/export?format=csv&ids=${Array.from({ length: 201 }, () => id).join(',')}`,
      readHeaders,
    );
    expect(tooMany.response.status).toBe(400);
    expect(tooMany.upstream).not.toHaveBeenCalled();
    for (const bad of ['q=ada', 'from=yesterday', 'view=open', 'requestedBy=seller']) {
      const refused = await run(
        'GET',
        `customers/admin/deletion-requests/export?format=csv&${bad}`,
        readHeaders,
      );
      expect(refused.response.status).toBe(400);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
  });

  it('passes only status, search, afterId and limit of the brand list, each in its shape', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/brands?status=draft&search=saffron&afterId=${id}&limit=25&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/brands?status=draft&search=saffron&afterId=${id}&limit=25`,
    );
    const bad = await run(
      'GET',
      'catalog/admin/brands?status=deleted&afterId=nope&limit=abc',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/brands');
  });

  it('passes only afterId and limit of the category proposal queue, each in its shape', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/category-proposals?afterId=${id}&limit=25&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/category-proposals?afterId=${id}&limit=25`,
    );
    const bad = await run(
      'GET',
      'catalog/admin/category-proposals?afterId=nope&limit=abc',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/category-proposals',
    );
  });

  it('passes only status, search, afterId and limit of the business activity list', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/business-activities?status=inactive&search=gro&afterId=${id}&limit=25&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/business-activities?status=inactive&search=gro&afterId=${id}&limit=25`,
    );
    const bad = await run(
      'GET',
      'catalog/admin/business-activities?status=draft&afterId=nope&limit=abc',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/business-activities',
    );
  });

  it('passes only status, group, search, afterId and limit of the tag list', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/topics?status=archived&group=cuisine&search=bbq&afterId=${id}&limit=25&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/topics?status=archived&group=cuisine&search=bbq&afterId=${id}&limit=25`,
    );
    const bad = await run(
      'GET',
      'catalog/admin/topics?status=inactive&group=season&afterId=nope&limit=abc',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/topics');
  });

  it('passes the review queue list keys in their shapes, and drops the rest', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/review-queue?kind=product-revision&sellerId=${id}&firstPublication=false&hasImages=true&page=2&pageSize=25&paging=pages&sort=submitted&direction=desc&q=oil&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/review-queue?kind=product-revision&q=oil&sellerId=${id}&firstPublication=false&hasImages=true&page=2&pageSize=25&paging=pages&sort=submitted&direction=desc`,
    );
    const bad = await run(
      'GET',
      'catalog/admin/review-queue?kind=offers&sellerId=nope&hasImages=false&page=0&sort=name&direction=up',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/review-queue');
  });

  it('passes the review queue export keys in their shapes, and never the sort or direction', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/review-queue/export?format=xlsx&kind=offer-first-publication&sellerId=${id}&firstPublication=true&hasImages=true&sort=submitted&direction=desc&q=oil`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/review-queue/export?format=xlsx&kind=offer-first-publication&q=oil&sellerId=${id}&firstPublication=true&hasImages=true`,
    );
    const bad = await run(
      'GET',
      'catalog/admin/review-queue/export?format=pdf&kind=offers&sellerId=nope&hasImages=false',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/review-queue/export',
    );
    const more = await run(
      'GET',
      'catalog/admin/review-queue/export?format=csv&kind=&sellerId=&firstPublication=false&page=1&pageSize=25&paging=pages',
      readHeaders,
    );
    expect(more.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/review-queue/export?format=csv&firstPublication=false',
    );
  });

  it('passes only the action of the category impact read, in its shape, and no query on the tree', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/categories/${id}/impact?action=merge&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/categories/${id}/impact?action=merge`,
    );
    const bad = await run(
      'GET',
      `catalog/admin/categories/${id}/impact?action=delete`,
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/categories/${id}/impact`,
    );
    const tree = await run('GET', 'catalog/admin/categories?q=x&limit=3', readHeaders);
    expect(tree.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/categories');
  });

  it('passes only featureSetId of the category tree, and only as an id', async () => {
    const good = await run(
      'GET',
      `catalog/admin/categories?featureSetId=${id}&q=x&limit=3`,
      readHeaders,
    );
    expect(good.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/categories?featureSetId=${id}`,
    );
    for (const bad of ['nope', '', `${id}x`, "'; drop"]) {
      const { upstream } = await run(
        'GET',
        `catalog/admin/categories?featureSetId=${encodeURIComponent(bad)}`,
        readHeaders,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/categories');
    }
  });

  it('drops a target that is not exactly top or an id: TOP, Top and an empty one (categories C4b)', async () => {
    for (const bad of ['TOP', 'Top', '']) {
      const { upstream } = await run(
        'GET',
        `catalog/admin/categories/${id}/impact?action=move&targetId=${bad}`,
        readHeaders,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/catalog/admin/categories/${id}/impact?action=move`,
      );
    }
  });

  it('passes the target of the category impact read only as an id or top (categories C4b)', async () => {
    const withId = await run(
      'GET',
      `catalog/admin/categories/${id}/impact?action=move&targetId=${id}&x=1`,
      readHeaders,
    );
    expect(withId.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/categories/${id}/impact?action=move&targetId=${id}`,
    );
    const top = await run(
      'GET',
      `catalog/admin/categories/${id}/impact?action=move&targetId=top`,
      readHeaders,
    );
    expect(top.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/categories/${id}/impact?action=move&targetId=top`,
    );
    const bad = await run(
      'GET',
      `catalog/admin/categories/${id}/impact?action=merge&targetId=../x`,
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/categories/${id}/impact?action=merge`,
    );
  });

  it('passes only the known, well-formed filters of the attribute list', async () => {
    const { upstream } = await run(
      'GET',
      `catalog/admin/attributes?search=heat&type=select&status=draft&usedIn=${id}&missing=fa-IR&afterId=${id}&limit=50&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/attributes?search=heat&type=select&status=draft&usedIn=${id}&missing=fa-IR&afterId=${id}&limit=50`,
    );
    const bad = await run(
      'GET',
      `catalog/admin/attributes?search=${'x'.repeat(121)}&type=colour&status=gone&usedIn=nope&missing=Persian&afterId=1&limit=abc`,
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/attributes');
  });

  it('passes the list keys of the value suggestions in their shapes, and drops the rest', async () => {
    const { upstream } = await run(
      'GET',
      'catalog/admin/attribute-suggestions?q=oat&page=2&pageSize=25&paging=pages&sort=created&direction=asc&x=1',
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/attribute-suggestions?q=oat&page=2&pageSize=25&paging=pages&sort=created&direction=asc',
    );
    const bad = await run(
      'GET',
      'catalog/admin/attribute-suggestions?page=0&paging=all&sort=label&direction=up',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/attribute-suggestions',
    );
  });

  it('passes the page keys of the attribute list in their shapes', async () => {
    const { upstream } = await run(
      'GET',
      'catalog/admin/attributes?search=heat&page=2&pageSize=25&paging=pages&sort=type&direction=desc&q=x',
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/attributes?search=heat&page=2&pageSize=25&paging=pages&sort=type&direction=desc',
    );
    const bad = await run(
      'GET',
      'catalog/admin/attributes?page=0&pageSize=101&paging=all&sort=material&direction=up',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/attributes');
  });

  it('refuses a cross-site POST to the step-up verify route and to the credit routes', async () => {
    for (const path of [
      'identity/admin/step-up/verify',
      'wallet/admin/credits',
      `wallet/admin/credit-requests/${id}/approve`,
      `wallet/admin/customers/${id}/settlements`,
    ]) {
      const { response, upstream } = await run('POST', path, {
        ...sameOrigin,
        'sec-fetch-site': 'cross-site',
        origin: 'http://evil.test',
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'request.csrf' });
      expect(upstream).not.toHaveBeenCalled();
    }
    const { response } = await run('PUT', 'wallet/admin/settings', {
      ...sameOrigin,
      origin: 'http://evil.test',
    });
    expect(response.status).toBe(403);
  });

  it("passes the older queue's status, cursor and limit of the requests list, in their shapes", async () => {
    const cursor = `1790000000000.${id}`;
    const { upstream } = await run(
      'GET',
      `wallet/admin/credit-requests?status=decided&limit=20&cursor=${cursor}&x=1`,
      readHeaders,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/wallet/admin/credit-requests?status=decided&cursor=${encodeURIComponent(cursor)}&limit=20`,
    );
    const bad = await run(
      'GET',
      'wallet/admin/credit-requests?status=all&limit=1000&cursor=a%20b',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/wallet/admin/credit-requests');
  });

  it('passes the Credit requests super list query and its export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      `wallet/admin/credit-requests?view=all&status=expired&reason=promotion&approvalReason=daily-cap&q=${id}&requestedBy=me&from=2026-11-01T00:00:00Z&minAmount=100&sort=expires&direction=asc&page=2&pageSize=50&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/wallet/admin/credit-requests?view=all&status=expired&reason=promotion&approvalReason=daily-cap&q=${id}&requestedBy=me&from=2026-11-01T00%3A00%3A00Z&minAmount=100&sort=expires&direction=asc&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      'wallet/admin/credit-requests?view=mine&reason=gift&requestedBy=you&sort=customer&pageSize=101&maxAmount=-1',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/wallet/admin/credit-requests',
    );
    const file = await run(
      'GET',
      `wallet/admin/credit-requests/export?format=xlsx&columns=note,journal&ids=${id}&view=decided&page=2&cursor=1.x`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/wallet/admin/credit-requests/export?format=xlsx&columns=note%2Cjournal&ids=${id}&view=decided`,
    );
    const badFile = await run(
      'GET',
      'wallet/admin/credit-requests/export?format=pdf&columns=fingerprint&ids=x',
      readHeaders,
    );
    // A malformed key refuses the file instead of widening it to the whole Market.
    expect(badFile.response.status).toBe(400);
    expect(badFile.upstream).not.toHaveBeenCalled();
    const tooMany = await run(
      'GET',
      `wallet/admin/credit-requests/export?format=csv&ids=${Array.from({ length: 201 }, () => id).join(',')}`,
      readHeaders,
    );
    expect(tooMany.response.status).toBe(400);
    expect(tooMany.upstream).not.toHaveBeenCalled();
    // The search takes a customer's name or email too, in the list and in the file.
    for (const path of ['wallet/admin/credit-requests', 'wallet/admin/credit-requests/export']) {
      const named = await run('GET', `${path}?q=Zo%C3%AB%20O%27Neil`, readHeaders);
      expect(new URL(named.upstream.mock.calls[0]?.[0] as string).searchParams.get('q')).toBe(
        "Zoë O'Neil",
      );
      // One it cannot take is refused, never dropped: the answer would be the whole Market's.
      for (const q of ['a', 'a%00b', 'x'.repeat(81), '']) {
        const refused = await run('GET', `${path}?q=${q}`, readHeaders);
        expect(refused.response.status, `${path} ${q}`).toBe(400);
        expect(refused.upstream).not.toHaveBeenCalled();
      }
    }
    for (const bad of ['q=a', 'from=yesterday']) {
      const refused = await run(
        'GET',
        `wallet/admin/credit-requests/export?format=csv&${bad}`,
        readHeaders,
      );
      expect(refused.response.status).toBe(400);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
  });

  it('passes no query on the customer summary or the settings', async () => {
    const summary = await run('GET', `wallet/admin/customers/${id}?status=pending`, readHeaders);
    expect(summary.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/wallet/admin/customers/${id}`,
    );
    const settings = await run('GET', 'wallet/admin/settings?x=1', readHeaders);
    expect(settings.upstream.mock.calls[0]?.[0]).toBe('http://api.test/wallet/admin/settings');
  });

  it('passes a dispute list cursor only in the shape the API issues', async () => {
    const cursor = `1790000000000.${id}`;
    const ok = await run(
      'GET',
      `commission-payouts/admin/disputes?filter=closed&limit=20&cursor=${cursor}&x=1`,
      readHeaders,
    );
    expect(ok.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/disputes?filter=closed&cursor=${encodeURIComponent(cursor)}&limit=20`,
    );
    for (const bad of ['a%20b', "1790000000000.x'%20OR%201=1", `${id}`, '1.2.3', '..%2F..']) {
      const dropped = await run(
        'GET',
        `commission-payouts/admin/disputes?filter=closed&cursor=${bad}`,
        readHeaders,
      );
      expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
        'http://api.test/commission-payouts/admin/disputes?filter=closed',
      );
    }
  });

  it('passes an order reference as the Disputes search, on the list and the export', async () => {
    for (const path of ['', '/export']) {
      const url = `http://api.test/commission-payouts/admin/disputes${path}`;
      for (const good of ['MP-7K3D-9QXA', 'MP-7K3D-9QXA-2', '7K3D-9QXA']) {
        const sent = await run(
          'GET',
          `commission-payouts/admin/disputes${path}?q=${good}`,
          readHeaders,
        );
        expect(sent.upstream.mock.calls[0]?.[0]).toBe(`${url}?q=${good}`);
      }
      for (const bad of ['MP-7K3D', 'MP-7K3D-9QXA-1234', 'MP-7K3D-9QXA%27', 'MP-7K3D-9QXA%0A']) {
        const sent = await run(
          'GET',
          `commission-payouts/admin/disputes${path}?q=${bad}`,
          readHeaders,
        );
        // The list drops a malformed key; the export refuses the file instead of widening it.
        if (path === '') expect(sent.upstream.mock.calls[0]?.[0]).toBe(url);
        else expect(sent.response.status).toBe(400);
      }
    }
  });

  it('passes the money checks query and its export in shape, dropping the rest', async () => {
    const base = 'commission-payouts/admin/money-checks/differences';
    const list = await run(
      'GET',
      `${base}?view=closed&check=store-credit&q=tr_1AbCdEf&sort=last-found&direction=asc&page=2&pageSize=50&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/${base}?view=closed&check=store-credit&q=tr_1AbCdEf&sort=last-found&direction=asc&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      `${base}?view=gone&check=stripe-events&sort=amount&cursor=1`,
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${base}`);
    for (const check of CHECKS) {
      for (const path of [base, `${base}/export`]) {
        const sent = await run('GET', `${path}?check=${check}`, readHeaders);
        expect(sent.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}?check=${check}`);
      }
    }
    // One seller or one record: refused, never dropped, or the list would show every seller.
    for (const query of ['sellerId=nope', 'sellerId=', 'q=a%27b', 'q=']) {
      const refused = await run('GET', `${base}?${query}`, readHeaders);
      expect([query, refused.response.status]).toEqual([query, 400]);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
    const ids = Array.from({ length: 200 }, () => id).join(',');
    const file = await run('GET', `${base}/export?format=csv&ids=${ids}`, readHeaders);
    expect(file.upstream.mock.calls[0]?.[0]).toContain(`ids=${encodeURIComponent(ids)}`);
    // A malformed value refuses the file instead of widening it.
    for (const query of [
      'check=nope',
      'sellerId=nope',
      'q=a%27b',
      `ids=${ids},${id}`,
      'ids=x',
      'view=gone',
    ]) {
      const wide = await run('GET', `${base}/export?format=csv&${query}`, readHeaders);
      expect([query, wide.response.status]).toEqual([query, 400]);
      expect(wide.upstream).not.toHaveBeenCalled();
    }
  });

  it('passes the Stripe events query, its export and one event by its Stripe id only', async () => {
    const base = 'payments/admin/stripe-events';
    const list = await run(
      'GET',
      `${base}?view=failed&kind=dispute&q=dp_1AbCdEf&sort=received&direction=asc&page=2&pageSize=50&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/${base}?view=failed&kind=dispute&q=dp_1AbCdEf&sort=received&direction=asc&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      `${base}?view=all&kind=refund&q=evt&sort=type&cursor=1`,
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${base}`);
    const next = await run('GET', `${base}?cursor=1766700000000.evt_1AbC&limit=25`, readHeaders);
    expect(next.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/${base}?cursor=1766700000000.evt_1AbC&limit=25`,
    );
    const ids = Array.from({ length: 200 }, (_, n) => `evt_1AbCdEfGhIjKlMnOpQrStU${100 + n}`);
    const file = await run('GET', `${base}/export?format=csv&ids=${ids.join(',')}`, readHeaders);
    expect(file.upstream.mock.calls[0]?.[0]).toContain(`ids=${encodeURIComponent(ids.join(','))}`);
    // A malformed value refuses the file instead of widening it.
    for (const query of [
      'kind=nope',
      'q=nope',
      `ids=${ids.join(',')},evt_1`,
      'ids=x',
      'view=all',
    ]) {
      const wide = await run('GET', `${base}/export?format=csv&${query}`, readHeaders);
      expect([query, wide.response.status]).toEqual([query, 400]);
      expect(wide.upstream).not.toHaveBeenCalled();
    }
    const one = await run('GET', `${base}/evt_1AbCdEf`, readHeaders);
    expect(one.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${base}/evt_1AbCdEf`);
    for (const wrong of [id, 'pi_1AbCdEf', 'evt_', 'evt_1-2', 'evt_1/rerun']) {
      const refused = await run('GET', `${base}/${wrong}`, readHeaders);
      expect([wrong, refused.response.status]).toEqual([wrong, 404]);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
  });

  it('passes the request for a month end package and its file, for a real month and version only', async () => {
    const base = 'reporting/admin/month-ends';
    const file = await run('GET', `${base}/2026-11/packages/3/file`, readHeaders);
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/${base}/2026-11/packages/3/file`,
    );
    for (const wrong of ['2026-13/packages/1', '2026-1/packages/1', '2026-11/packages/0']) {
      const refused = await run('GET', `${base}/${wrong}/file`, readHeaders);
      expect([wrong, refused.response.status]).toEqual([wrong, 404]);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
    // The pages read their months on the server, never through the relay.
    for (const read of [base, `${base}/2026-11`]) {
      const refused = await run('GET', read, readHeaders);
      expect([read, refused.response.status]).toEqual([read, 404]);
    }
  });

  it('passes the Disputes super list query and its export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      `commission-payouts/admin/disputes?view=won&money=withdrawn&status=lost&q=${id}&search=alpha&sort=evidence-due&direction=asc&page=2&pageSize=50&dueBefore=2026-11-02T00:00:00Z&minAmount=100&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/disputes?view=won&status=lost&money=withdrawn&q=${id}&search=alpha&dueBefore=2026-11-02T00%3A00%3A00Z&minAmount=100&sort=evidence-due&direction=asc&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      'commission-payouts/admin/disputes?view=open&money=gone&sort=name&q=abc&minAmount=-1',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/commission-payouts/admin/disputes',
    );
    const file = await run(
      'GET',
      `commission-payouts/admin/disputes/export?format=xlsx&columns=reason,seller-ids&ids=${id}&view=closed&page=2&cursor=1.x`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/disputes/export?format=xlsx&columns=reason%2Cseller-ids&ids=${id}&view=closed`,
    );
    // A malformed narrowing key of the export refuses the file instead of widening it.
    const wide = await run(
      'GET',
      'commission-payouts/admin/disputes/export?format=csv&sellerId=nope',
      readHeaders,
    );
    expect(wide.response.status).toBe(400);
    expect(wide.upstream).not.toHaveBeenCalled();
  });

  it('passes the owner filter, the totals period and the routes of the work on a case', async () => {
    const upstream = async (path: string) =>
      (await run('GET', path, readHeaders)).upstream.mock.calls[0]?.[0];
    const base = 'commission-payouts/admin';
    expect(await upstream(`${base}/disputes?owner=me`)).toBe(
      `http://api.test/${base}/disputes?owner=me`,
    );
    expect(await upstream(`${base}/disputes?owner=${id}`)).toBe(`http://api.test/${base}/disputes`);
    expect(await upstream(`${base}/disputes/export?format=csv&owner=none&columns=owner`)).toBe(
      `http://api.test/${base}/disputes/export?format=csv&columns=owner&owner=none`,
    );
    expect(await upstream(`${base}/dispute-totals?period=12m&x=1`)).toBe(
      `http://api.test/${base}/dispute-totals?period=12m`,
    );
    expect(await upstream(`${base}/dispute-totals?period=1d`)).toBe(
      `http://api.test/${base}/dispute-totals`,
    );
    expect(await upstream(`${base}/disputes/${id}/work`)).toBe(
      `http://api.test/${base}/disputes/${id}/work`,
    );
    // The pack is made by a POST only: a link or a prefetch never opens one.
    const read = await run('GET', `${base}/disputes/${id}/evidence-pack`, readHeaders);
    expect(read.upstream).not.toHaveBeenCalled();
  });

  it('passes the held-price super list query and its export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      `pricing/admin/price-holds/list?view=up&kind=regular&q=${id}&sellerId=${id}&sort=amount&direction=desc&paging=prev-next&page=2&pageSize=50&from=2026-11-02T00:00:00Z&minAmount=100&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/pricing/admin/price-holds/list?view=up&kind=regular&q=${id}&sellerId=${id}&from=2026-11-02T00%3A00%3A00Z&minAmount=100&sort=amount&direction=desc&paging=prev-next&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      'pricing/admin/price-holds/list?view=open&change=sideways&sort=name&q=abc&minAmount=-1&paging=all',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/pricing/admin/price-holds/list',
    );
    const file = await run(
      'GET',
      `pricing/admin/price-holds/export?format=xlsx&columns=record-id,window&ids=${id}&view=down&page=2&paging=pages`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/pricing/admin/price-holds/export?format=xlsx&columns=record-id%2Cwindow&ids=${id}&view=down`,
    );
    expect((await run('POST', 'pricing/admin/price-holds/list')).response.status).toBe(404);
  });

  it("passes one language's per-key list for a showcase's Translations window, in shape", async () => {
    const prefix = 'showcase.01990000-0000-7000-8000-00000000aaaa.';
    const list = await run(
      'GET',
      `languages/admin/translations?language=fa&area=showcase&search=${prefix}&pageSize=10&mine=true`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/languages/admin/translations?language=fa&area=showcase&search=${prefix}&pageSize=10`,
    );
    const dropped = await run(
      'GET',
      'languages/admin/translations?language=Persian&area=Show%20case&pageSize=500',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/languages/admin/translations',
    );
    expect((await run('POST', 'languages/admin/translations')).response.status).toBe(404);
  });

  it('passes the Translations super list, its counts, languages and export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      'languages/admin/translation-list?language=fa&view=all&q=pay&area=checkout&kind=site&status=missing&claim=yes&placeholders=yes&doubt=yes&sort=uses&direction=desc&paging=pages&page=1093&pageSize=50&x=1',
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/languages/admin/translation-list?language=fa&view=all&q=pay&area=checkout&kind=site&status=missing&claim=yes&placeholders=yes&doubt=yes&sort=uses&direction=desc&paging=pages&page=1093&pageSize=50',
    );
    const dropped = await run(
      'GET',
      'languages/admin/translation-list?language=Persian&view=open&kind=sms&claim=no&sort=key&pageSize=500',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/languages/admin/translation-list',
    );
    const counts = await run(
      'GET',
      'languages/admin/translation-list/counts?language=fa&area=home&kind=email&view=all',
      readHeaders,
    );
    expect(counts.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/languages/admin/translation-list/counts?language=fa&area=home&kind=email',
    );
    // The panels are places too, and some of their areas have capitals.
    for (const path of ['', '/counts', '/export']) {
      for (const kind of ['admin', 'seller']) {
        const query = `language=fa&area=serviceAreas&kind=${kind}&doubt=yes`;
        const passed = await run(
          'GET',
          `languages/admin/translation-list${path}?${query}`,
          readHeaders,
        );
        expect(passed.upstream.mock.calls[0]?.[0]).toBe(
          `http://api.test/languages/admin/translation-list${path}?${query}`,
        );
      }
    }
    expect(
      (await run('GET', 'languages/admin/translation-list/languages', readHeaders)).response.status,
    ).toBe(200);
    const file = await run(
      'GET',
      'languages/admin/translation-list/export?language=fa&format=xlsx&columns=key,updated&ids=header.cart,home.search&view=all&kind=page&page=2',
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/languages/admin/translation-list/export?language=fa&format=xlsx&columns=key%2Cupdated&ids=header.cart%2Chome.search&view=all&kind=page',
    );
    const wide = await run(
      'GET',
      'languages/admin/translation-list/export?language=fa&ids=not%20a%20key',
      readHeaders,
    );
    expect(wide.response.status).toBe(400);
    // An unknown place refuses the file: dropping it would export every place.
    const place = await run(
      'GET',
      'languages/admin/translation-list/export?language=fa&kind=sms',
      readHeaders,
    );
    expect(place.response.status).toBe(400);
    expect(wide.upstream).not.toHaveBeenCalled();
    expect((await run('POST', 'languages/admin/translation-list')).response.status).toBe(404);
  });

  it("passes the parts and the file of the translator's file, and refuses a filter out of shape", async () => {
    const sample = 'languages/admin/translations/ai-draft-sample';
    for (const [query, passed] of [
      ['language=fa&kind=admin&area=serviceAreas', '?language=fa&kind=admin&area=serviceAreas'],
      ['language=fa&kind=site&area=cart', '?language=fa&kind=site&area=cart'],
      ['language=fa', '?language=fa'],
    ] as const) {
      const sent = await run('GET', `${sample}?${query}`, readHeaders);
      expect(sent.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${sample}${passed}`);
    }
    // Dropping the area would show a sample of the whole place.
    const wider = await run('GET', `${sample}?language=fa&kind=site&area=a%20b`, readHeaders);
    expect(wider.response.status).toBe(400);
    expect(
      (await run('GET', 'languages/admin/translations/file-parts', readHeaders)).response.status,
    ).toBe(200);
    const file = await run(
      'GET',
      'languages/admin/translations/export?language=fa&kind=site&area=savedItems&part=2&x=1',
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/languages/admin/translations/export?language=fa&kind=site&area=savedItems&part=2',
    );
    const panel = 'language=fa&kind=admin&area=serviceAreas&part=1';
    expect(
      (await run('GET', `languages/admin/translations/export?${panel}`, readHeaders)).upstream.mock
        .calls[0]?.[0],
    ).toBe(`http://api.test/languages/admin/translations/export?${panel}`);
    // Dropping one of these would send a wider file than the one asked for.
    for (const query of ['kind=sms', 'area=two%20words', 'part=0', 'part=x', 'language=Persian']) {
      const bad = await run('GET', `languages/admin/translations/export?${query}`, readHeaders);
      expect(bad.response.status, query).toBe(400);
      expect(bad.upstream).not.toHaveBeenCalled();
    }
  });

  it('passes the certificate queue super list query and its export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      `certification/admin/seller-certificates/list?view=renewal&kind=initial&type=halal&q=${id}&sellerId=${id}&sort=queue&direction=desc&paging=pages&page=2&pageSize=50&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/certification/admin/seller-certificates/list?view=renewal&kind=initial&type=halal&q=${id}&sellerId=${id}&sort=queue&direction=desc&paging=pages&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      'certification/admin/seller-certificates/list?view=done&type=Bad%20Code&sort=name&pageSize=500',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/certification/admin/seller-certificates/list',
    );
    const file = await run(
      'GET',
      `certification/admin/seller-certificates/export?format=xlsx&columns=certificate-id,seller-id&ids=${id}&page=2`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/certification/admin/seller-certificates/export?format=xlsx&columns=certificate-id%2Cseller-id&ids=${id}`,
    );
  });

  it('passes the "Needs a look" super list query and its export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      `sellers/admin/health-queue/list?view=reports&metric=late-ready&q=al&sellerId=${id}&minScore=5&maxScore=100&sort=name&direction=desc&paging=pages&page=2&pageSize=50&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/sellers/admin/health-queue/list?view=reports&metric=late-ready&q=al&sellerId=${id}&minScore=5&maxScore=100&sort=name&direction=desc&paging=pages&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      'sellers/admin/health-queue/list?view=speed&metric=speed&q=a&minScore=101&sort=orders&pageSize=500',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/sellers/admin/health-queue/list',
    );
    const file = await run(
      'GET',
      `sellers/admin/health-queue/export?format=xlsx&columns=seller-id,day&ids=${id}&page=2`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/sellers/admin/health-queue/export?format=xlsx&columns=seller-id%2Cday&ids=${id}`,
    );
  });

  it('passes the issuer-request super list query and its export in shape, dropping the rest', async () => {
    const list = await run(
      'GET',
      `certification/admin/issuer-requests/list?view=all&type=halal&q=${id}&sellerId=${id}&sort=type&direction=desc&paging=prev-next&page=2&pageSize=50&x=1`,
      readHeaders,
    );
    expect(list.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/certification/admin/issuer-requests/list?view=all&type=halal&q=${id}&sellerId=${id}&sort=type&direction=desc&paging=prev-next&page=2&pageSize=50`,
    );
    const dropped = await run(
      'GET',
      'certification/admin/issuer-requests/list?view=open&type=Bad%20Code&q=abc&pageSize=500',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/certification/admin/issuer-requests/list',
    );
    const file = await run(
      'GET',
      `certification/admin/issuer-requests/export?format=xlsx&columns=request-id,documents&ids=${id}&page=2`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/certification/admin/issuer-requests/export?format=xlsx&columns=request-id%2Cdocuments&ids=${id}`,
    );
  });

  it.each([
    ['GET', 'commission-payouts/admin/payouts'],
    ['GET', `commission-payouts/admin/payouts/${id}`],
    ['POST', `commission-payouts/admin/payouts/${id}/approve`],
    ['GET', `commission-payouts/admin/sellers/${id}/payout-terms`],
    ['POST', `commission-payouts/admin/sellers/${id}/payout-terms/preview`],
    ['POST', `commission-payouts/admin/sellers/${id}/payout-terms/versions`],
    ['POST', `commission-payouts/admin/sellers/${id}/payout-terms/versions/${id}/cancel`],
    ['POST', `commission-payouts/admin/sellers/${id}/commission-rate/preview`],
    ['POST', `commission-payouts/admin/sellers/${id}/commission-rate/versions`],
    ['POST', `commission-payouts/admin/sellers/${id}/commission-rate/versions/${id}/cancel`],
    ['GET', `commission-payouts/admin/sellers/${id}/payout-holds`],
    ['POST', `commission-payouts/admin/sellers/${id}/payout-holds`],
    ['POST', `commission-payouts/admin/payout-holds/${id}/release`],
    ['GET', 'commission-payouts/admin/held-money'],
    ['POST', `payments/admin/connected-accounts/${id}/check`],
    ['POST', `payments/admin/connected-accounts/${id}/remind`],
    ['POST', `payments/admin/connected-accounts/${id}/close`],
    ['POST', `payments/admin/connected-accounts/${id}/changes/${id}/report`],
    ['POST', `payments/admin/connected-accounts/${id}/changes/${id}/resolve`],
  ])('relays the payout route %s %s', async (method, path) => {
    const { response, upstream } = await run(
      method,
      path,
      method === 'GET' ? readHeaders : undefined,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
  });

  it('passes the Held money query, and refuses a bad seller id or export value', async () => {
    const list = 'commission-payouts/admin/held-money';
    const query = `view=over-14-days&q=Halal+Corner&sellerId=${id}&reason=account-not-ready&scope=seller&minAmount=5000&sort=amount&direction=desc&page=2&pageSize=50&paging=pages`;
    const ok = await run('GET', `${list}?${query}&x=1`, readHeaders);
    expect(ok.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${list}?${query}`);
    const keys = Array.from({ length: 200 }, (_, n) => `${n % 2 ? 'hold' : 'seller'}:${id}`);
    const file = await run(
      'GET',
      `${list}/export?format=csv&columns=order,placed-by&ids=${keys.join(',')}`,
      readHeaders,
    );
    expect(new URL(file.upstream.mock.calls[0]?.[0] as string).searchParams.get('ids')).toBe(
      keys.join(','),
    );
    for (const bad of [
      `${list}?sellerId=x`,
      `${list}/export?format=csv&ids=${id}`,
      `${list}/export?format=csv&ids=${[...keys, keys[0]].join(',')}`,
      `${list}/export?format=csv&reason=other`,
    ]) {
      const refused = await run('GET', bad, readHeaders);
      expect(refused.response.status).toBe(400);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
  });

  it('passes a payout list query only in the shape the API issues', async () => {
    const cursor = `1790000000000.${id}`;
    const ok = await run(
      'GET',
      `commission-payouts/admin/payouts?status=awaiting-approval&limit=50&cursor=${cursor}&x=1`,
      readHeaders,
    );
    expect(ok.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/payouts?status=awaiting-approval&cursor=${encodeURIComponent(cursor)}&limit=50`,
    );
    const bad = await run(
      'GET',
      'commission-payouts/admin/payouts?status=all&limit=100000&cursor=a%20b',
      readHeaders,
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/commission-payouts/admin/payouts',
    );
    // Every state of the list's Status filter crosses, the ones the All view shows too.
    for (const state of ['pending', 'queued', 'voided', 'settled-by-netting']) {
      const other = await run(
        'GET',
        `commission-payouts/admin/payouts?status=${state}`,
        readHeaders,
      );
      expect(other.upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/commission-payouts/admin/payouts?status=${state}`,
      );
    }
    const exported = await run(
      'GET',
      'commission-payouts/admin/payouts/export?status=voided',
      readHeaders,
    );
    expect(exported.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/commission-payouts/admin/payouts/export?status=voided',
    );
  });

  it('passes the Payouts super list query and its export only in the shapes the API takes', async () => {
    const listed = await run(
      'GET',
      `commission-payouts/admin/payouts?view=sending&search=spice&sellerId=${id}&approvalMode=MANUAL&from=2026-11-01T00:00:00Z&minAmount=100&sort=amount&direction=asc&page=2&pageSize=25&x=1`,
      readHeaders,
    );
    expect(listed.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/payouts?view=sending&search=spice&sellerId=${id}&approvalMode=MANUAL&from=2026-11-01T00%3A00%3A00Z&minAmount=100&sort=amount&direction=asc&page=2&pageSize=25`,
    );
    const dropped = await run(
      'GET',
      'commission-payouts/admin/payouts?view=archived&q=nope&approvalMode=auto&minAmount=-1&sort=store&pageSize=500',
      readHeaders,
    );
    expect(dropped.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/commission-payouts/admin/payouts',
    );
    const file = await run(
      'GET',
      `commission-payouts/admin/payouts/export?format=xlsx&columns=gross,outcome,part&ids=${id}&view=paid&page=2`,
      readHeaders,
    );
    expect(file.response.status).toBe(200);
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/payouts/export?format=xlsx&columns=gross%2Coutcome%2Cpart&ids=${id}&view=paid`,
    );
  });

  it('passes the Payouts Status and Amount filters of the list and of its strict export', async () => {
    const query = 'status=paid&minAmount=10000&maxAmount=500000';
    const listed = await run('GET', `commission-payouts/admin/payouts?${query}`, readHeaders);
    expect(listed.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/payouts?${query}`,
    );
    const file = await run(
      'GET',
      `commission-payouts/admin/payouts/export?format=csv&${query}`,
      readHeaders,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/commission-payouts/admin/payouts/export?format=csv&${query}`,
    );
    for (const bad of ['minAmount=1.5', 'maxAmount=-1', 'minAmount=abc', 'status=nope']) {
      const refused = await run(
        'GET',
        `commission-payouts/admin/payouts/export?format=csv&${bad}`,
        readHeaders,
      );
      expect([bad, refused.response.status]).toEqual([bad, 400]);
      expect(refused.upstream).not.toHaveBeenCalled();
    }
  });

  it('does not relay a payout write the panel has no screen for', async () => {
    for (const [method, path] of [
      ['DELETE', `commission-payouts/admin/payouts/${id}`],
      ['PUT', `commission-payouts/admin/payouts/${id}`],
      ['POST', `commission-payouts/admin/payouts/${id}/void`],
    ] as const) {
      const { response, upstream } = await run(method, path);
      expect(response.status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the product list', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const get = (target: string) =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = ['catalog', 'admin', 'products'];

  it('forwards the list query keys whose value has the right shape, and drops the rest', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(
        `catalog/admin/products?view=all&q=lamb%20cutlets&scope=SELLER&status=withdrawn&categoryId=${id}&sort=name&direction=asc&page=2&pageSize=25&extra=1`,
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/products?view=all&q=lamb+cutlets&scope=SELLER&status=withdrawn&categoryId=${id}&sort=name&direction=asc&page=2&pageSize=25`,
    );
    await relay(
      config,
      get(
        'catalog/admin/products?view=draft&scope=ALL&categoryId=nope&sort=price&page=-1&pageSize=999',
      ),
      path,
      upstream,
    );
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/catalog/admin/products');
  });

  it('forwards the brandless filters of the list and its export, in any script', async () => {
    const upstream = upstreamOk();
    const key = encodeURIComponent('نستله');
    for (const [target, segments] of [
      ['catalog/admin/products', path],
      ['catalog/admin/products/export', [...path, 'export']],
    ] as const) {
      upstream.mockClear();
      await relay(
        config,
        get(`${target}?brandState=unlinked&brandTextKey=${key}`),
        [...segments],
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/${target}?brandState=unlinked&brandTextKey=${key}`,
      );
    }
    upstream.mockClear();
    await relay(
      config,
      get('catalog/admin/products?brandState=some&brandTextKey=a%20b'),
      path,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/products');
  });

  it('forwards the tax filter of the list and its export, and only its two values', async () => {
    const upstream = upstreamOk();
    for (const query of ['tax=differs', 'tax=accepted']) {
      upstream.mockClear();
      await relay(config, get(`catalog/admin/products?${query}`), path, upstream);
      await relay(
        config,
        get(`catalog/admin/products/export?columns=tax%2Ctax-check&${query}`),
        [...path, 'export'],
        upstream,
      );
      expect(upstream.mock.calls.map((entry) => entry[0])).toEqual([
        `http://api.test/catalog/admin/products?${query}`,
        `http://api.test/catalog/admin/products/export?columns=tax%2Ctax-check&${query}`,
      ]);
    }
    upstream.mockClear();
    await relay(config, get('catalog/admin/products?tax=same'), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/products');
  });

  it('relays the public category tree and the thumbnail of one product photo, GET only', async () => {
    const upstream = upstreamOk();
    expect(
      (await relay(config, get('catalog/categories?x=1'), ['catalog', 'categories'], upstream))
        .status,
    ).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/categories');
    const photo = ['catalog', 'admin', 'products', id, 'images', id, 'thumb'];
    expect((await relay(config, get(photo.join('/')), photo, upstream)).status).toBe(200);
    expect(upstream.mock.calls[1]?.[0]).toBe(`http://api.test/${photo.join('/')}`);
  });

  it('passes a lookup by product ids, and drops one that is not 1 to 100 ids', async () => {
    const upstream = upstreamOk();
    const many = (count: number) => Array.from({ length: count }, () => id).join(',');
    for (const ids of [many(2), many(100), many(101), 'nope', `${id},`]) {
      await relay(config, get(`catalog/admin/products?view=all&ids=${ids}`), path, upstream);
    }
    const asked = upstream.mock.calls.map(([url]) =>
      new URL(url as string).searchParams.get('ids'),
    );
    expect(asked).toEqual([many(2), many(100), null, null, null]);
  });

  it('passes the Paused status of the list, and drops a status it does not know', async () => {
    const upstream = upstreamOk();
    await relay(config, get('catalog/admin/products?view=inactive&status=paused'), path, upstream);
    await relay(config, get('catalog/admin/products?status=deleted'), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/products?view=inactive&status=paused',
    );
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/catalog/admin/products');
  });

  describe('the order export', () => {
    const exportPath = ['ordering', 'admin', 'orders', 'export'];

    it('relays the list filter and drops paging, sort and a value of the wrong shape', async () => {
      const upstream = upstreamOk();
      await relay(
        config,
        get(
          `ordering/admin/orders/export?format=csv&status=confirmed&paymentState=captured&fulfilment=shipped&sellerId=${id}&from=2026-10-01T00:00:00.000Z&to=2026-11-01T00:00:00.000Z&page=2&pageSize=50&sort=total&limit=5&cursor=c1`,
        ),
        exportPath,
        upstream,
      );
      await relay(
        config,
        get('ordering/admin/orders/export?format=pdf&status=shipped&paymentState=free&from=today'),
        exportPath,
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/ordering/admin/orders/export?format=csv&status=confirmed&paymentState=captured&fulfilment=shipped&sellerId=${id}&from=2026-10-01T00%3A00%3A00.000Z&to=2026-11-01T00%3A00%3A00.000Z`,
      );
      expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/ordering/admin/orders/export');
    });

    it('does not relay the export as a write', async () => {
      const upstream = upstreamOk();
      expect(
        (
          await relay(
            config,
            post('ordering/admin/orders/export', sameOrigin, '{}'),
            exportPath,
            upstream,
          )
        ).status,
      ).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });
  });

  describe('the bulk action and the export', () => {
    const exportPath = ['catalog', 'admin', 'products', 'export'];
    const second = '0190a000-0000-7000-8000-000000000002';

    it('relays the bulk action as a same-origin POST only', async () => {
      const upstream = upstreamOk();
      const bulk = ['catalog', 'admin', 'products', 'bulk'];
      const body = JSON.stringify({ action: 'pause', productIds: [id] });

      expect(
        (await relay(config, post('catalog/admin/products/bulk', sameOrigin, body), bulk, upstream))
          .status,
      ).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/products/bulk');
      // A cross-site request is refused before it reaches the API.
      expect(
        (
          await relay(
            config,
            post('catalog/admin/products/bulk', { host: 'admin.localhost:3002' }, body),
            bulk,
            upstream,
          )
        ).status,
      ).toBe(403);
      // Not a read, and no other path under it.
      expect((await relay(config, get('catalog/admin/products/bulk'), bulk, upstream)).status).toBe(
        404,
      );
      const other = ['catalog', 'admin', 'products', 'bulk', 'x'];
      expect((await relay(config, post(other.join('/')), other, upstream)).status).toBe(404);
      expect(upstream).toHaveBeenCalledTimes(1);
    });

    it('refuses a body over 16 KB', async () => {
      const upstream = upstreamOk();
      const big = JSON.stringify({ action: 'pause', productIds: [], pad: 'x'.repeat(17 * 1024) });
      const response = await relay(
        config,
        post('catalog/admin/products/bulk', sameOrigin, big),
        ['catalog', 'admin', 'products', 'bulk'],
        upstream,
      );
      expect(response.status).toBe(413);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('relays the export with the ids, columns and list query that have the right shape', async () => {
      const upstream = upstreamOk();
      await relay(
        config,
        get(
          `catalog/admin/products/export?format=csv&columns=code,offers&ids=${id},${second}&view=all&q=lamb`,
        ),
        exportPath,
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/catalog/admin/products/export?format=csv&columns=code%2Coffers&ids=${id}%2C${second}&view=all&q=lamb`,
      );
    });

    it('relays the Tags column, and all eight columns at once', async () => {
      const upstream = upstreamOk();
      await relay(
        config,
        get('catalog/admin/products/export?columns=code,tags'),
        exportPath,
        upstream,
      );
      await relay(
        config,
        get(
          'catalog/admin/products/export?columns=code,offers,updated,type,scope,seller,created,tags',
        ),
        exportPath,
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        'http://api.test/catalog/admin/products/export?columns=code%2Ctags',
      );
      expect(upstream.mock.calls[1]?.[0]).toBe(
        'http://api.test/catalog/admin/products/export?columns=code%2Coffers%2Cupdated%2Ctype%2Cscope%2Cseller%2Ccreated%2Ctags',
      );
    });

    it('relays the xlsx format and 200 ids', async () => {
      const upstream = upstreamOk();
      const ids = Array.from(
        { length: 200 },
        (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      ).join(',');
      await relay(config, get('catalog/admin/products/export?format=xlsx'), exportPath, upstream);
      await relay(config, get(`catalog/admin/products/export?ids=${ids}`), exportPath, upstream);
      expect(upstream.mock.calls[0]?.[0]).toBe(
        'http://api.test/catalog/admin/products/export?format=xlsx',
      );
      expect(upstream.mock.calls[1]?.[0]).toContain(encodeURIComponent(ids));
    });

    // Dropped, each of these would answer the file of the whole tab.
    it.each([
      ['brandId', 'brandId=nope'],
      ['brandId', 'brandId='],
      ['brandId', `brandId=${id}&brandId=${id}`],
      ['categoryId', 'categoryId=nope'],
      ['scope', 'scope=ALL'],
      ['status', 'status=gone'],
      ['photo', 'photo=some'],
      ['view', 'view=drafts'],
      ['q', `q=${'a'.repeat(513)}`],
      ['ids', 'ids='],
      ['ids', `ids=${Array.from({ length: 201 }, () => id).join(',')}`],
      ['format', 'format=xls'],
      ['format', 'format=XLSX'],
      ['columns', 'columns=code,secret'],
      ['colour', 'view=all&colour=red'],
    ])(
      'refuses an export with a bad or unknown %s, and never widens it (%#)',
      async (key, query) => {
        const upstream = upstreamOk();
        const response = await relay(
          config,
          get(`catalog/admin/products/export?${query}`),
          exportPath,
          upstream,
        );
        expect(response.status).toBe(400);
        expect(await response.text()).toContain(key);
        expect(upstream).not.toHaveBeenCalled();
      },
    );

    it('relays an xlsx export byte for byte, with its type and attachment name', async () => {
      const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0x80, 0x7f]);
      const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const upstream = vi.fn<typeof fetch>(() =>
        Promise.resolve(
          new Response(bytes, {
            status: 200,
            headers: {
              'content-type': type,
              'content-disposition': 'attachment; filename="products-2026-10-31.xlsx"',
            },
          }),
        ),
      );
      const response = await relay(
        config,
        get('catalog/admin/products/export?format=xlsx'),
        exportPath,
        upstream,
      );
      expect(response.headers.get('content-type')).toBe(type);
      expect(response.headers.get('content-disposition')).toBe(
        'attachment; filename="products-2026-10-31.xlsx"',
      );
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    });

    it('does not relay an export as a write', async () => {
      const upstream = upstreamOk();
      expect(
        (await relay(config, post('catalog/admin/products/export'), exportPath, upstream)).status,
      ).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    });
  });

  describe('the platform product form', () => {
    const request = (method: string, path: string) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      });

    it('relays the options, one product, the create, the draft save and the submit', async () => {
      for (const [method, path] of [
        ['GET', 'catalog/admin/platform-products/options'],
        ['GET', `catalog/admin/platform-products/${id}`],
        ['POST', 'catalog/admin/platform-products'],
        ['PUT', `catalog/admin/platform-products/${id}/draft`],
        ['POST', `catalog/admin/platform-products/${id}/submit`],
        ['POST', `catalog/admin/platform-products/${id}/discard`],
        ['GET', `catalog/admin/platform-products/${id}/images`],
        ['POST', `catalog/admin/platform-products/${id}/images`],
        ['DELETE', `catalog/admin/platform-products/${id}/images/${id}`],
      ] as const) {
        const ok = upstreamOk();
        expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
        expect(ok.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
      }
    });

    it('refuses other methods, other shapes of id and other paths', async () => {
      for (const [method, path] of [
        ['GET', 'catalog/admin/platform-products'],
        ['PUT', 'catalog/admin/platform-products'],
        ['PUT', 'catalog/admin/platform-products/options'],
        ['GET', 'catalog/admin/platform-products/not-a-uuid'],
        ['GET', `catalog/admin/platform-products/${id}/draft`],
        ['GET', `catalog/admin/platform-products/${id}/submit`],
        ['POST', `catalog/admin/platform-products/${id}`],
        ['DELETE', `catalog/admin/platform-products/${id}`],
        ['PUT', `catalog/admin/platform-products/${id}/submit`],
        ['GET', `catalog/admin/platform-products/${id}/discard`],
        ['PUT', `catalog/admin/platform-products/${id}/discard`],
        ['POST', `catalog/admin/platform-products/${id}/retire`],
        ['PUT', `catalog/admin/platform-products/${id}/images`],
        ['DELETE', `catalog/admin/platform-products/${id}/images`],
        ['GET', `catalog/admin/platform-products/${id}/images/${id}`],
        ['POST', `catalog/admin/platform-products/${id}/images/${id}`],
        ['DELETE', `catalog/admin/platform-products/${id}/images/not-a-uuid`],
        ['GET', `catalog/admin/products/${id}/images/${id}/original`],
      ] as const) {
        const fetchImpl = upstreamOk();
        const response = await relay(config, request(method, path), path.split('/'), fetchImpl);
        expect(response.status, `${method} ${path}`).toBe(404);
        expect(fetchImpl).not.toHaveBeenCalled();
      }
    });
  });

  describe('the certificates card of the product form', () => {
    const base = 'certification/admin/product-certificates';
    const request = (
      method: string,
      path: string,
      body = '{}',
      headers: Record<string, string> = { ...sameOrigin, cookie: '__Host-session-admin-AU=abc' },
    ) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers,
        ...(method === 'GET' ? {} : { body }),
      });

    it('relays exactly the routes the card uses, with a UUID where an id stands', async () => {
      for (const [method, path] of [
        ['GET', `${base}/for-product/${id}`],
        ['GET', `${base}/options`],
        ['GET', `${base}/${id}`],
        ['GET', `${base}/${id}/history`],
        ['POST', base],
        ['PUT', `${base}/${id}/draft`],
        ['POST', `${base}/${id}/documents`],
        ['POST', `${base}/${id}/submit`],
      ] as const) {
        const upstream = upstreamOk();
        const response = await relay(config, request(method, path), path.split('/'), upstream);
        expect(response.status, `${method} ${path}`).toBe(200);
        expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
      }
    });

    it('refuses the reviewer routes, other methods, a malformed id and any other shape', async () => {
      for (const [method, path] of [
        ['GET', base],
        ['GET', `${base}/not-a-uuid`],
        ['GET', `${base}/for-product/not-a-uuid`],
        ['GET', `${base}/for-product`],
        ['GET', `${base}/${id}/review`],
        ['GET', `${base}/${id}/draft`],
        ['GET', `${base}/${id}/documents`],
        ['PUT', base],
        ['PUT', `${base}/options`],
        ['POST', `${base}/options`],
        ['POST', `${base}/${id}`],
        ['POST', `${base}/${id}/approve`],
        ['POST', `${base}/${id}/reject`],
        ['POST', `${base}/${id}/suspend`],
        ['POST', `${base}/${id}/revoke`],
        ['POST', `${base}/${id}/reinstate`],
        ['POST', `${base}/${id}/checks`],
        ['POST', `${base}/${id}/draft`],
        ['PUT', `${base}/${id}/submit`],
        ['DELETE', `${base}/${id}/documents/${id}`],
        ['DELETE', `${base}/${id}`],
      ] as const) {
        const upstream = upstreamOk();
        const response = await relay(config, request(method, path), path.split('/'), upstream);
        expect(response.status, `${method} ${path}`).toBe(404);
        expect(upstream).not.toHaveBeenCalled();
      }
    });

    it('lets only the document route carry a file of up to 10 MiB as base64 and keeps the rest at 16 KB', async () => {
      const upstream = upstreamOk();
      const documents = `${base}/${id}/documents`;
      const large = JSON.stringify({ version: 2, data: 'A'.repeat(13 * 1024 * 1024) });
      expect(
        (await relay(config, request('POST', documents, large), documents.split('/'), upstream))
          .status,
      ).toBe(200);
      const tooLarge = JSON.stringify({ version: 2, data: 'A'.repeat(15 * 1024 * 1024) });
      expect(
        (await relay(config, request('POST', documents, tooLarge), documents.split('/'), upstream))
          .status,
      ).toBe(413);
      for (const path of [`${base}/${id}/submit`, base]) {
        expect(
          (await relay(config, request('POST', path, large), path.split('/'), upstream)).status,
        ).toBe(413);
      }
      const draft = `${base}/${id}/draft`;
      expect(
        (await relay(config, request('PUT', draft, large), draft.split('/'), upstream)).status,
      ).toBe(413);
      expect(upstream).toHaveBeenCalledTimes(1);
    });

    it('refuses a document upload without a session cookie before reading its body', async () => {
      const upstream = upstreamOk();
      const documents = `${base}/${id}/documents`;
      const large = JSON.stringify({ version: 2, data: 'A'.repeat(13 * 1024 * 1024) });
      for (const cookie of [undefined, 'theme=dark', '__Host-session-seller-AU=abc']) {
        const headers: Record<string, string> = {
          ...sameOrigin,
          ...(cookie === undefined ? {} : { cookie }),
        };
        const response = await relay(
          config,
          request('POST', documents, large, headers),
          documents.split('/'),
          upstream,
        );
        expect(response.status, String(cookie)).toBe(401);
        expect(((await response.json()) as { code: string }).code).toBe('session.invalid');
      }
      expect(upstream).not.toHaveBeenCalled();
    });

    it('refuses an unsafe call that is not same-origin', async () => {
      const upstream = upstreamOk();
      const submit = `${base}/${id}/submit`;
      expect(
        (
          await relay(
            config,
            request('POST', submit, '{}', { host: 'admin.localhost:3002' }),
            submit.split('/'),
            upstream,
          )
        ).status,
      ).toBe(403);
      expect(upstream).not.toHaveBeenCalled();
    });
  });

  it("lets the translator's file carry up to 14.5 MB, for a signed-in admin only", async () => {
    const path = 'languages/admin/translations/import';
    const send = (megabytes: number, cookie?: string) => {
      const upstream = upstreamOk();
      const request = new Request(`http://admin.localhost:3002/api/${path}`, {
        method: 'POST',
        headers: { ...sameOrigin, ...(cookie === undefined ? {} : { cookie }) },
        body: JSON.stringify({ language: 'fa', data: 'A'.repeat(megabytes * 1024 * 1024) }),
      });
      return relay(config, request, path.split('/'), upstream).then((response) => ({
        status: response.status,
        calls: upstream.mock.calls.length,
      }));
    };
    const admin = '__Host-session-admin-AU=abc';
    expect(await send(13, admin)).toEqual({ status: 200, calls: 1 });
    expect(await send(15, admin)).toEqual({ status: 413, calls: 0 });
    for (const cookie of [undefined, '__Host-session-seller-AU=abc']) {
      expect(await send(13, cookie)).toEqual({ status: 401, calls: 0 });
    }
  });

  it('lets a platform product photo carry up to 5.8 MB and keeps the draft save at 16 KB', async () => {
    const send = (method: string, path: string, body: string) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        body,
      });
    const images = `catalog/admin/platform-products/${id}/images`;
    const large = JSON.stringify({ data: 'A'.repeat(5 * 1024 * 1024) });
    const tooLarge = JSON.stringify({ data: 'A'.repeat(6 * 1024 * 1024) });
    const upstream = upstreamOk();
    expect(
      (await relay(config, send('POST', images, large), images.split('/'), upstream)).status,
    ).toBe(200);
    expect(
      (await relay(config, send('POST', images, tooLarge), images.split('/'), upstream)).status,
    ).toBe(413);
    const draft = `catalog/admin/platform-products/${id}/draft`;
    expect(
      (await relay(config, send('PUT', draft, large), draft.split('/'), upstream)).status,
    ).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  describe('the saved filters of the product list', () => {
    const base = ['catalog', 'admin', 'saved-filters'];
    const request = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers,
        ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
      });

    it('relays the list with its list key, the create, the update and the delete', async () => {
      const upstream = upstreamOk();
      await relay(
        config,
        request('GET', 'catalog/admin/saved-filters?listKey=admin.catalog.products&extra=1'),
        base,
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        'http://api.test/catalog/admin/saved-filters?listKey=admin.catalog.products',
      );
      for (const [method, path] of [
        ['POST', 'catalog/admin/saved-filters'],
        ['PUT', `catalog/admin/saved-filters/${id}`],
        ['DELETE', `catalog/admin/saved-filters/${id}`],
      ] as const) {
        const ok = upstreamOk();
        expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
        expect(ok.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
      }
    });

    it('drops a list key of the wrong shape and refuses other methods, ids and origins', async () => {
      const upstream = upstreamOk();
      await relay(
        config,
        request('GET', 'catalog/admin/saved-filters?listKey=Bad%20Key'),
        base,
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/saved-filters');
      for (const [method, path] of [
        ['PUT', 'catalog/admin/saved-filters'],
        ['DELETE', 'catalog/admin/saved-filters'],
        ['PUT', 'catalog/admin/saved-filters/not-a-uuid'],
        ['DELETE', 'catalog/admin/saved-filters/not-a-uuid'],
        ['POST', `catalog/admin/saved-filters/${id}`],
        ['GET', `catalog/admin/saved-filters/${id}`],
        ['DELETE', `catalog/admin/saved-filters/${id}/extra`],
      ] as const) {
        const fetchImpl = upstreamOk();
        const response = await relay(config, request(method, path), path.split('/'), fetchImpl);
        expect(response.status, `${method} ${path}`).toBe(404);
        expect(fetchImpl).not.toHaveBeenCalled();
      }
      const cross = upstreamOk();
      const response = await relay(
        config,
        request('POST', 'catalog/admin/saved-filters', { host: 'admin.localhost:3002' }),
        base,
        cross,
      );
      expect(response.status).toBe(403);
      expect(cross).not.toHaveBeenCalled();
    });
  });

  it('relays the large photo of a version review, GET only', async () => {
    const large = ['catalog', 'admin', 'products', id, 'images', id, 'large'];
    expect((await relay(config, get(large.join('/')), large, upstreamOk())).status).toBe(200);
  });

  it('refuses a write, another photo size, a take-down read and a product that is not a UUID', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, post('catalog/admin/products'), path, upstream)).status).toBe(404);
    for (const tail of ['medium', 'original', 'take-down']) {
      const other = ['catalog', 'admin', 'products', id, 'images', id, tail];
      expect((await relay(config, get(other.join('/')), other, upstream)).status).toBe(404);
    }
    const bad = ['catalog', 'admin', 'products', 'nope', 'images', id, 'thumb'];
    expect((await relay(config, get(bad.join('/')), bad, upstream)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the product import', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const base = ['catalog', 'admin', 'platform-imports'];
  const get = (target: string) =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });

  it('relays the template, the current import and one import, GET only', async () => {
    const upstream = upstreamOk();
    for (const path of [
      [...base, 'template'],
      [...base, 'current'],
      [...base, id],
    ]) {
      expect((await relay(config, get(path.join('/')), path, upstream)).status).toBe(200);
    }
    expect(upstream).toHaveBeenCalledTimes(3);
    const notAnId = [...base, 'nope'];
    expect((await relay(config, get(notAnId.join('/')), notAnId, upstream)).status).toBe(404);
  });

  it('relays the report with its kind only, and passes the file name header back', async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('Row,Problem\n', {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="import-errors.csv"',
          },
        }),
      ),
    );
    const path = [...base, id, 'report'];
    const response = await relay(
      config,
      get(`${path.join('/')}?kind=errors&extra=1`),
      path,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path.join('/')}?kind=errors`);
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="import-errors.csv"',
    );
  });

  it('relays the upload, start, resume and discard as same-origin POSTs only', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, post(base.join('/')), base, upstream)).status).toBe(200);
    for (const action of ['start', 'resume', 'discard']) {
      const path = [...base, id, action];
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
      expect(
        (
          await relay(
            config,
            post(path.join('/'), { host: 'admin.localhost:3002' }),
            path,
            upstream,
          )
        ).status,
      ).toBe(403);
    }
    expect(upstream).toHaveBeenCalledTimes(4);
    expect((await relay(config, get(base.join('/')), base, upstream)).status).toBe(404);
  });

  it('lets the upload carry a large body and keeps every other path at 16 KB', async () => {
    const upstream = upstreamOk();
    const large = JSON.stringify({ fileName: 'a.csv', data: 'x'.repeat(2 * 1024 * 1024) });
    expect(
      (await relay(config, post(base.join('/'), sameOrigin, large), base, upstream)).status,
    ).toBe(200);
    const tooLarge = JSON.stringify({ data: 'x'.repeat(15 * 1024 * 1024) });
    expect(
      (await relay(config, post(base.join('/'), sameOrigin, tooLarge), base, upstream)).status,
    ).toBe(413);
    const start = [...base, id, 'start'];
    expect(
      (await relay(config, post(start.join('/'), sameOrigin, large), start, upstream)).status,
    ).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe('relay of the category tree import and export (categories C7a)', () => {
  const base = ['catalog', 'admin', 'category-tree'];
  const dryRun = [...base, 'import', 'dry-run'];
  const apply = [...base, 'import', 'apply'];
  const exportPath = [...base, 'export'];
  const get = (target: string) =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });

  it('relays the dry run and the apply as same-origin POSTs, and the export as a GET, on their exact paths only', async () => {
    const upstream = upstreamOk();
    for (const path of [dryRun, apply]) {
      expect((await relay(config, post(path.join('/')), path, upstream)).status).toBe(200);
      expect((await relay(config, get(path.join('/')), path, upstream)).status).toBe(404);
      expect(
        (
          await relay(
            config,
            post(path.join('/'), { host: 'admin.localhost:3002' }),
            path,
            upstream,
          )
        ).status,
      ).toBe(403);
      const extra = [...path, 'x'];
      expect((await relay(config, post(extra.join('/')), extra, upstream)).status).toBe(404);
    }
    expect((await relay(config, get(exportPath.join('/')), exportPath, upstream)).status).toBe(200);
    expect((await relay(config, post(exportPath.join('/')), exportPath, upstream)).status).toBe(
      404,
    );
    const other = [...base, 'import'];
    expect((await relay(config, post(other.join('/')), other, upstream)).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it('lets only the two import routes carry a large body', async () => {
    const upstream = upstreamOk();
    const large = JSON.stringify({ data: 'x'.repeat(2 * 1024 * 1024) });
    for (const path of [dryRun, apply]) {
      expect(
        (await relay(config, post(path.join('/'), sameOrigin, large), path, upstream)).status,
      ).toBe(200);
    }
    const tooLarge = JSON.stringify({ data: 'x'.repeat(15 * 1024 * 1024) });
    expect(
      (await relay(config, post(dryRun.join('/'), sameOrigin, tooLarge), dryRun, upstream)).status,
    ).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('relays the export query that has the right shape only', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      get(`${exportPath.join('/')}?format=xlsx&status=active,hidden&q=rice&extra=1&format2=x`),
      exportPath,
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/category-tree/export?format=xlsx&status=active%2Chidden&q=rice',
    );
    await relay(
      config,
      get(`${exportPath.join('/')}?format=pdf&status=gone`),
      exportPath,
      upstream,
    );
    expect(upstream.mock.calls[1]?.[0]).toBe('http://api.test/catalog/admin/category-tree/export');
  });
});

describe('relay of the category image (categories C3c)', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const imageId = '0190a000-0000-7000-8000-000000000002';
  const base = ['catalog', 'admin', 'categories', id];
  const put = (target: string, body = '{}') =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'PUT',
      headers: sameOrigin,
      body,
    });
  const get = (target: string) =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });

  it('relays the upload as a same-origin PUT and the removal as a same-origin POST', async () => {
    const upstream = upstreamOk();
    const image = [...base, 'image'];
    expect((await relay(config, put(image.join('/')), image, upstream)).status).toBe(200);
    const remove = [...base, 'image', 'remove'];
    expect((await relay(config, post(remove.join('/')), remove, upstream)).status).toBe(200);
    expect(
      (
        await relay(
          config,
          post(remove.join('/'), { host: 'admin.localhost:3002' }),
          remove,
          upstream,
        )
      ).status,
    ).toBe(403);
    // Not a POST of the image path, not a PUT of the removal, not a malformed id.
    expect((await relay(config, post(image.join('/')), image, upstream)).status).toBe(404);
    expect((await relay(config, put(remove.join('/')), remove, upstream)).status).toBe(404);
    const bad = ['catalog', 'admin', 'categories', 'nope', 'image'];
    expect((await relay(config, put(bad.join('/')), bad, upstream)).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('lets the upload carry a picture of up to 5.8 MB and keeps the removal at 16 KB', async () => {
    const upstream = upstreamOk();
    const image = [...base, 'image'];
    const large = JSON.stringify({ version: 1, data: 'A'.repeat(5 * 1024 * 1024) });
    expect((await relay(config, put(image.join('/'), large), image, upstream)).status).toBe(200);
    const tooLarge = JSON.stringify({ version: 1, data: 'A'.repeat(6 * 1024 * 1024) });
    expect((await relay(config, put(image.join('/'), tooLarge), image, upstream)).status).toBe(413);
    const remove = [...base, 'image', 'remove'];
    expect(
      (await relay(config, post(remove.join('/'), sameOrigin, large), remove, upstream)).status,
    ).toBe(413);
    const details = ['catalog', 'admin', 'categories', id];
    const patch = new Request(`http://admin.localhost:3002/api/${details.join('/')}`, {
      method: 'PATCH',
      headers: sameOrigin,
      body: large,
    });
    expect((await relay(config, patch, details, upstream)).status).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('relays the medium rendition of the current image, GET only, no other size', async () => {
    const upstream = upstreamOk();
    const medium = [...base, 'images', imageId, 'medium'];
    expect((await relay(config, get(medium.join('/')), medium, upstream)).status).toBe(200);
    for (const size of ['large', 'thumb', 'raw']) {
      const other = [...base, 'images', imageId, size];
      expect((await relay(config, get(other.join('/')), other, upstream)).status).toBe(404);
    }
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe('relay of the saved views of the Sales lists', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const request = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers,
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
    });

  it.each(['shipments', 'refunds', 'documents', 'delivery-costs'])(
    'relays the saved views of admin.ordering.%s with the list key only',
    async (name) => {
      const upstream = upstreamOk();
      await relay(
        config,
        request('GET', `lists/admin/saved-filters?listKey=admin.ordering.${name}&extra=1`),
        ['lists', 'admin', 'saved-filters'],
        upstream,
      );
      expect(upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/lists/admin/saved-filters?listKey=admin.ordering.${name}`,
      );
    },
  );

  it('relays the saved views of the System requests queue, and its key on delete', async () => {
    const listed = upstreamOk();
    await relay(
      config,
      request('GET', 'lists/admin/saved-filters?listKey=admin.system-requests.requests&x=1'),
      ['lists', 'admin', 'saved-filters'],
      listed,
    );
    expect(listed.mock.calls[0]?.[0]).toBe(
      'http://api.test/lists/admin/saved-filters?listKey=admin.system-requests.requests',
    );
    const removed = upstreamOk();
    await relay(
      config,
      request('DELETE', `lists/admin/saved-filters/${id}?listKey=admin.system-requests.requests`),
      ['lists', 'admin', 'saved-filters', id],
      removed,
    );
    expect(removed.mock.calls[0]?.[0]).toBe(
      `http://api.test/lists/admin/saved-filters/${id}?listKey=admin.system-requests.requests`,
    );
  });

  it.each([
    'admin.certification.issuer-requests',
    'admin.certification.review-queue',
    'admin.sellers.health-queue',
    'admin.sellers.list',
    // BUG-008: every other registered list crosses too, not only the ones named when the route began.
    'admin.catalog.brands',
    'admin.catalog.attributes',
    'admin.catalog.tags',
    'admin.catalog.variants',
    'admin.catalog.business-activities',
    'admin.catalog.category-proposals',
    'admin.catalog.variant-requests',
    'admin.catalog.attribute-suggestions',
    'admin.catalog.tag-suggestions',
    'admin.catalog.review-queue',
    'admin.catalog.offer-changes',
    'admin.catalog.offer-post-reviews',
    'admin.catalog.diet-reviews',
    'admin.catalog.products-missing-details',
    'admin.pricing.price-holds',
    'admin.security.alerts',
    'admin.security.audit-integrity',
    'admin.security.audit-log',
    'admin.security.backups',
    'admin.reviews.moderation',
    'admin.assistant.insights',
  ])('relays the saved views of %s, and keeps its key on delete', async (listKey) => {
    const listed = upstreamOk();
    await relay(
      config,
      request('GET', `lists/admin/saved-filters?listKey=${listKey}&extra=1`),
      ['lists', 'admin', 'saved-filters'],
      listed,
    );
    expect(listed.mock.calls[0]?.[0]).toBe(
      `http://api.test/lists/admin/saved-filters?listKey=${listKey}`,
    );
    const removed = upstreamOk();
    await relay(
      config,
      request('DELETE', `lists/admin/saved-filters/${id}?listKey=${listKey}`),
      ['lists', 'admin', 'saved-filters', id],
      removed,
    );
    expect(removed.mock.calls[0]?.[0]).toBe(
      `http://api.test/lists/admin/saved-filters/${id}?listKey=${listKey}`,
    );
  });

  it('relays the saved views of the customers lists, not only the customers list', async () => {
    for (const listKey of ['admin.customers.customers', 'admin.customers.seller-attributions']) {
      const listed = upstreamOk();
      await relay(
        config,
        request('GET', `customers/admin/saved-filters?listKey=${listKey}&extra=1`),
        ['customers', 'admin', 'saved-filters'],
        listed,
      );
      expect(listed.mock.calls[0]?.[0]).toBe(
        `http://api.test/customers/admin/saved-filters?listKey=${listKey}`,
      );
    }
  });

  it.each([
    'admin.sellers.health-queue.x.y',
    'admin.Sellers.list',
    'admin.sellers',
    'seller.sellers.list',
    'admin.sellers.list;drop',
  ])('drops the list key %s, which is no list on the generic route', async (listKey) => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', `lists/admin/saved-filters?listKey=${listKey}`),
      ['lists', 'admin', 'saved-filters'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe('http://api.test/lists/admin/saved-filters');
  });

  it('passes any well-formed admin list key on; the API answers one it does not register', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', 'lists/admin/saved-filters?listKey=admin.catalog.products'),
      ['lists', 'admin', 'saved-filters'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/lists/admin/saved-filters?listKey=admin.catalog.products',
    );
  });

  it('relays create, reorder, rename and delete (the list key stays on delete)', async () => {
    for (const [method, path, expected] of [
      ['POST', 'lists/admin/saved-filters', 'lists/admin/saved-filters'],
      ['PUT', 'lists/admin/saved-filters/order', 'lists/admin/saved-filters/order'],
      ['PUT', `lists/admin/saved-filters/${id}`, `lists/admin/saved-filters/${id}`],
      [
        'DELETE',
        `lists/admin/saved-filters/${id}?listKey=admin.ordering.refunds&x=1`,
        `lists/admin/saved-filters/${id}?listKey=admin.ordering.refunds`,
      ],
    ] as const) {
      const ok = upstreamOk();
      const target = path.split('?')[0]!;
      expect((await relay(config, request(method, path), target.split('/'), ok)).status).toBe(200);
      expect(ok.mock.calls[0]?.[0]).toBe(`http://api.test/${expected}`);
    }
  });

  it('refuses a write from another origin', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      request('POST', 'lists/admin/saved-filters', {
        ...sameOrigin,
        origin: 'http://evil.test',
        'sec-fetch-site': 'cross-site',
      }),
      ['lists', 'admin', 'saved-filters'],
      upstream,
    );
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses other methods and ids on the saved views', async () => {
    for (const [method, path] of [
      ['PUT', 'lists/admin/saved-filters'],
      ['DELETE', 'lists/admin/saved-filters'],
      ['PUT', 'lists/admin/saved-filters/not-a-uuid'],
      ['POST', `lists/admin/saved-filters/${id}`],
      ['GET', `lists/admin/saved-filters/${id}`],
      ['POST', 'lists/admin/saved-filters/order'],
    ] as const) {
      const fetchImpl = upstreamOk();
      const response = await relay(config, request(method, path), path.split('/'), fetchImpl);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the order list views', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const request = (method: string, path: string, headers: Record<string, string> = sameOrigin) =>
    new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers,
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
    });

  it('relays the saved views with the admin list key only', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', 'ordering/admin/saved-filters?listKey=admin.ordering.orders&extra=1'),
      ['ordering', 'admin', 'saved-filters'],
      upstream,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/ordering/admin/saved-filters?listKey=admin.ordering.orders',
    );
    for (const [method, path] of [
      ['POST', 'ordering/admin/saved-filters'],
      ['PUT', `ordering/admin/saved-filters/${id}`],
      ['DELETE', `ordering/admin/saved-filters/${id}`],
    ] as const) {
      const ok = upstreamOk();
      expect((await relay(config, request(method, path), path.split('/'), ok)).status).toBe(200);
      expect(ok.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    }
  });

  it('refuses other methods and ids on the saved views', async () => {
    for (const [method, path, headers] of [
      ['PUT', 'ordering/admin/saved-filters', sameOrigin],
      ['DELETE', 'ordering/admin/saved-filters', sameOrigin],
      ['PUT', 'ordering/admin/saved-filters/not-a-uuid', sameOrigin],
      ['POST', `ordering/admin/saved-filters/${id}`, sameOrigin],
      ['GET', `ordering/admin/saved-filters/${id}`, sameOrigin],
    ] as const) {
      const fetchImpl = upstreamOk();
      const response = await relay(
        config,
        request(method, path, headers),
        path.split('/'),
        fetchImpl,
      );
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });
});

describe('relay of the System requests export', () => {
  const path = ['system-requests', 'admin', 'requests', 'export'];
  const base = 'http://api.test/system-requests/admin/requests/export';
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/system-requests/admin/requests/export${query}`, {
      method: 'GET',
      headers: sameOrigin,
    });
  const ids = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    ).join(',');

  it('relays the list filter, its sort, the format, the columns, the ids and the zone, and drops paging', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(
        '?view=all-open&q=SR-12&area=money,people&risk=high&status=open&requestedBy=0190a000-0000-7000-8000-0000000000b1&appliedFrom=2026-11-01T00:00:00.000Z&appliedTo=2026-11-08T00:00:00.000Z&overdue=true&subjectKind=settings.market-setting&subjectRef=list-paging&sort=due&direction=asc&format=xlsx&columns=subject,comments&ids=' +
          ids(2) +
          '&zone=Australia/Brisbane&page=2&pageSize=25&cursor=abc&extra=1',
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe(base);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      format: 'xlsx',
      columns: 'subject,comments',
      ids: ids(2),
      zone: 'Australia/Brisbane',
      view: 'all-open',
      q: 'SR-12',
      area: 'money,people',
      risk: 'high',
      status: 'open',
      requestedBy: '0190a000-0000-7000-8000-0000000000b1',
      appliedFrom: '2026-11-01T00:00:00.000Z',
      appliedTo: '2026-11-08T00:00:00.000Z',
      overdue: 'true',
      subjectKind: 'settings.market-setting',
      subjectRef: 'list-paging',
      sort: 'due',
      direction: 'asc',
    });
  });

  it('passes 100 ids and an empty column list', async () => {
    const upstream = upstreamOk();
    await relay(config, get(`?ids=${ids(100)}&columns=`), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `${base}?columns=&ids=${encodeURIComponent(ids(100))}`,
    );
  });

  it.each([
    ['101 ids', `?ids=${ids(101)}`],
    ['an empty ids', '?ids='],
    ['an id that is not a UUID', '?ids=not-an-id'],
    ['a column that is not allowed', '?columns=subject,before'],
    ['a format that is not allowed', '?format=xls'],
    ['a zone that is a path', '?zone=../etc'],
    // A malformed filter is refused rather than dropped: dropping it would widen the file.
    ['a view that is not one', '?view=everything'],
    ['a risk that is not one', '?risk=urgent'],
    ['an author that is not an id', '?requestedBy=me'],
    ['a repeated area', '?area=money&area=people'],
    ['an applied day without a time', '?appliedFrom=2026-11-01'],
  ])('answers 400 and calls nothing for %s', async (_name, query) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the shipments export', () => {
  const path = ['ordering', 'admin', 'shipments', 'export'];
  const base = 'http://api.test/ordering/admin/shipments/export';
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/shipments/export${query}`, {
      method: 'GET',
      headers: sameOrigin,
    });
  const ids = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    ).join(',');

  it('relays the list filter, the format, the columns, the ids and the zone, and drops paging and sort', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(
        '?stage=shipped&attention=any&deliveryMethod=same_day&q=SC%204471&sellerId=0190a000-0000-7000-8000-0000000000b1&paidFrom=2026-11-01T00:00:00.000Z&paidTo=2026-11-08T00:00:00.000Z&shippedFrom=2026-11-02T00:00:00.000Z&shippedTo=2026-11-03T00:00:00.000Z&format=xlsx&columns=store,customer,sellerOrderId,shipping&ids=' +
          ids(2) +
          '&zone=Australia/Brisbane&page=2&pageSize=25&sort=total&direction=asc&limit=25&cursor=1763300000000.0190a000-0000-7000-8000-0000000000a1&extra=1',
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe(base);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      stage: 'shipped',
      attention: 'any',
      deliveryMethod: 'same_day',
      q: 'SC 4471',
      sellerId: '0190a000-0000-7000-8000-0000000000b1',
      paidFrom: '2026-11-01T00:00:00.000Z',
      paidTo: '2026-11-08T00:00:00.000Z',
      shippedFrom: '2026-11-02T00:00:00.000Z',
      shippedTo: '2026-11-03T00:00:00.000Z',
      format: 'xlsx',
      columns: 'store,customer,sellerOrderId,shipping',
      ids: ids(2),
      zone: 'Australia/Brisbane',
    });
  });

  it('passes all 14 export column ids, in the order the list shows them', async () => {
    const upstream = upstreamOk();
    const all =
      'store,customer,paid,delivery,carrier,carrierProgress,total,ready,shipped,delivered,fleet,shipping,refunded,sellerOrderId';
    const response = await relay(config, get(`?columns=${all}`), path, upstream);
    expect(response.status).toBe(200);
    expect(new URL(upstream.mock.calls[0]?.[0] as string).searchParams.get('columns')).toBe(all);
  });

  it('passes 200 ids and an empty column list', async () => {
    const upstream = upstreamOk();
    await relay(config, get(`?ids=${ids(200)}&columns=`), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `${base}?columns=&ids=${encodeURIComponent(ids(200))}`,
    );
  });

  it.each([
    ['201 ids', `?ids=${ids(201)}`],
    ['an empty ids', '?ids='],
    ['an id that is not a UUID', '?ids=not-an-id'],
    ['a repeated ids', `?ids=${ids(1)}&ids=${ids(2)}`],
    ['a column that is not allowed', '?columns=store,secret'],
    ['a repeated column', `?columns=${Array(19).fill('store').join(',')}`],
    ['a format that is not allowed', '?format=xls'],
    ['an upper case format', '?format=CSV'],
    ['a zone that is a path', '?zone=../etc'],
    ['an empty zone', '?zone='],
    ['an oversized zone', `?zone=${'A'.repeat(600)}`],
  ])('answers 400 and calls nothing for %s', async (_name, query) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('relays a file byte for byte with its type and attachment name', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0x80, 0x7f]);
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(bytes, {
          status: 200,
          headers: {
            'content-type': type,
            'content-disposition': 'attachment; filename="shipments-2026-11-16.xlsx"',
          },
        }),
      ),
    );
    const response = await relay(config, get('?format=xlsx'), path, upstream);
    expect(response.headers.get('content-type')).toBe(type);
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="shipments-2026-11-16.xlsx"',
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it('relays the too-large refusal with its details', async () => {
    const body = JSON.stringify({
      statusCode: 413,
      code: 'batch.too-large',
      details: { max: 10000, total: 12000 },
    });
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(body, { status: 413, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const response = await relay(config, get('?format=csv'), path, upstream);
    expect(response.status).toBe(413);
    expect(await response.text()).toBe(body);
  });

  it('does not relay the export as a write', async () => {
    const upstream = upstreamOk();
    expect(
      (await relay(config, post('ordering/admin/shipments/export'), path, upstream)).status,
    ).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the refunds export', () => {
  const path = ['ordering', 'admin', 'refunds', 'export'];
  const base = 'http://api.test/ordering/admin/refunds/export';
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/refunds/export${query}`, {
      method: 'GET',
      headers: sameOrigin,
    });
  const ids = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    ).join(',');

  it('relays the list filter, the format, the columns, the ids and the zone, and drops paging and sort', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(
        '?state=succeeded&reason=damaged&actor=seller&lossBearer=platform&ledger=waiting&search=Ada&sellerId=0190a000-0000-7000-8000-0000000000b1&from=2026-11-01T00:00:00.000Z&to=2026-11-08T00:00:00.000Z&format=xlsx&columns=amount,store,lossBearer,creditNote&ids=' +
          ids(2) +
          '&zone=Australia/Brisbane&page=2&pageSize=25&sort=total&direction=asc&limit=25&cursor=1763300000000.0190a000-0000-7000-8000-0000000000a1&extra=1',
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe(base);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      state: 'succeeded',
      reason: 'damaged',
      actor: 'seller',
      lossBearer: 'platform',
      ledger: 'waiting',
      search: 'Ada',
      sellerId: '0190a000-0000-7000-8000-0000000000b1',
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-11-08T00:00:00.000Z',
      format: 'xlsx',
      columns: 'amount,store,lossBearer,creditNote',
      ids: ids(2),
      zone: 'Australia/Brisbane',
    });
  });

  it('passes 200 ids and an empty column list', async () => {
    const upstream = upstreamOk();
    await relay(config, get(`?ids=${ids(200)}&columns=`), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `${base}?columns=&ids=${encodeURIComponent(ids(200))}`,
    );
  });

  it.each([
    ['201 ids', `?ids=${ids(201)}`],
    ['an empty ids', '?ids='],
    ['an id that is not a UUID', '?ids=not-an-id'],
    ['a repeated ids', `?ids=${ids(1)}&ids=${ids(2)}`],
    ['a column that is not allowed', '?columns=store,secret'],
    ['a repeated column', `?columns=${Array(16).fill('store').join(',')}`],
    ['a format that is not allowed', '?format=xls'],
    ['an upper case format', '?format=CSV'],
    ['a zone that is a path', '?zone=../etc'],
    ['an empty zone', '?zone='],
    ['an oversized zone', `?zone=${'A'.repeat(600)}`],
  ])('answers 400 and calls nothing for %s', async (_name, query) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('relays a file byte for byte with its type and attachment name', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0x80, 0x7f]);
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(bytes, {
          status: 200,
          headers: {
            'content-type': type,
            'content-disposition': 'attachment; filename="refunds-2026-11-16.xlsx"',
          },
        }),
      ),
    );
    const response = await relay(config, get('?format=xlsx'), path, upstream);
    expect(response.headers.get('content-type')).toBe(type);
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="refunds-2026-11-16.xlsx"',
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it('relays the too-large refusal with its details', async () => {
    const body = JSON.stringify({
      statusCode: 413,
      code: 'batch.too-large',
      details: { max: 10000, total: 12000 },
    });
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(body, { status: 413, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const response = await relay(config, get('?format=csv'), path, upstream);
    expect(response.status).toBe(413);
    expect(await response.text()).toBe(body);
  });

  it('does not relay the export as a write', async () => {
    const upstream = upstreamOk();
    expect(
      (await relay(config, post('ordering/admin/refunds/export'), path, upstream)).status,
    ).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the invoices export', () => {
  const path = ['ordering', 'admin', 'documents', 'export'];
  const base = 'http://api.test/ordering/admin/documents/export';
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/ordering/admin/documents/export${query}`, {
      method: 'GET',
      headers: sameOrigin,
    });
  const ids = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    ).join(',');

  it('relays the list filter, the format, the columns, the ids and the zone, and drops paging and sort', async () => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      get(
        '?kind=credit-note&q=Ada&sellerId=0190a000-0000-7000-8000-0000000000b1&from=2026-11-01T00:00:00.000Z&to=2026-11-08T00:00:00.000Z&format=xlsx&columns=documentId,store,total,reason&ids=' +
          ids(2) +
          '&zone=Australia/Brisbane&page=2&pageSize=25&sort=total&direction=asc&limit=25&cursor=1763300000000.0190a000-0000-7000-8000-0000000000a1&extra=1',
      ),
      path,
      upstream,
    );
    expect(response.status).toBe(200);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe(base);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      kind: 'credit-note',
      q: 'Ada',
      sellerId: '0190a000-0000-7000-8000-0000000000b1',
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-11-08T00:00:00.000Z',
      format: 'xlsx',
      columns: 'documentId,store,total,reason',
      ids: ids(2),
      zone: 'Australia/Brisbane',
    });
  });

  it('passes 200 ids and an empty column list', async () => {
    const upstream = upstreamOk();
    await relay(config, get(`?ids=${ids(200)}&columns=`), path, upstream);
    expect(upstream.mock.calls[0]?.[0]).toBe(
      `${base}?columns=&ids=${encodeURIComponent(ids(200))}`,
    );
  });

  it.each([
    ['201 ids', `?ids=${ids(201)}`],
    ['an empty ids', '?ids='],
    ['an id that is not a UUID', '?ids=not-an-id'],
    ['a repeated ids', `?ids=${ids(1)}&ids=${ids(2)}`],
    ['a column that is not allowed', '?columns=store,secret'],
    ['a repeated column', `?columns=${Array(16).fill('store').join(',')}`],
    ['a kind that is not allowed', '?kind=invoice'],
    ['an empty kind', '?kind='],
    ['a format that is not allowed', '?format=xls'],
    ['an upper case format', '?format=CSV'],
    ['a zone that is a path', '?zone=../etc'],
    ['an empty zone', '?zone='],
    ['an oversized zone', `?zone=${'A'.repeat(600)}`],
  ])('answers 400 and calls nothing for %s', async (_name, query) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(query), path, upstream);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('relays a file byte for byte with its type and attachment name', async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0x80, 0x7f]);
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(bytes, {
          status: 200,
          headers: {
            'content-type': type,
            'content-disposition': 'attachment; filename="credit-notes-2026-11-16.xlsx"',
          },
        }),
      ),
    );
    const response = await relay(config, get('?format=xlsx'), path, upstream);
    expect(response.headers.get('content-type')).toBe(type);
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="credit-notes-2026-11-16.xlsx"',
    );
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });

  it('relays the too-large refusal with its details', async () => {
    const body = JSON.stringify({
      statusCode: 413,
      code: 'batch.too-large',
      details: { max: 10000, total: 12000 },
    });
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(body, { status: 413, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const response = await relay(config, get('?format=csv'), path, upstream);
    expect(response.status).toBe(413);
    expect(await response.text()).toBe(body);
  });

  it('does not relay the export as a write', async () => {
    const upstream = upstreamOk();
    expect(
      (await relay(config, post('ordering/admin/documents/export'), path, upstream)).status,
    ).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('relay of the security alert super list', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const get = async (path: string) => {
    const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
      path.split('?')[0]!.split('/'),
      upstream,
    );
    return { response, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it('passes the list keys of its own and drops the rest', async () => {
    const { url } = await get(
      'security/admin/alerts/list?view=critical&severity=s1,s2&rule=sign-in-failures-ip&keyType=ip&keyValue=203.0.113.7&minEvents=5&sort=events&direction=asc&paging=prev-next&page=2&pageSize=50&x=1',
    );
    expect(url).toBe(
      'http://api.test/security/admin/alerts/list?view=critical&severity=s1%2Cs2&rule=sign-in-failures-ip&keyType=ip&keyValue=203.0.113.7&minEvents=5&sort=events&direction=asc&paging=prev-next&page=2&pageSize=50',
    );
    const bad = await get('security/admin/alerts/list?view=other&minEvents=0&pageSize=500');
    expect(bad.url).toBe('http://api.test/security/admin/alerts/list');
  });

  it('passes the filters of the audit log, and refuses a malformed one instead of widening the list', async () => {
    const query =
      `view=money&q=refund&from=2026-12-01T00:00:00Z&to=2026-12-31T00:00:00.000Z&actor=${ID}` +
      `&actorType=account&module=wallet&area=money&action=wallet.admin-credit.issued&seller=${ID}` +
      `&targetType=wallet.credit&target=${ID}&request=request-0001&sort=occurred&direction=asc` +
      '&paging=pages&page=2&pageSize=25';
    const { url } = await get(`security/admin/audit-log?${query}&x=1`);
    expect(decodeURIComponent(url!)).toBe(`http://api.test/security/admin/audit-log?${query}`);
    for (const bad of ['view=other', 'actor=Sara', 'from=yesterday', 'request=short', 'area=A b']) {
      const { response, url: none } = await get(`security/admin/audit-log?${bad}`);
      expect([bad, response.status, none]).toEqual([bad, 400, undefined]);
    }
  });

  it('passes the filters of the audit checks, and refuses a malformed one', async () => {
    const query =
      'view=problems&q=48213&from=2026-12-01T00:00:00Z&kind=full&result=problem-found' +
      '&copy=not-set-up&finding=row-mismatch&severity=s1&startedBy=person&sort=findings' +
      '&direction=asc&paging=pages&page=2&pageSize=25';
    const { url } = await get(`security/admin/audit-integrity/checks?${query}&x=1`);
    expect(decodeURIComponent(url!)).toBe(
      `http://api.test/security/admin/audit-integrity/checks?${query}`,
    );
    for (const bad of ['view=other', 'kind=quick', 'result=ok', 'severity=s4', 'finding=A b']) {
      const { response, url: none } = await get(`security/admin/audit-integrity/checks?${bad}`);
      expect([bad, response.status, none]).toEqual([bad, 400, undefined]);
    }
  });

  it('passes the filters of the backup runs, and refuses a malformed file instead of widening it', async () => {
    const query =
      'view=failed&outcome=failed&startedBy=person&from=2026-12-01T00:00:00Z&sort=size&direction=asc';
    const { url } = await get(
      `security/admin/backups?${query}&paging=pages&page=2&pageSize=25&x=1`,
    );
    expect(decodeURIComponent(url!)).toBe(
      `http://api.test/security/admin/backups?${query}&paging=pages&page=2&pageSize=25`,
    );
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const file = await get(
      `security/admin/backups/export?format=xlsx&columns=step,size&ids=${ids}&${query}`,
    );
    expect(file.url).toContain(`ids=${encodeURIComponent(ids)}`);
    for (const bad of ['view=other', 'columns=secret', `ids=${ids},${ID}`, 'startedBy=x']) {
      const { response, url: none } = await get(`security/admin/backups/export?format=csv&${bad}`);
      expect([bad.slice(0, 20), response.status, none]).toEqual([bad.slice(0, 20), 400, undefined]);
    }
  });

  it('refuses a malformed issuer-request export filter or 201 ids instead of widening the file', async () => {
    const many = Array.from({ length: 201 }, () => ID).join(',');
    for (const query of [
      `ids=${many}`,
      'sellerId=nope',
      'sellerId=',
      'q=nope',
      'type=Not%20A%20Code',
      'view=other',
      'from=2026-13',
      'to=x',
      'sort=x',
      'direction=up',
      'format=pdf',
      'columns=secret',
    ]) {
      const prefix = query.startsWith('format=') ? '' : 'format=csv&';
      const bad = await get(`certification/admin/issuer-requests/export?${prefix}${query}`);
      expect([query.slice(0, 20), bad.response.status]).toEqual([query.slice(0, 20), 400]);
      expect(bad.url).toBeUndefined();
    }
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const { url } = await get(`certification/admin/issuer-requests/export?format=csv&ids=${ids}`);
    expect(url).toContain(`ids=${encodeURIComponent(ids)}`);
    // No optional column shown: the empty list goes through (the file has its fixed columns).
    const none = await get(
      `certification/admin/issuer-requests/export?format=csv&columns=&ids=${ID}`,
    );
    expect(none.response.status).not.toBe(400);
    expect(none.url).toContain('columns=');
  });

  // BUG-004: the summary was missing, so the critical-alert badge on every page got a 404.
  it('relays the security summary, the on-call view and one alert, and refuses what is not listed', async () => {
    for (const path of [
      'security/admin/summary',
      'security/admin/on-call',
      'security/admin/audit-log/filters',
      `security/admin/audit-log/${ID}`,
      'security/admin/audit-integrity',
      `security/admin/audit-integrity/checks/${ID}`,
      'security/admin/backups/status',
      `security/admin/alerts/${ID}`,
    ]) {
      expect([path, (await get(path)).response.status]).toEqual([path, 200]);
    }
    for (const path of [
      'security/admin/alerts/not-an-id',
      'security/admin/rules',
      `security/admin/alerts/${ID}/delete`,
    ]) {
      expect([path, (await get(path)).response.status]).toEqual([path, 404]);
    }
  });

  it('refuses the two alert acts as reads (they are POSTs)', async () => {
    for (const verb of ['acknowledge', 'resolve']) {
      expect((await get(`security/admin/alerts/${ID}/${verb}`)).response.status).toBe(404);
    }
  });

  it('relays 200 selected ids whole and refuses a malformed filter instead of widening the file', async () => {
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const { url } = await get(`security/admin/alerts/export?format=csv&ids=${ids}`);
    expect(url).toContain(`ids=${encodeURIComponent(ids)}`);
    const bad = await get('security/admin/alerts/export?format=csv&view=other');
    expect(bad.response.status).toBe(400);
    expect(bad.url).toBeUndefined();
  });

  it('refuses a malformed certificate-queue export filter or 201 ids instead of widening the file', async () => {
    const many = Array.from({ length: 201 }, () => ID).join(',');
    for (const query of [
      `ids=${many}`,
      'sellerId=nope',
      'q=nope',
      'type=Not%20A%20Code',
      'view=other',
      'kind=other',
      'sellerId=',
      'from=2026-13',
      'to=x',
      'sort=x',
      'direction=up',
    ]) {
      const bad = await get(`certification/admin/seller-certificates/export?format=csv&${query}`);
      expect([query.slice(0, 20), bad.response.status]).toEqual([query.slice(0, 20), 400]);
      expect(bad.url).toBeUndefined();
    }
    for (const query of ['format=pdf', 'format=csv&columns=secret']) {
      const bad = await get(`certification/admin/seller-certificates/export?${query}`);
      expect([query, bad.response.status]).toEqual([query, 400]);
      expect(bad.url).toBeUndefined();
    }
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const { url } = await get(
      `certification/admin/seller-certificates/export?format=csv&ids=${ids}`,
    );
    expect(url).toContain(`ids=${encodeURIComponent(ids)}`);
  });
});

describe('relay of the review moderation super list', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const get = async (path: string) => {
    const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
      path.split('?')[0]!.split('/'),
      upstream,
    );
    return { response, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it('passes the list keys of its own and drops the rest', async () => {
    const { url } = await get(
      `reviews/admin/moderation/list?view=reported&minRating=2&sellerId=${ID}&reportReason=abusive&sort=rating&direction=asc&paging=prev-next&page=2&pageSize=50&x=1`,
    );
    expect(url).toBe(
      `http://api.test/reviews/admin/moderation/list?view=reported&minRating=2&sellerId=${ID}&reportReason=abusive&sort=rating&direction=asc&paging=prev-next&page=2&pageSize=50`,
    );
    const bad = await get('reviews/admin/moderation/list?view=other&minRating=9&pageSize=500');
    expect(bad.url).toBe('http://api.test/reviews/admin/moderation/list');
  });

  it('passes the export keys and keeps the single-review route apart', async () => {
    const { url } = await get(
      `reviews/admin/moderation/export?format=xlsx&columns=review-id,signals&ids=${ID}&view=held&x=1`,
    );
    expect(url).toBe(
      `http://api.test/reviews/admin/moderation/export?format=xlsx&columns=review-id%2Csignals&ids=${ID}&view=held`,
    );
    const one = await get(`reviews/admin/moderation/${ID}`);
    expect(one.url).toBe(`http://api.test/reviews/admin/moderation/${ID}`);
  });

  it('relays 200 selected ids whole and refuses a malformed filter instead of widening the file', async () => {
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const { url } = await get(`reviews/admin/moderation/export?format=csv&ids=${ids}`);
    expect(url).toContain(`ids=${encodeURIComponent(ids)}`);
    const bad = await get(`reviews/admin/moderation/export?format=csv&view=other`);
    expect(bad.response.status).toBe(400);
    expect(bad.url).toBeUndefined();
  });
});

describe('relay of the phase 4 money and account exports (strict queries)', () => {
  const ID = '0190a000-0000-7000-8000-0000000000a1';
  const get = async (path: string) => {
    const upstream = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
      path.split('?')[0]!.split('/'),
      upstream,
    );
    return { response, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it.each([
    'commission-payouts/admin/payouts/export',
    'commission-payouts/admin/disputes/export',
    'wallet/admin/credit-requests/export',
    'customers/admin/deletion-requests/export',
    'blog/admin/posts/export',
  ])(
    '%s relays 200 ids whole and refuses a malformed value instead of widening the file',
    async (target) => {
      const ids = Array.from({ length: 200 }, () => ID).join(',');
      const { url } = await get(`${target}?format=csv&ids=${ids}`);
      expect(url).toContain(`ids=${encodeURIComponent(ids)}`);

      const tooMany = Array.from({ length: 201 }, () => ID).join(',');
      for (const query of [
        'format=csv&ids=x',
        `format=csv&ids=${tooMany}`,
        'format=csv&status=bogus',
        'format=pdf',
      ]) {
        const bad = await get(`${target}?${query}`);
        expect([query, bad.response.status]).toEqual([query, 400]);
        expect(await bad.response.json()).toMatchObject({ code: 'validation.failed' });
        expect(bad.url).toBeUndefined();
      }
    },
  );

  it.each([
    'commission-payouts/admin/sellers/:id/ledger/export',
    'commission-payouts/admin/sellers/:id/payout-holds/export',
  ])('%s (a seller page export) is strict by its template', async (template) => {
    const SELLER = '0190a000-0000-7000-8000-0000000000b2';
    const target = template.replace(':id', SELLER);
    const ids = Array.from({ length: 200 }, () => ID).join(',');
    const sort = template.includes('ledger') ? 'occurred' : 'placed';
    const { url } = await get(`${target}?format=csv&ids=${ids}&sort=${sort}`);
    expect(url).toContain(`/${SELLER}/`);
    expect(url).toContain(`ids=${encodeURIComponent(ids)}`);

    const tooMany = Array.from({ length: 201 }, () => ID).join(',');
    for (const query of [
      'format=csv&ids=x',
      `format=csv&ids=${tooMany}`,
      'format=csv&sort=bogus',
      'format=pdf',
    ]) {
      const bad = await get(`${target}?${query}`);
      expect([query, bad.response.status]).toEqual([query, 400]);
      expect(bad.url).toBeUndefined();
    }
  });

  it.each([
    'commission-payouts/admin/ledger/export',
    'commission-payouts/admin/sellers/0190a000-0000-7000-8000-0000000000b2/ledger/export',
  ])('%s takes every optional column of the panel', async (target) => {
    const columns = 'occurred,order-line,rate,base,reward,source,entry-id';
    const { response, url } = await get(`${target}?format=csv&columns=${columns}&ids=${ID}`);
    expect(response.status).toBe(200);
    expect(url).toContain(`columns=${encodeURIComponent(columns)}`);
  });

  it('relays the filters of the Ledger page, and never drops its seller or order', async () => {
    const list = 'commission-payouts/admin/ledger';
    for (const target of [list, `${list}/export`]) {
      const { url } = await get(
        `${target}?sellerId=${ID}&q=MP-7K3D-9QXA&search=Halal&kind=sale&side=credit&minAmount=100`,
      );
      expect(Object.fromEntries(new URL(url ?? '').searchParams)).toEqual({
        sellerId: ID,
        q: 'MP-7K3D-9QXA',
        search: 'Halal',
        kind: 'sale',
        side: 'credit',
        minAmount: '100',
      });
      for (const query of ['sellerId=me', 'q=everything']) {
        const bad = await get(`${target}?${query}`);
        expect([query, bad.response.status]).toEqual([query, 400]);
        expect(bad.url).toBeUndefined();
      }
    }
  });

  it('refuses a malformed Ledger export instead of widening the file', async () => {
    const target = 'commission-payouts/admin/ledger/export';
    const ids = (count: number) => Array.from({ length: count }, () => ID).join(',');
    expect((await get(`${target}?format=csv&ids=${ids(200)}`)).url).toContain(
      `ids=${encodeURIComponent(ids(200))}`,
    );
    for (const query of ['ids=x', `ids=${ids(201)}`, 'kind=bogus', 'search=a', 'format=pdf']) {
      const bad = await get(`${target}?${query}`);
      expect([query, bad.response.status]).toEqual([query, 400]);
      expect(bad.url).toBeUndefined();
    }
  });

  it('refuses a Credit requests export by an unknown requester instead of dropping the filter', async () => {
    const bad = await get('wallet/admin/credit-requests/export?format=csv&requestedBy=ME');
    expect(bad.response.status).toBe(400);
    expect(bad.url).toBeUndefined();
  });
});

describe('relay of the dashboard report download', () => {
  const get = async (query: string, method = 'GET') => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('a,b\n', { headers: { 'content-type': 'text/csv' } })),
    );
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/reporting/admin/daily/export${query}`, {
        method,
        headers: sameOrigin,
      }),
      ['reporting', 'admin', 'daily', 'export'],
      upstream,
    );
    return { response, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it('relays a preset and a custom range with the format', async () => {
    expect((await get('?period=7d&format=csv')).url).toBe(
      'http://api.test/reporting/admin/daily/export?period=7d&format=csv',
    );
    const custom = await get('?period=custom&from=2026-09-01&to=2026-11-23&format=xlsx');
    expect(custom.response.status).toBe(200);
    expect(custom.url).toBe(
      'http://api.test/reporting/admin/daily/export?period=custom&from=2026-09-01&to=2026-11-23&format=xlsx',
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
    expect(lone.url).toBe('http://api.test/reporting/admin/daily/export?period=custom&format=csv');
  });

  it('drops a key it does not know', async () => {
    expect((await get('?period=7d&format=csv&extra=1')).url).toBe(
      'http://api.test/reporting/admin/daily/export?period=7d&format=csv',
    );
  });

  it('is a read: no other method reaches it', async () => {
    expect((await get('?period=7d&format=csv', 'POST')).url).toBeUndefined();
  });
});

describe('relay of the tax report and its file', () => {
  const REPORT = 'reporting/admin/tax-report';
  const send = async (path: string, method = 'GET') => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, { method, headers: sameOrigin }),
      path.split('?')[0]?.split('/') ?? [],
      upstream,
    );
    return { status: response.status, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it.each([
    REPORT,
    `${REPORT}?period=last-quarter`,
    `${REPORT}?period=custom&from=2026-09-01&to=2026-11-23`,
    `${REPORT}/export?period=quarter&format=xlsx`,
  ])('relays GET %s', async (path) => {
    expect(await send(path)).toEqual({ status: 200, url: `http://api.test/${path}` });
  });

  it.each([
    `${REPORT}?period=30d`,
    `${REPORT}?period=custom&from=2026-9-1&to=2026-11-23`,
    `${REPORT}/export?period=month&format=pdf`,
  ])('refuses GET %s instead of reading the default', async (path) => {
    expect(await send(path)).toEqual({ status: 400, url: undefined });
  });
});

describe('relay of the delivery cost report and its file', () => {
  const REPORT = 'reporting/admin/delivery-report';
  const send = async (path: string, method = 'GET') => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, { method, headers: sameOrigin }),
      path.split('?')[0]?.split('/') ?? [],
      upstream,
    );
    return { status: response.status, url: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it.each([
    `${REPORT}?period=30d`,
    `${REPORT}?period=custom&from=2026-09-01&to=2026-11-23`,
    `${REPORT}/export?breakdown=store&period=month&format=xlsx`,
  ])('relays GET %s', async (path) => {
    expect(await send(path)).toEqual({ status: 200, url: `http://api.test/${path}` });
  });

  it.each([
    `${REPORT}?period=year`,
    `${REPORT}?period=custom&from=2026-9-1&to=2026-11-23`,
    `${REPORT}/export?breakdown=buyer&period=7d`,
    `${REPORT}/export?breakdown=store&breakdown=day`,
    `${REPORT}/export?period=7d&format=pdf`,
  ])('refuses GET %s instead of reading the default', async (path) => {
    expect(await send(path)).toEqual({ status: 400, url: undefined });
  });

  it('is a read: no other method reaches it, nor any other path under it', async () => {
    expect((await send(REPORT, 'POST')).url).toBeUndefined();
    expect((await send(`${REPORT}/export`, 'DELETE')).url).toBeUndefined();
    expect((await send(`${REPORT}/losses`)).url).toBeUndefined();
  });
});

describe('relay of the Offer review queue (risk-based Offer approval slice 5)', () => {
  const id = '0190a000-0000-7000-8000-0000000000d1';
  const sendOffer = async (method: string, path: string, body = '{}') => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body }),
      }),
      path.split('?')[0]?.split('/') ?? [],
      upstream,
    );
    return { status: response.status, upstream };
  };

  it.each([
    'catalog/admin/offer-changes',
    'catalog/admin/offer-changes/export',
    'catalog/admin/offer-review/stops',
    'catalog/admin/offer-review/category-flags',
    `catalog/admin/offer-changes/${id}`,
    `catalog/admin/sellers/${id}/review-standing`,
    `sellers/admin/${id}/offer-review`,
  ])('relays GET %s', async (path) => {
    expect((await sendOffer('GET', path)).status).toBe(200);
  });

  it.each([
    ['POST', `catalog/admin/offer-changes/${id}/approve`],
    ['POST', `catalog/admin/offer-changes/${id}/request-changes`],
    ['POST', `catalog/admin/offer-changes/${id}/reject`],
    ['PUT', `sellers/admin/${id}/offer-review/trusted`],
    ['PUT', `sellers/admin/${id}/offer-review/full-review`],
    ['PUT', `sellers/admin/${id}/offer-review/stop`],
    ['PUT', `catalog/admin/categories/${id}/offer-review`],
    ['PUT', `catalog/admin/categories/${id}/offer-review-stop`],
  ])('relays %s %s', async (method, path) => {
    expect((await sendOffer(method, path)).status).toBe(200);
  });

  it.each([
    ['PUT', `catalog/admin/offer-changes/${id}/approve`],
    ['POST', `catalog/admin/offer-changes/${id}/withdraw`],
    ['POST', 'catalog/admin/offer-changes/nope/approve'],
    ['POST', 'catalog/admin/offer-changes'],
    ['POST', `sellers/admin/${id}/offer-review/stop`],
    ['PUT', `sellers/admin/${id}/offer-review`],
    ['DELETE', `catalog/admin/categories/${id}/offer-review`],
  ])('refuses %s %s without calling the API', async (method, path) => {
    const { status, upstream } = await sendOffer(method, path);
    expect(status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the offer-changes list keys in their shapes, and drops the rest', async () => {
    const from = '2026-11-01T00:00:00Z';
    const { upstream } = await sendOffer(
      'GET',
      `catalog/admin/offer-changes?reasons=handling,review-all&sellerId=${id}&categoryId=${id}&submittedFrom=${from}&submittedTo=${from}&q=oil&page=2&pageSize=25&paging=pages&sort=submitted&direction=desc&x=1`,
    );
    const asked = new URL(upstream.mock.calls[0]?.[0] as string).searchParams;
    expect(Object.fromEntries(asked)).toEqual({
      reasons: 'handling,review-all',
      sellerId: id,
      categoryId: id,
      submittedFrom: from,
      submittedTo: from,
      q: 'oil',
      page: '2',
      pageSize: '25',
      paging: 'pages',
      sort: 'submitted',
      direction: 'desc',
    });
    const bad = await sendOffer(
      'GET',
      'catalog/admin/offer-changes?reasons=halal&sellerId=nope&limit=99&sort=name&direction=up',
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/offer-changes');
    const keyset = await sendOffer('GET', `catalog/admin/offer-changes?afterId=${id}&limit=50`);
    expect(keyset.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/offer-changes?afterId=${id}&limit=50`,
    );
  });

  it('keeps the offer-changes paging inside what the API takes (1 to 50 rows, any page)', async () => {
    const ok = await sendOffer('GET', 'catalog/admin/offer-changes?page=1093&pageSize=50');
    expect(ok.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/offer-changes?page=1093&pageSize=50',
    );
    for (const query of ['page=100000', 'pageSize=51', 'pageSize=100', 'page=1e3', 'page=0']) {
      const bad = await sendOffer('GET', `catalog/admin/offer-changes?${query}`);
      expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/offer-changes');
    }
  });

  it.each([
    ['GET', 'catalog/admin/offer-post-reviews'],
    ['GET', 'catalog/admin/offer-post-reviews/export'],
    ['GET', `catalog/admin/offer-post-reviews/${id}`],
    ['POST', `catalog/admin/offer-post-reviews/${id}/approve`],
    ['POST', `catalog/admin/offer-post-reviews/${id}/take-down`],
    ['POST', 'catalog/admin/offer-post-reviews/bulk-approve'],
  ])('relays the post-publication review route %s %s (slice 6)', async (method, path) => {
    expect((await sendOffer(method, path)).status).toBe(200);
  });

  it.each([
    ['GET', 'catalog/admin/diet-reviews'],
    ['GET', 'catalog/admin/diet-reviews/export'],
    ['GET', `catalog/admin/diet-reviews/${id}`],
    ['POST', `catalog/admin/diet-reviews/${id}/approve`],
    ['POST', `catalog/admin/diet-reviews/${id}/reject`],
    ['POST', 'catalog/admin/diet-reviews/bulk-approve'],
  ])('relays the Diet review route %s %s (DA3)', async (method, path) => {
    expect((await sendOffer(method, path)).status).toBe(200);
  });

  it.each([
    ['PUT', `catalog/admin/diet-reviews/${id}/approve`],
    ['POST', 'catalog/admin/diet-reviews/nope/reject'],
    ['POST', 'catalog/admin/diet-reviews/bulk-reject'],
    ['POST', 'catalog/admin/diet-reviews'],
    ['DELETE', `catalog/admin/diet-reviews/${id}`],
  ])('refuses the Diet review route %s %s without calling the API', async (method, path) => {
    const { status, upstream } = await sendOffer(method, path);
    expect(status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the Diet review filters and drops a value the API would refuse', async () => {
    upstreamOk();
    const good =
      'status=rejected&reasons=legal-claim,sample&scope=seller&q=rice&sort=decided&direction=desc&page=2&pageSize=50&paging=pages';
    const ok = await sendOffer('GET', `catalog/admin/diet-reviews?${good}`);
    expect(ok.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/diet-reviews?status=rejected&reasons=legal-claim%2Csample' +
        '&scope=seller&q=rice&page=2&pageSize=50&paging=pages&sort=decided&direction=desc',
    );
    for (const query of [
      'status=closed',
      'reasons=nope',
      'scope=all',
      'pageSize=51',
      'page=100000',
    ]) {
      const bad = await sendOffer('GET', `catalog/admin/diet-reviews?${query}`);
      expect(bad.upstream.mock.calls[0]?.[0]).toBe('http://api.test/catalog/admin/diet-reviews');
    }
  });

  it.each([
    ['PUT', `catalog/admin/offer-post-reviews/${id}/approve`],
    ['POST', `catalog/admin/offer-post-reviews/${id}/reject`],
    ['POST', 'catalog/admin/offer-post-reviews/nope/take-down'],
    ['POST', 'catalog/admin/offer-post-reviews/bulk-take-down'],
    ['POST', 'catalog/admin/offer-post-reviews'],
    ['DELETE', `catalog/admin/offer-post-reviews/${id}`],
  ])(
    'refuses the post-publication review route %s %s without calling the API',
    async (method, path) => {
      const { status, upstream } = await sendOffer(method, path);
      expect(status).toBe(404);
      expect(upstream).not.toHaveBeenCalled();
    },
  );

  it('passes the post-publication list and export keys in their shapes, and drops the rest', async () => {
    const from = '2026-11-01T00:00:00Z';
    const { upstream } = await sendOffer(
      'GET',
      `catalog/admin/offer-post-reviews?status=taken-down&reasons=sample,price-recheck-outside&sellerId=${id}&categoryId=${id}&openedFrom=${from}&openedTo=${from}&q=oil&page=2&pageSize=25&paging=pages&sort=decided&direction=desc&note=x`,
    );
    expect(Object.fromEntries(new URL(upstream.mock.calls[0]?.[0] as string).searchParams)).toEqual(
      {
        status: 'taken-down',
        reasons: 'sample,price-recheck-outside',
        sellerId: id,
        categoryId: id,
        openedFrom: from,
        openedTo: from,
        q: 'oil',
        page: '2',
        pageSize: '25',
        paging: 'pages',
        sort: 'decided',
        direction: 'desc',
      },
    );
    const bad = await sendOffer(
      'GET',
      'catalog/admin/offer-post-reviews?status=closed&reasons=probation&sellerId=nope&page=100000&pageSize=51&sort=submitted',
    );
    expect(bad.upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/offer-post-reviews',
    );
    const file = await sendOffer(
      'GET',
      `catalog/admin/offer-post-reviews/export?format=xlsx&status=all&reasons=sample&openedTo=${from}&sort=opened&page=2`,
    );
    expect(file.upstream.mock.calls[0]?.[0]).toBe(
      `http://api.test/catalog/admin/offer-post-reviews/export?format=xlsx&status=all&reasons=sample&openedTo=${encodeURIComponent(from)}`,
    ); // The preview mark's reason, alone and with all four others (slice 7b).
    const all =
      'sample,price-no-reference,price-reference-unavailable,price-recheck-outside,preview-contact-text';
    for (const reasons of ['preview-contact-text', all]) {
      const marked = await sendOffer('GET', `catalog/admin/offer-post-reviews?reasons=${reasons}`);
      expect(marked.upstream.mock.calls[0]?.[0]).toBe(
        `http://api.test/catalog/admin/offer-post-reviews?reasons=${encodeURIComponent(reasons)}`,
      );
    }
  });

  it.each(['catalog/admin/review-queue', 'catalog/admin/review-queue/export'])(
    'passes the first-publication reason and category filters of %s, in their shapes',
    async (path) => {
      const ok = await sendOffer(
        'GET',
        `${path}?kind=offer-first-publication&reasons=certificate-badge,handling&categoryId=${id}`,
      );
      const asked = new URL(ok.upstream.mock.calls[0]?.[0] as string).searchParams;
      expect(Object.fromEntries(asked)).toEqual({
        kind: 'offer-first-publication',
        reasons: 'certificate-badge,handling',
        categoryId: id,
      });
      // An unknown reason or a category that is not an id is dropped, never forwarded.
      const bad = await sendOffer('GET', `${path}?reasons=halal&categoryId=nope`);
      expect(bad.upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${path}`);
    },
  );

  it("lists the same review reasons as the API's policy (a new reason must reach the filter)", async () => {
    const policy = readFileSync(
      new URL('../../../api/src/modules/catalog/domain/offer-review-policy.ts', import.meta.url),
      'utf8',
    );
    const block = /export const OFFER_REVIEW_REASONS = \[([^\]]*)\] as const/.exec(policy)?.[1];
    expect(block).toBeDefined();
    const codes = [...(block ?? '').matchAll(/'([a-z-]+)'/g)].map((match) => match[1] as string);
    expect(codes.length).toBeGreaterThan(0);
    // The admin's own list (chips and filter options) has exactly these codes.
    expect([...REVIEW_REASONS]).toEqual(codes);
    // Every code passes the BFF filter alone on both lists, and all of them pass together.
    for (const path of ['catalog/admin/offer-changes', 'catalog/admin/review-queue']) {
      for (const reasons of [...codes, codes.join(',')]) {
        const sent = await sendOffer('GET', `${path}?reasons=${reasons}`);
        const asked = new URL(sent.upstream.mock.calls[0]?.[0] as string).searchParams;
        expect(asked.get('reasons')).toBe(reasons);
      }
    }
  });

  it('passes the offer-changes export keys and never the sort or the page', async () => {
    const { upstream } = await sendOffer(
      'GET',
      'catalog/admin/offer-changes/export?format=xlsx&reasons=probation&q=oil&sort=submitted&page=3',
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(
      'http://api.test/catalog/admin/offer-changes/export?format=xlsx&reasons=probation&q=oil',
    );
  });
});

describe('relay of the delivery costs list and export', () => {
  const FLEET_SELLER = '0190a000-0000-7000-8000-0000000000b1';
  const CURSOR = '1763300000000.0190a000-0000-7000-8000-0000000000aa';
  const get = (target: string, query: string) =>
    new Request(`http://admin.localhost:3002/api/${target}${query}`, {
      method: 'GET',
      headers: sameOrigin,
    });
  const sentTo = async (path: string[], query: string) => {
    const upstream = upstreamOk();
    const response = await relay(config, get(path.join('/'), query), path, upstream);
    return { response, upstream };
  };
  const LIST = ['ordering', 'admin', 'delivery-costs'];
  const EXPORT = [...LIST, 'export'];

  it('forwards the tab, the filters, the dates and the paging of the list, and drops other keys', async () => {
    const q =
      'page=2&pageSize=25&sort=margin&direction=asc&tab=cost-over-cap&deliveryMethod=same_day' +
      `&fleet=zoom2u&search=Cedar+Lane&sellerId=${FLEET_SELLER}` +
      '&paidFrom=2026-11-16T14%3A00%3A00.000Z&paidTo=2026-11-17T14%3A00%3A00.000Z';
    const { response, upstream } = await sentTo(LIST, `?${q}&x=1&stage=shipped`);
    expect(response.status).toBe(200);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe('http://api.test/ordering/admin/delivery-costs');
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(new URLSearchParams(q)),
    );
  });

  it('forwards the Previous and next mode: limit, cursor and an exact q', async () => {
    const { upstream } = await sentTo(LIST, `?limit=25&cursor=${CURSOR}&q=MP-7K3D-9QXA`);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: '25',
      cursor: CURSOR,
      q: 'MP-7K3D-9QXA',
    });
  });

  it('drops a value out of shape instead of forwarding it', async () => {
    const { upstream } = await sentTo(
      LIST,
      '?fleet=nope&sort=total&tab=ready&deliveryMethod=pickup',
    );
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(Object.fromEntries(url.searchParams)).toEqual({});
  });

  it('relays the export with the filter, the format, the columns, the ids and the zone, and drops paging and sort', async () => {
    const ids = '0190a000-0000-7000-8000-000000000001,0190a000-0000-7000-8000-000000000002';
    const columns =
      'store,customer,paid,delivery,fleet,fleetPrice,margin,buyerPaid,fallback,absorbed,fees,net,overCap,sellerOrderId';
    const { response, upstream } = await sentTo(
      EXPORT,
      `?tab=in-progress&fleet=auspost&format=xlsx&columns=${columns}&ids=${ids}&zone=Australia/Brisbane&page=2&sort=margin&limit=25`,
    );
    expect(response.status).toBe(200);
    const url = new URL(upstream.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe('http://api.test/ordering/admin/delivery-costs/export');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tab: 'in-progress',
      fleet: 'auspost',
      format: 'xlsx',
      columns,
      ids,
      zone: 'Australia/Brisbane',
    });
  });

  it.each(['?ids=not-an-id', '?columns=store,unknown', '?format=pdf', '?zone=%3Cscript%3E'])(
    'refuses a malformed export key %s with 400, never widening the file',
    async (query) => {
      const { response, upstream } = await sentTo(EXPORT, query);
      expect(response.status).toBe(400);
      expect(upstream).not.toHaveBeenCalled();
    },
  );
});

describe('relay of the Deliveries list and its file (delivery cost report)', () => {
  const LIST = 'reporting/admin/deliveries';
  const FILTER =
    'tab=loss&search=Cedar&deliveryMethod=same_day&fleet=zoom2u&courier=uber_direct&state=QLD' +
    '&freeDelivery=threshold&costStatus=known&sellerId=0190a000-0000-7000-8000-0000000000b1' +
    '&from=2026-12-01&to=2026-12-24';
  const ID = '0190a000-0000-7000-8000-000000000001';
  const ask = async (target: string, query: string) => {
    const upstream = upstreamOk();
    const request = new Request(`http://admin.localhost:3002/api/${target}?${query}`, {
      headers: sameOrigin,
    });
    const response = await relay(config, request, target.split('/'), upstream);
    return { status: response.status, sent: upstream.mock.calls[0]?.[0] as string | undefined };
  };

  it.each([
    [LIST, `page=2&pageSize=25&sort=result&direction=asc&${FILTER}`],
    [
      LIST,
      `cursor=1763300000000.${ID}&limit=25&courier=not-recorded&state=not-recorded&costStatus=confirmed`,
    ],
    [
      `${LIST}/export`,
      `format=xlsx&columns=reference,courierPrice,otherInvoiceCharges,courierCost,result&ids=${Array(200).fill(ID).join()}&zone=Australia/Brisbane&${FILTER}`,
    ],
  ])('relays %s whole', async (target, query) => {
    const { status, sent } = await ask(target, query);
    expect(status).toBe(200);
    const url = new URL(sent!);
    expect(url.pathname).toBe(`/${target}`);
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(new URLSearchParams(query)),
    );
  });

  it.each([
    [LIST, 'tab=ready'],
    [LIST, 'costStatus=settled'],
    [LIST, 'from=yesterday'],
    [LIST, 'sort=total'],
    [`${LIST}/export`, 'courier=bike'],
    [`${LIST}/export`, 'columns=net'],
    [`${LIST}/export`, `ids=${ID},nope`],
  ])('refuses %s?%s instead of answering a wider list', async (target, query) => {
    expect(await ask(target, query)).toEqual({ status: 400, sent: undefined });
  });
});

describe('relay of the language publish gate (languages, phase 10)', () => {
  const signOff = '0190a000-0000-7000-8000-000000000001';
  const send = (target: string, body = '{}') =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'POST',
      headers: sameOrigin,
      body,
    });
  const get = (target: string) =>
    new Request(`http://admin.localhost:3002/api/${target}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const path = (target: string) => target.split('/');

  it('relays the gate read, the sign-off file, and the four writes of one language', async () => {
    const upstream = upstreamOk();
    for (const target of [
      'languages/admin/languages/fa/gate',
      'languages/admin/languages/fa/turn-off-impact',
      `languages/admin/legal-sign-offs/${signOff}/file`,
    ]) {
      expect((await relay(config, get(target), path(target), upstream)).status).toBe(200);
    }
    for (const target of [
      ...['publish', 'turn-off', 'native-review'].map((a) => `languages/admin/languages/fa/${a}`),
      'languages/admin/legal-sign-offs',
    ]) {
      expect((await relay(config, send(target), path(target), upstream)).status).toBe(200);
    }
    expect(upstream).toHaveBeenCalledTimes(7);
  });

  it('relays the three places of a language, its panels and the translators (ADR-0068)', async () => {
    const upstream = upstreamOk();
    const account = signOff;
    for (const target of [
      'languages/admin/language-surfaces',
      'languages/admin/translator-scopes',
      'languages/admin/languages/fa/panels/seller-panel/gate',
      'languages/admin/languages/fa/panels/admin-panel/gate',
    ]) {
      expect((await relay(config, get(target), path(target), upstream)).status).toBe(200);
    }
    for (const target of [
      'languages/admin/languages/fa/panels/seller-panel/pages-seen',
      'languages/admin/languages/fa/panels/admin-panel/publish',
      'languages/admin/languages/fa/panels/seller-panel/turn-off',
      `languages/admin/translator-scopes/${account}`,
      `languages/admin/translator-scopes/${account}/remove`,
    ]) {
      expect((await relay(config, send(target), path(target), upstream)).status).toBe(200);
      const plain = post(target, { host: 'admin.localhost:3002' });
      expect((await relay(config, plain, path(target), upstream)).status).toBe(403);
    }
    expect(upstream).toHaveBeenCalledTimes(9);
    // The site has routes of its own; the texts of a panel are not this page's to read.
    for (const target of [
      'languages/admin/languages/fa/panels/site/gate',
      'languages/admin/languages/FA/panels/seller-panel/gate',
      'languages/admin/translator-scopes/me',
      'languages/admin/panel-texts/fa',
    ]) {
      expect((await relay(config, get(target), path(target), upstream)).status).toBe(404);
      expect((await relay(config, send(target), path(target), upstream)).status).toBe(404);
    }
    expect(upstream).toHaveBeenCalledTimes(9);
  });

  it('passes the place of a history, and drops one it does not know', async () => {
    const upstream = upstreamOk();
    const target = 'languages/admin/languages/fa/history';
    for (const query of ['?surface=seller-panel&page=2', '?surface=shop']) {
      await relay(config, get(`${target}${query}`), path(target), upstream);
    }
    expect(
      upstream.mock.calls.map(([url]) => (url instanceof Request ? url.url : String(url))),
    ).toEqual([`http://api.test/${target}?surface=seller-panel`, `http://api.test/${target}`]);
  });

  it('refuses a malformed language or sign-off id, and a write without the same origin', async () => {
    const upstream = upstreamOk();
    for (const target of [
      'languages/admin/languages/FA/gate',
      'languages/admin/legal-sign-offs/nope/file',
      `languages/admin/legal-sign-offs/${signOff}`,
      'languages/admin/legal-sign-offs',
      // A sign-off per language and page was replaced by one for the site.
      `languages/admin/languages/fa/legal-sign-offs/${signOff}/file`,
    ]) {
      expect((await relay(config, get(target), path(target), upstream)).status).toBe(404);
    }
    const publish = 'languages/admin/languages/persian/publish';
    expect((await relay(config, send(publish), path(publish), upstream)).status).toBe(404);
    const plain = 'languages/admin/languages/fa/publish';
    expect(
      (await relay(config, post(plain, { host: 'admin.localhost:3002' }), path(plain), upstream))
        .status,
    ).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('relays the tax adviser answers, and lets a letter carry 5 MiB as base64 (tax PR 1.7)', async () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    const answers = 'tax/admin/adviser-answers';
    const letters = 'tax/admin/adviser-letters';
    const upstream = upstreamOk();
    const post = async (target: string, body: string) =>
      (await relay(config, send(target, body), path(target), upstream)).status;
    for (const step of ['', '/discard', '/record', '/withdraw']) {
      expect(await post(step === '' ? answers : `${answers}/${id}${step}`, '{}')).toBe(200);
    }
    for (const target of [`${answers}/${id}`, `${answers}/nope/record`, `${letters}/${id}`]) {
      expect(await post(target, '{}')).toBe(404);
    }
    const large = JSON.stringify({ file: 'A'.repeat(7 * 1024 * 1024) });
    expect(await post(letters, large)).toBe(200);
    expect(await post(letters, JSON.stringify({ file: 'A'.repeat(7_300 * 1024) }))).toBe(413);
    expect(await post(answers, large)).toBe(413);
  });

  it("relays Mondapac's own GST registration and its three steps (tax PR 1.8)", async () => {
    const id = '0190a000-0000-7000-8000-000000000001';
    const own = 'tax/admin/own-registrations';
    const upstream = upstreamOk();
    const post = async (target: string) =>
      (await relay(config, send(target, '{}'), path(target), upstream)).status;
    for (const target of [
      own,
      ...['discard', 'record', 'withdraw'].map((s) => `${own}/${id}/${s}`),
    ]) {
      expect(await post(target)).toBe(200);
    }
    for (const target of [`${own}/${id}`, `${own}/nope/record`, `${own}/${id}/edit`]) {
      expect(await post(target)).toBe(404);
    }
  });

  it('lets the evidence of a GST change carry 5 MiB as base64, and its draft 16 KB', async () => {
    const upstream = upstreamOk();
    const base = 'sellers/admin/0190a000-0000-7000-8000-000000000001/tax-registration';
    const target = `${base}/evidence`;
    const large = JSON.stringify({ file: 'A'.repeat(7 * 1024 * 1024) });
    expect((await relay(config, send(target, large), path(target), upstream)).status).toBe(200);
    const tooLarge = JSON.stringify({ file: 'A'.repeat(7_300 * 1024) });
    expect((await relay(config, send(target, tooLarge), path(target), upstream)).status).toBe(413);
    const drafts = `${base}/drafts`;
    expect((await relay(config, send(drafts, large), path(drafts), upstream)).status).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('lets a lawyer sign-off carry a 5 MiB PDF as base64, and keeps the other writes at 16 KB', async () => {
    const upstream = upstreamOk();
    const target = 'languages/admin/legal-sign-offs';
    const large = JSON.stringify({ legalVersion: '0', file: 'A'.repeat(7 * 1024 * 1024) });
    expect((await relay(config, send(target, large), path(target), upstream)).status).toBe(200);
    const tooLarge = JSON.stringify({ legalVersion: '0', file: 'A'.repeat(7_300 * 1024) });
    expect((await relay(config, send(target, tooLarge), path(target), upstream)).status).toBe(413);
    const turnOff = 'languages/admin/languages/fa/turn-off';
    expect((await relay(config, send(turnOff, large), path(turnOff), upstream)).status).toBe(413);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe.each(['shipping/admin/courier-invoices', 'shipping/admin/courier-invoices/file-columns'])(
  'relay of a courier invoice file to %s',
  (target) => {
    const file = (bytes: number) =>
      JSON.stringify({ fleet: 'uber_direct', data: 'A'.repeat(bytes) });

    it('carries a 5 MiB file as base64 and nothing larger', async () => {
      const upstream = upstreamOk();
      const send = (body: string) =>
        relay(config, post(target, sameOrigin, body), target.split('/'), upstream);
      expect((await send(file(7 * 1024 * 1024))).status).toBe(200);
      expect((await send(file(7_300 * 1024))).status).toBe(413);
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${target}`);
    });

    it('is a same-origin POST of that one path', async () => {
      const upstream = upstreamOk();
      const other = `${target}/extra`;
      expect((await relay(config, post(other), other.split('/'), upstream)).status).toBe(404);
      const foreign = post(target, { host: 'admin.localhost:3002' });
      expect((await relay(config, foreign, target.split('/'), upstream)).status).toBe(403);
      expect(upstream).not.toHaveBeenCalled();
    });
  },
);

describe('relay of the product revision history', () => {
  const PRODUCT = '0190a000-0000-7000-8000-0000000000b1';
  const path = ['catalog', 'admin', 'products', PRODUCT, 'revision-history'];
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/${path.join('/')}${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const base = `http://api.test/catalog/admin/products/${PRODUCT}/revision-history`;

  it('forwards only a `before` from 2 and a `limit` from 1 to 50', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, get('?limit=50&before=2&x=1'), path, upstream)).status).toBe(200);
    expect(upstream.mock.calls[0]?.[0]).toBe(`${base}?before=2&limit=50`);
    await relay(config, get('?limit=51&before=1'), path, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe(base);
    await relay(config, get('?limit=0&before=0'), path, upstream);
    expect(upstream.mock.calls[2]?.[0]).toBe(base);
  });
});

describe('relay of the brand history', () => {
  const BRAND = '0190a000-0000-7000-8000-0000000000c1';
  const ROW = '0190a000-0000-7000-8000-0000000000c2';
  const path = ['catalog', 'admin', 'brands', BRAND, 'history'];
  const get = (query: string) =>
    new Request(`http://admin.localhost:3002/api/${path.join('/')}${query}`, {
      method: 'GET',
      headers: { host: 'admin.localhost:3002' },
    });
  const base = `http://api.test/catalog/admin/brands/${BRAND}/history`;

  it('forwards only an `after` row id and a `limit` from 1 to 50', async () => {
    const upstream = upstreamOk();
    expect((await relay(config, get(`?limit=21&after=${ROW}&x=1`), path, upstream)).status).toBe(
      200,
    );
    expect(upstream.mock.calls[0]?.[0]).toBe(`${base}?after=${ROW}&limit=21`);
    await relay(config, get('?limit=51&after=7'), path, upstream);
    expect(upstream.mock.calls[1]?.[0]).toBe(base);
  });
});

describe('relay of the brand merge and archive previews (brands upgrade 2.5)', () => {
  const BRAND = '0190a000-0000-7000-8000-0000000000c1';
  const ids = (count: number) =>
    Array.from(
      { length: count },
      (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    );
  const cases = [
    [`catalog/admin/brands/${BRAND}/merge-impact`, 'sourceBrandIds'],
    ['catalog/admin/brands/archive-impact', 'brandIds'],
  ] as const;

  it.each(cases)('%s forwards up to 50 brand ids and nothing else', async (path, key) => {
    const ask = async (query: string) => {
      const upstream = upstreamOk();
      const request = new Request(`http://admin.localhost:3002/api/${path}?${query}`, {
        method: 'GET',
        headers: { host: 'admin.localhost:3002' },
      });
      await relay(config, request, path.split('/'), upstream);
      return Object.fromEntries(new URL(upstream.mock.calls[0]?.[0] as string).searchParams);
    };
    const full = ids(50).join(',');
    expect(await ask(`${key}=${full}&x=1`)).toEqual({ [key]: full });
    expect(await ask(`${key}=${ids(51).join(',')}`)).toEqual({});
    expect(await ask(`${key}=nope`)).toEqual({});
  });
});

describe('relay of the Missing details Food data view (diet and allergen DA3)', () => {
  const get = (target: string, query: string) =>
    new Request(`http://admin.localhost:3002/api/${target}${query}`, {
      method: 'GET',
      headers: sameOrigin,
    });
  const forwarded = async (path: string[], query: string) => {
    const upstream = upstreamOk();
    await relay(config, get(path.join('/'), query), path, upstream);
    return Object.fromEntries(new URL(upstream.mock.calls[0]?.[0] as string).searchParams);
  };
  const LIST = ['catalog', 'admin', 'reports', 'products-missing-details'];
  const EXPORT = [...LIST, 'export'];

  it('forwards details=food and details=required to the list and the export', async () => {
    for (const path of [LIST, EXPORT]) {
      for (const details of ['food', 'required']) {
        expect((await forwarded(path, `?details=${details}`))['details']).toBe(details);
      }
    }
  });

  it('drops another kind of details', async () => {
    for (const path of [LIST, EXPORT]) {
      expect(await forwarded(path, '?details=all')).toEqual({});
      expect(await forwarded(path, '?details=FOOD')).toEqual({});
    }
  });
});

describe('relay of the query keys the pages put on their paths', () => {
  const ID = '01990000-0000-7000-8000-00000000a001';
  const asked = async (path: string, query: string) => {
    const upstream = upstreamOk();
    await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}?${query}`, {
        headers: { host: 'admin.localhost:3002' },
      }),
      path.split('/'),
      upstream,
    );
    return upstream.mock.calls[0]?.[0];
  };

  it.each([
    'assistant/admin/settings/history',
    'assistant/admin/seller-settings/history',
    'notifications/admin/support-contact/history',
    'shipping/admin/delivery-settings/history',
    'shipping/admin/fleet-selection/history',
    'wallet/admin/settings/history',
    'storefront/admin/seo/history',
  ])('forwards the older page of %s, and drops a malformed cursor', async (path) => {
    expect(await asked(path, `limit=20&after=${ID}`)).toBe(
      `http://api.test/${path}?after=${ID}&limit=20`,
    );
    expect(await asked(path, 'limit=500&after=1&accountId=x')).toBe(`http://api.test/${path}`);
  });

  it.each(['reviews', 'ai-models', 'ai-gateway'])(
    'forwards the before of the %s setting history',
    async (area) => {
      const path = `settings/admin/${area}/history`;
      const code = `${area === 'reviews' ? 'reviews' : 'ai'}-sample`;
      expect(await asked(path, `code=${code}&limit=21&before=3`)).toBe(
        `http://api.test/${path}?code=${code}&limit=21&before=3`,
      );
    },
  );

  it('forwards the photo filter to the product list and to its export', async () => {
    for (const path of ['catalog/admin/products', 'catalog/admin/products/export']) {
      expect(await asked(path, 'photo=needs-attention')).toBe(
        `http://api.test/${path}?photo=needs-attention`,
      );
    }
  });

  it('forwards the revision of the seller review checklist', async () => {
    const path = `sellers/admin/${ID}/review/checklist`;
    expect(await asked(path, `revisionId=${ID}`)).toBe(`http://api.test/${path}?revisionId=${ID}`);
  });
});

describe('relay of the courier invoice lists', () => {
  const ID = '0190a000-0000-7000-8000-0000000000c1';
  const LIST = 'shipping/admin/courier-invoices';
  const get = async (path: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${path}`, { headers: sameOrigin }),
      path.split('?')[0]!.split('/'),
      upstream,
    );
    return { status: response.status, url: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    `${LIST}?view=not-finished&q=UD-2026&fleet=uber_direct&issuedFrom=2026-12-01&issuedTo=2026-12-23&difference=over&sort=total&direction=asc&page=2&pageSize=100&paging=pages`,
    `${LIST}/export?format=xlsx&columns=issued%2Cto-decide&ids=${ID}&view=confirmed&sort=issued`,
    `${LIST}/${ID}`,
    `${LIST}/${ID}/lines?view=price-different&q=MP-7K3D&kind=delivery&decision=none&sort=billed&direction=desc&page=1&pageSize=25&paging=prev-next`,
    `${LIST}/${ID}/lines/export?format=csv&columns=gst&view=problems&decision=closed`,
  ])('passes %s whole', async (path) => {
    expect(await get(path)).toEqual({ status: 200, url: `http://api.test/${path}` });
  });

  it.each([`${LIST}/export`, `${LIST}/${ID}/lines/export`])(
    '%s takes 200 ids and refuses a bad value instead of widening the file',
    async (target) => {
      const ids = (count: number) => Array.from({ length: count }, () => ID).join(',');
      expect((await get(`${target}?ids=${ids(200)}`)).url).toContain(encodeURIComponent(ids(200)));
      for (const query of [`ids=${ids(201)}`, 'ids=x', 'view=mine', 'format=pdf', 'sort=fee']) {
        expect([query, await get(`${target}?${query}`)]).toEqual([
          query,
          { status: 400, url: undefined },
        ]);
      }
    },
  );

  it.each(['lines/decisions', 'confirm', 'void', 'gst'])(
    'passes a same-origin POST of %s',
    async (path) => {
      const target = `${LIST}/${ID}/${path}`;
      const upstream = upstreamOk();
      const send = (to: string, headers: Record<string, string> = sameOrigin) =>
        relay(config, post(to, headers, JSON.stringify({ version: 1 })), to.split('/'), upstream);
      expect((await send(target)).status).toBe(200);
      expect(upstream.mock.calls[0]?.[0]).toBe(`http://api.test/${target}`);
      expect((await send(target, { host: 'admin.localhost:3002' })).status).toBe(403);
      expect((await send(`${target}/x`)).status).toBe(404);
      expect((await send(`${LIST}/x/${path}`)).status).toBe(404);
      expect((await get(target)).status).toBe(404);
      expect(upstream).toHaveBeenCalledTimes(1);
    },
  );

  it('drops a value a list does not know, and has no other path', async () => {
    expect((await get(`${LIST}?view=mine&pageSize=101&x=1`)).url).toBe(`http://api.test/${LIST}`);
    expect((await get(`${LIST}/${ID}/file`)).status).toBe(404);
  });
});

describe('relay of the Promotions list and page (marketing plan PR 0.3)', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const list = 'promotions/admin/list';
  const one = `promotions/admin/promotions/${id}`;
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    [
      'GET',
      `${list}?view=needs-review&q=honey&type=CART_CODE&owner=SELLER&funding=CO_FUNDED&status=BUDGET_USED_UP&budget=warning&sort=ends&direction=asc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${list}/counts?q=honey&budget=warning`],
    ['GET', `${list}/export?format=xlsx&columns=type%2Cbudget&ids=${id}%2C${id}`],
    ['GET', one],
    ['GET', `${one}/activity?limit=20&after=${id}`],
    ['GET', `${one}/credits?limit=25&cursor=abc`],
    ['GET', `${one}/sellers`],
    ['GET', `${one}/batch-codes`],
    ['POST', `${one}/pause`],
    ['POST', `${one}/resume`],
    ['PUT', `${one}/budget`],
    ['GET', 'promotions/admin/form-options'],
    ['POST', 'promotions/admin/promotions'],
    ['POST', 'promotions/admin/preview-quote'],
    ['POST', `${one}/batch-codes`],
    ['PATCH', one],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${list}?status=LIVE`,
    `${list}?budget=low`,
    `${list}/counts?type=GIFT`,
    `${list}/export?format=csv&ids=all`,
    `${list}/export?format=csv&columns=secret`,
    `${list}/export?format=pdf`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['DELETE', one],
    ['PATCH', 'promotions/admin/promotions/all'],
    ['PATCH', `${one}/budget`],
    ['PUT', one],
    ['POST', `${one}/budget`],
    ['POST', 'promotions/admin/promotions/all/pause'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });

  it.each([
    ['POST', 'promotions/admin/promotions', 200],
    ['POST', 'promotions/admin/preview-quote', 200],
    ['PATCH', one, 200],
    ['POST', `${one}/batch-codes`, 413],
  ])('%s %s with 500 products and 100 stores answers %i', async (method, target, status) => {
    const ids = (count: number) => Array.from({ length: count }, () => id);
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        body: JSON.stringify({ promotion: { productIds: ids(500), sellerIds: ids(100) } }),
      }),
      target.split('/'),
      upstream,
    );
    expect(response.status).toBe(status);
  });
});

describe('relay of coupons and apology coupons (marketing plan PR 1.4)', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const list = 'promotions/admin/coupons/list';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    [
      'GET',
      `${list}?view=used-up&q=late&kind=PERSONAL%2CCODES&source=GIFT%2CAPOLOGY&status=ACTIVE&mode=test&customer=${id}&sort=uses&direction=asc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${list}/counts?kind=CODE&customer=${id}`],
    ['GET', `${list}/export?format=xlsx&columns=kind%2Ccost&ids=${id}%2C${id}`],
    ['GET', 'promotions/admin/coupon-options'],
    ['GET', 'promotions/admin/apology-coupons/options'],
    ['GET', 'promotions/admin/apology-coupons/pending'],
    ['GET', 'promotions/admin/gift-coupons/pending'],
    ['GET', `promotions/admin/customers/${id}/coupons?limit=5&after=${id}`],
    ['POST', 'promotions/admin/apology-coupons'],
    ['POST', `promotions/admin/apology-coupons/${id}/approve`],
    ['POST', `promotions/admin/apology-coupons/${id}/decline`],
    ['POST', `promotions/admin/gift-coupons/${id}/approve`],
    ['POST', `promotions/admin/gift-coupons/${id}/decline`],
    ['POST', `promotions/admin/promotion-approvals/${id}/approve`],
    ['POST', `promotions/admin/promotion-approvals/${id}/decline`],
    ['POST', `promotions/admin/promotions/${id}/coupons`],
    ['POST', `promotions/admin/coupons/${id}/cancel`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${list}?customer=someone`,
    `${list}/counts?customer=`,
    `${list}/export?format=csv&customer=all`,
    `${list}?kind=SECRET`,
    `${list}?mode=live`,
    `${list}/export?format=csv&columns=email`,
    `${list}/export?format=csv&ids=all`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['POST', list],
    ['DELETE', `promotions/admin/coupons/${id}`],
    ['POST', 'promotions/admin/coupons/all/cancel'],
    ['GET', `promotions/admin/apology-coupons/${id}`],
    ['PUT', `promotions/admin/apology-coupons/${id}/approve`],
    ['POST', 'promotions/admin/apology-coupons/all/approve'],
    ['POST', 'promotions/admin/gift-coupons'],
    ['POST', 'promotions/admin/gift-coupons/all/decline'],
    ['POST', 'promotions/admin/promotion-approvals/all/approve'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe.each(['security/admin/audit-log/export', 'security/admin/audit-integrity/checks/export'])(
  'relay of %s (Audit log PR 1.4 and 2.2)',
  (target) => {
    const send = async (method: string, body?: string) => {
      const upstream = upstreamOk();
      const response = await relay(
        config,
        new Request(`http://admin.localhost:3002/api/${target}`, {
          method,
          headers: sameOrigin,
          ...(body === undefined ? {} : { body }),
        }),
        target.split('/'),
        upstream,
      );
      return { status: response.status, address: upstream.mock.calls[0]?.[0] };
    };

    it('passes the export, with 200 chosen records in the body', async () => {
      const ids = Array.from({ length: 200 }, () => '01990000-0000-7000-8000-0000000000a1');
      expect(await send('POST', JSON.stringify({ format: 'csv', ids }))).toEqual({
        status: 200,
        address: `http://api.test/${target}`,
      });
    });

    it('makes no file from a link', async () => {
      expect((await send('GET')).address).not.toBe(`http://api.test/${target}`);
    });
  },
);

describe('relay of the points program (marketing plan PR 6.2)', () => {
  const program = 'loyalty/admin/program';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', program],
    ['GET', `${program}/versions?before=21`],
    ['POST', `${program}/preview`],
    ['POST', `${program}/publish`],
    ['POST', `${program}/cancel`],
    ['PUT', `${program}/name`],
  ])('passes %s %s', async (method, target) => {
    const { status, address } = await send(method, target);
    expect(status).toBe(200);
    expect(address).toMatch(new RegExp(`/${target.replace('?', '[?]')}$`));
  });

  const buyer = '01990000-0000-7000-8000-0000000000a1';
  const members = 'loyalty/admin/members';
  it.each([
    ['GET', `${members}?view=short&q=sara&minPoints=-20&sort=pending&direction=asc&page=2`],
    ['GET', `${members}/${buyer}?before=40`],
    ['POST', `${members}/export`],
    ['POST', `${members}/${buyer}/corrections`],
    ['GET', 'loyalty/admin/liability'],
    ['PUT', 'loyalty/admin/liability/alert'],
  ])('passes the members and what is owed: %s %s', async (method, target) => {
    const { status, address } = await send(method, target);
    expect(status).toBe(200);
    expect(address).toEqual(expect.stringMatching(new RegExp(`/${target.replace('?', '[?]')}$`)));
  });

  it.each([
    `${members}?view=everyone`,
    `${members}?minPoints=many`,
    `${members}/${buyer}?before=x`,
  ])(
    'refuses a filter it cannot read, so it never answers more than was asked: %s',
    async (target) => {
      expect((await send('GET', target)).address).toBeUndefined();
    },
  );

  it('refuses a page of versions it cannot read', async () => {
    expect((await send('GET', `${program}/versions?before=x`)).address).toBeUndefined();
  });

  it.each([
    ['PUT', program],
    ['DELETE', `${program}/versions`],
    ['POST', `${program}/name`],
    ['GET', `${program}/publish`],
    ['GET', 'loyalty/admin/members/export'],
    ['POST', 'loyalty/admin/members/all/corrections'],
    ['DELETE', 'loyalty/admin/members/01990000-0000-7000-8000-0000000000a1'],
    ['POST', 'loyalty/admin/liability/alert'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe('relay of free delivery by area and by seller', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const areas = 'promotions/admin/free-delivery/areas';
  const sellers = 'promotions/admin/free-delivery/sellers';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    [
      'GET',
      `${areas}?view=unknown&q=gold&region=QLD&delivers=yes&amountFrom=5000&amountTo=9900&sort=region&direction=desc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${areas}/counts?delivers=no`],
    [
      'GET',
      `${areas}/export?format=xlsx&columns=region%2Cdelivers%2Camount%2Csource&ids=logan%2Cgold_coast`,
    ],
    ['POST', `${areas}/bulk`],
    ['GET', `${sellers}?view=own&amountFrom=1&sort=amount&page=40000`],
    ['GET', `${sellers}/counts?q=honey`],
    ['GET', `${sellers}/export?format=csv&columns=amount&ids=${id}%2C${id}`],
    ['POST', `${sellers}/bulk`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${areas}?view=secret`,
    `${areas}?delivers=maybe`,
    `${areas}?amountFrom=9.50`,
    `${sellers}?view=unknown`,
    `${areas}/export?format=csv&columns=postcodes`,
    `${sellers}/export?format=csv&ids=logan`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['GET', `${areas}/bulk`],
    ['PUT', areas],
    ['POST', `${areas}/export`],
    ['GET', `${areas}/logan`],
    ['POST', 'promotions/admin/free-delivery/everyone/bulk'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe('relay of the buyer referral reward and its referrals (marketing plan PR 3.3)', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const program = 'promotions/admin/referral-program';
  const list = 'promotions/admin/referrals';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', program],
    ['GET', `${program}/versions?before=21`],
    ['GET', `${program}/options`],
    ['POST', `${program}/preview`],
    ['POST', `${program}/publish`],
    ['POST', `${program}/turn-off`],
    [
      'GET',
      `${list}?view=review&q=${id}&reason=SAME_ADDRESS%2CSAME_PHONE&refusal=NOT_GENUINE&customer=${id}&sort=held&direction=asc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${list}?view=return-period`],
    ['GET', `${list}?reason=${HOLD_REASONS.join('%2C')}`],
    ['GET', `${list}/counts?reason=BUDGET_USED&customer=${id}`],
    ['GET', `${list}/export?format=xlsx&columns=people%2Ccost&ids=${id}%2C${id}`],
    ['POST', `${list}/${id}/check`],
    ['POST', `${list}/${id}/release`],
    ['POST', `${list}/${id}/refuse`],
    ['POST', `${list}/${id}/reopen`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${program}/versions?before=all`,
    `${list}?customer=someone`,
    `${list}?view=secret`,
    `${list}?reason=SAME_CARD`,
    `${list}/counts?refusal=`,
    `${list}/export?format=csv&columns=email`,
    `${list}/export?format=csv&ids=all`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['PUT', program],
    ['GET', `${program}/publish`],
    ['POST', list],
    ['GET', `${list}/${id}`],
    ['DELETE', `${list}/${id}`],
    ['POST', `${list}/all/release`],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe('relay of the seller referral terms and referrals (marketing plan PR 3.7)', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const terms = 'marketing/admin/seller-referral-terms';
  const list = 'marketing/admin/seller-referral-list';
  const one = `marketing/admin/seller-referrals/${id}`;
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', terms],
    ['POST', terms],
    ['POST', `${terms}/preview`],
    [
      'GET',
      `${list}?view=review&q=honey&refusal=SAME_OWNER%2COTHER&shop=${id}&sort=reached&direction=asc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${list}?reason=${HELD_FOR.join('%2C')}`],
    ['GET', `${list}?refusal=${CLOSED_FOR.join('%2C')}`],
    ['GET', `${list}?page=40000`],
    ['GET', `${list}/counts?reason=OWNER_UNKNOWN&shop=${id}`],
    ['GET', `${list}/export?format=xlsx&columns=invited-by%2Csales&ids=${id}%2C${id}`],
    ['GET', one],
    ['POST', `${one}/decision`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${list}?shop=someone`,
    `${list}?view=held`,
    `${list}?page=100000`,
    `${list}?reason=SAME_OWNER`,
    `${list}/counts?refusal=`,
    `${list}/export?format=csv&columns=email`,
    `${list}/export?format=csv&ids=all`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['PUT', terms],
    ['GET', `${terms}/preview`],
    ['POST', list],
    ['GET', 'marketing/admin/seller-referrals'],
    ['GET', `${one}/decision`],
    ['DELETE', one],
    ['POST', 'marketing/admin/seller-referrals/all/decision'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe('relay of the review queue of seller promotions (marketing plan PR 0.5)', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const list = 'promotions/admin/reviews/list';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    [
      'GET',
      `${list}?view=all&q=honey&reason=NEW_SELLER%2CPOST_REVIEW&type=SELLER_SALE&seller=${id}&sort=decided&direction=desc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${list}/counts?reason=HIGH_DISCOUNT&seller=${id}`],
    ['GET', `${list}/export?view=open&format=csv&columns=seller%2Cdiscount&ids=${id}%2C${id}`],
    ['GET', 'promotions/admin/reviews/count'],
    ['GET', `promotions/admin/reviews/${id}`],
    ['PUT', `promotions/admin/reviews/${id}`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${list}?view=late`,
    `${list}?reason=BORED`,
    `${list}/counts?seller=all`,
    `${list}/export?format=csv&ids=all`,
    `${list}/export?format=csv&columns=secret`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['POST', `promotions/admin/reviews/${id}`],
    ['DELETE', `promotions/admin/reviews/${id}`],
    ['PUT', 'promotions/admin/reviews/all'],
    ['GET', 'promotions/admin/reviews'],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe('relay of the automatic emails (marketing plan PR 5.4)', () => {
  const page = 'notifications/admin/automatic-emails';
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
      }),
      target.split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', page],
    ['PUT', `${page}/welcome`],
    ['PUT', `${page}/coupon-ending`],
    ['PUT', `${page}/win-back`],
    ['PUT', `${page}/welcome/times`],
    ['PUT', `${page}/coupon-ending/times`],
    ['PUT', `${page}/win-back/times`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    ['PUT', page],
    ['PUT', `${page}/birthday`],
    ['PUT', `${page}/birthday/times`],
    ['GET', `${page}/welcome/times`],
    ['GET', `${page}/welcome`],
    ['POST', `${page}/welcome`],
    ['DELETE', `${page}/welcome`],
  ])('does not know %s %s', async (method, target) => {
    expect((await send(method, target)).address).toBeUndefined();
  });
});

describe('relay of the Campaigns pages (marketing plan PR 4.1)', () => {
  const id = '01990000-0000-7000-8000-0000000000a1';
  const list = 'marketing/admin/campaign-list';
  const one = `marketing/admin/campaigns/${id}`;
  const occasions = 'marketing/admin/occasions';
  const occasion = `${occasions}/eid-al-fitr/2027`;
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
      }),
      (target.split('?')[0] ?? '').split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    [
      'GET',
      `${list}?view=running&q=eid&goal=NEW_BUYERS%2CREPEAT_ORDERS&kind=LOCAL&occasion=eid-al-fitr&sort=budget&direction=asc&page=2&pageSize=25&paging=pages`,
    ],
    ['GET', `${list}/counts?q=eid&kind=CO_FUNDED`],
    ['GET', `${list}/export?format=xlsx&columns=goal%2Cspent&ids=${id}%2C${id}`],
    ['GET', 'marketing/admin/campaigns/form-options'],
    ['GET', 'marketing/admin/calendar?from=2027-01-01&to=2027-12-31'],
    ['GET', one],
    ['POST', 'marketing/admin/campaigns'],
    ['POST', `${one}/schedule`],
    ['POST', `${one}/unschedule`],
    ['POST', `${one}/end`],
    ['PATCH', one],
    ['PUT', `${one}/promotions`],
    ['PUT', `${one}/content`],
    ['PUT', occasion],
    ['GET', `${occasions}?year=2027`],
    ['POST', occasions],
    ['PATCH', `${occasions}/mothers-day`],
    ['DELETE', `${occasions}/mothers-day?expectedVersion=0`],
    ['DELETE', `${one}?expectedVersion=3`],
    ['GET', `${one}/links`],
    ['GET', `reporting/admin/campaigns/${id}`],
    ['POST', `${one}/links`],
    ['POST', `${one}/partners`],
    ['PATCH', `marketing/admin/campaign-links/${id}`],
    ['DELETE', `marketing/admin/campaign-links/${id}?expectedVersion=1`],
    ['PATCH', `marketing/admin/campaign-partners/${id}`],
    ['DELETE', `marketing/admin/campaign-partners/${id}?expectedVersion=1`],
    ['GET', `${one}/emails`],
    ['POST', `${one}/emails`],
    ['PATCH', `marketing/admin/campaign-emails/${id}`],
    ['DELETE', `marketing/admin/campaign-emails/${id}?expectedVersion=1`],
    ...['count', 'sample', 'schedule', 'unschedule', 'approve', 'stop'].map(
      (step): [string, string] => ['POST', `marketing/admin/campaign-emails/${id}/${step}`],
    ),
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${list}?view=live`,
    `${list}?goal=SALES`,
    `${list}?occasion=Eid`,
    `${list}/counts?kind=ALL`,
    `${list}/export?format=csv&ids=all`,
    `${list}/export?format=csv&columns=secret`,
    'marketing/admin/calendar?from=2027&to=2027-12-31',
    'marketing/admin/occasions?year=next',
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['PUT', one],
    ['POST', `${one}/pause`],
    ['GET', `${one}/partners`],
    ['GET', 'reporting/admin/campaigns'],
    ['POST', `reporting/admin/campaigns/${id}`],
    ['GET', `marketing/admin/campaign-links/${id}`],
    ['GET', `marketing/admin/campaign-emails/${id}`],
    ['POST', `marketing/admin/campaign-emails/${id}/send`],
    // The buyer site's own server calls this one, never the panel.
    ['POST', 'marketing/campaign-links/open'],
    ['POST', 'marketing/admin/campaigns/all/end'],
    ['PATCH', 'marketing/admin/campaigns/form-options'],
    ['PUT', 'marketing/admin/occasions/Eid/2027'],
    ['PUT', 'marketing/admin/occasions/eid-al-fitr/27'],
    ['GET', occasion],
    ['DELETE', occasion],
    ['GET', `${occasions}/mothers-day`],
    ['PATCH', `${occasions}/Mothers`],
    ['DELETE', occasions],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });
});

describe('relay of the Emails pages (email texts plan PR 1.6 to 1.8)', () => {
  const list = 'notifications/admin/mail-texts';
  const mail = `${list}/ordering.order.confirmation`;
  const editor = '0190a000-0000-7000-8000-000000000001';
  const filters = `q=order&recipient=customer&topic=order&text=edited&translation=out-of-date&editor=${editor}&changedFrom=2026-12-01T00%3A00%3A00.000Z&changedTo=2026-12-26T00%3A00%3A00.000Z`;
  const send = async (method: string, target: string) => {
    const upstream = upstreamOk();
    const response = await relay(
      config,
      new Request(`http://admin.localhost:3002/api/${target}`, {
        method,
        headers: sameOrigin,
        ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
      }),
      target.split('?')[0]!.split('/'),
      upstream,
    );
    return { status: response.status, address: upstream.mock.calls[0]?.[0] };
  };

  it.each([
    ['GET', list],
    [
      'GET',
      `${list}?view=attention&${filters}&sort=changed&direction=desc&page=2&pageSize=100&paging=pages`,
    ],
    ['GET', `${list}/counts?${filters}`],
    [
      'GET',
      `${list}/export?format=xlsx&columns=recipient%2Csubject&ids=ordering.order.confirmation%2Cidentity.mail.sign-in&view=all&${filters}&sort=name&direction=asc`,
    ],
    ['POST', `${list}/test`],
    ['POST', `${mail}/draft/reset`],
    ['POST', `${mail}/draft/discard`],
    ['GET', mail],
    ['GET', `${mail}?state=application-approved`],
    ['GET', `${list}/by-text/${editor}`],
    ['PUT', `${mail}/draft`],
    ['POST', `${mail}/preview`],
    ['POST', `${mail}/publish`],
    ['POST', `${mail}/draft/restore`],
    ['POST', `${list}/return-all`],
    ['GET', `${mail}/history`],
    ['GET', `${mail}/history?state=late&before=21`],
  ])('sends %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({
      status: 200,
      address: `http://api.test/${target}`,
    });
  });

  it.each([
    `${list}?view=drafts`,
    `${list}?text=changed`,
    `${list}?editor=me`,
    `${list}?changedFrom=yesterday`,
    `${list}?q=${'a'.repeat(121)}`,
    `${list}?pageSize=500`,
    `${list}/counts?translation=old`,
    `${list}/export?format=pdf`,
    `${list}/export?format=csv&ids=a%2Fb`,
  ])('refuses %s instead of answering more than was asked', async (target) => {
    expect(await send('GET', target)).toEqual({ status: 400, address: undefined });
  });

  it.each([
    ['POST', list],
    ['DELETE', list],
    ['GET', `${list}/test`],
    ['GET', `${mail}/draft/reset`],
    ['GET', `${mail}/publish`],
    ['POST', `${mail}/history`],
    ['POST', `${mail}/restore`],
    ['GET', `${mail}/preview`],
    ['PUT', mail],
    ['GET', `${list}/by-text/me`],
    ['PUT', `${list}/order/draft`],
    ['GET', `${list}/return-all`],
    ['POST', `${list}/Ordering.order/draft/reset`],
    ['POST', `${list}/order/draft/reset`],
    ['POST', `${list}/..%2Forders/draft/reset`],
    ['POST', `${list}/a.${'b'.repeat(100)}/draft/reset`],
  ])('does not know %s %s', async (method, target) => {
    expect(await send(method, target)).toEqual({ status: 404, address: undefined });
  });

  it('leaves out a state that is no name of one', async () => {
    const { address } = await send('GET', `${mail}?state=Late%2F&other=1`);
    expect(address).toBe(`http://api.test/${mail}`);
    const older = await send('GET', `${mail}/history?before=x&other=1`);
    expect(older.address).toBe(`http://api.test/${mail}/history`);
  });

  it('takes every part of an email at its full length, and no more', async () => {
    const answer = async (method: string, target: string, size: number) =>
      (
        await relay(
          config,
          new Request(`http://admin.localhost:3002/api/${target}`, {
            method,
            headers: sameOrigin,
            body: JSON.stringify({ text: 'a'.repeat(size) }),
          }),
          target.split('/'),
          upstreamOk(),
        )
      ).status;
    for (const [method, target] of [
      ['PUT', `${mail}/draft`],
      ['POST', `${mail}/preview`],
    ] as const) {
      expect(await answer(method, target, 48_000)).toBe(200);
      expect(await answer(method, target, 61_440)).toBe(413);
    }
    expect(await answer('POST', `${mail}/draft/discard`, 20_000)).toBe(413);
  });
});

it('has one page number shape for every list, so none stops short of its last page', () => {
  const source = readFileSync(new URL('./bff.ts', import.meta.url), 'utf8');
  const own = [...source.matchAll(/\bpage: \/.*/g)].map((match) => match[0]);
  // The `page` of a menu is an id, not a number.
  expect(own.filter((shape) => !shape.includes('a-f'))).toEqual([]);
  expect(source.match(/\bpage: PAGE_NUMBER\b/g)!.length).toBeGreaterThan(50);
});
