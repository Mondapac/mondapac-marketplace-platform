import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ALLOWED, MAX_BODY_BYTES, relay, sessionCookieOnly, upstreamHeaders } from './bff.ts';
import type { PanelConfig } from './config.ts';

const ORIGIN = 'http://agent.localhost:3004';
const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: ORIGIN, host: 'agent.localhost:3004', marketId: 'AU' }],
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
};

const sameOrigin = {
  host: 'agent.localhost:3004',
  origin: ORIGIN,
  'sec-fetch-site': 'same-origin',
  'content-type': 'application/json',
};

const request = (
  method: string,
  path: string,
  headers: Record<string, string> = sameOrigin,
  body?: string,
) =>
  new Request(`${ORIGIN}/api/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  });

const upstreamOk = () =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"code":"signed-in"}', { status: 200 })));

const quiet = () => undefined;

async function send(method: string, path: string, headers?: Record<string, string>, body?: string) {
  const upstream = upstreamOk();
  const response = await relay(
    config,
    request(method, path, headers, body ?? (method === 'GET' ? undefined : '{}')),
    path.split('?')[0]!.split('/'),
    upstream,
    quiet,
  );
  return { response, upstream };
}

describe('agent relay allowlist', () => {
  it('lists exactly the four agent identity routes', () => {
    expect(Object.keys(ALLOWED).sort()).toEqual(['GET', 'POST']);
    expect([...ALLOWED['GET']!]).toEqual(['identity/agent/session']);
    expect([...ALLOWED['POST']!].sort()).toEqual([
      'identity/agent/second-factor',
      'identity/agent/sign-in',
      'identity/agent/sign-out',
    ]);
  });

  it.each([
    ['GET', 'identity/agent/session'],
    ['POST', 'identity/agent/sign-in'],
    ['POST', 'identity/agent/second-factor'],
    ['POST', 'identity/agent/sign-out'],
  ])('relays %s %s to the API', async (method, path) => {
    const { response, upstream } = await send(method, path);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect(upstream.mock.calls[0]![0]).toBe(`http://api.test/${path}`);
    expect(upstream.mock.calls[0]![1]).toMatchObject({ method, redirect: 'manual' });
  });

  it.each([
    // Other populations' identity routes.
    ['POST', 'identity/admin/sign-in'],
    ['GET', 'identity/admin/session'],
    ['POST', 'identity/seller/sign-in'],
    ['GET', 'identity/seller/session'],
    ['POST', 'identity/customer/sign-in'],
    // Agent routes that are not on the list (yet), and look-alikes.
    ['POST', 'identity/agent/password-reset'],
    ['GET', 'identity/agent/sessions'],
    ['GET', 'identity/agent'],
    ['GET', 'identity/agent/session/extra'],
    ['GET', 'identity/agent/Session'],
    ['GET', 'identity/agent/session%2F..%2F..%2Fadmin'],
    ['GET', 'identity/agent/../admin/session'],
    ['GET', 'agents/agent/statements'],
    ['GET', 'catalog/admin/products'],
    ['GET', 'notifications/support-contact'],
    // Allowed paths with the wrong method.
    ['POST', 'identity/agent/session'],
    ['GET', 'identity/agent/sign-in'],
    ['PUT', 'identity/agent/sign-in'],
    ['PATCH', 'identity/agent/sign-out'],
    ['DELETE', 'identity/agent/session'],
  ])('refuses %s %s with 404 and never calls the API', async (method, path) => {
    const { response, upstream } = await send(method, path);
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('answers 404 for a host it does not serve, even on an allowed route', async () => {
    const { response, upstream } = await send('GET', 'identity/agent/session', {
      host: 'admin.localhost:3002',
    });
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('never sends a query string to the API', async () => {
    const upstream = upstreamOk();
    await relay(
      config,
      request('GET', 'identity/agent/session?population=admin&x=1'),
      ['identity', 'agent', 'session'],
      upstream,
      quiet,
    );
    expect(upstream.mock.calls[0]![0]).toBe('http://api.test/identity/agent/session');
  });
});

describe('agent relay: unsafe requests', () => {
  it.each([
    ['no Sec-Fetch-Site', { host: 'agent.localhost:3004', origin: ORIGIN }],
    [
      'a cross-site request',
      { host: 'agent.localhost:3004', origin: ORIGIN, 'sec-fetch-site': 'cross-site' },
    ],
    [
      'the admin origin',
      {
        host: 'agent.localhost:3004',
        origin: 'http://admin.localhost:3002',
        'sec-fetch-site': 'same-origin',
      },
    ],
    ['no Origin', { host: 'agent.localhost:3004', 'sec-fetch-site': 'same-origin' }],
  ])('refuses a POST with %s (request.csrf)', async (_, headers) => {
    const { response, upstream } = await send('POST', 'identity/agent/sign-in', headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'request.csrf' });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses an Authorization header: the portal authenticates by its cookie only', async () => {
    const { response, upstream } = await send('GET', 'identity/agent/session', {
      ...sameOrigin,
      authorization: 'Bearer x',
    });
    expect(response.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a declared body over the cap and a streamed one without a length', async () => {
    const big = 'x'.repeat(MAX_BODY_BYTES + 1);
    const declared = await send(
      'POST',
      'identity/agent/sign-in',
      { ...sameOrigin, 'content-length': String(big.length) },
      big,
    );
    expect(declared.response.status).toBe(413);
    expect(declared.upstream).not.toHaveBeenCalled();
    const streamed = await send('POST', 'identity/agent/sign-in', sameOrigin, big);
    expect(streamed.response.status).toBe(413);
    expect(streamed.upstream).not.toHaveBeenCalled();
  });

  it('sends the body of an allowed POST unchanged', async () => {
    const body = '{"email":"a@example.com","password":"correct horse battery staple"}';
    const { upstream } = await send('POST', 'identity/agent/sign-in', sameOrigin, body);
    expect(upstream.mock.calls[0]![1]!.body).toBe(body);
  });
});

describe('agent relay: headers and cookies', () => {
  it("forwards only the portal's own session cookie and the allowed headers", () => {
    const headers = upstreamHeaders(
      request('GET', 'identity/agent/session', {
        ...sameOrigin,
        cookie:
          '__Host-session-admin-AU=adm; theme=dark; __Host-session-agent-NZ=nz; __Host-session-agent-AU=agt; __Host-session-seller-AU=sel',
        'x-client-address': '203.0.113.9',
        'x-forwarded-for': '203.0.113.9',
        'x-market-id': 'NZ',
        'x-csrf-token': 'csrf',
      }),
      config.hosts[0]!,
      config,
    );
    expect(headers.get('cookie')).toBe('__Host-session-agent-AU=agt');
    expect(headers.get('x-market-id')).toBe('AU');
    expect(headers.get('x-csrf-token')).toBe('csrf');
    expect(headers.has('x-client-address')).toBe(false);
    expect(headers.has('x-forwarded-for')).toBe(false);
  });

  it('sends no cookie header when the browser holds no portal session', () => {
    expect(sessionCookieOnly('__Host-session-admin-AU=a; theme=dark', 'AU')).toBeNull();
    expect(sessionCookieOnly('__Host-session-agent-NZ=a', 'AU')).toBeNull();
    expect(sessionCookieOnly('__Host-session-agent-AUX=a', 'AU')).toBeNull();
    expect(sessionCookieOnly(null, 'AU')).toBeNull();
  });

  it("relays only Set-Cookie lines of the portal's own session cookie", async () => {
    const answer = new Headers({ 'content-type': 'application/json' });
    answer.append(
      'set-cookie',
      '__Host-session-agent-AU=tok; Path=/; Secure; HttpOnly; SameSite=Strict',
    );
    answer.append('set-cookie', '__Host-session-admin-AU=x; Path=/; Secure; HttpOnly');
    answer.append('set-cookie', '__Host-session-agent-NZ=x; Path=/; Secure; HttpOnly');
    answer.append('set-cookie', 'tracker=1; Domain=example.com');
    answer.set('x-powered-by', 'api');
    answer.set('access-control-allow-origin', '*');
    const response = await relay(
      config,
      request('POST', 'identity/agent/second-factor', sameOrigin, '{}'),
      ['identity', 'agent', 'second-factor'],
      () => Promise.resolve(new Response('{"code":"signed-in"}', { status: 200, headers: answer })),
      quiet,
    );
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session-agent-AU=tok; Path=/; Secure; HttpOnly; SameSite=Strict',
    ]);
    expect(response.headers.has('x-powered-by')).toBe(false);
    expect(response.headers.has('access-control-allow-origin')).toBe(false);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('passes the API error answer and its Retry-After through', async () => {
    const response = await relay(
      config,
      request('POST', 'identity/agent/sign-in', sameOrigin, '{}'),
      ['identity', 'agent', 'sign-in'],
      () =>
        Promise.resolve(
          new Response('{"statusCode":429,"code":"request.throttled"}', {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': '120' },
          }),
        ),
      quiet,
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(await response.json()).toMatchObject({ code: 'request.throttled' });
  });
});

describe('agent relay logging', () => {
  it('logs the status and the correlation id of an error answer, and nothing secret', async () => {
    const log = vi.fn();
    await relay(
      config,
      request(
        'POST',
        'identity/agent/sign-in',
        { ...sameOrigin, cookie: '__Host-session-agent-AU=secret' },
        '{"password":"hunter2"}',
      ),
      ['identity', 'agent', 'sign-in'],
      () =>
        Promise.resolve(
          new Response('{"code":"credentials.invalid"}', {
            status: 401,
            headers: { 'x-correlation-id': 'abc-123' },
          }),
        ),
      log,
    );
    expect(log).toHaveBeenCalledWith({
      msg: 'panel.relay.error-answer',
      method: 'POST',
      path: 'identity/agent/sign-in',
      status: 401,
      marketId: 'AU',
      correlationId: 'abc-123',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('hunter2');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
  });

  it('answers 503 access.unavailable when the API cannot be reached', async () => {
    const log = vi.fn();
    const response = await relay(
      config,
      request('GET', 'identity/agent/session'),
      ['identity', 'agent', 'session'],
      () => Promise.reject(new Error('down')),
      log,
    );
    expect(response.status).toBe(503);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ msg: 'panel.relay.upstream-unreachable' }),
    );
  });
});

describe('the browser code', () => {
  it('calls only routes on the allowlist', () => {
    // Every relay path the portal's client code names, so a new call cannot ship unlisted.
    const files = ['../auth/sign-in-flow.tsx', '../auth/user-menu.tsx'].map((file) =>
      readFileSync(new URL(file, import.meta.url), 'utf8'),
    );
    const named = files.flatMap((text) =>
      [...text.matchAll(/callApi[^(]*\(\s*'(GET|POST)',\s*'([^']+)'/g)].map(
        (match) => [match[1]!, match[2]!] as const,
      ),
    );
    expect(named.length).toBeGreaterThanOrEqual(3);
    for (const [method, path] of named) expect(ALLOWED[method]?.has(path)).toBe(true);
  });
});
