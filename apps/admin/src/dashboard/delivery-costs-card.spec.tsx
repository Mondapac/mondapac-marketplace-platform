// @vitest-environment jsdom
import { DashboardGrid } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import {
  allowedOf,
  wantsKpis,
  type AdminKpis,
  type DeliveryCostsKpis,
  type KpiPeriodId,
  type KpiResult,
} from './kpi-types.ts';
import { KpiItems } from './kpis.tsx';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(cleanup);

const KEY = 'reporting.delivery-report.view';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });

const costs: DeliveryCostsKpis = {
  deliveries: 412,
  result: aud('-114850'),
  previousResult: aud('-87400'),
  previousDeliveries: 385,
  buyersPaid: aud('364350'),
  courierCost: aud('479200'),
  freeDelivery: aud('144150'),
  freeDeliveries: 137,
  averageCost: aud('1163'),
  notInResult: { waiting: 0, unknown: 0, notRecorded: 0, notCounted: 4 },
  history: { finished: true, completeFrom: null },
  costsToCheck: { status: 'ok', count: 2 },
};

const answer = (
  section: AdminKpis['deliveryCosts'],
  period: KpiPeriodId = '30d',
  days = { from: '2026-11-24', to: '2026-12-23' },
): KpiResult => ({
  kind: 'ok',
  value: {
    generatedAt: '2026-12-23T10:00:00.000Z',
    periodId: period,
    period: {
      id: period,
      current: days,
      previous: { from: '2026-10-25', to: '2026-11-23' },
    },
    operations: null,
    finance: null,
    ordersByStatus: null,
    topSellers: null,
    topCategories: null,
    health: null,
    ...(section === undefined ? {} : { deliveryCosts: section }),
  },
});
const withCosts = (parts: Partial<DeliveryCostsKpis> = {}) =>
  answer({ status: 'ok', kpis: { ...costs, ...parts } });

const page = (
  source: KpiResult,
  { keys = [KEY], period = '30d' }: { keys?: readonly string[]; period?: KpiPeriodId } = {},
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <DashboardGrid>
        <KpiItems source={source} period={period} permissionKeys={keys} />
      </DashboardGrid>
    </NextIntlClientProvider>,
  );
const card = () => within(screen.getByRole('region', { name: 'Delivery costs' }));

describe('the delivery costs card', () => {
  it('shows the result with its parts, the period before and the days it covers', () => {
    page(withCosts());
    const c = card();
    expect(c.getByText('-$1,148.50')).toBeTruthy();
    expect(c.getByText('Delivery result · 412 deliveries')).toBeTruthy();
    expect(c.getByText('-$874.00 in the previous 30 days')).toBeTruthy();
    expect(c.getByText('Incl. GST · 24 Nov - 23 Dec')).toBeTruthy();
    for (const text of ['$3,643.50', '$4,792.00', '$1,441.50', '137 deliveries', '$11.63']) {
      expect(c.getByText(text)).toBeTruthy();
    }
    // Deliveries closed before a courier was booked are not deliveries: nothing is said of them.
    expect(c.queryByText(/Not in the result yet/)).toBeNull();
    expect(c.queryByText(/still being added/)).toBeNull();
  });

  it('shows amounts in the currency of the answer', () => {
    const jpy = (amountMinor: string) => ({ amountMinor, currency: 'JPY' });
    page(withCosts({ result: jpy('-1148'), courierCost: jpy('4792') }));
    expect(
      card().getByText('-JPY 1,148', { normalizer: (s) => s.replace(/\s/g, ' ') }),
    ).toBeTruthy();
  });

  it('opens the report on the same preset or range', () => {
    page(withCosts());
    const href = () => card().getByRole('link', { name: 'View report' }).getAttribute('href');
    expect(href()).toBe('/delivery-costs?tab=report&period=30d');
    cleanup();
    page(
      answer({ status: 'ok', kpis: costs }, 'custom', { from: '2026-11-01', to: '2026-11-09' }),
      { period: 'custom' },
    );
    expect(href()).toBe('/delivery-costs?tab=report&period=custom&from=2026-11-01&to=2026-11-09');
    expect(card().getByText('-$874.00 in the days just before')).toBeTruthy();
  });

  it('links the higher courier costs to their list, and leaves them out without the orders key', () => {
    page(withCosts());
    expect(
      card()
        .getByRole('link', { name: 'Higher courier costs to check: 2 deliveries' })
        .getAttribute('href'),
    ).toBe('/delivery-costs?tab=cost-over-cap');
    cleanup();
    page(withCosts({ costsToCheck: { status: 'ok', count: 0 } }));
    expect(card().getByText('0')).toBeTruthy();
    expect(card().queryByRole('link', { name: /to check/ })).toBeNull();
    cleanup();
    page(withCosts({ costsToCheck: { status: 'error' } }));
    expect(card().getByText('Could not be loaded')).toBeTruthy();
    expect(card().getByText('-$1,148.50')).toBeTruthy();
    cleanup();
    page(withCosts({ costsToCheck: null }));
    expect(card().queryByText('Higher courier costs to check')).toBeNull();
  });

  it('says which deliveries are not in the result, never as an amount', () => {
    page(withCosts({ notInResult: { waiting: 14, unknown: 3, notRecorded: 1, notCounted: 0 } }));
    expect(
      card().getByText(
        'Not in the result yet: 14 waiting for a courier · 3 with an unknown cost · ' +
          '1 from before courier prices were kept',
      ),
    ).toBeTruthy();
  });

  it('says n/a when the period before had no delivery', () => {
    page(withCosts({ previousDeliveries: 0, previousResult: aud('0') }));
    expect(card().getByText('n/a')).toBeTruthy();
    expect(card().queryByText(/\$0\.00/)).toBeNull();
  });

  it('says older deliveries are still being added only while they touch the figures', () => {
    page(withCosts({ history: { finished: false, completeFrom: '2026-12-01' } }));
    expect(
      card().getByText(
        'Older deliveries are still being added. Figures are complete from 1 Dec 2026.',
      ),
    ).toBeTruthy();
    cleanup();
    page(withCosts({ history: { finished: false, completeFrom: null } }));
    expect(card().getByText('Older deliveries are still being added.')).toBeTruthy();
    cleanup();
    page(withCosts({ history: { finished: false, completeFrom: '2026-10-25' } }));
    expect(card().queryByText(/still being added/)).toBeNull();
  });

  it('says a period has no delivery, with a way to the last 30 days', () => {
    const empty = { deliveries: 0, averageCost: null, result: aud('0') };
    page(withCosts(empty), { period: '7d' });
    expect(card().getByText('No courier deliveries in this period')).toBeTruthy();
    expect(card().getByRole('link', { name: 'Show the last 30 days' }).getAttribute('href')).toBe(
      '/?period=30d',
    );
    expect(card().queryByText('$0.00')).toBeNull();
    expect(card().getByText('Higher courier costs to check')).toBeTruthy();
    cleanup();
    page(
      withCosts({
        ...empty,
        notInResult: { waiting: 2, unknown: 0, notRecorded: 0, notCounted: 0 },
      }),
    );
    expect(card().getByText('No delivery with a known cost in this period')).toBeTruthy();
    expect(card().getByText('Not in the result yet: 2 waiting for a courier')).toBeTruthy();
    expect(card().queryByRole('link', { name: 'Show the last 30 days' })).toBeNull();
  });

  it('is left out without its key or section, and fails in place with a retry', () => {
    page(withCosts(), { keys: ['ordering.order.view', 'commission-payouts.settlement.view'] });
    expect(screen.queryByText('Delivery costs')).toBeNull();
    cleanup();
    page(answer(null));
    expect(screen.queryByText('Delivery costs')).toBeNull();
    cleanup();
    page(answer(undefined));
    expect(screen.queryByText('Delivery costs')).toBeNull();
    cleanup();
    page(answer({ status: 'error' }));
    expect(card().getByRole('alert')).toBeTruthy();
    fireEvent.click(card().getByRole('button', { name: 'Try again' }));
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('is asked for by a session that holds only its key', () => {
    expect(wantsKpis(allowedOf([KEY]))).toBe(true);
    expect(wantsKpis(allowedOf([]))).toBe(false);
  });
});
