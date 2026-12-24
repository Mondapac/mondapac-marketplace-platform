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
  type FinanceNet,
  type KpiDelta,
  type KpiResult,
  type MarketHealth,
  type NetRevenue,
  type TakeRate,
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { FinanceCards } from './finance.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const MONEY = 'commission-payouts.settlement.view';
const ORDERS = 'ordering.order.view';
const DISPUTES = 'commission-payouts.dispute.view';
const EVERY = [MONEY, ORDERS, DISPUTES];
/** What the Viewer role holds of this page's keys (`platform-roles.seed.ts`): all of them. */
const VIEWER = [MONEY, ORDERS, DISPUTES, 'promotions.promotion.view'];

const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const has = (amountMinor: string) => ({ status: 'available' as const, amount: aud(amountMinor) });
const none = { status: 'not-available' as const, reason: 'not-reported' as const };
const up: KpiDelta = { value: 120, direction: 'up', state: 'ok' };
const na: KpiDelta = { value: 0, direction: 'flat', state: 'na' };

/** What the API answers today: only the commission has a source. */
const partial: NetRevenue = {
  currency: 'AUD',
  commissionCharged: aud('1800000'),
  commissionRefunded: aud('20000'),
  components: {
    commission: has('1780000'),
    deliveryMargin: none,
    platformFundedDiscounts: none,
    platformFundedCashback: none,
    fleetFees: { status: 'not-available', reason: 'not-recorded' },
  },
  total: {
    status: 'partial',
    missing: ['deliveryMargin', 'platformFundedDiscounts', 'platformFundedCashback', 'fleetFees'],
  },
};
const complete: NetRevenue = {
  ...partial,
  components: {
    commission: has('1780000'),
    deliveryMargin: has('-45050'),
    platformFundedDiscounts: has('210000'),
    platformFundedCashback: has('0'),
    fleetFees: has('30000'),
  },
  total: { status: 'complete', amount: aud('1494950') },
};
const partialRate: TakeRate = {
  status: 'partial',
  rateBp: 970,
  basis: ['commission'],
  missing: ['deliveryMargin'],
};
const netOf = (current: NetRevenue, rate: TakeRate = partialRate): FinanceNet => ({
  readiness: { ready: true, reason: 'ready' },
  current,
  previous: null,
  takeRate: { current: rate, previous: null },
  deltas: { commission: na, total: na, takeRateBp: na },
});
const notReady: FinanceNet = {
  ...netOf(partial),
  readiness: { ready: false, reason: 'insufficient-activity' },
  current: null,
  takeRate: { current: null, previous: null },
};

const values = {
  gmvWithTax: aud('20173516'),
  gmvWithoutTax: aud('18339560'),
  refundedWithTax: aud('504338'),
  refundRateBp: 250,
  netSalesWithTax: aud('19669178'),
  averageOrderWithTax: aud('7640'),
};
const financeWith = (net: FinanceNet | null): NonNullable<AdminKpis['finance']> => ({
  status: 'ok',
  kpis: {
    currency: 'AUD',
    current: values,
    previous: values,
    deltas: {
      gmvWithTax: na,
      gmvWithoutTax: na,
      refundedWithTax: na,
      refundRateBp: na,
      netSalesWithTax: na,
      averageOrderWithTax: na,
    },
    series: [],
    previousSeries: [],
    net,
  },
});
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
  finance: financeWith(netOf(partial)),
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
const withNet = (net: FinanceNet | null) => answer({ finance: financeWith(net) });
/** As the API answers a session: a figure without its key is null. */
const answerFor = (keys: readonly string[]): KpiResult => {
  const allowed = allowedOf(keys);
  return answer({
    finance: allowed.money ? kpis.finance : null,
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

  it('gives no net revenue while a part is missing: not on the card, not in the table', () => {
    page(answer());
    expect(card('Mondapac net revenue').textContent).toContain('Not complete yet: delivery margin');
    expect(card('Mondapac net revenue').textContent).not.toMatch(/\$\d/);
    expect(lines()).toEqual([
      ['CommissionAfter refunded commission', '$17,800.00'],
      ['Delivery margin', 'Not recorded yet'],
      ['Discounts Mondapac paid', 'Not recorded yet'],
      ['Cashback Mondapac paid', 'Not recorded yet'],
      ['Fleet fees', 'Not recorded yet'],
      ['Net revenueShown as an amount once every part above is recorded', 'Not complete'],
    ]);
  });

  it('says which parts a take rate comes from, and drops the words once it is whole', () => {
    page(answer());
    const take = within(card('Take rate'));
    expect(take.getByText('9.7%')).toBeTruthy();
    expect(take.getByText('From commission only, of GMV excl. GST')).toBeTruthy();
    cleanup();
    page(withNet(netOf(complete, { status: 'complete', rateBp: 815 })));
    expect(within(card('Take rate')).getByText('8.2%')).toBeTruthy();
    expect(within(card('Take rate')).getByText('Of GMV excl. GST')).toBeTruthy();
  });

  it('shows the total the API sends once it is complete, with what is taken away as a minus', () => {
    page(withNet(netOf(complete, { status: 'complete', rateBp: 815 })));
    expect(within(card('Mondapac net revenue')).getByText('$14,949.50')).toBeTruthy();
    expect(lines()).toEqual([
      ['CommissionAfter refunded commission', '$17,800.00'],
      ['Delivery margin', '−$450.50'],
      ['Discounts Mondapac paid', '−$2,100.00'],
      ['Cashback Mondapac paid', '$0.00'],
      ['Fleet fees', '−$300.00'],
      ['Net revenue', '$14,949.50'],
    ]);
  });

  it('never works a total out itself, even when every part has an amount', () => {
    page(withNet(netOf({ ...complete, total: { status: 'partial', missing: ['fleetFees'] } })));
    expect(lines().at(-1)?.[1]).toBe('Not complete');
    expect(document.body.textContent).not.toContain('$14,949.50');
  });

  it('shows a change of the take rate in points, without calling it good or bad', () => {
    page(withNet({ ...netOf(partial), deltas: { takeRateBp: up } }));
    const take = card('Take rate');
    expect(within(take).getByText('+1.2 pts')).toBeTruthy();
    expect(take.textContent).not.toMatch(/better|worse/);
  });

  it('says in words that the ledger is not proven yet, or that nothing was sold', () => {
    page(withNet(notReady));
    const words = 'Shown after a week of matching ledger records.';
    expect(within(card('Mondapac net revenue')).getByText(words)).toBeTruthy();
    expect(within(card('Take rate')).getByText(words)).toBeTruthy();
    expect(within(breakdown()!).getByText(words)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    cleanup();
    page(
      answer({
        finance: financeWith(netOf(partial, { status: 'no-sales' })),
        health: {
          ...health,
          disputeRate: { status: 'ok', disputes: 0, paidSellerOrders: 0, rateBp: null },
        },
      }),
    );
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
    page(answer({ finance: { status: 'error' } }));
    for (const label of ['Mondapac net revenue', 'Take rate']) {
      expect(within(card(label)).getByRole('alert'), label).toBeTruthy();
    }
    expect(within(breakdown()!).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(within(card('Payouts on hold')).getByText('4')).toBeTruthy();
    cleanup();
    page(withNet(null));
    expect(within(card('Take rate')).getByRole('alert')).toBeTruthy();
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
    expect(within(card('Take rate')).getByText('9.7%')).toBeTruthy();
  });

  it('shows an error in each card when the whole read fails', () => {
    page({ kind: 'error' });
    expect(cards()).toHaveLength(4);
    expect(screen.getAllByRole('alert')).toHaveLength(5);
  });

  it.each([
    ['the money key', [MONEY], ['Mondapac net revenue', 'Take rate', 'Payouts on hold'], true],
    ['the dispute and order keys', [DISPUTES, ORDERS], ['Dispute rate'], false],
    ['the order key alone', [ORDERS], [], false],
    ['the dispute key alone', [DISPUTES], [], false],
  ] as const)('with %s leaves the other cards out, also while loading', (_, keys, shown, table) => {
    for (const source of [answerFor(keys), new Promise<KpiResult>(() => undefined)]) {
      page(source, keys);
      const text = document.body.textContent;
      for (const label of ['Mondapac net revenue', 'Take rate', 'Payouts on hold', 'Dispute rate'])
        expect(text.includes(label), label).toBe((shown as readonly string[]).includes(label));
      expect(breakdown() !== null).toBe(table);
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
    }
  });

  it('shows the Viewer role every card', () => {
    page(answerFor(VIEWER), VIEWER);
    expect(cards()).toHaveLength(4);
    expect(breakdown()).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('links to the orders only with their key, and to the disputes', () => {
    page(answerFor([MONEY]), [MONEY]);
    expect(document.querySelectorAll('a[href^="/orders"], a[href^="/disputes"]')).toHaveLength(0);
    cleanup();
    page(answer());
    expect(
      within(card('Dispute rate')).getByRole('link', { name: 'Dispute rate' }).getAttribute('href'),
    ).toBe('/disputes');
  });

  it('shows amounts in the currency of the Market', () => {
    const jpy = (amountMinor: string) => ({
      status: 'available' as const,
      amount: { amountMinor, currency: 'JPY' },
    });
    page(
      withNet(
        netOf({
          ...partial,
          currency: 'JPY',
          components: { ...partial.components, commission: jpy('480000') },
        }),
      ),
    );
    expect(lines()[0]?.[1]).toBe('JPY\u00a0480,000');
  });
});
