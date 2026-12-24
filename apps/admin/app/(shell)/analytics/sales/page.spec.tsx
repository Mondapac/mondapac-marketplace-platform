// @vitest-environment jsdom
import type { Crumb } from '@mondapac/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { AdminSession } from '../../../../src/server/session.ts';
import AnalyticsSalesPage, { generateMetadata } from './page.tsx';

// The Sales page on the server: who may open it, what it reads, and what the top bar and the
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
      {await AnalyticsSalesPage({ searchParams: Promise.resolve(params) })}
    </NextIntlClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);

describe('the Analytics > Sales page', () => {
  it('names the section in the top bar and the browser tab, and marks its menu item', async () => {
    await open([MONEY, ORDERS]);
    expect(screen.getByRole('navigation').textContent).toBe('Analytics / Sales');
    expect(screen.getByRole('main').dataset.active).toBe('analytics-sales');
    expect(await generateMetadata()).toEqual({ title: 'Analytics / Sales' });
  });

  it('reads only its own sections, on the period of the address', async () => {
    await open([MONEY], { period: 'month' });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    const url = new URL(String(mocks.get.mock.calls[0]?.[0]), 'http://api');
    expect(url.pathname).toBe('/dashboard/admin/kpis');
    expect(url.searchParams.get('period')).toBe('month');
    expect(url.searchParams.get('sections')?.split(',')).toEqual([
      'finance',
      'operations',
      'market-target',
      'top-categories',
    ]);
  });

  it.each([[[MONEY]], [[ORDERS]]])('opens with %s alone', async (keys) => {
    await open(keys);
    expect(screen.queryByText("You don't have access to these figures.")).toBeNull();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    [[]],
    [['settings.monthly-revenue-target.view']],
    [['catalog.product.view']],
    [[EXPORT]],
  ])('says there is no access with %s, and reads nothing', async (keys) => {
    await open(keys);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to dashboard' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('heading', { level: 1, name: 'Sales' })).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('offers Export only with the three keys of the daily report', async () => {
    await open([MONEY, ORDERS]);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    cleanup();
    await open([MONEY, ORDERS, EXPORT]);
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
  });

  it('shows a retry when the session cannot be read', async () => {
    mocks.session.mockResolvedValue({ kind: 'unavailable' });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        {await AnalyticsSalesPage({ searchParams: Promise.resolve({}) })}
      </NextIntlClientProvider>,
    );
    expect(mocks.get).not.toHaveBeenCalled();
    expect(screen.queryByRole('main')).toBeNull();
  });
});
