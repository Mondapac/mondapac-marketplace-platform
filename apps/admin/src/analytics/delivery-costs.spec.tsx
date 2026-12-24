// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const { serverGet } = vi.hoisted(() => ({
  serverGet: vi.fn<(path: string) => Promise<unknown>>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/analytics/delivery-costs',
  redirect: vi.fn(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../server/session.ts', () => ({ requireSession: vi.fn() }));
vi.mock('../server/server-fetch.ts', () => ({ serverGet }));
vi.mock('../server/admin-shell.tsx', () => ({
  AdminShell: (props: {
    activeId: string;
    title: string;
    trail?: readonly { label: string }[];
    children: ReactNode;
  }) => (
    <main data-active={props.activeId}>
      <nav>{[...(props.trail ?? []).map(({ label }) => label), props.title].join(' / ')}</nav>
      {props.children}
    </main>
  ),
}));

import AnalyticsDeliveryCostsPage, {
  generateMetadata,
} from '../../app/(shell)/analytics/delivery-costs/page.tsx';
import type { DeliveryCostsKpis } from '../dashboard/kpi-types.ts';
import { REPORT } from '../sales/delivery-costs/report/report.fixture.ts';
import { requireSession } from '../server/session.ts';

const REPORT_KEY = 'reporting.delivery-report.view';
const ORDERS = 'ordering.order.view';
const COSTS = 'shipping.carrier-delivery.view';
const EXPORT = 'reporting.marketplace-report.export';
const CHECK = 'dashboard/admin/kpis?period=today&sections=delivery-costs';

type Count = DeliveryCostsKpis['costsToCheck'];
const counted = (costsToCheck: Count) => ({
  kind: 'ok',
  body: { deliveryCosts: { status: 'ok', kpis: { costsToCheck } } },
});
const two = counted({ status: 'ok', count: 2 });

async function show(
  keys: string[],
  {
    params = {},
    check = two,
    report = { kind: 'ok', body: REPORT },
  }: { params?: Record<string, string>; check?: unknown; report?: unknown } = {},
) {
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
    Promise.resolve(path.startsWith('dashboard/') ? check : report),
  );
  const page = await AnalyticsDeliveryCostsPage({ searchParams: Promise.resolve(params) });
  // Both reads stream in: the act waits for their answers.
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
const toCheck = () => screen.queryByText(/higher courier costs/i);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Analytics: Delivery costs', () => {
  it('says where it is in the top bar, the menu and the browser tab', async () => {
    await show([REPORT_KEY]);
    expect(screen.getByText('Analytics / Delivery costs')).toBeTruthy();
    expect(screen.getByRole('main').getAttribute('data-active')).toBe('analytics-delivery-costs');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Delivery costs',
    ]);
    expect(await generateMetadata()).toEqual({ title: 'Analytics / Delivery costs' });
  });

  it('shows the report with its key alone: no count, no link to a list, no Export', async () => {
    await show([REPORT_KEY]);
    expect(await screen.findByText(/Not in the result/)).toBeTruthy();
    expect(asked()).toEqual(['reporting/admin/delivery-report?period=30d']);
    expect(toCheck()).toBeNull();
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('asks for the range of the address, and never for one that is refused', async () => {
    const range = { period: 'custom', from: '2026-01-01', to: '2026-01-31' };
    await show([REPORT_KEY, EXPORT], { params: range });
    expect(asked()).toEqual([
      'reporting/admin/delivery-report?period=custom&from=2026-01-01&to=2026-01-31',
    ]);
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    cleanup();
    vi.clearAllMocks();
    await show([REPORT_KEY, ORDERS], { params: { ...range, from: '2026-02-01' } });
    // The count is of now, so a refused range does not hide it.
    expect(asked()).toEqual([CHECK]);
    expect(toCheck()).toBeTruthy();
    expect(screen.getByRole('link', { name: 'go back to 30 days' }).getAttribute('href')).toBe(
      '/analytics/delivery-costs?period=30d',
    );
  });

  it.each([[[]], [[ORDERS]], [[COSTS, EXPORT]], [['shipping.courier-invoice.view']]])(
    'reads nothing without the report key (%j)',
    async (keys: string[]) => {
      await show(keys);
      expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
      expect(asked()).toEqual([]);
    },
  );
});

describe('Higher courier costs to check', () => {
  const both = [REPORT_KEY, ORDERS, COSTS];

  it('counts them now, above the report, and opens them with the period for the way back', async () => {
    await show(both, { params: { period: '7d' } });
    expect(asked()).toEqual(
      expect.arrayContaining([CHECK, 'reporting/admin/delivery-report?period=7d']),
    );
    const line = toCheck()!;
    expect(line.textContent).toBe(
      'Higher courier costs to check now: 2 open deliveries. View deliveries',
    );
    expect(line.querySelector('a')?.getAttribute('href')).toBe(
      '/delivery-costs?tab=cost-over-cap&period=7d',
    );
    const note = screen.getByText(/Not in the result/);
    expect(line.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says there are none, with nothing to open', async () => {
    await show(both, { check: counted({ status: 'ok', count: 0 }) });
    expect(toCheck()?.textContent).toBe('No higher courier costs to check now.');
  });

  it.each([
    ['the count failed', counted({ status: 'error' })],
    ['its section failed', { kind: 'ok', body: { deliveryCosts: { status: 'error' } } }],
    ['the read failed', { kind: 'error' }],
  ])('fails alone when %s, never as a zero', async (_, check) => {
    await show(both, { check });
    expect(toCheck()?.textContent).toContain('could not be loaded');
    expect(screen.getByText(/Not in the result/)).toBeTruthy();
  });

  it('is absent when the API leaves it out', async () => {
    await show(both, { check: counted(null) });
    expect(toCheck()).toBeNull();
    cleanup();
    await show(both, { check: { kind: 'forbidden' } });
    expect(toCheck()).toBeNull();
  });

  it('stays when the report could not be read', async () => {
    await show(both, { report: { kind: 'error' } });
    expect(toCheck()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('says it is being checked while the count loads', async () => {
    await show(both, { check: new Promise(() => undefined) });
    expect(screen.getByText('Checking for higher courier costs...')).toBeTruthy();
    expect(screen.getByText(/Not in the result/)).toBeTruthy();
  });
});
