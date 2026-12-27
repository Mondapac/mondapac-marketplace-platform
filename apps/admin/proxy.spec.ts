import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config, proxy } from './proxy.ts';

// The panel proxy sets the nonce and the security headers of PAGES. It must not run for the BFF
// relay: for each request it matches, Next buffers the body up to 10 MB and cuts the rest, which
// broke the 14.5 MB import upload and buffered bodies before authentication (Hassan I-585-5).

const matches = (path: string): boolean => {
  const source = config.matcher[0]?.source;
  if (source === undefined) throw new Error('no matcher');
  return new RegExp(`^${source}$`).test(path);
};

describe('proxy matcher', () => {
  it('covers pages', () => {
    for (const path of [
      '/',
      '/catalog/products',
      '/catalog/products/import',
      '/settings/delivery',
      '/analytics/seller-map',
      '/vendor/mapbox-gl-csp-worker.js',
    ]) {
      expect(matches(path)).toBe(true);
    }
  });

  it('leaves the BFF relay and the static assets out', () => {
    for (const path of [
      '/api/catalog/admin/platform-imports',
      '/api/identity/admin/sign-in',
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/favicon.ico',
    ]) {
      expect(matches(path)).toBe(false);
    }
  });
});

describe('the street map of the seller map', () => {
  const OWN = `pk.own-${'o'.repeat(40)}`;
  const SAVED = {
    token: `pk.saved-${'s'.repeat(40)}`,
    lightStyle: 'mapbox://styles/a/light',
    darkStyle: 'mapbox://styles/a/dark',
  };
  const answers = vi.fn<typeof fetch>();
  const answer = (body: object | null, status = 200) =>
    answers.mockImplementation(() => Promise.resolve(Response.json(body, { status })));

  beforeEach(() => {
    answers.mockReset();
    vi.stubGlobal('fetch', answers);
    for (const [name, value] of Object.entries({
      API_BASE_URL: 'http://api.example',
      PANEL_HOSTS: 'http://admin.localhost:3002=ZZ',
      PANEL_PASSWORD_LENGTH: '15-128',
      PANEL_MARKET_NAME: 'Zedland',
      PANEL_LOCALE: 'en-AU',
      PANEL_SUPPORT_EMAIL: 'help@example.com',
      PANEL_STOREFRONT_ORIGIN: '',
      PANEL_MAPBOX_TOKEN: OWN,
    })) {
      vi.stubEnv(name, value);
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** Whether the policy reaches Mapbox, and the token the page is given. */
  const at = async (path: string, headers: Record<string, string> = {}) => {
    const response = await proxy(
      new NextRequest(`http://admin.localhost:3002${path}`, {
        headers: { host: 'admin.localhost:3002', cookie: 'session=1', ...headers },
      }),
    );
    const policy = response.headers.get('content-security-policy') ?? '';
    const given = response.headers.get('x-middleware-request-x-mp-street-map');
    return [
      policy.includes('https://api.mapbox.com'),
      given === null ? null : (JSON.parse(given) as { token: string }).token,
    ];
  };

  it.each<[string, object | null, number, string | null]>([
    ['the saved token', { state: 'panel', ...SAVED }, 200, SAVED.token],
    ["the panel's own while none was ever saved", { state: 'server' }, 200, OWN],
    ['none when it is off', { state: 'off' }, 200, null],
    [
      'none for a secret token',
      { state: 'panel', ...SAVED, token: `sk.${'s'.repeat(40)}` },
      200,
      null,
    ],
    ['none for an answer without one', { state: 'panel' }, 200, null],
    ['none for nothing', null, 200, null],
    ['none without a session', {}, 401, null],
    ['none without the permission', {}, 403, null],
    ['none while the API is down', {}, 503, null],
  ])('is %s, for the page and the worker alike', async (_name, body, status, token) => {
    answer(body, status);
    expect(await at('/analytics/seller-map?region=ZA')).toEqual([token !== null, token]);
    expect(await at('/vendor/mapbox-gl-csp-worker.js')).toEqual([token !== null, token]);
  });

  it('asks as the admin, in the Market of the host', async () => {
    answer({ state: 'off' });
    await at('/analytics/seller-map');
    expect(answers).toHaveBeenCalledTimes(1);
    const [url, init] = answers.mock.calls[0]!;
    expect(url).toBe('http://api.example/dashboard/admin/seller-map/street-map');
    const sent = new Headers(init?.headers);
    expect([sent.get('cookie'), sent.get('x-market-id')]).toEqual(['session=1', 'ZZ']);
  });

  it('is asked for on no other page, and never taken from the browser', async () => {
    answer({ state: 'panel', ...SAVED });
    const sent = { 'x-mp-street-map': JSON.stringify(SAVED) };
    for (const path of ['/', '/sellers', '/analytics/sellers', '/analytics/seller-map/x']) {
      expect(await at(path, sent)).toEqual([false, null]);
    }
    expect(answers).not.toHaveBeenCalled();
    answer({ state: 'off' });
    expect(await at('/analytics/seller-map', sent)).toEqual([false, null]);
  });
});
