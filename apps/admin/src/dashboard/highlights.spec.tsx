// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { SellerCountsSource } from '../analytics/sellers.tsx';
import { HIGHLIGHTS, THIN_HIGHLIGHTS } from './highlights.fixture.ts';
import { AnalyticsHighlightsCard } from './highlights.tsx';
import type { KpiSelection } from './kpi-range.ts';
import type {
  AdminKpis,
  AdminKpiSource,
  AnalyticsHighlights,
  KpiDelta,
  KpiResult,
} from './kpi-types.ts';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  refresh.mockReset();
});

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const ALL = [
  MONEY,
  ORDERS,
  'catalog.product.view',
  'reporting.delivery-report.view',
  'commission-payouts.dispute.view',
  'promotions.promotion.manage',
  'reporting.tax-report.view',
];
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const finance = (gmv: string) =>
  ({
    status: 'ok',
    kpis: { current: { gmvWithTax: aud(gmv) } },
  }) as unknown as NonNullable<AdminKpis['finance']>;
const answer = (
  highlights: AnalyticsHighlights | null,
  parts: Partial<AdminKpis> = {},
): KpiResult => ({
  kind: 'ok',
  value: {
    generatedAt: '2026-11-22T10:00:00.000Z',
    periodId: '7d',
    period: {
      id: '7d',
      current: { from: '2026-11-16', to: '2026-11-22' },
      previous: { from: '2026-11-09', to: '2026-11-15' },
    },
    operations: null,
    finance: finance('20000000'),
    ordersByStatus: null,
    topSellers: null,
    topCategories: null,
    health: null,
    highlights,
    ...parts,
  },
});
const with_ = (parts: Partial<AnalyticsHighlights>): AnalyticsHighlights => ({
  ...HIGHLIGHTS,
  ...parts,
});
const APPROVED: SellerCountsSource = {
  kind: 'ok',
  value: {
    counts: { awaitingReview: { onboarding: 0, identityChange: 0 }, incomplete: 0, all: 320 },
    stateCounts: { approved: 1291, changesNeeded: 14, notApproved: 6, suspended: 9 },
  },
};

const ui = (
  source: AdminKpiSource,
  {
    keys = ALL,
    sellers = null,
    selection = { id: '7d' },
    locale = 'en-AU',
  }: {
    readonly keys?: readonly string[];
    readonly sellers?: SellerCountsSource;
    readonly selection?: KpiSelection;
    readonly locale?: string;
  } = {},
) => (
  <NextIntlClientProvider locale={locale} messages={messages}>
    <AnalyticsHighlightsCard
      source={source}
      permissionKeys={keys}
      selection={selection}
      sellers={sellers}
    />
  </NextIntlClientProvider>
);
const show = (...args: Parameters<typeof ui>) => render(ui(...args));
const tile = (page: string) => document.querySelector<HTMLElement>(`[data-highlight="${page}"]`)!;
const text = (page: string) => tile(page).textContent;
const pages = () =>
  [...document.querySelectorAll<HTMLElement>('[data-highlight]')].map((n) => n.dataset.highlight);

describe('the Analytics highlights card', () => {
  it('shows one figure of each page, with what it is and its foot', () => {
    show(answer(HIGHLIGHTS), { sellers: APPROVED });
    expect(pages()).toEqual([
      'sales',
      'orders',
      'delivery-costs',
      'sellers',
      'catalogue',
      'customers',
      'marketing',
      'finance',
      'tax',
    ]);
    expect(text('tax')).toBe('Tax$4,120.40Mondapac’s GST to pay');
    expect(text('sales')).toBe('Sales30.4%Meat & poultry, top category$61,200.00 of sales');
    expect(text('orders')).toContain('94.2%Shipped on time');
    expect(text('orders')).toContain('+0.8 pts');
    expect(text('delivery-costs')).toContain('−$1,148.50Delivery result');
    expect(text('sellers')).toBe('Sellers212Sellers with ordersOf 1,291 approved now');
    // Of now, whatever the period.
    expect(text('catalogue')).toBe('Catalogue3.1%Listings out of stockNow, 260 listings');
    expect(text('customers')).toContain('8.1%Viewers who paid');
    expect(text('marketing')).toBe('Marketing$18,400.00Marketing cost9.2% of GMV');
    expect(text('finance')).toBe('Finance0.3%Dispute rate7 of 2,412 orders');
    expect(screen.getByText(/One key figure from each page/).textContent).toContain('16 Nov');
  });

  it('gives an arrow only to a change, never to a share, a count of a whole or a figure of now', () => {
    show(answer(HIGHLIGHTS), { sellers: APPROVED });
    const changed = pages().filter((page) => /vs previous/.test(text(page!) ?? ''));
    expect(changed).toEqual(['orders', 'delivery-costs', 'customers']);
  });

  it('opens each page on the shown period, under the name the palette has for it', () => {
    show(answer(HIGHLIGHTS), {
      selection: { id: 'custom', from: '2026-10-01', to: '2026-10-31' },
    });
    expect(screen.getByRole('link', { name: 'Sales analytics' }).getAttribute('href')).toBe(
      '/analytics/sales?period=custom&from=2026-10-01&to=2026-10-31',
    );
    expect(screen.getAllByRole('link')).toHaveLength(9);
    // The Tax page has no "last 7 days": it opens on the very days of the figure.
    expect(screen.getByRole('link', { name: 'Tax analytics' }).getAttribute('href')).toBe(
      '/analytics/tax?period=custom&from=2026-11-16&to=2026-11-22',
    );
    cleanup();
    show(answer(HIGHLIGHTS), { selection: { id: '7d' } });
    expect(screen.getByRole('link', { name: 'Delivery cost analytics' }).getAttribute('href')).toBe(
      '/analytics/delivery-costs?period=7d',
    );
  });

  it('leaves out a tile without the key of its figure, and one the API left out', () => {
    show(answer(HIGHLIGHTS), { keys: [ORDERS] });
    expect(pages()).toEqual(['orders', 'sellers', 'customers']);
    cleanup();
    show(answer(with_({ sales: null, finance: null })));
    expect(pages()).not.toContain('sales');
    expect(pages()).toHaveLength(7);
  });

  it('is no card without a tile, by the keys or by the answer', () => {
    expect(show(answer(HIGHLIGHTS), { keys: ['sellers.seller.view'] }).container.innerHTML).toBe(
      '',
    );
    cleanup();
    expect(show(answer(null)).container.innerHTML).toBe('');
    cleanup();
    const refused = Object.fromEntries(
      Object.keys(HIGHLIGHTS).map((key) => [key, null]),
    ) as unknown as AnalyticsHighlights;
    expect(show(answer(refused)).container.innerHTML).toBe('');
    cleanup();
    expect(show(null).container.innerHTML).toBe('');
    cleanup();
    expect(show({ kind: 'invalid', fields: [] }).container.innerHTML).toBe('');
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('fills its rows with %i tiles, without a hole', (count) => {
    const names = Object.keys(HIGHLIGHTS) as (keyof AnalyticsHighlights)[];
    const some = Object.fromEntries(
      names.map((name, i) => [name, i < count ? HIGHLIGHTS[name] : null]),
    ) as unknown as AnalyticsHighlights;
    show(answer(some));
    const tiles = [...document.querySelectorAll('[data-highlight]')];
    expect(tiles).toHaveLength(count);
    // Rows of 12 columns, filled one by one.
    let left = 12;
    for (const node of tiles) {
      const span = Number(/@xl:col-span-(\d+)/.exec(node.className)![1]);
      expect(span).toBeLessThanOrEqual(left);
      left = left === span ? 12 : left - span;
    }
    expect(left).toBe(12);
    // Rows of two in a narrow card: the last of an odd number takes the row.
    expect(/(^| )col-span-2( |$)/.test(tiles.at(-1)!.className)).toBe(count % 2 === 1);
  });

  it('fails one tile alone, with its own Try again', () => {
    show(answer(with_({ deliveryCosts: { status: 'error' } })));
    const failed = within(tile('delivery-costs'));
    expect(failed.getByRole('alert').textContent).toBe('Delivery result could not be loaded.');
    expect(tile('delivery-costs').textContent).not.toMatch(/\$|\d/);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(text('sales')).toContain('30.4%');
    fireEvent.click(failed.getByRole('button', { name: 'Try again: Delivery costs' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('fails as one card when the whole read failed', () => {
    show({ kind: 'error' });
    expect(screen.getByRole('region', { name: 'Analytics highlights' })).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(pages()).toEqual([]);
  });

  it('says in words that there is too little, never a zero or a dash', () => {
    show(answer(THIN_HIGHLIGHTS, { finance: finance('0') }));
    expect(text('sales')).toBe(
      'SalesNot enough dataTop categoryShown once 5 or more orders were paid.',
    );
    expect(text('orders')).toBe('OrdersNo orders shippedShipped on time');
    expect(text('delivery-costs')).toBe('Delivery costsNo courier deliveriesDelivery result');
    expect(text('catalogue')).toBe('CatalogueNo active listingsListings out of stockNow');
    expect(text('customers')).toBe(
      'CustomersNot enough dataViewers who paidShown once 20 or more people viewed a product.',
    );
    expect(text('marketing')).toContain('Not enough data');
    expect(text('finance')).toBe('FinanceNo paid seller ordersDispute rate');
    expect(text('tax')).toBe('TaxGST status not setMondapac’s GST to pay');
  });

  it.each([
    [{ toPay: aud('-9050') }, 'Tax$90.50Mondapac’s GST refund due'],
    [{ incomplete: true }, 'Tax$4,120.40Mondapac’s GST to paySo far (incomplete)'],
    [
      { toPay: null, incomplete: true, waiting: 2 },
      'TaxWaiting for tax adviserMondapac’s GST to pay',
    ],
    [{ toPay: null, incomplete: true }, 'TaxGST not recordedMondapac’s GST to pay'],
    [
      { history: 'running', toPay: null },
      'TaxOlder orders are still being readMondapac’s GST to pay',
    ],
    [
      { history: 'failed', toPay: null },
      'TaxSome older orders could not be readMondapac’s GST to pay',
    ],
    [
      { status: 'not-registered', income: aud('6120000'), limit: aud('7500000') },
      'Tax$61,200.00Mondapac’s income, last 12 monthsOf the $75,000.00 GST limit',
    ],
    [
      {
        status: 'not-registered',
        income: aud('7600000'),
        limit: aud('7500000'),
        limitState: 'over',
      },
      'Tax$76,000.00Mondapac’s income, last 12 monthsOver the $75,000.00 GST limit',
    ],
  ] as const)('says of the tax %j what it is', (over, words) => {
    const { kpis } = HIGHLIGHTS.tax;
    show(answer(with_({ tax: { status: 'ok', kpis: { ...kpis, ...over } } })));
    expect(text('tax')).toBe(words);
  });

  it('shows the names of the pages the session will see while the read streams', async () => {
    let resolve!: (value: KpiResult) => void;
    const pending = new Promise<KpiResult>((done) => (resolve = done));
    await act(async () => {
      show(pending, { keys: [MONEY] });
      await Promise.resolve();
    });
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['Sales']);
    expect(tile('sales').querySelector('.animate-pulse, [class*="animate-pulse"]')).not.toBeNull();
    await act(async () => {
      resolve(answer(HIGHLIGHTS));
      await pending;
    });
    expect(await screen.findByText('30.4%')).toBeTruthy();
  });

  describe('the sellers tile', () => {
    it('shows the change without the counts, or when they could not be read', () => {
      show(answer(HIGHLIGHTS));
      expect(text('sellers')).toContain('+6%');
      cleanup();
      show(answer(HIGHLIGHTS), { sellers: { kind: 'error' } });
      expect(text('sellers')).toContain('+6%');
      expect(text('sellers')).not.toContain('approved');
    });

    it('never holds its figure back for the counts', async () => {
      await act(async () => {
        show(answer(HIGHLIGHTS), { sellers: new Promise(() => undefined) });
        await Promise.resolve();
      });
      expect(text('sellers')).toContain('212');
    });
  });

  describe('the delivery costs tile', () => {
    const costs = (parts: object) =>
      answer(
        with_({
          deliveryCosts: {
            status: 'ok',
            kpis: { ...HIGHLIGHTS.deliveryCosts.kpis, ...parts },
          },
        }),
      );

    it('shows the change as money, down when the result fell', () => {
      show(costs({}));
      expect(text('delivery-costs')).toContain('−$274.50');
      cleanup();
      show(costs({ result: aud('-80000') }));
      expect(text('delivery-costs')).toContain('+$74.00');
    });

    it('has no change against a period without a delivery', () => {
      show(costs({ previousDeliveries: 0, previousResult: aud('0') }));
      expect(text('delivery-costs')).toContain('n/a');
    });

    it('says older deliveries are still being added only while they touch the figures', () => {
      show(costs({ history: { finished: false, completeFrom: '2026-11-12' } }));
      expect(text('delivery-costs')).toContain('Older deliveries are still being added');
      expect(text('delivery-costs')).not.toContain('−$274.50');
      cleanup();
      show(costs({ history: { finished: false, completeFrom: null } }));
      expect(text('delivery-costs')).toContain('Older deliveries are still being added');
      cleanup();
      show(costs({ history: { finished: false, completeFrom: '2026-11-09' } }));
      expect(text('delivery-costs')).toContain('−$274.50');
    });
  });

  it('shows the change of the discount cost when GMV is not known', () => {
    show(answer(HIGHLIGHTS, { finance: { status: 'error' } }));
    expect(text('marketing')).toContain('+12.2%');
    expect(text('marketing')).not.toContain('GMV');
  });

  it('says a figure held back for privacy is, and a category that is not known', () => {
    const na: KpiDelta = { value: 0, direction: 'flat', state: 'na' };
    show(
      answer(
        with_({
          customers: {
            status: 'ok',
            kpis: {
              status: 'available',
              paidRateBp: null,
              previousPaidRateBp: null,
              change: na,
            },
          },
          sales: { status: 'ok', kpis: { ...HIGHLIGHTS.sales.kpis, name: null } },
        }),
      ),
    );
    expect(text('customers')).toBe('CustomersFewer than 5 paidViewers who paid');
    expect(text('sales')).toContain('Uncategorised, top category');
  });

  it('formats in the currency and locale of the Market (a second market fixture)', () => {
    show(
      answer(
        with_({
          marketing: {
            status: 'ok',
            kpis: {
              ...HIGHLIGHTS.marketing.kpis,
              amount: { amountMinor: '480000', currency: 'JPY' },
              previousAmount: { amountMinor: '400000', currency: 'JPY' },
            },
          },
        }),
      ),
      { locale: 'de-DE' },
    );
    expect(text('marketing')).toContain('480,000');
    expect(text('sales')).toContain('30.4');
  });
});
