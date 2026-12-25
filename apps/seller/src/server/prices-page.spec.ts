import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
const requireSession = vi.fn();
vi.mock('./session.ts', () => ({ requireSession: (): unknown => requireSession() }));
const serverGet = vi.fn();
vi.mock('./server-fetch.ts', () => ({ serverGet: (path: string): unknown => serverGet(path) }));
vi.mock('./seller-zone.ts', () => ({
  readSellerZone: () => Promise.resolve('Australia/Brisbane'),
}));

import { SETUP_ROOT } from '../setup/steps.ts';
import { loadPricesPage } from './prices-page.ts';

const signIn = (sellerAccessState: string, permissionKeys = ['pricing.price.view']) =>
  requireSession.mockResolvedValue({ kind: 'ok', session: { sellerAccessState, permissionKeys } });
const answer = (prices: { kind: string }) =>
  serverGet.mockImplementation((path: string) =>
    Promise.resolve(path.startsWith('pricing/') ? prices : { kind: 'ok', body: {} }),
  );

describe('loadPricesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['approved', false],
    ['pending', true],
  ] as const)('opens for an %s seller the API lets in', async (state, beforeApproval) => {
    signIn(state);
    answer({ kind: 'ok', body: {} } as { kind: string });
    expect(await loadPricesPage('o1')).toMatchObject({ kind: 'ok', beforeApproval });
  });

  it('sends a waiting seller that may not prepare, and a rejected one, back to its setup', async () => {
    signIn('pending');
    answer({ kind: 'forbidden' });
    await expect(loadPricesPage('o1')).rejects.toThrow(`redirect:${SETUP_ROOT}`);
    signIn('rejected');
    serverGet.mockClear();
    await expect(loadPricesPage('o1')).rejects.toThrow(`redirect:${SETUP_ROOT}`);
    expect(serverGet).not.toHaveBeenCalled();
  });

  it('needs the key to see prices', async () => {
    signIn('pending', []);
    expect(await loadPricesPage('o1')).toMatchObject({ kind: 'no-access' });
  });
});
