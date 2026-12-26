// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { AdminSession } from '../server/session.ts';
import type { WorkQueueAnswer } from '../work-queue/queues.ts';
import { AdminDashboard } from './dashboard.tsx';
import { HIGHLIGHTS } from './highlights.fixture.ts';
import type { AdminKpis, KpiResult, MarketTargetKpis } from './kpi-types.ts';
import { dashboardSections } from './sections.ts';
import type { AdminDashboardData } from './types.ts';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import { startAdminDashboard } from './load.ts';
import { COMMISSION, NET, okSection } from './net-revenue.fixture.ts';

/** Every read the dashboard makes beside its KPI figures, awaited. */
async function loadAdminDashboard(session: AdminSession): Promise<AdminDashboardData> {
  const { workQueue, sellerCounts, now, ahead } = startAdminDashboard(session);
  return {
    workQueue: await workQueue,
    sellerCounts: await sellerCounts,
    now: await now,
    ahead: await ahead,
  };
}

const NOW = '2026-10-14T03:00:00.000Z';
const hoursAgo = (h: number) => new Date(Date.parse(NOW) - h * 3_600_000).toISOString();
const workQueue: WorkQueueAnswer = {
  panel: 'admin',
  generatedAt: NOW,
  queues: [
    {
      key: 'catalog.claims-without-certificate',
      level: 'critical',
      status: 'ok',
      count: 2,
      overdue: 2,
      oldestAt: hoursAgo(1),
      countedAt: NOW,
    },
    { key: 'security.open-alerts', level: 'critical', status: 'error' },
    {
      key: 'commission-payouts.disputes-due',
      level: 'critical',
      status: 'ok',
      count: 0,
      overdue: 0,
      oldestAt: null,
      countedAt: NOW,
    },
    {
      key: 'sellers.applications',
      level: 'today',
      status: 'ok',
      count: 17,
      overdue: 5,
      oldestAt: hoursAgo(72),
      countedAt: NOW,
    },
    {
      key: 'pricing.price-holds',
      level: 'today',
      status: 'ok',
      count: 4,
      overdue: 0,
      oldestAt: hoursAgo(9),
      countedAt: NOW,
    },
    {
      key: 'future.queue',
      level: 'today',
      status: 'ok',
      count: 9,
      overdue: 0,
      oldestAt: null,
      countedAt: NOW,
    },
    {
      key: 'catalog.brand-merges',
      level: 'review',
      status: 'ok',
      count: 3,
      overdue: 0,
      oldestAt: hoursAgo(30),
      countedAt: NOW,
    },
  ],
};

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const TARGET = 'settings.monthly-revenue-target.view';
const TARGET_MANAGE = 'settings.monthly-revenue-target.manage';
const ALL_KEYS = [
  MONEY,
  ORDERS,
  TARGET,
  'commission-payouts.dispute.view',
  'catalog.product.view',
  'sellers.seller.view',
  'identity.seller-access.view',
  'reporting.delivery-report.view',
  'promotions.promotion.manage',
  'reviews.settings.view',
];
/** The keys of the seeded Viewer role that open a figure (it has no delivery report, no manage key). */
const VIEWER = [
  MONEY,
  ORDERS,
  TARGET,
  'commission-payouts.dispute.view',
  'catalog.product.view',
  'sellers.seller.view',
  'identity.seller-access.view',
  'certification.seller-certificate.view',
];

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const up = { value: 1240, direction: 'up' as const, state: 'ok' as const };
const values = {
  gmvWithTax: aud('20000000'),
  gmvWithoutTax: aud('18181818'),
  refundedWithTax: aud('0'),
  refundRateBp: 0,
  netSalesWithTax: aud('20000000'),
  averageOrderWithTax: aud('7640'),
};
const counts = {
  ordersPaid: 2412,
  ordersCancelled: 0,
  cancelRateBp: 0,
  ordersShipped: 2200,
  onTimeRateBp: 9420,
  ordersDelivered: 2000,
  refunds: 0,
};
const target: MarketTargetKpis = {
  month: '2026-10',
  lastMonth: '2026-09',
  timezone: 'Australia/Brisbane',
  currency: 'AUD',
  daysInMonth: 31,
  dayOfMonth: 14,
  daysLeft: 18,
  monthToDate: '19056000',
  lastMonthTotal: '22104000',
  forecast: { status: 'estimate', amount: '24860000' },
  target: '24000000',
  progressBp: 7940,
  paceBp: 10358,
  toGo: '4944000',
  perDayToGo: '618000',
  refreshedAt: NOW,
};
/** What the API answers a session with these keys: a section without its key is null. */
const answerFor = (keys: readonly string[], parts: Partial<AdminKpis> = {}): KpiResult => {
  const asked = new Set<string>(dashboardSections(keys));
  const highlight = <K extends keyof typeof HIGHLIGHTS>(field: K, page: string) =>
    asked.has(`highlight-${page}`) ? HIGHLIGHTS[field] : null;
  return {
    kind: 'ok',
    value: {
      generatedAt: NOW,
      periodId: '30d',
      period: {
        id: '30d',
        current: { from: '2026-09-15', to: '2026-10-14' },
        previous: { from: '2026-08-16', to: '2026-09-14' },
      },
      operations: asked.has('operations')
        ? ({
            status: 'ok',
            refreshedAt: NOW,
            kpis: {
              sellersWithOrders: 212,
              current: counts,
              previous: counts,
              deltas: Object.fromEntries(Object.keys(counts).map((key) => [key, up])),
              series: [
                { day: '2026-10-13', ordersPaid: 80, ordersCancelled: 0, refunds: 0 },
                { day: '2026-10-14', ordersPaid: 70, ordersCancelled: 0, refunds: 0 },
              ],
              previousSeries: [],
            },
          } as unknown as AdminKpis['operations'])
        : null,
      finance: asked.has('finance')
        ? ({
            status: 'ok',
            refreshedAt: NOW,
            kpis: {
              currency: 'AUD',
              current: values,
              previous: values,
              deltas: Object.fromEntries(Object.keys(values).map((key) => [key, up])),
              series: [
                {
                  day: '2026-10-13',
                  gmvWithTax: '500000',
                  gmvWithoutTax: '454545',
                  refundedWithTax: '0',
                },
                {
                  day: '2026-10-14',
                  gmvWithTax: '600000',
                  gmvWithoutTax: '545454',
                  refundedWithTax: '0',
                },
              ],
              previousSeries: [],
            },
          } as unknown as AdminKpis['finance'])
        : null,
      netRevenue: asked.has('net-revenue') ? okSection(NET) : null,
      commission: asked.has('commission') ? okSection(COMMISSION) : null,
      marketTarget: asked.has('market-target') ? { status: 'ok', kpis: target } : null,
      ordersByStatus: null,
      topSellers: null,
      topCategories: null,
      health: null,
      highlights: {
        sales: highlight('sales', 'sales'),
        orders: highlight('orders', 'orders'),
        deliveryCosts: highlight('deliveryCosts', 'delivery-costs'),
        sellers: highlight('sellers', 'sellers'),
        catalogue: highlight('catalogue', 'catalogue'),
        customers: highlight('customers', 'customers'),
        marketing: highlight('marketing', 'marketing'),
        finance: highlight('finance', 'finance'),
      },
      ...parts,
    },
  };
};
/** The added cards have their own spec (added-cards.spec.tsx). */
const NOT_ADDED = { now: null, ahead: null };
const QUEUE: AdminDashboardData['workQueue'] = { kind: 'ok', value: workQueue };

type Props = Parameters<typeof AdminDashboard>[0];
const show = ({ permissionKeys = ALL_KEYS, ...props }: Partial<Props> = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <AdminDashboard
        title="Dashboard"
        zone="Australia/Brisbane"
        marketZone="Australia/Brisbane"
        data={{ workQueue: QUEUE, sellerCounts: null, ...NOT_ADDED }}
        permissionKeys={permissionKeys}
        kpis={dashboardSections(permissionKeys).length === 0 ? null : answerFor(permissionKeys)}
        selection={{ id: '30d' }}
        today="2026-10-14"
        csrfToken="csrf-1"
        {...props}
      />
    </NextIntlClientProvider>,
  );
/** Everything on the page that is a card, in order: headline figures, then titled cards. */
const cards = () =>
  [...document.querySelectorAll<HTMLElement>('[data-kpi-card], section[aria-labelledby]')].map(
    (node) =>
      node.tagName === 'SECTION'
        ? document.getElementById(node.getAttribute('aria-labelledby')!)!.textContent
        : node.querySelector('span, a')!.textContent,
  );
const HEADLINES = [
  'GMV (incl. GST)',
  'Seller orders paid',
  'Mondapac net revenue',
  'Average order (incl. GST)',
];
/** The same without all three keys of net revenue: the commission stands in its place. */
const COMMISSION_HEADLINES = HEADLINES.map((name) =>
  name === 'Mondapac net revenue' ? 'Mondapac commission' : name,
);
/** The rows of the grid that hold cards side by side, each as the titles in it. */
const rowOf = (title: string) => {
  const cell = screen.getByRole('region', { name: title }).parentElement!;
  return { row: cell.parentElement!, cell };
};
const filled = (row: HTMLElement) =>
  [...row.children].filter((cell) => cell.childElementCount > 0).length;

afterEach(cleanup);

describe('admin dashboard', () => {
  it('shows the work queue first: critical queues, today queues, folded review queues', () => {
    show();
    const card = within(screen.getByRole('region', { name: 'Needs action' }));
    // A queue with no list yet links to its own row on the full page; the status is in words,
    // not only a colour.
    expect(
      card
        .getByRole('link', { name: 'Certified listings without a valid certificate' })
        .getAttribute('href'),
    ).toBe('/work-queue?view=all&queue=catalog.claims-without-certificate');
    expect(card.getByText('Incident')).toBeTruthy();
    // A failed queue says so, never 0, and is not a link.
    expect(card.getByText('Security alerts open').closest('li')?.textContent).toContain(
      "Couldn't load",
    );
    const applications = card.getByRole('link', { name: 'Seller applications' });
    expect(applications.getAttribute('href')).toBe('/sellers?tab=awaiting-review');
    expect(applications.closest('li')?.textContent).toContain('5 overdue');
    expect(
      card.getByRole('link', { name: 'Held prices to decide' }).closest('li')?.textContent,
    ).toContain('Oldest 9h');
    // One review queue shows as itself; a key the panel does not know is left out.
    expect(card.getByRole('link', { name: 'Brand merge groups' })).toBeTruthy();
    expect(card.queryByText('future.queue')).toBeNull();
    expect(card.getByText('1 queue is all clear')).toBeTruthy();
    expect(card.getByText('Most urgent')).toBeTruthy();
    const open = card.getByRole('link', { name: 'Open work queue (5 queues)' });
    expect(open.getAttribute('href')).toBe('/work-queue');
  });

  it('is seven cards and Analytics highlights above the added cards, and nothing else', () => {
    show();
    expect(cards()).toEqual([
      ...HEADLINES,
      'Revenue analytics',
      'Needs action',
      'Monthly target',
      'Analytics highlights',
    ]);
    // What moved to Analytics, to the work queue and to the command palette is gone.
    for (const name of [
      'Seller applications',
      'Held prices',
      'Recent orders',
      'Quick actions',
      'Sales by category',
      'Orders by status',
      'Supply and health',
      'Top sellers',
      'Delivery costs',
    ]) {
      expect(screen.queryByRole('region', { name })).toBeNull();
    }
    // The daily sales file is on Analytics > Sales.
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
  });

  it('puts the chart beside Needs action and the target beside the highlights', () => {
    show();
    const chart = rowOf('Revenue analytics');
    expect(within(chart.row).getByRole('region', { name: 'Needs action' })).toBeTruthy();
    expect(chart.cell.className).toContain('xl:flex-2');
    const highlights = rowOf('Analytics highlights');
    expect(within(highlights.row).getByRole('region', { name: 'Monthly target' })).toBeTruthy();
    expect(highlights.cell.className).toContain('xl:flex-2');
  });

  it('shows the Viewer role its cards, without the tiles and the editor it has no key for', () => {
    show({ permissionKeys: VIEWER });
    expect(cards()).toEqual([
      ...COMMISSION_HEADLINES,
      'Revenue analytics',
      'Needs action',
      'Monthly target',
      'Analytics highlights',
    ]);
    const tiles = within(screen.getByRole('list', { name: 'Analytics highlights' }));
    expect(tiles.getAllByRole('listitem')).toHaveLength(6);
    expect(tiles.queryByRole('link', { name: 'Delivery cost analytics' })).toBeNull();
    expect(tiles.queryByRole('link', { name: 'Marketing analytics' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Edit|Set)/ })).toBeNull();
  });

  it('offers the target editor with its manage key only', () => {
    show({ permissionKeys: [...ALL_KEYS, TARGET_MANAGE] });
    const card = within(screen.getByRole('region', { name: 'Monthly target' }));
    expect(card.getByRole('button', { name: /Edit/ })).toBeTruthy();
  });

  // One key at a time: only the cards of that key, in rows without a hole.
  it.each([
    [MONEY, ['GMV (incl. GST)', 'Mondapac commission', 'Average order (incl. GST)'], 1],
    [ORDERS, ['Seller orders paid'], 3],
    ['catalog.product.view', [], 1],
    ['reporting.delivery-report.view', [], 1],
  ])('with %s alone shows its own cards', (key, headlines, tiles) => {
    show({ permissionKeys: [key], data: { workQueue: null, sellerCounts: null, ...NOT_ADDED } });
    const shown = cards();
    expect(shown.filter((name) => [...HEADLINES, ...COMMISSION_HEADLINES].includes(name))).toEqual(
      headlines,
    );
    expect(shown).toContain('Analytics highlights');
    expect(shown).not.toContain('Monthly target');
    expect(shown).not.toContain('Needs action');
    expect(shown.includes('Revenue analytics')).toBe(headlines.length > 0);
    expect(
      within(screen.getByRole('list', { name: 'Analytics highlights' })).getAllByRole('listitem'),
    ).toHaveLength(tiles);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Nothing to show here yet')).toBeNull();
  });

  it.each([
    'sellers.seller.view',
    'identity.seller-access.view',
    TARGET,
    'promotions.promotion.manage',
    'commission-payouts.dispute.view',
    'reviews.settings.view',
    'certification.seller-certificate.view',
  ])('with %s alone has no figure: only Needs action, without a period', (key) => {
    show({ permissionKeys: [key] });
    expect(cards()).toEqual(['Needs action']);
    expect(screen.queryByRole('group', { name: 'Period' })).toBeNull();
  });

  it('gives the place of an absent card to the one beside it', () => {
    show({ permissionKeys: [MONEY], data: { workQueue: null, sellerCounts: null, ...NOT_ADDED } });
    for (const title of ['Revenue analytics', 'Analytics highlights']) {
      const { row, cell } = rowOf(title);
      expect(filled(row)).toBe(1);
      // An absent card leaves an empty cell, hidden by CSS; the one card grows over the row.
      expect(cell.className).toMatch(/xl:flex-[12]/);
      expect([...row.children].every((node) => node.className.includes('empty:hidden'))).toBe(true);
    }
    // Three headline cards share the row.
    const gmv = document.querySelector('[data-kpi-card]')!.parentElement!;
    expect(gmv.className).toContain('lg:col-span-4');
  });

  it('puts the highlights beside the one headline card of the orders key', () => {
    show({ permissionKeys: [ORDERS] });
    expect(cards().slice(0, 2)).toEqual(['Seller orders paid', 'Analytics highlights']);
    expect(
      screen.getByRole('region', { name: 'Analytics highlights' }).parentElement!.className,
    ).toContain('lg:col-span-9');
  });

  it('says the work queue could not be loaded in its card and still renders the rest', () => {
    show({ data: { workQueue: { kind: 'error' }, sellerCounts: null, ...NOT_ADDED } });
    const card = within(screen.getByRole('region', { name: 'Needs action' }));
    expect(card.getByText('This could not be loaded. Reload the page to try again.')).toBeTruthy();
    expect(screen.getByText('$200,000.00')).toBeTruthy();
    expect(screen.getByText('30.4%')).toBeTruthy();
  });

  it('fails one section in place and still renders the others', () => {
    show({ kpis: answerFor(ALL_KEYS, { finance: { status: 'error' } }) });
    expect(screen.getByText('2,412')).toBeTruthy();
    expect(screen.getByText('30.4%')).toBeTruthy();
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText('$200,000.00')).toBeNull();
  });

  it('fails every figure in place when the whole read failed, beside the work queue', () => {
    show({ kpis: { kind: 'error' } });
    expect(cards()).toHaveLength(8);
    expect(screen.queryByText(/\$\d/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Seller applications' })).toBeTruthy();
  });

  it('says there is nothing to show for a role without any dashboard card', () => {
    show({
      permissionKeys: ['notifications.support-contact.view'],
      data: { workQueue: null, sellerCounts: null, ...NOT_ADDED },
    });
    expect(screen.getByText('Nothing to show here yet')).toBeTruthy();
    expect(cards()).toEqual([]);
  });

  it('streams each card on its own: a slow read shows its skeleton while the others render', async () => {
    let answerQueue!: (value: AdminDashboardData['workQueue']) => void;
    let answerKpis!: (value: KpiResult) => void;
    const queueRead = new Promise<AdminDashboardData['workQueue']>((done) => (answerQueue = done));
    const kpiRead = new Promise<KpiResult>((done) => (answerKpis = done));
    await act(async () => {
      show({ data: { workQueue: queueRead, sellerCounts: null, ...NOT_ADDED }, kpis: kpiRead });
      await Promise.resolve();
    });
    // Both are out: every card is a skeleton with its real title, and the page is busy.
    expect(cards()).toEqual(
      expect.arrayContaining(['Revenue analytics', 'Needs action', 'Analytics highlights']),
    );
    expect(screen.getByText('Loading the dashboard').getAttribute('role')).toBe('status');
    await act(async () => {
      answerQueue(QUEUE);
      await queueRead;
    });
    expect(await screen.findByRole('link', { name: 'Seller applications' })).toBeTruthy();
    expect(screen.queryByText('30.4%')).toBeNull();
    await act(async () => {
      answerKpis(answerFor(ALL_KEYS));
      await kpiRead;
    });
    expect(await screen.findByText('30.4%')).toBeTruthy();
    expect(document.querySelector('[data-skeleton]')).toBeNull();
    expect(screen.queryByText('Loading the dashboard')).toBeNull();
  });

  it('shows no skeleton for a card the session has no key for', async () => {
    await act(async () => {
      show({
        permissionKeys: [ORDERS],
        data: { workQueue: null, sellerCounts: null, ...NOT_ADDED },
        kpis: new Promise(() => undefined),
      });
      await Promise.resolve();
    });
    expect(screen.queryByText('Monthly target')).toBeNull();
    expect(screen.queryByText('GMV (incl. GST)')).toBeNull();
    expect(screen.getByRole('region', { name: 'Analytics highlights' })).toBeTruthy();
  });

  it('drops the work queue when the API shows no queue the panel knows', async () => {
    await act(async () => {
      show({ data: { workQueue: Promise.resolve(null), sellerCounts: null, ...NOT_ADDED } });
      await Promise.resolve();
    });
    expect(screen.queryByRole('region', { name: 'Needs action' })).toBeNull();
    expect(filled(rowOf('Revenue analytics').row)).toBe(1);
  });

  it('says there is nothing to show when every read is refused after the skeletons', async () => {
    await act(async () => {
      show({
        data: {
          workQueue: Promise.resolve(null),
          sellerCounts: null,
          now: Promise.resolve(null),
          ahead: Promise.resolve(null),
        },
        kpis: Promise.resolve(null),
      });
      await Promise.resolve();
    });
    expect(await screen.findByText('Nothing to show here yet')).toBeTruthy();
    expect(document.querySelector('[data-skeleton]')).toBeNull();
    expect(cards()).toEqual([]);
  });
});

const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  marketTimezone: 'UTC',
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'csrf-1',
});

describe('startAdminDashboard', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.redirect.mockClear();
  });

  it('asks for nothing the session has no key for', async () => {
    const data = await loadAdminDashboard(session([]));
    expect(mocks.get).not.toHaveBeenCalled();
    expect(data).toEqual({ workQueue: null, sellerCounts: null, ...NOT_ADDED });
  });

  it('reads the work queue and the counts of the sellers list, and none of the old lists', async () => {
    mocks.get.mockResolvedValue({ kind: 'ok', body: {} });
    await loadAdminDashboard(session(ALL_KEYS));
    const paths = mocks.get.mock.calls.map((call) => call[0] as string).sort();
    expect(paths).toEqual([
      'dashboard/admin/now',
      'dashboard/admin/work-queue',
      'sellers/admin/list',
    ]);
    const sellers = mocks.get.mock.calls.find((call) => call[0] === 'sellers/admin/list');
    // One row at most, as a CSRF-protected read; only its counts are kept.
    expect(sellers?.[1]).toMatchObject({ post: { body: { limit: 1 }, csrfToken: 'csrf-1' } });
  });

  it('counts the sellers only for the Sellers tile: with the orders key and both sellers keys', async () => {
    mocks.get.mockResolvedValue({ kind: 'ok', body: {} });
    const three = [ORDERS, 'sellers.seller.view', 'identity.seller-access.view'];
    for (const missing of three) {
      const data = await loadAdminDashboard(session(three.filter((key) => key !== missing)));
      expect(data.sellerCounts).toBeNull();
    }
    expect(mocks.get.mock.calls.some((call) => call[0] === 'sellers/admin/list')).toBe(false);
    expect((await loadAdminDashboard(session(three))).sellerCounts?.kind).toBe('ok');
  });

  it('keeps going when one read fails', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('sellers') ? { kind: 'unavailable' } : { kind: 'ok', body: workQueue },
      ),
    );
    const data = await loadAdminDashboard(session(ALL_KEYS));
    expect(data.sellerCounts).toEqual({ kind: 'error' });
    expect(data.workQueue?.kind).toBe('ok');
  });

  it('reads the work queue only with a key of one of its queues, and drops an answer with none it knows', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        kind: 'ok',
        body:
          path === 'dashboard/admin/work-queue'
            ? {
                panel: 'admin',
                generatedAt: NOW,
                queues: [
                  { key: 'future.queue', level: 'today', status: 'ok', count: 1, overdue: 0 },
                ],
              }
            : {},
      }),
    );
    const only = await loadAdminDashboard(session(['notifications.support-contact.view']));
    expect(only.workQueue).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
    const unknown = await loadAdminDashboard(session(['security.centre.view']));
    expect(mocks.get).toHaveBeenCalledWith('dashboard/admin/work-queue');
    expect(unknown.workQueue).toBeNull();
  });

  it('sends a rejected session to the session-ended page', async () => {
    mocks.get.mockResolvedValue({ kind: 'signed-out' });
    await expect(loadAdminDashboard(session(ALL_KEYS))).rejects.toThrow('redirect:/session-ended');
  });
});
