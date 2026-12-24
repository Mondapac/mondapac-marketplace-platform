// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const { serverGet } = vi.hoisted(() => ({
  serverGet: vi.fn<(path: string) => Promise<unknown>>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/delivery-costs',
  // As Next's own: nothing after it runs.
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../../server/session.ts', () => ({ requireSession: vi.fn() }));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet }));
vi.mock('../../server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../../server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('./delivery-costs-list.tsx', () => ({
  DeliveryCostsList: (props: { link: { query: object }; canSeeCosts: boolean }) => (
    <p>
      the list {JSON.stringify(props.link.query)}, costs {String(props.canSeeCosts)}
    </p>
  ),
}));
vi.mock('./invoices/invoices-tab.tsx', () => ({
  InvoicesTab: (props: { paging: string; canManage: boolean }) => (
    <p>
      the invoices, {props.paging}, {props.canManage ? 'may add' : 'read only'}
    </p>
  ),
}));

import DeliveryCostsPage from '../../../app/(shell)/delivery-costs/page.tsx';
import { requireSession } from '../../server/session.ts';
import { rowsHref } from './report/report-href.ts';

const LIST = 'ordering.order.view';
const INVOICES = 'shipping.courier-invoice.view';
const REPORT_KEY = 'reporting.delivery-report.view';
const COSTS_KEY = 'shipping.carrier-delivery.view';

async function show(keys: string[], params: Record<string, string> = {}) {
  vi.mocked(requireSession).mockResolvedValue({
    kind: 'ok',
    session: {
      permissionKeys: keys,
      csrfToken: 'csrf',
      accountId: 'a1',
      timezone: null,
      marketTimezone: 'Australia/Brisbane',
    },
  } as never);
  serverGet.mockResolvedValue({ kind: 'ok', body: { listPaging: 'pages' } });
  const page = await DeliveryCostsPage({ searchParams: Promise.resolve(params) });
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {page}
    </NextIntlClientProvider>,
  );
}
const asked = () => serverGet.mock.calls.map(([path]) => path);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const link = (name: string) => screen.queryByRole('link', { name })?.getAttribute('href') ?? null;

describe('Deliveries page', () => {
  it('opens on the list for the list key, with a way to the report', async () => {
    await show([LIST, REPORT_KEY]);
    expect(screen.getByRole('heading', { level: 1, name: 'Deliveries' })).toBeTruthy();
    expect(screen.getByText('the list {}, costs false')).toBeTruthy();
    expect(link('View report')).toBe('/analytics/delivery-costs?period=30d');
    expect(link('Report')).toBeNull();
    expect(asked()).toEqual(['settings/admin/list-paging']);
  });

  it('sends an old address of the report to Analytics, on the same period or range', async () => {
    await expect(show([LIST, REPORT_KEY], { tab: 'report' })).rejects.toThrow(
      'redirect /analytics/delivery-costs?period=30d',
    );
    await expect(show([LIST, REPORT_KEY], { tab: 'report', period: 'month' })).rejects.toThrow(
      'redirect /analytics/delivery-costs?period=month',
    );
    const range = { period: 'custom', from: '2026-01-01', to: '2026-01-31' };
    await expect(show([REPORT_KEY, INVOICES], { tab: 'report', ...range })).rejects.toThrow(
      'redirect /analytics/delivery-costs?period=custom&from=2026-01-01&to=2026-01-31',
    );
    expect(asked()).toEqual([]);
  });

  it('sends a session with only the report key to Analytics, whatever the address', async () => {
    await expect(show([REPORT_KEY], { period: '7d' })).rejects.toThrow(
      'redirect /analytics/delivery-costs?period=7d',
    );
    await expect(show([REPORT_KEY], { tab: 'cost-over-cap' })).rejects.toThrow(
      'redirect /analytics/delivery-costs?period=30d',
    );
  });

  it('takes nothing but a period to the report, however odd the address', async () => {
    await expect(
      show([REPORT_KEY], { tab: 'report', period: 'custom', from: '//evil.example', to: '&x=1' }),
    ).rejects.toThrow(
      'redirect /analytics/delivery-costs?period=custom&from=%2F%2Fevil.example&to=%26x%3D1',
    );
  });

  it('opens the list for an old link and keeps the period for the way back', async () => {
    await show([LIST, REPORT_KEY], { tab: 'cost-over-cap', period: '7d' });
    expect(screen.getByText('the list {"tab":"cost-over-cap"}, costs false')).toBeTruthy();
    expect(link('View report')).toBe('/analytics/delivery-costs?period=7d');
  });

  it('opens the rows a figure of the report links to, and leads back to the same range', async () => {
    const range = { id: 'custom', from: '2026-11-24', to: '2026-12-23' } as const;
    const href = rowsHref(range, range, { filters: { costStatus: 'waiting' } });
    const { searchParams } = new URL(href, 'http://x');
    await show([LIST, REPORT_KEY, COSTS_KEY], Object.fromEntries(searchParams));
    expect(
      screen.getByText(
        'the list {"tab":"all","filters":{"costStatus":"waiting","paid":"2026-11-24..2026-12-23"}}, costs true',
      ),
    ).toBeTruthy();
    expect(link('View report')).toBe(
      '/analytics/delivery-costs?period=custom&from=2026-11-24&to=2026-12-23',
    );
  });

  it('shows only the list, with no link to the report, without the report key', async () => {
    await show([LIST], { tab: 'report' });
    expect(screen.getByText('the list {}, costs false')).toBeTruthy();
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  it('opens the invoices in their own tab, with the period for the way back', async () => {
    await show([LIST, REPORT_KEY, INVOICES], { tab: 'invoices', period: '7d' });
    expect(screen.getByText('the invoices, pages, read only')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invoices' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(link('Deliveries')).toBe('/delivery-costs?tab=deliveries&period=7d');
    expect(link('View report')).toBe('/analytics/delivery-costs?period=7d');
  });

  it('shows only the invoices with their key alone, and Add with the manage key', async () => {
    await show([INVOICES, 'shipping.courier-invoice.manage']);
    expect(screen.getByText('the invoices, pages, may add')).toBeTruthy();
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  it('refuses a session with none of the keys', async () => {
    await show(['sellers.seller.view'], { tab: 'report' });
    expect(screen.getByText("You don't have access to deliveries.")).toBeTruthy();
    expect(asked()).toEqual([]);
  });
});
