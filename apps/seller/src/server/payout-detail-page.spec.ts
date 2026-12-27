import { beforeEach, describe, expect, it, vi } from 'vitest';

// The loader of one payout's page: who may see it and what each answer of the API becomes.
const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  serverGet: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('./session.ts', () => ({ requireSession: mocks.requireSession }));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));

import { loadPayoutDetailPage } from './payout-detail-page.ts';

const ID = '0190a000-0000-7000-8000-0000000000a1';
const PAYOUT = { payoutId: ID, status: 'paid' };
const signedIn = (permissionKeys: string[], sellerAccessState = 'approved') =>
  mocks.requireSession.mockResolvedValue({
    kind: 'signed-in',
    session: { sellerAccessState, permissionKeys },
  });
const reads = (payout: unknown, setting: unknown = { kind: 'ok', body: { listPaging: 'pages' } }) =>
  mocks.serverGet.mockImplementation((path: string) =>
    Promise.resolve(path === `commission-payouts/seller/payouts/${ID}` ? payout : setting),
  );

beforeEach(() => {
  vi.clearAllMocks();
  signedIn(['commission-payouts.earnings.view']);
});

describe('loadPayoutDetailPage', () => {
  it('reads the payout and the paging of the Market', async () => {
    reads({ kind: 'ok', body: PAYOUT });
    expect(await loadPayoutDetailPage(ID)).toMatchObject({
      kind: 'ok',
      payout: PAYOUT,
      paging: 'pages',
    });
  });

  it('pages by previous and next when the setting cannot be read', async () => {
    reads({ kind: 'ok', body: PAYOUT }, { kind: 'unavailable' });
    expect(await loadPayoutDetailPage(ID)).toMatchObject({ kind: 'ok', paging: 'prev-next' });
  });

  it('reads nothing without the earnings permission', async () => {
    signedIn([]);
    expect((await loadPayoutDetailPage(ID)).kind).toBe('no-access');
    expect(mocks.serverGet).not.toHaveBeenCalled();
  });

  it.each([
    ['not-found', 'not-found'],
    ['forbidden', 'no-access'],
    ['unavailable', 'unavailable'],
  ])('turns %s into %s', async (kind, page) => {
    reads({ kind });
    expect((await loadPayoutDetailPage(ID)).kind).toBe(page);
  });

  it('sends a seller who is not approved to the set-up, and an ended session to its page', async () => {
    signedIn(['commission-payouts.earnings.view'], 'draft');
    await expect(loadPayoutDetailPage(ID)).rejects.toThrow('REDIRECT:');
    signedIn(['commission-payouts.earnings.view']);
    reads({ kind: 'signed-out' });
    await expect(loadPayoutDetailPage(ID)).rejects.toThrow('REDIRECT:/session-ended');
  });
});
