import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/store-hours/route.ts';
import {
  HOURS_OFF_MS,
  PAGE_HOURS_TIMEOUT_MS,
  forgetHoursOff,
  loadPageStoreHours,
} from '../src/store-hours/store-hours-source.ts';
import type { ApiRead } from '../src/storefront/api.ts';

// The server's read of the opening hours and the route the open page asks.

const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90';
const site = vi.hoisted(
  (): { host: string; answer: ApiRead<unknown>; reads: { path: string; options: unknown }[] } => ({
    host: 'au.example',
    answer: { kind: 'failed' },
    reads: [],
  }),
);

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve({ get: () => site.host }),
}));
vi.mock('../src/storefront/config.ts', () => ({
  storefrontApiConfig: () => ({}),
  storefrontHostFor: (_config: unknown, host: string) => ({
    marketId: host === 'au.example' ? 'AU' : 'ZZ',
  }),
}));
vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string, options: unknown) => {
    site.reads.push({ path, options });
    return Promise.resolve(site.answer);
  },
}));

const OPEN = {
  sellerId: SELLER,
  zone: 'Asia/Tokyo',
  status: 'open',
  openNow: true,
  closesAt: '2027-01-05T10:00:00Z',
  opensAt: null,
  changesAt: '2027-01-05T10:00:00Z',
  extraMinutes: null,
  week: [],
  specialDays: [],
  closedDays: null,
};
const on: ApiRead<unknown> = {
  kind: 'ok',
  body: { enabled: true, asOf: '2027-01-05T02:00:00Z', stores: [OPEN] },
};
const off: ApiRead<unknown> = {
  kind: 'ok',
  body: { enabled: false, asOf: '2027-01-05T02:00:00Z', stores: [] },
};
const ask = (query = `?ids=${SELLER}`) =>
  GET(new Request(`https://shop.example/api/store-hours${query}`));

beforeEach(() => {
  forgetHoursOff();
  site.host = 'au.example';
  site.reads = [];
});

describe('the opening hours route', () => {
  it('answers the hours of the asked sellers, never cached', async () => {
    site.answer = on;
    const response = await ask();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ enabled: true, stores: [OPEN] });
    expect(site.reads).toEqual([
      { path: `sellers/store-openings?sellerIds=${SELLER}`, options: {} },
    ]);
  });

  it('refuses anything but 1 to 20 seller ids without a read', async () => {
    const many = Array.from(
      { length: 21 },
      (_, n) => `0198a2c4-7d1e-7b3a-9c55-${String(n).padStart(12, '0')}`,
    );
    for (const query of ['', '?ids=', '?ids=kedron', `?ids=${many.join(',')}`])
      expect((await ask(query)).status).toBe(400);
    expect(site.reads).toEqual([]);
  });

  it('is 503 when the hours cannot be read or the answer is not one', async () => {
    site.answer = { kind: 'failed', status: 503, code: 'sellers.unavailable' };
    expect((await ask()).status).toBe(503);
    site.answer = { kind: 'ok', body: { enabled: true } };
    expect((await ask()).status).toBe(503);
  });

  it('asks the API once a minute and Market while store hours are off', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-05T02:00:00Z') });
    try {
      site.answer = off;
      expect(await (await ask()).json()).toEqual({ enabled: false });
      await ask();
      expect(site.reads).toHaveLength(1);
      site.host = 'zz.example';
      await ask();
      expect(site.reads).toHaveLength(2);
      site.host = 'au.example';
      vi.advanceTimersByTime(HOURS_OFF_MS + 1);
      site.answer = on;
      expect(await (await ask()).json()).toMatchObject({ enabled: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes an API without the route as "off"', async () => {
    site.answer = { kind: 'failed', status: 404 };
    expect(await (await ask()).json()).toEqual({ enabled: false });
  });
});

it('the store page waits only a short time for the hours', async () => {
  site.answer = on;
  await loadPageStoreHours(SELLER);
  expect(site.reads[0]?.options).toEqual({ timeoutMs: PAGE_HOURS_TIMEOUT_MS });
});
