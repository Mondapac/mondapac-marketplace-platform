import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';

// Which street map the Deliver to modal and the page's policy get (ADR-0048, ADR-0080): the token an
// admin saved; the site's own only while none was ever saved; none after one was taken away or while
// the API does not say. The policy and the page always agree.

const OWN = { token: `pk.own-${'o'.repeat(30)}`, style: 'mapbox://styles/mapbox/streets-v12' };
const SAVED = { token: `pk.saved-${'s'.repeat(30)}`, style: 'mapbox://styles/a/b' };
const API = {
  apiBaseUrl: 'https://api.shop.example',
  hosts: [{ origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' }],
  clientAddressKey: null,
};
const state = vi.hoisted(() => ({
  live: true,
  api: true,
  answer: { kind: 'failed' },
  options: [] as unknown[],
}));

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'shop.example' })),
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getTranslations: () => Promise.resolve(() => ''),
}));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () => (state.api ? API : null),
}));
vi.mock('../src/storefront/api.ts', async (importOriginal) => {
  const answer = (path: string, options: unknown) => {
    if (path !== 'shipping/map-key') return Promise.resolve({ kind: 'failed' });
    state.options.push(options);
    const answer = state.answer as ApiRead<object | null>;
    if (answer.kind !== 'ok' || answer.body === null) return Promise.resolve(answer);
    const searchCountry = state.live ? 'au' : null;
    return Promise.resolve({ ...answer, body: { ...answer.body, searchCountry } });
  };
  return {
    ...(await importOriginal<object>()),
    apiGet: (path: string, options: unknown) => answer(path, options),
    apiGetWith: (
      _config: unknown,
      _headers: unknown,
      path: string,
      _now: unknown,
      options: unknown,
    ) => answer(path, options),
  };
});

/** The map the modal gets, and whether the policy of the page reaches Mapbox. */
async function maps(headers: Record<string, string> = {}) {
  const { loadDeliveryLocator } = await import('../src/storefront/source.ts');
  const { proxy } = await import('../proxy.ts');
  const response = await proxy(new NextRequest('http://shop.example/', { headers }));
  const policy = response.headers.get('content-security-policy') ?? '';
  return [(await loadDeliveryLocator()).map ?? null, policy.includes('https://api.mapbox.com')];
}

beforeEach(() => {
  vi.resetModules();
  Object.assign(state, { live: true, api: true, options: [] });
  vi.stubEnv('MAPBOX_MAP_TOKEN', OWN.token);
  vi.stubEnv('MAPBOX_MAP_STYLE', '');
  vi.stubEnv('MAPBOX_SEARCH_TOKEN', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('the street map of the Deliver to modal', () => {
  const panel = (more: object = {}) => ({
    kind: 'ok' as const,
    body: { state: 'panel', ...SAVED, ...more },
  });
  const ok = (state: string) => ({
    kind: 'ok' as const,
    body: { state, token: null, style: null },
  });

  it.each<[string, ApiRead<unknown>, object | null]>([
    ['the saved token', panel(), SAVED],
    ["the site's own token while none was ever saved", ok('server'), OWN],
    ['none after the token was taken away', ok('off'), null],
    ['none for a state it does not know', ok('later'), null],
    ['none while the API does not answer', { kind: 'failed' }, null],
    ['none for an answer without a body', { kind: 'ok', body: null }, null],
    ['none for a secret token', panel({ token: `sk.${'s'.repeat(40)}` }), null],
    ['none for an answer without a token', panel({ token: null }), null],
    ['none for a style that is not one', panel({ style: 'https://evil.example/' }), null],
  ])('is %s', async (_name, answer, map) => {
    state.answer = answer;
    expect(await maps()).toEqual([map, map !== null]);
  });

  it('never sends the token of the address search to a browser, and does not log it', async () => {
    vi.stubEnv('MAPBOX_SEARCH_TOKEN', SAVED.token);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    state.answer = panel();
    expect(await maps()).toEqual([null, false]);
    expect(JSON.stringify(log.mock.calls)).toContain('storefront.map-key.refused');
    expect(JSON.stringify(log.mock.calls)).not.toContain(SAVED.token);
    log.mockRestore();
  });

  it('is off, and the policy strict, without a token of either', async () => {
    vi.stubEnv('MAPBOX_MAP_TOKEN', '');
    state.answer = ok('server');
    expect(await maps()).toEqual([null, false]);
    vi.resetModules();
    vi.stubEnv('MAPBOX_MAP_TOKEN', 'sk.eyJ1Ijoic2VjcmV0In0.abcdefghijklmnop');
    expect(await maps()).toEqual([null, false]);
  });

  it('is off without an API, which has the address search', async () => {
    state.api = false;
    expect(await maps()).toEqual([null, false]);
    expect(state.options).toEqual([]);
  });

  it('is not handed out without a live address lookup', async () => {
    state.answer = panel();
    state.live = false;
    expect((await maps())[0]).toBeNull();
  });

  it('keeps the search through one failed read, and forgets it once the API says it is off', async () => {
    const { loadDeliveryLocator } = await import('../src/storefront/source.ts');
    const live = async () => (await loadDeliveryLocator()).live === true;
    state.answer = { kind: 'failed' };
    expect(await live()).toBe(false);
    state.answer = panel();
    expect(await live()).toBe(true);
    state.answer = { kind: 'failed' };
    expect(await live()).toBe(true);
    state.live = false;
    state.answer = panel();
    expect(await live()).toBe(false);
    state.answer = { kind: 'failed' };
    expect(await live()).toBe(false);
  });

  it('shares one short read, also a failed one, and asks nothing for a prefetch', async () => {
    state.answer = { kind: 'failed' };
    await maps();
    for (const options of state.options) {
      const { share } = options as { share: (answer: ApiRead<unknown>) => boolean };
      expect(share({ kind: 'failed' })).toBe(true);
      // One visitor's own limit says nothing about the others.
      expect(share({ kind: 'failed', status: 429 })).toBe(false);
      expect(options).toMatchObject({ timeoutMs: expect.any(Number) as number });
    }
    state.options = [];
    await maps({ 'next-router-prefetch': '1' });
    expect(state.options).toHaveLength(1);
  });
});
