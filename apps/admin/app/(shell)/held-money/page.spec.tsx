// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import HeldMoneyPage from './page.tsx';

// The Held money page: the permission gate, what a link opens, and what it hands the list.

const mocks = vi.hoisted(() => ({ get: vi.fn(), session: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('../../../src/server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../../src/server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('../../../src/held-money/held-money-list.tsx', () => ({
  HeldMoneyList: (props: object) => <pre>{JSON.stringify(props)}</pre>,
}));

const SELLER = '0190a000-0000-7000-8000-000000000001';
const VIEW = 'commission-payouts.settlement.view';
const session = (permissionKeys: string[]) => ({
  kind: 'ok',
  session: {
    accountId: 'a',
    csrfToken: 'c',
    permissionKeys,
    timezone: null,
    marketTimezone: 'Australia/Brisbane',
  },
});
const open = async (query: Record<string, string> = {}) =>
  render(await HeldMoneyPage({ searchParams: Promise.resolve(query) }));
const handed = () => JSON.parse(document.querySelector('pre')!.textContent) as object;

beforeEach(() => {
  mocks.get.mockReset().mockResolvedValue({ kind: 'ok', body: { listPaging: 'pages' } });
  mocks.session.mockReset().mockResolvedValue(session([VIEW]));
});
afterEach(cleanup);

describe('Held money page', () => {
  it('opens the view and seller of a link, and every row for words it does not know', async () => {
    await open({ view: 'held', sellerId: SELLER });
    expect(handed()).toMatchObject({
      initialView: 'held',
      sellerId: SELLER,
      paging: 'pages',
      marketId: 'AU',
      zone: 'Australia/Brisbane',
      canRemind: false,
      access: { sellers: false, accounts: false, disputes: false },
    });
    cleanup();
    await open({ view: 'x', sellerId: 'y' });
    expect(handed()).toMatchObject({ initialView: 'all', sellerId: null });
  });

  it('offers what the role may do, and Previous and next when paging cannot be read', async () => {
    mocks.get.mockResolvedValue({ kind: 'failed' });
    mocks.session.mockResolvedValue(
      session([
        VIEW,
        'payments.connected-account.view',
        'payments.connected-account.follow-up',
        'sellers.seller.view',
        'commission-payouts.dispute.view',
      ]),
    );
    await open();
    expect(handed()).toMatchObject({
      paging: 'prev-next',
      canRemind: true,
      access: { sellers: true, accounts: true, disputes: true },
    });
  });

  it('shows no list and reads nothing without the key, and keeps its heading', async () => {
    mocks.session.mockResolvedValue(session(['commission-payouts.payout.view']));
    await open();
    expect(document.querySelector('pre')).toBeNull();
    expect(screen.getByText("You don't have access to held money.")).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
    cleanup();
    mocks.session.mockResolvedValue({ kind: 'unavailable' });
    await open();
    expect(screen.getByRole('heading', { level: 1, name: 'Held money' })).toBeTruthy();
  });
});
