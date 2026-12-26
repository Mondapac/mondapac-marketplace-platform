// @vitest-environment jsdom
import type { Crumb } from '@mondapac/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { AdminSession } from '../../../../src/server/session.ts';
import AnalyticsSellersPage, { generateMetadata } from './page.tsx';

// The Sellers page on the server: who may open it, what it reads, and what the top bar and the
// browser tab say.

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  session: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({
    activeId,
    title,
    trail,
    children,
  }: {
    readonly activeId: string;
    readonly title: string;
    readonly trail?: readonly Crumb[];
    readonly children: ReactNode;
  }) => (
    <main data-active={activeId}>
      <nav>{[...(trail ?? []).map((crumb) => crumb.label), title].join(' / ')}</nav>
      {children}
    </main>
  ),
}));

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const SELLERS = 'sellers.seller.view';
const ACCESS = 'identity.seller-access.view';
const EXPORT = 'reporting.marketplace-report.export';

const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  marketTimezone: 'Australia/Brisbane',
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'c',
});
const open = async (permissionKeys: string[], params: Record<string, string> = {}) => {
  mocks.session.mockResolvedValue({ kind: 'ok', session: session(permissionKeys) });
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {await AnalyticsSellersPage({ searchParams: Promise.resolve(params) })}
    </NextIntlClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);

describe('the Analytics > Sellers page', () => {
  it('names the section in the top bar and the browser tab, and marks its menu item', async () => {
    await open([MONEY, ORDERS]);
    expect(screen.getByRole('navigation').textContent).toBe('Analytics / Sellers');
    expect(screen.getByRole('main').dataset.active).toBe('analytics-sellers');
    expect(await generateMetadata()).toEqual({ title: 'Analytics / Sellers' });
  });

  it('reads only its own sections, on the period of the address', async () => {
    await open([MONEY], { period: 'month' });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    const url = new URL(String(mocks.get.mock.calls[0]?.[0]), 'http://api');
    expect(url.pathname).toBe('/dashboard/admin/kpis');
    expect(url.searchParams.get('period')).toBe('month');
    expect(url.searchParams.get('sections')?.split(',')).toEqual([
      'operations',
      'finance',
      'top-sellers',
      'sellers-at-risk',
      'seller-sign-ups',
    ]);
  });

  it.each([[[MONEY]], [[ORDERS]], [[SELLERS]]])('opens with %s alone', async (keys) => {
    await open(keys);
    expect(screen.queryByText("You don't have access to these figures.")).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it.each([[[]], [[ACCESS]], [['catalog.product.view']]])(
    'says there is no access with %s, and reads nothing',
    async (keys) => {
      await open(keys);
      expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Back to dashboard' }).getAttribute('href')).toBe(
        '/',
      );
      expect(screen.getByRole('heading', { level: 1, name: 'Sellers' })).toBeTruthy();
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );

  it('reads the counts of the sellers list, one row at most, only with both of their keys', async () => {
    for (const keys of [[SELLERS], [MONEY, ORDERS, ACCESS]]) {
      await open(keys);
      expect(mocks.get, keys.join(' ')).toHaveBeenCalledTimes(1);
      cleanup();
      mocks.get.mockClear();
    }
    await open([SELLERS, ACCESS]);
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.get).toHaveBeenCalledWith('sellers/admin/list', {
      post: { body: { tab: 'all', limit: 1 }, csrfToken: 'c' },
    });
  });

  it('keeps the rows of that list, a store and its owner, on the server', async () => {
    const counts = { awaitingReview: { onboarding: 1, identityChange: 0 }, incomplete: 0, all: 9 };
    const stateCounts = { approved: 5, changesNeeded: 1, notApproved: 0, suspended: 0 };
    mocks.get.mockResolvedValue({
      kind: 'ok',
      body: { tab: 'all', items: [{ owner: { email: 'x@example.test' } }], counts, stateCounts },
    });
    const { startSellerCounts } = await import('../../../../src/dashboard/load.ts');
    expect(await startSellerCounts(session([SELLERS, ACCESS]))).toEqual({
      kind: 'ok',
      value: { counts, stateCounts },
    });
  });

  it('reads nothing for a refused range, and offers the way back', async () => {
    await open([MONEY, ORDERS, SELLERS, ACCESS], {
      period: 'custom',
      from: '2026-11-20',
      to: '2026-11-01',
    });
    expect(mocks.get).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'go back to 30 days' }).getAttribute('href')).toBe(
      '/analytics/sellers?period=30d',
    );
  });

  it('has no file, so no Export, whatever the keys', async () => {
    await open([MONEY, ORDERS, EXPORT]);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('shows a retry when the session cannot be read', async () => {
    mocks.session.mockResolvedValue({ kind: 'unavailable' });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        {await AnalyticsSellersPage({ searchParams: Promise.resolve({}) })}
      </NextIntlClientProvider>,
    );
    expect(mocks.get).not.toHaveBeenCalled();
    expect(screen.queryByRole('main')).toBeNull();
  });
});
