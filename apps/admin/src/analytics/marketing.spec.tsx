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
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { MarketingCards } from './marketing.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const EVERY = ['commission-payouts.settlement.view', 'promotions.promotion.manage'];
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const answer = (discountCost: AdminKpis['discountCost']): KpiResult => ({
  kind: 'ok',
  value: {
    generatedAt: '2026-11-23T03:00:00.000Z',
    periodId: '30d',
    period: {
      id: '30d',
      current: { from: '2026-10-25', to: '2026-11-23' },
      previous: { from: '2026-09-25', to: '2026-10-24' },
    },
    finance: null,
    operations: null,
    ordersByStatus: null,
    topSellers: null,
    topCategories: null,
    health: null,
    discountCost: discountCost ?? null,
  },
});
const full: AdminKpis['discountCost'] = {
  status: 'ok',
  kpis: {
    status: 'available',
    orders: 212,
    amount: aud('184000'),
    platformShare: aud('110400'),
    sellerShare: aud('73600'),
    platformShareBp: 6000,
    change: { value: 800, direction: 'up', state: 'ok' },
    previousAmount: aud('170000'),
    byKind: [],
    released: null,
  },
};

const page = (source: AdminKpiSource, keys: readonly string[] = EVERY) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Suspense>
        <AnalyticsFrame
          pageId="marketing"
          source={source}
          selection={{ id: '30d' }}
          today="2026-11-23"
          zone="Australia/Brisbane"
        >
          <MarketingCards source={source} allowed={allowedOf(keys)} period="30d" />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );
const discounts = () => screen.queryByRole('region', { name: 'Discount cost' });

describe('Analytics > Marketing', () => {
  it('shows what discounts cost and who paid, over the whole row', () => {
    page(answer(full));
    expect(screen.getByRole('heading', { level: 1, name: 'Marketing' })).toBeTruthy();
    const card = within(discounts()!);
    expect(card.getByText('$1,840.00')).toBeTruthy();
    expect(card.getByText('$1,104.00')).toBeTruthy();
    expect(card.getByText('$736.00')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('says there is not enough data, without an amount', () => {
    page(answer({ status: 'ok', kpis: { status: 'not-enough-data', orders: 3, minimum: 5 } }));
    expect(within(discounts()!).getByText('Not enough data yet')).toBeTruthy();
    expect(discounts()!.textContent).not.toContain('$');
  });

  it('fails in place, with a way to try again', () => {
    for (const source of [answer({ status: 'error' }), { kind: 'error' } as const]) {
      page(source);
      expect(within(discounts()!).getByRole('button', { name: 'Try again' })).toBeTruthy();
      cleanup();
    }
  });

  it('holds the place of the card while the read runs', () => {
    page(new Promise<KpiResult>(() => undefined));
    expect(discounts()).not.toBeNull();
  });

  it.each(EVERY.map((key) => [key]))('shows nothing with %s alone', (key) => {
    page(answer(null), [key]);
    expect(discounts()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
