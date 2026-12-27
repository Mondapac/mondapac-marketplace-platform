import { beforeEach, describe, expect, it, vi } from 'vitest';

// Refer a seller (marketing plan PR 3.8) shows only while the store has something to see there: the
// Market's switch off, or a closed program the store was never in, takes the key from the session.

const mocks = vi.hoisted(() => ({ serverGet: vi.fn(), host: 'seller.one.test' }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: mocks.host })),
}));
vi.mock('./config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('./bff.ts', () => ({
  panelHostFor: (_config: unknown, host: string) => ({ marketId: host }),
}));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));

import { forgetExtraPoints, withExtraPoints } from './extra-points-switch.ts';
import { forgetReferralProgram, withReferralProgram } from './referral-program-switch.ts';
import type { SellerSession } from './session.ts';
import { SHOWN_KEPT_MAX, SHOWN_RETRY_MS, SHOWN_TTL_MS } from './shown-page.ts';

const KEY = 'marketing.own-seller-referral.manage';
const OTHER = 'ordering.seller-order.view';
const shown = (value: unknown) => ({ kind: 'ok', body: { shown: value } });
const keysOf = async (keys: string[], sellerId = 'one', sellerAccessState = 'approved') =>
  (
    await withReferralProgram({
      permissionKeys: keys,
      sellerId,
      sellerAccessState,
    } as unknown as SellerSession)
  ).permissionKeys;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-04T12:30:00Z') });
  mocks.serverGet.mockReset();
  mocks.host = 'seller.one.test';
  forgetReferralProgram();
  forgetExtraPoints();
});

describe('the key of Refer a seller', () => {
  it('stays while there is something to see, and only it goes while there is not', async () => {
    mocks.serverGet.mockResolvedValue(shown(true));
    expect(await keysOf([KEY, OTHER])).toEqual([KEY, OTHER]);
    forgetReferralProgram();
    mocks.serverGet.mockResolvedValue(shown(false));
    expect(await keysOf([KEY, OTHER])).toEqual([OTHER]);
  });

  it('is not asked about for a member without it, or before approval', async () => {
    expect(await keysOf([OTHER])).toEqual([OTHER]);
    expect(await keysOf([KEY, OTHER], 'one', 'pending')).toEqual([OTHER]);
    expect(mocks.serverGet).not.toHaveBeenCalled();
  });

  it('is read once a minute for each store of each Market', async () => {
    mocks.serverGet.mockResolvedValue(shown(true));
    await keysOf([KEY]);
    await keysOf([KEY]);
    expect(mocks.serverGet).toHaveBeenCalledTimes(1);
    mocks.serverGet.mockResolvedValue(shown(false));
    expect(await keysOf([KEY], 'two')).toEqual([]);
    mocks.host = 'seller.two.test';
    expect(await keysOf([KEY])).toEqual([]);
    mocks.host = 'seller.one.test';
    expect(await keysOf([KEY])).toEqual([KEY]);
    vi.advanceTimersByTime(SHOWN_TTL_MS);
    expect(await keysOf([KEY])).toEqual([]);
  });

  it('goes when the answer cannot be read, and is asked for again a few seconds later', async () => {
    for (const answer of [{ kind: 'unavailable' }, { kind: 'forbidden' }, shown('yes')]) {
      mocks.serverGet.mockResolvedValueOnce(answer);
      expect(await keysOf([KEY])).toEqual([]);
      const reads = mocks.serverGet.mock.calls.length;
      expect(await keysOf([KEY])).toEqual([]);
      expect(mocks.serverGet).toHaveBeenCalledTimes(reads);
      vi.advanceTimersByTime(SHOWN_RETRY_MS);
    }
    mocks.serverGet.mockResolvedValue(shown(true));
    expect(await keysOf([KEY])).toEqual([KEY]);
  });

  it('keeps a limited number of answers, and drops the oldest', async () => {
    mocks.serverGet.mockResolvedValue(shown(true));
    for (let n = 0; n <= SHOWN_KEPT_MAX; n += 1) await keysOf([KEY], `s${n}`);
    mocks.serverGet.mockClear();
    await keysOf([KEY], `s${SHOWN_KEPT_MAX}`);
    expect(mocks.serverGet).not.toHaveBeenCalled();
    await keysOf([KEY], 's0');
    expect(mocks.serverGet).toHaveBeenCalledTimes(1);
  });
});

describe('the key of Extra points', () => {
  const POINTS = 'loyalty.own-shop-points.manage';
  const left = async (body: unknown) => {
    forgetExtraPoints();
    mocks.serverGet.mockResolvedValue({ kind: 'ok', body });
    const session = {
      permissionKeys: [POINTS, KEY],
      sellerId: 'one',
      sellerAccessState: 'approved',
    };
    return (await withExtraPoints(session as unknown as SellerSession)).permissionKeys;
  };

  it('stays while shops can give them, and for a store that still has them on', async () => {
    expect(await left({ open: true, terms: null })).toEqual([POINTS, KEY]);
    expect(await left({ open: false, terms: { perMajor: 2 } })).toEqual([POINTS, KEY]);
    expect(await left({ open: false, terms: { perMajor: 0 } })).toEqual([KEY]);
    expect(await left({ open: false, terms: null })).toEqual([KEY]);
    expect(await left(null)).toEqual([KEY]);
  });
});
