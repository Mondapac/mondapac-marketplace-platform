// @vitest-environment jsdom
import type { Crumb } from '@mondapac/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';
import type { AdminSession } from '../../../../src/server/session.ts';
import AnalyticsMarketingPage, { generateMetadata } from './page.tsx';

// The Marketing page on the server: who may open it, what it reads, and what the top bar and the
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
const OTHER = 'promotions.promotion.manage';

/** What the Viewer role holds of these pages' keys (`platform-roles.seed.ts`): no promotion management. */
const VIEWER = [
  'commission-payouts.settlement.view',
  'ordering.order.view',
  'commission-payouts.dispute.view',
  'promotions.promotion.view',
];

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
      {await AnalyticsMarketingPage({ searchParams: Promise.resolve(params) })}
    </NextIntlClientProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);

describe('the Analytics > Marketing page', () => {
  it.each([[MONEY, OTHER]])(
    'opens with %s, named after its section, and reads only its own',
    async (...keys) => {
      await open(keys, { period: 'month' });
      expect(screen.getByRole('navigation').textContent).toBe('Analytics / Marketing');
      expect(screen.getByRole('main').dataset.active).toBe('analytics-marketing');
      expect(await generateMetadata()).toEqual({ title: 'Analytics / Marketing' });
      expect(mocks.get).toHaveBeenCalledTimes(1);
      const url = new URL(String(mocks.get.mock.calls[0]?.[0]), 'http://api');
      expect(url.pathname).toBe('/dashboard/admin/kpis');
      expect(url.searchParams.get('period')).toBe('month');
      expect(url.searchParams.get('sections')).toBe(
        'discount-cost,new-buyers,running-discounts,coupons,campaign-link-sales,friend-referrals,shop-referrals,points-program',
      );
    },
  );

  it.each([[], [MONEY], [OTHER], [ORDERS]])(
    'says there is no access with [%s] alone, and reads nothing',
    async (...keys) => {
      await open(keys);
      expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
      expect(mocks.get).not.toHaveBeenCalled();
    },
  );

  it('is closed to the Viewer role, which may not see promotion spend', async () => {
    await open(VIEWER);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('offers no Export, even with the keys of the daily report', async () => {
    await open([MONEY, ORDERS, OTHER, 'reporting.marketplace-report.export']);
    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });
});
