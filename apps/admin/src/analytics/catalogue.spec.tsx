// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import {
  allowedOf,
  type AdminKpis,
  type AdminKpiSource,
  type KpiResult,
  type MarketHealth,
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import { CERTIFICATES_PERMISSION, CatalogueCards } from './catalogue.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const PRODUCTS = 'catalog.product.view';
const EVERY = [PRODUCTS, CERTIFICATES_PERMISSION];
const COUNTS = ['Active listings', 'Out of stock', 'Certificates expiring', 'Lapsed certificate'];
const SEARCHES = 'Searches with no results';

const health: MarketHealth = {
  listings: { status: 'ok', active: 8412, outOfStock: 260, outOfStockRateBp: 310 },
  certificatesExpiring: { status: 'ok', count: 6, withinDays: 30 },
  uncertifiedListings: { status: 'ok', count: 2 },
  sellersAtRisk: null,
  payoutsOnHold: null,
  disputeRate: null,
};
const kpis: AdminKpis = {
  generatedAt: '2026-11-23T03:00:00.000Z',
  periodId: '30d',
  period: {
    id: '30d',
    current: { from: '2026-10-25', to: '2026-11-23' },
    previous: { from: '2026-09-25', to: '2026-10-24' },
  },
  health,
  zeroResultSearches: {
    status: 'ok',
    kpis: {
      status: 'available',
      queries: [
        { query: 'barberry', searches: 688, searcherDays: 120, days: 12 },
        { query: '<img src=x onerror=alert(1)>', searches: 41, searcherDays: 22, days: 2 },
      ],
      recordedDays: 29,
      periodDays: 30,
    },
  },
  operations: null,
  finance: null,
  ordersByStatus: null,
  topSellers: null,
  topCategories: null,
};
const answer = (over: Partial<AdminKpis> = {}): KpiResult => ({
  kind: 'ok',
  value: { ...kpis, ...over },
});
/** As the API answers a session: a count without its key is null, and so is `health` without any. */
const answerFor = (keys: readonly string[]): KpiResult => {
  const products = keys.includes(PRODUCTS);
  const certificates = keys.includes(CERTIFICATES_PERMISSION);
  return answer({
    health:
      products || certificates
        ? {
            ...health,
            ...(products ? {} : { listings: null, uncertifiedListings: null }),
            ...(certificates ? {} : { certificatesExpiring: null }),
          }
        : null,
    ...(products ? {} : { zeroResultSearches: null }),
  });
};

const page = (
  source: AdminKpiSource,
  keys: readonly string[] = EVERY,
  selection: KpiSelection = { id: '30d' },
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <Suspense>
        <AnalyticsFrame
          pageId="catalogue"
          source={source}
          selection={selection}
          today="2026-11-23"
          zone="Australia/Brisbane"
        >
          <CatalogueCards
            source={source}
            allowed={allowedOf(keys)}
            period={selection.id}
            mayCertificates={keys.includes(CERTIFICATES_PERMISSION)}
          />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );

const cards = () => [...document.querySelectorAll<HTMLElement>('[data-kpi-card]')];
const shown = () => COUNTS.filter((label) => cards().some((c) => c.textContent?.startsWith(label)));
const card = (label: string) => {
  const found = cards().find((node) => node.textContent?.startsWith(label));
  if (found === undefined) throw new Error(`no card ${label}`);
  return within(found);
};
const searches = () => screen.queryByRole('region', { name: SEARCHES });

describe('Analytics > Catalogue', () => {
  it('shows the four counts in order and the searches, under a name that says the section', () => {
    page(answer());
    expect(screen.getByRole('heading', { level: 1, name: 'Catalogue' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Analytics / Catalogue' })).toBeTruthy();
    expect(cards()).toHaveLength(4);
    cards().forEach((node, i) => expect(node.textContent?.startsWith(COUNTS[i]!)).toBe(true));
    expect(card('Active listings').getByText('8,412')).toBeTruthy();
    expect(card('Out of stock').getByText('260')).toBeTruthy();
    expect(card('Certificates expiring').getByText('6')).toBeTruthy();
    expect(card('Lapsed certificate').getByText('2')).toBeTruthy();
    expect(within(searches()!).getByText('688')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('says Now on every count, which does not follow the period, and shows no change on it', () => {
    page(answer(), EVERY, { id: '7d' });
    expect(card('Active listings').getByText('Now, offers a shopper can buy')).toBeTruthy();
    expect(card('Out of stock').getByText('Now, 3.1% of active listings')).toBeTruthy();
    expect(card('Certificates expiring').getByText('Now, ending in the next 30 days')).toBeTruthy();
    expect(card('Lapsed certificate').getByText('Now, listings still tagged')).toBeTruthy();
    for (const node of cards()) expect(node.textContent).not.toMatch(/vs |[▲▼]/);
  });

  it('calls any lapsed certificate an incident, and none all clear, as the dashboard does', () => {
    page(answer());
    expect(card('Lapsed certificate').getByText('Incident')).toBeTruthy();
    expect(screen.getAllByText('Incident')).toHaveLength(1);
    cleanup();
    page(answer({ health: { ...health, uncertifiedListings: { status: 'ok', count: 0 } } }));
    expect(card('Lapsed certificate').getByText('All clear')).toBeTruthy();
    cleanup();
    page(answer({ health: { ...health, uncertifiedListings: { status: 'error' } } }));
    expect(screen.queryByText(/Incident|All clear/)).toBeNull();
  });

  it('takes the days from the answer, and gives no share when there is no listing', () => {
    page(
      answer({
        health: {
          ...health,
          listings: { status: 'ok', active: 0, outOfStock: 0, outOfStockRateBp: null },
          certificatesExpiring: { status: 'ok', count: 0, withinDays: 14 },
        },
      }),
    );
    expect(card('Active listings').getByText('0')).toBeTruthy();
    expect(card('Out of stock').getByText('Now, of active listings')).toBeTruthy();
    expect(card('Certificates expiring').getByText('Now, ending in the next 14 days')).toBeTruthy();
  });

  it('draws a search text as the characters it is, never as markup or a link', () => {
    page(answer());
    const list = within(searches()!);
    expect(list.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(searches()!.querySelector('img, a')).toBeNull();
  });

  it('keeps the minimum of ten searchers, in words', () => {
    page(
      answer({
        zeroResultSearches: {
          status: 'ok',
          kpis: {
            status: 'not-enough-data',
            minimumSearchers: 10,
            recordedDays: 1,
            periodDays: 30,
          },
        },
      }),
    );
    expect(within(searches()!).getByText('Not enough data yet')).toBeTruthy();
    expect(within(searches()!).getByText(/at least 10 shoppers/)).toBeTruthy();
  });

  it('fails one count, or the searches, alone and never as a zero', () => {
    page(answer({ health: { ...health, listings: { status: 'error' } } }));
    for (const label of ['Active listings', 'Out of stock']) {
      expect(card(label).getByRole('alert')).toBeTruthy();
      expect(card(label).queryByText('0')).toBeNull();
    }
    expect(card('Certificates expiring').getByText('6')).toBeTruthy();
    expect(card('Lapsed certificate').getByText('2')).toBeTruthy();
    cleanup();
    page(
      answer({
        health: {
          ...health,
          certificatesExpiring: { status: 'error' },
          uncertifiedListings: { status: 'error' },
        },
        zeroResultSearches: { status: 'error' },
      }),
    );
    expect(card('Certificates expiring').getByRole('alert')).toBeTruthy();
    expect(card('Lapsed certificate').getByRole('alert')).toBeTruthy();
    expect(within(searches()!).getByRole('alert')).toBeTruthy();
    expect(card('Active listings').getByText('8,412')).toBeTruthy();
  });

  it('shows an error in each card when the whole read fails, only on cards the session may see', () => {
    page({ kind: 'error' });
    expect(screen.getAllByRole('alert')).toHaveLength(5);
    cleanup();
    page({ kind: 'error' }, [CERTIFICATES_PERMISSION]);
    expect(shown()).toEqual(['Certificates expiring']);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('holds the place of every card while the read runs, and of no other', async () => {
    const waiting = () => new Promise<KpiResult>(() => undefined);
    page(waiting());
    for (const label of [...COUNTS, SEARCHES]) {
      expect(screen.getAllByText(label).length, label).toBeGreaterThan(0);
    }
    cleanup();
    page(waiting(), [PRODUCTS]);
    // React shows a second fallback only a moment after the first.
    expect(await screen.findByText('Active listings')).toBeTruthy();
    expect(screen.queryByText('Certificates expiring')).toBeNull();
  });

  it.each([
    [PRODUCTS, ['Active listings', 'Out of stock', 'Lapsed certificate'], true],
    [CERTIFICATES_PERMISSION, ['Certificates expiring'], false],
  ] as const)('with only %s leaves the other cards out', (key, counts, hasSearches) => {
    page(answerFor([key]), [key]);
    expect(shown()).toEqual(counts);
    expect(searches() !== null).toBe(hasSearches);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when the API refuses the read after all, and leads a refused range back', () => {
    page(null);
    expect(screen.getByText("You don't have access to these figures.")).toBeTruthy();
    expect(cards()).toHaveLength(0);
    cleanup();
    page({ kind: 'invalid', fields: [{ path: 'from', code: 'after-to' }] }, EVERY, {
      id: 'custom',
      from: '2026-11-20',
      to: '2026-11-01',
    });
    expect(cards()).toHaveLength(0);
    expect(document.querySelector('a[href="/analytics/catalogue?period=30d"]')).not.toBeNull();
  });
});
