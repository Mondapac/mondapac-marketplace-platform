// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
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
  redirect: vi.fn(),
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
import { REPORT } from './report/report.fixture.ts';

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
  serverGet.mockImplementation((path) =>
    Promise.resolve(
      path.startsWith('reporting/')
        ? { kind: 'ok', body: REPORT }
        : { kind: 'ok', body: { listPaging: 'pages' } },
    ),
  );
  const page = await DeliveryCostsPage({ searchParams: Promise.resolve(params) });
  // The report streams in: the act waits for its answer.
  await act(async () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        {page}
      </NextIntlClientProvider>,
    );
    await Promise.resolve();
  });
}
const asked = () => serverGet.mock.calls.map(([path]) => path);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Delivery costs page', () => {
  it('opens on the report of 30 days, with a tab for the list', async () => {
    await show([LIST, REPORT_KEY]);
    expect(await screen.findByText(/Not in the result/)).toBeTruthy();
    expect(asked()).toEqual(['reporting/admin/delivery-report?period=30d']);
    expect(screen.getByRole('link', { name: 'Report' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Deliveries' }).getAttribute('href')).toBe(
      '/delivery-costs?tab=deliveries&period=30d',
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('reads the period of the address, and never asks for a range that is refused', async () => {
    await show([LIST, REPORT_KEY], {
      tab: 'report',
      period: 'custom',
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(asked()).toEqual([
      'reporting/admin/delivery-report?period=custom&from=2026-01-01&to=2026-01-31',
    ]);
    cleanup();
    vi.clearAllMocks();
    await show([REPORT_KEY], { period: 'custom', from: '2026-02-01', to: '2026-01-01' });
    expect(asked()).toEqual([]);
    expect(screen.getByRole('link', { name: 'go back to 30 days' })).toBeTruthy();
  });

  it('opens the list for an old link and keeps the period for the way back', async () => {
    await show([LIST, REPORT_KEY], { tab: 'cost-over-cap', period: '7d' });
    expect(screen.getByText('the list {"tab":"cost-over-cap"}, costs false')).toBeTruthy();
    expect(asked()).toEqual(['settings/admin/list-paging']);
    expect(screen.getByRole('link', { name: 'Report' }).getAttribute('href')).toBe(
      '/delivery-costs?tab=report&period=7d',
    );
  });

  it('opens the rows a figure of the report links to', async () => {
    await show([LIST, REPORT_KEY, COSTS_KEY]);
    const link = await screen.findByRole('link', { name: '14 waiting for a courier' });
    const { searchParams } = new URL(link.getAttribute('href')!, 'http://x');
    cleanup();
    await show([LIST, REPORT_KEY, COSTS_KEY], Object.fromEntries(searchParams));
    expect(
      screen.getByText(
        'the list {"tab":"all","filters":{"costStatus":"waiting","paid":"2026-11-24..2026-12-23"}}, costs true',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Report' }).getAttribute('href')).toBe(
      '/delivery-costs?tab=report&period=30d',
    );
  });

  it('shows only the list, and never reads the report, without the report key', async () => {
    await show([LIST], { tab: 'report' });
    expect(screen.getByText('the list {}, costs false')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Report' })).toBeNull();
    expect(asked()).toEqual(['settings/admin/list-paging']);
  });

  it('shows only the report with the report key alone', async () => {
    await show([REPORT_KEY], { tab: 'deliveries' });
    expect(await screen.findByText(/Not in the result/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Deliveries' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'View deliveries' })).toBeNull();
  });

  it('opens the invoices in their own tab, with the period for the way back', async () => {
    await show([LIST, REPORT_KEY, INVOICES], { tab: 'invoices', period: '7d' });
    expect(screen.getByText('the invoices, pages, read only')).toBeTruthy();
    const link = (name: string) => screen.getByRole('link', { name });
    expect(link('Invoices').getAttribute('aria-current')).toBe('page');
    expect(link('Report').getAttribute('href')).toBe('/delivery-costs?tab=report&period=7d');
    expect(asked()).toEqual(['settings/admin/list-paging']);
  });

  it('shows only the invoices with their key alone, and Add with the manage key', async () => {
    await show([INVOICES, 'shipping.courier-invoice.manage']);
    expect(screen.getByText('the invoices, pages, may add')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Invoices' })).toBeNull();
  });

  it('refuses a session with none of the keys', async () => {
    await show(['sellers.seller.view']);
    expect(screen.getByText("You don't have access to delivery costs.")).toBeTruthy();
    expect(asked()).toEqual([]);
  });
});
