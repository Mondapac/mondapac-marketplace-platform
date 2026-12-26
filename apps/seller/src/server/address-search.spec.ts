import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

vi.mock('next/headers', () => ({ headers: vi.fn(), cookies: vi.fn() }));

import {
  KEEPS_PER_DAY,
  KEEPS_PER_MINUTE,
  PROCESS_KEEPS_PER_MINUTE,
  SEARCHES_PER_MINUTE,
  addressSearchLimits,
  answerAddress,
  searchIsOn,
  type AddressSearchDeps,
} from './address-search.ts';

const TOKEN = 'pk.test-token-not-real-0123456789';
const HOSTS = [
  { origin: 'http://seller.localhost:3001', host: 'seller.localhost:3001', marketId: 'AU' },
  { origin: 'http://zz.localhost:3001', host: 'zz.localhost:3001', marketId: 'ZZ' },
  { origin: 'http://off.localhost:3001', host: 'off.localhost:3001', marketId: 'YY' },
];

const feature = (street: string, type = 'address') => ({
  properties: {
    mapbox_id: `id-${street}`,
    feature_type: type,
    name: street,
    coordinates: { longitude: 153.1, latitude: -27.6 },
    context: {
      locality: { name: 'Underwood' },
      postcode: { name: '4119' },
      region: { name: 'Queensland', region_code: 'QLD' },
    },
  },
});
const mapbox = (...features: object[]) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ features })));

const depsWith = (more: Partial<AddressSearchDeps> = {}): AddressSearchDeps => ({
  config: {
    token: TOKEN,
    countries: new Map([
      ['AU', 'au'],
      ['ZZ', 'zz'],
    ]),
  },
  hostOf: (raw) => HOSTS.find((host) => host.host === raw),
  session: () => Promise.resolve({ kind: 'ok', body: { accountId: 'account-1' } }),
  limits: addressSearchLimits(),
  fetch: mapbox(feature('12 Example Street')),
  ...more,
});

function post(body: unknown = { q: '12 example st' }, headers: Record<string, string> = {}) {
  return new Request('http://seller.localhost:3001/api/address-search/search', {
    method: 'POST',
    headers: {
      host: 'seller.localhost:3001',
      origin: 'http://seller.localhost:3001',
      'sec-fetch-site': 'same-origin',
      cookie: '__Host-session-seller-AU=secret',
      'user-agent': 'browser',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const asked = (deps: AddressSearchDeps) =>
  vi.mocked(deps.fetch).mock.calls.map(([url]) => new URL(url as string));

let warn: MockInstance<typeof console.warn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the setup's address search", () => {
  it('answers street addresses only, without a position or an id', async () => {
    const deps = depsWith({
      fetch: mapbox(feature('12 Example Street'), feature('Underwood', 'locality')),
    });
    const response = await answerAddress(deps, post(), 'search');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.json()).toEqual({
      places: [
        { street: '12 Example Street', suburb: 'Underwood', region: 'QLD', postcode: '4119' },
      ],
    });
    const [url] = asked(deps);
    expect(Object.fromEntries(url!.searchParams)).toMatchObject({
      q: '12 example st',
      country: 'au',
      types: 'address',
    });
    expect(url!.searchParams.has('permanent')).toBe(false);
  });

  it('sends Mapbox nothing about the seller', async () => {
    const deps = depsWith();
    await answerAddress(deps, post(), 'search');
    const [, init] = vi.mocked(deps.fetch).mock.calls[0]!;
    expect(init).not.toHaveProperty('headers');
    expect(init).toMatchObject({ redirect: 'error' });
  });

  it('searches the country of the Market of the host', async () => {
    const deps = depsWith();
    const headers = { host: 'zz.localhost:3001', origin: 'http://zz.localhost:3001' };
    expect((await answerAddress(deps, post(undefined, headers), 'search')).status).toBe(200);
    expect(asked(deps)[0]!.searchParams.get('country')).toBe('zz');
  });

  it('asks for the picked address as a permanent answer, and says when there is none', async () => {
    const deps = depsWith();
    const response = await answerAddress(deps, post(), 'keep');
    expect(await response.json()).toMatchObject({ place: { street: '12 Example Street' } });
    expect(asked(deps)[0]!.searchParams.get('permanent')).toBe('true');
    const none = depsWith({ fetch: mapbox() });
    expect(await (await answerAddress(none, post(), 'keep')).json()).toEqual({ place: null });
  });

  it('is off without a token, for a Market without a country and on an unknown host', async () => {
    const off = depsWith({ config: null });
    expect(searchIsOn(off, 'seller.localhost:3001')).toBe(false);
    expect((await answerAddress(off, post(), 'search')).status).toBe(404);
    const deps = depsWith();
    expect(searchIsOn(deps, 'seller.localhost:3001')).toBe(true);
    for (const host of ['off.localhost:3001', 'evil.example']) {
      expect(searchIsOn(deps, host), host).toBe(false);
      expect((await answerAddress(deps, post(undefined, { host }), 'search')).status).toBe(404);
    }
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it("refuses another site's page before the session is read", async () => {
    const session = vi.fn<AddressSearchDeps['session']>();
    const deps = depsWith({ session });
    const other: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { origin: 'https://evil.example' },
    ];
    for (const headers of other) {
      expect((await answerAddress(deps, post(undefined, headers), 'search')).status).toBe(403);
    }
    expect(session).not.toHaveBeenCalled();
  });

  it('asks Mapbox only for a signed-in seller', async () => {
    for (const ask of ['search', 'keep'] as const) {
      const out = depsWith({ session: () => Promise.resolve({ kind: 'signed-out' }) });
      expect((await answerAddress(out, post(), ask)).status).toBe(401);
      const down = depsWith({ session: () => Promise.resolve({ kind: 'unavailable' }) });
      expect((await answerAddress(down, post(), ask)).status).toBe(503);
      expect(out.fetch).not.toHaveBeenCalled();
      expect(down.fetch).not.toHaveBeenCalled();
    }
  });

  it('refuses a body that is not a short text', async () => {
    const deps = depsWith();
    const bodies = ['', 'x', 'null', {}, { q: 1 }, { q: ' a ' }, { q: 'a'.repeat(121) }];
    for (const body of [...bodies, { q: 'abc', more: 'x'.repeat(3000) }]) {
      expect((await answerAddress(deps, post(body), 'search')).status).toBe(400);
    }
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('counts per account, and a pick apart from the searches', async () => {
    let accountId = 'account-1';
    const deps = depsWith({ session: () => Promise.resolve({ kind: 'ok', body: { accountId } }) });
    const status = async (ask: 'search' | 'keep') =>
      (await answerAddress(deps, post(), ask)).status;
    for (let i = 0; i < SEARCHES_PER_MINUTE; i += 1) expect(await status('search')).toBe(200);
    const refused = await answerAddress(deps, post(), 'search');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    for (let i = 0; i < KEEPS_PER_MINUTE; i += 1) expect(await status('keep')).toBe(200);
    expect(await status('keep')).toBe(429);
    accountId = 'account-2';
    expect(await status('search')).toBe(200);
    expect(await status('keep')).toBe(200);
  });

  it('does not count against everybody what one account may no longer ask', async () => {
    vi.useFakeTimers();
    let accountId = '';
    const deps = depsWith({ session: () => Promise.resolve({ kind: 'ok', body: { accountId } }) });
    const status = async () => (await answerAddress(deps, post(), 'keep')).status;
    // As many accounts as fill the shared minute, each asking all it may.
    const fillMinute = async () => {
      const seen = new Set<number>();
      for (let i = 0; i < PROCESS_KEEPS_PER_MINUTE; i += 1) {
        accountId = `greedy-${i % (PROCESS_KEEPS_PER_MINUTE / KEEPS_PER_MINUTE)}`;
        seen.add(await status());
      }
      return [...seen];
    };
    for (let minute = 0; minute < KEEPS_PER_DAY / KEEPS_PER_MINUTE; minute += 1) {
      expect(await fillMinute()).toEqual([200]);
      vi.advanceTimersByTime(60_000);
    }
    expect(await fillMinute()).toEqual([429]);
    accountId = 'honest';
    expect(await status()).toBe(200);
  });

  it('stops everybody once the shared minute is spent, and says so once', async () => {
    let accountId = '';
    const deps = depsWith({ session: () => Promise.resolve({ kind: 'ok', body: { accountId } }) });
    for (let i = 0; i < PROCESS_KEEPS_PER_MINUTE; i += 1) {
      accountId = `account-${i}`;
      expect((await answerAddress(deps, post(), 'keep')).status).toBe(200);
    }
    accountId = 'late';
    for (let i = 0; i < 2; i += 1) {
      expect((await answerAddress(deps, post(), 'keep')).status).toBe(429);
    }
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('logs a failure without the token or the address', async () => {
    const answers: (() => Promise<Response>)[] = [
      () => Promise.resolve(new Response('', { status: 500 })),
      () => Promise.reject(new Error(`no route to https://x/?access_token=${TOKEN}`)),
      () => Promise.resolve(new Response('<html>')),
    ];
    for (const answer of answers) {
      const response = await answerAddress(depsWith({ fetch: vi.fn(answer) }), post(), 'search');
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(TOKEN);
    }
    expect(warn).toHaveBeenCalledTimes(answers.length);
    const lines = JSON.stringify(warn.mock.calls);
    expect(lines).not.toContain(TOKEN);
    expect(lines).not.toMatch(/example st/iu);
  });
});
