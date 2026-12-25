import { beforeEach, describe, expect, it, vi } from 'vitest';

// The Market's switch of store hours (ADR-0064, R18): off or unreadable, the session loses its two
// keys, so no menu, hub, search or page shows them; and what the page loader does with the rest.

const mocks = vi.hoisted(() => ({
  serverGet: vi.fn(),
  requireSession: vi.fn(),
  host: 'seller.one.test',
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: mocks.host })),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('./config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('./bff.ts', () => ({
  panelHostFor: (_config: unknown, host: string) => ({ marketId: host }),
}));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));
vi.mock('./session.ts', () => ({ requireSession: mocks.requireSession }));

import type { SellerSession } from './session.ts';
import { loadStoreHoursPage } from './store-hours-page.ts';
import {
  forgetStoreHoursSwitch,
  SWITCH_TTL_MS,
  withStoreHoursSwitch,
} from './store-hours-switch.ts';

const VIEW = 'sellers.store-hours.view';
const MANAGE = 'sellers.store-hours.manage';
const OTHER = 'ordering.seller-order.view';
const session = (permissionKeys: string[], sellerAccessState = 'approved') =>
  ({ permissionKeys, sellerAccessState }) as unknown as SellerSession;
const hours = (enabled: boolean) => ({
  kind: 'ok',
  body: {
    enabled,
    version: 0,
    zone: 'Pacific/Auckland',
    week: null,
    marketWeek: [],
    specialDays: [],
    limits: { periodsPerDayMax: 4, specialDaysMax: 60, daysAheadMax: 400, closedDaysMax: 30 },
    calendar: { holidays: [], occasions: [] },
  },
});
const keysAfter = async (keys: string[], state?: string) =>
  (await withStoreHoursSwitch(session(keys, state))).permissionKeys;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-04T12:30:00Z') });
  mocks.serverGet.mockReset();
  mocks.host = 'seller.one.test';
  forgetStoreHoursSwitch();
});

describe('the switch of the Market', () => {
  it('keeps both keys while it is on, and takes only them while it is off', async () => {
    mocks.serverGet.mockResolvedValue(hours(true));
    expect(await keysAfter([VIEW, MANAGE, OTHER])).toEqual([VIEW, MANAGE, OTHER]);
    forgetStoreHoursSwitch();
    mocks.serverGet.mockResolvedValue(hours(false));
    expect(await keysAfter([VIEW, MANAGE, OTHER])).toEqual([OTHER]);
  });

  it('is read once a minute for each Market, and not at all for a session it cannot change', async () => {
    mocks.serverGet.mockResolvedValue(hours(false));
    await keysAfter([OTHER]);
    expect(await keysAfter([VIEW, OTHER], 'pending')).toEqual([OTHER]);
    expect(mocks.serverGet).toHaveBeenCalledTimes(0);
    await keysAfter([VIEW]);
    await keysAfter([VIEW]);
    expect(mocks.serverGet).toHaveBeenCalledTimes(1);
    mocks.host = 'seller.two.test';
    mocks.serverGet.mockResolvedValue(hours(true));
    expect(await keysAfter([VIEW])).toEqual([VIEW]);
    mocks.host = 'seller.one.test';
    expect(await keysAfter([VIEW])).toEqual([]);
    vi.advanceTimersByTime(SWITCH_TTL_MS);
    expect(await keysAfter([VIEW])).toEqual([VIEW]);
  });

  it('hides the page when it cannot be read, and tries again at the next page', async () => {
    mocks.serverGet.mockResolvedValueOnce({ kind: 'unavailable' });
    expect(await keysAfter([VIEW])).toEqual([]);
    mocks.serverGet.mockResolvedValue(hours(true));
    expect(await keysAfter([VIEW])).toEqual([VIEW]);
  });
});

describe('the page', () => {
  const load = (keys: string[], state?: string) => {
    mocks.requireSession.mockResolvedValue({ kind: 'ok', session: session(keys, state) });
    return loadStoreHoursPage();
  };

  it("opens with today on the store's own clock, to change or only to look", async () => {
    mocks.serverGet.mockResolvedValue(hours(true));
    expect(await load([VIEW, MANAGE])).toMatchObject({
      kind: 'ok',
      today: '2027-01-05',
      canEdit: true,
    });
    expect(await load([VIEW])).toMatchObject({ kind: 'ok', canEdit: false });
  });

  it('reads the status beside the hours, and works without it', async () => {
    const closedDays = { id: 'c', firstDate: '2027-01-08', lastDate: '2027-01-09', message: null };
    mocks.serverGet.mockImplementation((path: string) =>
      Promise.resolve(
        path === 'sellers/store-status' ? { kind: 'ok', body: { closedDays } } : hours(true),
      ),
    );
    expect(await load([VIEW, 'sellers.store-status.manage'])).toMatchObject({
      status: { closedDays },
      canClose: true,
    });
    mocks.serverGet.mockImplementation((path: string) =>
      Promise.resolve(path === 'sellers/store-status' ? { kind: 'unavailable' } : hours(true)),
    );
    expect(await load([VIEW])).toMatchObject({ kind: 'ok', status: null, canClose: false });
  });

  it('does not open without the key or with the switch off', async () => {
    expect((await load([OTHER])).kind).toBe('no-access');
    expect(mocks.serverGet).not.toHaveBeenCalled();
    mocks.serverGet.mockResolvedValue(hours(false));
    expect((await load([VIEW])).kind).toBe('no-access');
  });

  it('keeps its shell when the hours fail to load, and sends others where they belong', async () => {
    mocks.serverGet.mockResolvedValue({ kind: 'ok', body: {} });
    expect(await load([VIEW])).toMatchObject({ kind: 'unavailable', session: {} });
    mocks.serverGet.mockResolvedValue({ kind: 'signed-out' });
    await expect(load([VIEW])).rejects.toThrow('REDIRECT:/session-ended');
    await expect(load([VIEW], 'pending')).rejects.toThrow('REDIRECT:');
  });
});
