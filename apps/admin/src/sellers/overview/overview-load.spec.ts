import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { loadOverview } from './overview-load.ts';

const SELLER = '0190a000-0000-7000-8000-0000000000a1';

beforeEach(() => {
  mocks.get.mockReset();
  mocks.get.mockResolvedValue({ kind: 'unavailable' });
});

describe('loadOverview', () => {
  it('reads only the public rating for a role with no keys', async () => {
    const data = await loadOverview(SELLER, []);
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get.mock.calls[0]![0]).toBe(`reviews/sellers/${SELLER}/summary`);
    expect(mocks.get.mock.calls[0]![1]).toMatchObject({ anonymous: true });
    expect(data.health).toBeNull();
    expect(data.money).toBeNull();
  });

  it('reads each panel with its own key, and a failing read leaves only that panel empty', async () => {
    mocks.get.mockImplementation((path: string) => {
      if (path.endsWith('/health')) return Promise.resolve({ kind: 'unavailable' });
      if (path.includes('/payout-holds'))
        return Promise.resolve({ kind: 'ok', body: { counts: { active: 2 } } });
      if (path.includes('/ledger'))
        return Promise.resolve({
          kind: 'ok',
          body: { currency: 'AUD', totals: { sales: '100', commission: '10' } },
        });
      return Promise.resolve({ kind: 'forbidden' });
    });
    const data = await loadOverview(SELLER, [
      'sellers.seller.view',
      'commission-payouts.settlement.view',
    ]);
    expect(data.health).toBeNull();
    expect(data.activeHolds).toBe(2);
    expect(data.money).toEqual({ currency: 'AUD', sales: '100', commission: '10' });
    expect(data.terms).toBeNull();
    const paths = mocks.get.mock.calls.map((c) => c[0] as string);
    expect(paths.some((p) => p.startsWith('ordering/admin/orders'))).toBe(false);
    expect(paths.some((p) => p.includes('payout-terms'))).toBe(false);
  });

  it('counts the seller orders from the page total only', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('ordering/admin/orders')
          ? { kind: 'ok', body: { total: 128 } }
          : { kind: 'unavailable' },
      ),
    );
    expect((await loadOverview(SELLER, ['ordering.order.view'])).ordersTotal).toBe(128);
  });

  it('sends a signed-out admin to sign in', async () => {
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(loadOverview(SELLER, [])).rejects.toThrow('redirect:/session-ended');
  });
});
