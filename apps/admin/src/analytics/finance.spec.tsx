// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import {
  allowedOf,
  type AdminKpis,
  type AdminKpiSource,
  type KpiResult,
  type MarketHealth,
  type NetRevenueKpis,
  type NetRevenueRange,
  type NetRevenueReason,
} from '../dashboard/kpi-types.ts';
import type { COVERAGE } from '../dashboard/net-revenue.fixture.ts';
import {
  COMMISSION,
  COMPLETE,
  NA,
  NET,
  okSection,
  withheldNet,
} from '../dashboard/net-revenue.fixture.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { HIGHLIGHTS } from '../dashboard/highlights.fixture.ts';
import { FinanceCards, financeSections } from './finance.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const DISPUTES = 'commission-payouts.dispute.view';
const PARTS = ['reporting.delivery-report.view', 'promotions.promotion.manage'];
const EVERY = [MONEY, ORDERS, DISPUTES, ...PARTS];
/** What the Viewer role holds of this page's keys (`platform-roles.seed.ts`). */
const VIEWER = [MONEY, ORDERS, DISPUTES, 'promotions.promotion.view'];

const noHealth: MarketHealth = {
  uncertifiedListings: null,
  sellersAtRisk: null,
  listings: null,
  certificatesExpiring: null,
  payoutsOnHold: null,
  disputeRate: null,
};
const health: MarketHealth = {
  ...noHealth,
  payoutsOnHold: {
    status: 'ok',
    count: 4,
    amount: { status: 'not-available', reason: 'not-recorded' },
  },
  disputeRate: { status: 'ok', disputes: 7, paidSellerOrders: 2412, rateBp: 29 },
};
const kpis: AdminKpis = {
  generatedAt: '2026-11-23T03:00:00.000Z',
  periodId: '30d',
  period: {
    id: '30d',
    current: { from: '2026-10-25', to: '2026-11-23' },
    previous: { from: '2026-09-25', to: '2026-10-24' },
  },
  finance: null,
  netRevenue: okSection(NET),
  operations: null,
  ordersByStatus: null,
  topSellers: null,
  topCategories: null,
  health,
};
const answer = (over: Partial<AdminKpis> = {}): KpiResult => ({
  kind: 'ok',
  value: { ...kpis, ...over },
});
const withNet = (net: NetRevenueKpis) => answer({ netRevenue: okSection(net) });
const withRange = (current: NetRevenueRange) => withNet({ ...NET, current });
/** As the API answers a session: a figure without its key is null. */
const answerFor = (keys: readonly string[]): KpiResult => {
  const allowed = allowedOf(keys);
  return answer({
    netRevenue: allowed.netRevenue ? kpis.netRevenue : null,
    commission: allowed.money && !allowed.netRevenue ? okSection(COMMISSION) : null,
    health: {
      ...noHealth,
      payoutsOnHold: allowed.money ? health.payoutsOnHold : null,
      disputeRate: allowed.disputes ? health.disputeRate : null,
    },
  });
};

const page = (source: AdminKpiSource, keys: readonly string[] = EVERY) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Suspense>
        <AnalyticsFrame
          pageId="finance"
          source={source}
          selection={{ id: '30d' }}
          today="2026-11-23"
          zone="Australia/Brisbane"
        >
          <FinanceCards source={source} allowed={allowedOf(keys)} period="30d" />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );

const cards = () => [...document.querySelectorAll<HTMLElement>('[data-kpi-card]')];
const card = (label: string): HTMLElement => {
  const found = cards().find((node) => node.textContent?.startsWith(label));
  if (found === undefined) throw new Error(`no card ${label}`);
  return found;
};
const breakdown = () => screen.queryByRole('region', { name: 'Net revenue breakdown' });
const lines = () =>
  within(screen.getByRole('table', { name: 'Net revenue breakdown' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));

describe('Analytics > Finance', () => {
  it('shows its four headline cards and the breakdown, and no Export', () => {
    page(answer());
    expect(screen.getByRole('heading', { level: 1, name: 'Finance' })).toBeTruthy();
    expect(cards()).toHaveLength(4);
    expect(within(card('Payouts on hold')).getByText('4')).toBeTruthy();
    expect(within(card('Dispute rate')).getByText('0.3%')).toBeTruthy();
    expect(within(card('Dispute rate')).getByText('7 of 2,412 paid seller orders')).toBeTruthy();
    expect(breakdown()).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('shows the total the API sends and its parts, with what is taken away as a minus', () => {
    page(answer());
    const net = within(card('Mondapac net revenue'));
    expect(net.getByText('$11,240.00')).toBeTruthy();
    expect(net.getByText('+6.4%')).toBeTruthy();
    // The take rate has its own card here.
    expect(net.getByText('1,496 of 1,512 orders counted')).toBeTruthy();
    expect(within(card('Take rate')).getByText('9.5%')).toBeTruthy();
    expect(lines()).toEqual([
      ['CommissionAfter refunded commission, without GST', '$17,800.00'],
      [
        'Delivery resultAfter free delivery, refunds and courier costs · 212 costs are estimates · View report',
        '−$640.00',
      ],
      ['Discounts Mondapac paidOn goods only. Free delivery is in Delivery result', '−$2,150.00'],
      [
        'Cashback and credits$60.00 of it is credit given in this period without an order',
        '−$310.00',
      ],
      ['Refunds Mondapac paid', '−$420.00'],
      ['Card and dispute fees', '−$2,860.00'],
      ['Lost disputesAfter what stores paid back', '−$180.00'],
      ['Net revenue', '$11,240.00'],
    ]);
    expect(breakdown()!.textContent).toContain(
      '25 Oct - 23 Nov · Delivery result and fees include GST',
    );
    expect(
      within(breakdown()!).getByText(
        '16 orders left out: 11 are waiting for costs, 2 have an open dispute, 3 have a cost that will never be known.',
      ),
    ).toBeTruthy();
  });

  it('tells the other Stripe fees beside net revenue, how far they were read, or that they are not known', () => {
    const beside = (accountFees: typeof NET.accountFees) => {
      page(answer({ netRevenue: okSection({ ...NET, accountFees }) }));
      const text = breakdown()!.textContent;
      cleanup();
      return text;
    };
    const known = beside({ amount: { amountMinor: '4200', currency: 'AUD' }, readUntil: null });
    expect(known).toContain('Not in Net revenue: $42.00 of other Stripe fees in this period');
    expect(known).not.toContain('Counted up to');
    expect(
      beside({ amount: { amountMinor: '-2500', currency: 'AUD' }, readUntil: '2026-11-20' }),
    ).toContain(
      'Stripe gave back $25.00 more in other fees than it charged in this period. Counted up to 20 Nov; later days are not read yet.',
    );
    expect(beside(null)).toContain('Their amount is not known yet.');
  });

  it('opens the delivery report on the same period or range', () => {
    const report = () =>
      within(breakdown()!).getByRole('link', { name: 'View report' }).getAttribute('href');
    page(answer());
    expect(report()).toBe('/analytics/delivery-costs?period=30d');
    cleanup();
    page(answer({ periodId: 'custom', period: { ...kpis.period!, id: 'custom' } }));
    expect(report()).toBe('/analytics/delivery-costs?period=custom&from=2026-10-25&to=2026-11-23');
  });

  it('never works a total out itself', () => {
    page(withRange({ ...COMPLETE, total: { amountMinor: '1', currency: 'AUD' } }));
    expect(lines().at(-1)).toEqual(['Net revenue', '$0.01']);
    expect(document.body.textContent).not.toContain('$11,240.00');
  });

  it('leaves out a row only for an offer that was not used, and says nothing of no estimate', () => {
    const zero = { amountMinor: '0', currency: 'AUD' };
    page(
      withNet({
        ...NET,
        estimatedDeliveries: 0,
        current: {
          ...COMPLETE,
          creditsWithoutOrder: zero,
          parts: {
            ...COMPLETE.parts,
            platformDiscounts: zero,
            cashbackAndCredits: zero,
            platformRefunds: zero,
            lostDisputes: zero,
          },
          coverage: {
            orders: 9,
            counted: 9,
            leftOut: { waiting: 0, disputed: 0, unknown: 0, notRecorded: 0 },
          },
        },
      }),
    );
    expect(lines().map(([name]) => name)).toEqual([
      'CommissionAfter refunded commission, without GST',
      'Delivery resultAfter free delivery, refunds and courier costs · View report',
      'Refunds Mondapac paid',
      'Card and dispute fees',
      'Lost disputesAfter what stores paid back',
      'Net revenue',
    ]);
    // A real zero is an amount, without a minus.
    expect(lines()[2]?.[1]).toBe('$0.00');
    expect(breakdown()!.textContent).not.toContain('left out');
  });

  it('shows a loss as a minus and a cost that came back as a plus', () => {
    page(
      withRange({
        ...COMPLETE,
        total: { amountMinor: '-1274', currency: 'AUD' },
        parts: {
          ...COMPLETE.parts,
          cashbackAndCredits: { amountMinor: '-500', currency: 'AUD' },
        },
      }),
    );
    expect(within(card('Mondapac net revenue')).getByText('−$12.74')).toBeTruthy();
    expect(lines()[3]?.[1]).toBe('$5.00');
  });

  it('shows a change of the take rate in points, without calling it good or bad', () => {
    page(answer());
    const take = card('Take rate');
    expect(within(take).getByText('+0.2 pts')).toBeTruthy();
    expect(take.textContent).not.toMatch(/better|worse/);
  });

  const few = (counted: number, leftOut: Partial<typeof COVERAGE.leftOut>) => ({
    coverage: {
      orders: 40,
      counted,
      leftOut: { waiting: 0, disputed: 0, unknown: 0, notRecorded: 0, ...leftOut },
    },
  });
  it.each([
    [
      'too few orders yet',
      withheldNet('too-few-orders', few(3, { waiting: 36, disputed: 1 })),
      'Too early to tell: 3 of 40 orders have all their costs.',
    ],
    [
      'too few for good',
      withheldNet('too-few-orders', few(1, { waiting: 1, notRecorded: 38 })),
      'Not enough to tell: 1 of 40 orders have all their costs.',
    ],
    [
      'sales whose orders are not read',
      withheldNet('too-few-orders', { coverage: { ...few(0, {}).coverage, orders: 0 } }),
      'Too early to tell: the orders of this period are still being added.',
    ],
    [
      'the past not loaded',
      withheldNet('history-not-loaded', { missing: Object.keys(COMPLETE.parts) }),
      'Not complete yet: past orders are still being added.',
    ],
    [
      'one part missing',
      withheldNet('history-not-loaded', { missing: ['cashbackAndCredits'] }),
      'Not complete yet: cashback and credits.',
    ],
    [
      'an unproven ledger',
      withheldNet('ledger-not-ready'),
      'Shown after a week of matching ledger records.',
    ],
  ])('says why there is no amount, and shows none: %s', (_, net, words) => {
    page(withNet(net));
    expect(within(card('Mondapac net revenue')).getByText(words)).toBeTruthy();
    expect(within(breakdown()!).getByText(words)).toBeTruthy();
    expect(
      within(card('Take rate')).getByText('Shown once net revenue has an amount.'),
    ).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$\d/);
    // Which orders are missing is said only when that is the reason.
    expect(breakdown()!.textContent.includes('left out')).toBe(
      net.current.status === 'withheld' &&
        net.current.reason === 'too-few-orders' &&
        net.current.coverage.orders > 0,
    );
  });

  describe('Mondapac’s own GST beside it', () => {
    type Tax = NonNullable<NonNullable<AdminKpis['highlights']>['tax']>;
    const OK = HIGHLIGHTS.tax.kpis;
    const withTax = (tax: Tax | null, over: Partial<AdminKpis> = {}) =>
      answer({ highlights: { ...HIGHLIGHTS, tax }, ...over });
    const kpisOf = (over: Partial<Extract<Tax, { status: 'ok' }>['kpis']>) =>
      withTax({ status: 'ok', kpis: { ...OK, ...over } });
    const gst = () => screen.queryByRole('region', { name: 'Mondapac’s GST' });
    const amounts = () =>
      within(within(gst()!).getByRole('table', { name: 'Mondapac’s GST' }))
        .getAllByRole('row')
        .slice(1)
        .map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent));

    it('is asked for and shown only with its own key, and never moves net revenue', () => {
      const TAX = 'reporting.tax-report.view';
      expect(financeSections(allowedOf(EVERY))).not.toContain('highlight-tax');
      expect(financeSections(allowedOf([MONEY, TAX]))).not.toContain('highlight-tax');
      expect(financeSections(allowedOf([...EVERY, TAX]))).toContain('highlight-tax');
      page(withTax(null));
      expect(gst()).toBeNull();
      cleanup();
      page(kpisOf({}));
      expect(amounts()).toEqual([
        ['GST collected', '$7,960.00'],
        ['GST claimed back on costs', '−$3,839.60'],
        ['GST to pay', '$4,120.40'],
      ]);
      expect(gst()!.textContent).toContain('Not part of Net revenue.');
      expect(lines().at(-1)).toEqual(['Net revenue', '$11,240.00']);
      expect(
        within(gst()!).getByRole('link', { name: 'Open Tax report' }).getAttribute('href'),
      ).toBe('/analytics/tax?period=custom&from=2026-10-25&to=2026-11-23');
    });

    it('says a refund in words, and that something is left out', () => {
      page(kpisOf({ toPay: { amountMinor: '-1200', currency: 'AUD' }, incomplete: true }));
      expect(amounts().at(-1)).toEqual(['GST refund dueSo far (incomplete)', '$12.00']);
    });

    it('says what waits for the adviser, and never a 0 for it', () => {
      page(
        kpisOf({ paid: null, toPay: null, waiting: 2, waitingSides: ['paid'], incomplete: true }),
      );
      expect(amounts()).toEqual([
        ['GST collectedSo far (incomplete)', '$7,960.00'],
        ['GST claimed back on costs', 'Waiting for tax adviser'],
        ['GST to pay', 'Unknown'],
      ]);
      cleanup();
      // Delivery waits; the tax in the costs is only not on record.
      page(
        kpisOf({
          paid: null,
          toPay: null,
          waiting: 1,
          waitingSides: ['collected'],
          incomplete: true,
        }),
      );
      expect(amounts()[1]).toEqual(['GST claimed back on costs', 'Unknown']);
    });

    const none = { collected: null, paid: null, toPay: null };
    it.each([
      [{ status: 'unknown' as const, history: null }, 'GST status not set'],
      [{ status: 'not-registered' as const }, 'Not registered for GST'],
      [{ history: 'running' as const }, 'Older orders are still being read'],
      [{ history: 'failed' as const }, 'Some older orders could not be read'],
      [{ waiting: 4 }, 'Waiting for tax adviser'],
      [{ waiting: 0 }, 'GST not recorded'],
    ])('says why there is no amount: %o', (state, words) => {
      page(kpisOf({ ...none, ...state }));
      expect(within(gst()!).getByText(words)).toBeTruthy();
      expect(within(gst()!).queryByRole('table')).toBeNull();
      expect(gst()!.textContent).not.toContain('$');
      expect(gst()!.textContent).not.toContain('Not part of Net revenue.');
      expect(within(gst()!).getByRole('link', { name: 'Open Tax report' })).toBeTruthy();
    });

    it('stands also while net revenue has no amount, and fails alone', () => {
      page(withTax(HIGHLIGHTS.tax, { netRevenue: okSection(withheldNet('ledger-not-ready')) }));
      expect(amounts()).toHaveLength(3);
      cleanup();
      page(withTax({ status: 'error' }));
      expect(within(gst()!).getByRole('alert').textContent).toBe(
        'Mondapac’s GST could not be loaded.',
      );
      expect(
        within(gst()!).getByRole('button', { name: 'Try again: Mondapac’s GST' }),
      ).toBeTruthy();
      expect(lines().at(-1)).toEqual(['Net revenue', '$11,240.00']);
    });
  });

  it('gives no change against a period that has no amount', () => {
    page(
      withNet({
        ...NET,
        previous: withheldNet('too-few-orders').previous,
        deltas: { total: NA, takeRateBp: NA },
      }),
    );
    expect(within(card('Mondapac net revenue')).getByText('n/a')).toBeTruthy();
  });

  it('says in words that nothing was sold, also when a credit was given', () => {
    page(
      answer({
        netRevenue: okSection({
          ...NET,
          current: {
            ...COMPLETE,
            total: { amountMinor: '-6000', currency: 'AUD' },
            takeRateBp: null,
            coverage: {
              orders: 0,
              counted: 0,
              leftOut: { waiting: 0, disputed: 0, unknown: 0, notRecorded: 0 },
            },
          },
        }),
        health: {
          ...health,
          disputeRate: { status: 'ok', disputes: 0, paidSellerOrders: 0, rateBp: null },
        },
      }),
    );
    const net = within(card('Mondapac net revenue'));
    expect(net.getByText('−$60.00')).toBeTruthy();
    expect(net.getByText('No sales in the period')).toBeTruthy();
    expect(within(card('Take rate')).getByText('No sales in this period yet.')).toBeTruthy();
    const disputes = card('Dispute rate');
    expect(within(disputes).getByText('No paid seller orders in this period.')).toBeTruthy();
    expect(disputes.textContent).not.toContain('0%');
  });

  it('says the payouts on hold are counted now, and that zero holds is a real figure', () => {
    page(answer());
    expect(
      within(card('Payouts on hold')).getByText('Now, the amount held is not recorded'),
    ).toBeTruthy();
    cleanup();
    page(answer({ health: { ...health, payoutsOnHold: { status: 'ok', count: 0 } } }));
    expect(within(card('Payouts on hold')).getByText('0')).toBeTruthy();
    expect(within(card('Payouts on hold')).getByText('Now, active payout holds')).toBeTruthy();
  });

  it('keeps the other cards when one read fails, and never shows a zero for it', () => {
    page(answer({ netRevenue: { status: 'error' } }));
    for (const label of ['Mondapac net revenue', 'Take rate']) {
      expect(within(card(label)).getByRole('alert'), label).toBeTruthy();
    }
    expect(within(breakdown()!).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(within(card('Payouts on hold')).getByText('4')).toBeTruthy();
    // GMV is not on this page, so the error does not point at it.
    expect(card('Mondapac net revenue').textContent).not.toContain('GMV');
    cleanup();
    page(
      answer({
        health: {
          ...health,
          payoutsOnHold: { status: 'error' },
          disputeRate: { status: 'error' },
        },
      }),
    );
    expect(within(card('Payouts on hold')).getByRole('alert')).toBeTruthy();
    expect(within(card('Dispute rate')).getByRole('alert')).toBeTruthy();
    expect(within(card('Take rate')).getByText('9.5%')).toBeTruthy();
  });

  it('shows an error in each card when the whole read fails', () => {
    page({ kind: 'error' });
    expect(cards()).toHaveLength(4);
    expect(screen.getAllByRole('alert')).toHaveLength(5);
  });

  it.each([
    [
      'every key',
      EVERY,
      ['Mondapac net revenue', 'Take rate', 'Payouts on hold', 'Dispute rate'],
      true,
    ],
    ['the money key', [MONEY], ['Mondapac commission', 'Payouts on hold'], false],
    ['the dispute and order keys', [DISPUTES, ORDERS], ['Dispute rate'], false],
    ['the order key alone', [ORDERS], [], false],
    ['the dispute key alone', [DISPUTES], [], false],
  ] as const)('with %s leaves the other cards out, also while loading', (_, keys, shown, table) => {
    for (const source of [answerFor(keys), new Promise<KpiResult>(() => undefined)]) {
      page(source, keys);
      const text = document.body.textContent;
      for (const label of [
        'Mondapac net revenue',
        'Mondapac commission',
        'Take rate',
        'Payouts on hold',
        'Dispute rate',
      ])
        expect(text.includes(label), label).toBe((shown as readonly string[]).includes(label));
      expect(breakdown() !== null).toBe(table);
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
    }
  });

  it.each([
    ['the Viewer role', VIEWER],
    ['no delivery costs key', EVERY.filter((key) => key !== PARTS[0])],
    ['no promotions key', EVERY.filter((key) => key !== PARTS[1])],
  ])('shows the commission alone to %s: no total, rate, part or reason', (_, keys) => {
    page(answerFor(keys), keys);
    expect(cards()).toHaveLength(3);
    const commission = within(card('Mondapac commission'));
    expect(commission.getByText('$17,800.00')).toBeTruthy();
    expect(
      commission.getByText('After refunded commission · known for 1,509 of 1,512 orders'),
    ).toBeTruthy();
    expect(commission.getByText('+6.4%')).toBeTruthy();
    expect(breakdown()).toBeNull();
    expect(document.body.textContent).not.toMatch(/net revenue|Take rate|orders counted/i);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names no count of orders while the commission of all of them is known', () => {
    const { current } = COMMISSION;
    const whole = { ...COMMISSION, current: { ...current, known: current.orders } };
    page(answer({ netRevenue: null, commission: okSection(whole) }), [MONEY]);
    expect(within(card('Mondapac commission')).getByText('After refunded commission')).toBeTruthy();
  });

  it('says why the commission has no amount, and when it failed', () => {
    const withheld = (reason: NetRevenueReason, orders = 40) =>
      answer({
        netRevenue: null,
        commission: okSection({
          ...COMMISSION,
          current: { status: 'withheld', reason, orders, known: 3 },
          change: NA,
        }),
      });
    for (const [source, words] of [
      [
        withheld('too-few-orders'),
        'Not enough to tell: the commission of 3 of 40 orders is known.',
      ],
      [
        withheld('too-few-orders', 0),
        'Too early to tell: the orders of this period are still being added.',
      ],
      [withheld('history-not-loaded'), 'Not complete yet: past orders are still being added.'],
      [withheld('ledger-not-ready'), 'Shown after a week of matching ledger records.'],
      [
        answer({ netRevenue: null, commission: { status: 'error' } }),
        'The commission could not be loaded. Reload the page to try again.',
      ],
    ] as const) {
      page(source, [MONEY]);
      expect(within(card('Mondapac commission')).getByText(words)).toBeTruthy();
      expect(card('Mondapac commission').textContent).not.toMatch(/\$/);
      cleanup();
    }
  });

  it('links to the orders only with their key, and to the disputes', () => {
    page(answerFor([MONEY]), [MONEY]);
    expect(document.querySelectorAll('a[href^="/orders"], a[href^="/disputes"]')).toHaveLength(0);
    cleanup();
    page(answer());
    expect(
      within(card('Dispute rate')).getByRole('link', { name: 'Dispute rate' }).getAttribute('href'),
    ).toBe('/disputes?view=all');
  });

  it('shows amounts in the currency of the Market', () => {
    page(
      withRange({
        ...COMPLETE,
        parts: { ...COMPLETE.parts, commission: { amountMinor: '480000', currency: 'JPY' } },
      }),
    );
    expect(lines()[0]?.[1]).toBe('JPY\u00a0480,000');
  });
});
