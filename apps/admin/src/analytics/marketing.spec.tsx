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
import {
  ALL_ON,
  BUYERS,
  BUYERS_ALL,
  CAMPAIGN,
  COST,
  FAILED,
  LAMB,
  NOTHING,
  NUTS,
  PHASE_0,
  STILL_READING,
  TOO_FEW,
} from './marketing.fixture.ts';
import { MarketingCards } from './marketing.tsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const EVERY = ['commission-payouts.settlement.view', 'promotions.promotion.manage'];
const answer = (sections: Partial<AdminKpis>): KpiResult => ({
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
    ...sections,
  },
});
const LINKS = ['promotions.promotion.view', 'promotions.settings.view', 'customers.customers.view'];
const page = (source: AdminKpiSource, keys: readonly string[] = [...EVERY, ...LINKS]) =>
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
          <MarketingCards
            source={source}
            allowed={allowedOf(keys)}
            period="30d"
            permissionKeys={keys}
            zone="Australia/Brisbane"
          />
        </AnalyticsFrame>
      </Suspense>
    </NextIntlClientProvider>,
  );
const TITLES = ['Discount cost', 'New buyers', 'Running discounts and campaigns'] as const;
const card = (name: (typeof TITLES)[number]) => screen.queryByRole('region', { name });
const text = (name: (typeof TITLES)[number]) => card(name)?.textContent ?? '';
/** The row of a discount in the table (the list below 1280 px has the same words). */
const row = (name: string | RegExp) =>
  within(screen.getByRole('table', { name: TITLES[2] })).getByRole('row', { name });

describe('Analytics > Marketing', () => {
  it('shows the three cards of phase 0, with nothing of what is off', () => {
    page(answer(PHASE_0));
    expect(screen.getByRole('heading', { level: 1, name: 'Marketing' })).toBeTruthy();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual([...TITLES]);
    const page0 = TITLES.map(text).join(' ');
    for (const off of [
      'First-order',
      'Free delivery',
      'Mondapac funded',
      'Cost per new buyer',
      '$0.00',
    ]) {
      expect(page0).not.toContain(off);
    }
    expect(page0).not.toMatch(/(^|[^0-9.])0%/);
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('shows nothing with one of the two keys alone', () => {
    for (const key of EVERY) {
      page(answer(PHASE_0), [key, ...LINKS]);
      for (const title of TITLES) expect(card(title)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
    }
  });

  it('fails in place, one card or all, with a way to try again', () => {
    page(answer({ ...PHASE_0, newBuyers: FAILED.newBuyers }));
    expect(within(card('New buyers')!).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    cleanup();
    for (const source of [answer(FAILED), { kind: 'error' } as const]) {
      page(source);
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(3);
      cleanup();
    }
  });

  it('holds the place of the cards while the read runs', () => {
    page(new Promise<KpiResult>(() => undefined));
    for (const title of TITLES) expect(card(title)).not.toBeNull();
  });

  it('says too few in words, without a figure', () => {
    page(answer(TOO_FEW));
    for (const title of TITLES) {
      expect(within(card(title)!).getAllByText('Not enough data yet').length).toBeGreaterThan(0);
    }
    expect(text('Discount cost')).not.toContain('$');
    expect(text('New buyers')).not.toContain('$');
    expect(card('New buyers')!.querySelector('[data-chart]')).toBeNull();
    expect(text('New buyers')).not.toMatch(/3 new buyers/);
  });

  it('links only to pages the viewer may open', () => {
    page(answer(ALL_ON));
    const hrefs = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs()).toEqual(
      expect.arrayContaining([
        '/promotions',
        '/promotions?view=active',
        '/customers',
        '/settings/promotions',
        `/promotions/${LAMB.key}`,
      ]),
    );
    cleanup();
    page(answer(ALL_ON), EVERY);
    expect(new Set(hrefs())).toEqual(
      new Set([CAMPAIGN, LAMB, NUTS].map(({ key }) => `/promotions/${key}`)),
    );
  });
});

describe('the Discount cost card', () => {
  it('gives the share of GMV, who paid and what was given back', () => {
    page(answer(PHASE_0));
    const cost = within(card('Discount cost')!);
    expect(cost.getByText('4.6% of GMV · 251 discounted orders')).toBeTruthy();
    expect(cost.getByText('100% of the total')).toBeTruthy();
    expect(cost.getByText('6 cancelled orders gave back $142.00 (not in the total).')).toBeTruthy();
    expect(cost.getByText('9 refunded orders gave back $81.50 (not in the total).')).toBeTruthy();
  });

  it('gives the share under both payers once Mondapac pays too', () => {
    page(answer(ALL_ON));
    const cost = within(card('Discount cost')!);
    expect(cost.getByText('38.7% of the total')).toBeTruthy();
    expect(cost.getByText('61.3% of the total')).toBeTruthy();
    expect(cost.getByText('First-order discount')).toBeTruthy();
  });

  it('says that refunds are not counted yet, not that they are few', () => {
    page(answer(STILL_READING));
    expect(text('Discount cost')).toContain('given back by refunds are still in the total');
    expect(text('Discount cost')).not.toContain('fewer than 5');
  });

  it('holds back 1 to 4 given back, and leaves none out', () => {
    page(
      answer({
        discountCost: {
          status: 'ok',
          kpis: {
            ...COST,
            gmvShareBp: null,
            released: { orders: 0, amount: { amountMinor: '0', currency: 'AUD' } },
            returned: null,
          },
        },
      }),
    );
    expect(text('Discount cost')).toContain(
      'given back by refunds: fewer than 5 orders, not shown',
    );
    expect(text('Discount cost')).not.toContain('cancelled');
    expect(text('Discount cost')).not.toContain('GMV');
  });
});

describe('the New buyers card', () => {
  const buyers = (kpis: typeof BUYERS) => page(answer({ newBuyers: { status: 'ok', kpis } }));

  it('counts buyers above and seller orders in the bar, and names the days of the group', () => {
    buyers(BUYERS);
    const shown = within(card('New buyers')!);
    expect(shown.getByText('186')).toBeTruthy();
    expect(shown.getByText('Seller orders paid')).toBeTruthy();
    expect(
      shown.getByRole('img', {
        name: 'Seller orders paid: Repeat orders 89.9%, First orders 10.1%',
      }),
    ).toBeTruthy();
    expect(shown.getByText('31.4%')).toBeTruthy();
    expect(shown.getByText('New buyers of 24 Sept - 23 Oct')).toBeTruthy();
    expect(text('New buyers')).not.toContain('not in the bar');
  });

  it('adds the two figures of the first-order discount once it is on', () => {
    buyers(BUYERS_ALL);
    const shown = within(card('New buyers')!);
    expect(shown.getByText('$5.81')).toBeTruthy();
    expect(shown.getByText('108 of 186 new buyers')).toBeTruthy();
    expect(shown.getByText('58.1%')).toBeTruthy();
    expect(text('New buyers')).toContain('41 older orders are not in the bar');
  });

  it.each([
    [4, 'Not enough data yet', '2.3%'],
    [0, '0%', 'Not enough data yet'],
  ])('with %i buyers who bought again says %s', (boughtAgain, shown, absent) => {
    const rateBp = boughtAgain === 0 ? 0 : 233;
    if (BUYERS.boughtAgain.status !== 'available') throw new Error('fixture');
    buyers({ ...BUYERS, boughtAgain: { ...BUYERS.boughtAgain, boughtAgain, rateBp } });
    expect(text('New buyers')).toContain(shown);
    expect(text('New buyers')).not.toContain(absent);
  });

  it('holds back a first-order discount used by fewer than five', () => {
    buyers({
      ...BUYERS,
      firstOrderDiscount: {
        status: 'available',
        costPerNewBuyer: { amountMinor: '22', currency: 'AUD' },
        orders: 4,
        shareBp: 215,
      },
    });
    expect(text('New buyers')).not.toContain('$');
    expect(text('New buyers')).not.toContain('4 of 186');
    expect(within(card('New buyers')!).getAllByText('Not enough data yet')).toHaveLength(2);
  });

  it('says what is still being read or could not be read, and keeps the rest', () => {
    page(answer(STILL_READING));
    const shown = within(card('New buyers')!);
    expect(shown.getAllByText('Still being counted')).toHaveLength(2);
    expect(shown.getByText("Couldn't load")).toBeTruthy();
    expect(shown.getByText('186')).toBeTruthy();
  });

  it('says a true zero as zero', () => {
    page(answer(NOTHING));
    expect(text('New buyers')).toContain('0 new buyers');
    expect(text('New buyers')).toContain('No orders were paid in this period.');
  });
});

describe('the Running discounts and campaigns card', () => {
  it('keeps the order of the answer and says how many run', () => {
    page(answer(PHASE_0));
    expect(text(TITLES[2])).toContain('3 running now, by sales');
    const names = within(screen.getByRole('table', { name: TITLES[2] }))
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent);
    expect(names).toEqual([
      '10% off lambAl-Noor Butchery',
      'Nuts, 3 for 2Tehran Grocer',
      '$5 off sweetsBosphorus Bakery',
    ]);
    cleanup();
    page(answer(ALL_ON));
    expect(text(TITLES[2])).toContain('5 of 17 running now, by sales');
  });

  it('says No limit, a monthly budget, and Near limit from the level of the answer', () => {
    page(answer(ALL_ON));
    expect(row(/Free delivery/).textContent).toContain('No limit');
    expect(row(/Free delivery/).textContent).toContain('Market setting');
    const first = row(/First-order discount/).textContent;
    expect(first).toContain('86% of $1,250.00 this month');
    expect(first).toContain('Near limit');
    expect(first).toContain('No end date');
    expect(row(/Nuts/).textContent).not.toContain('Near limit');
  });

  it('says sales that are not known or not whole, never zero', () => {
    const { figures } = LAMB;
    if (figures.status !== 'available') throw new Error('the fixture has figures');
    page(
      answer({
        runningDiscounts: {
          status: 'ok',
          kpis: {
            running: 2,
            rows: [
              CAMPAIGN,
              { ...LAMB, figures: { ...figures, sales: null, salesIncomplete: true } },
            ],
          },
        },
      }),
    );
    expect(row(/Summer barbecue/).textContent).toContain(
      '$24,380.00Some older orders are not in the sales',
    );
    expect(row(/lamb/).textContent).toContain('Not known');
    expect(row(/lamb/).textContent).not.toContain('older orders');
  });

  it('says the state of a row without figures, and of a budget used up', () => {
    page(answer(TOO_FEW));
    expect(row(/lamb/).textContent).toContain('Not enough data yet');
    expect(row(/sweets/).textContent).toContain('Used up');
    cleanup();
    page(answer(STILL_READING));
    expect(row(/lamb/).textContent).toContain('Still being counted');
  });

  it('falls back to a short id for a store it cannot name', () => {
    page(
      answer({
        runningDiscounts: {
          status: 'ok',
          kpis: {
            running: 1,
            rows: [{ ...LAMB, seller: { id: 'abcdef12-0000', storeName: null } }],
          },
        },
      }),
    );
    expect(row(/lamb/).textContent).toContain('Seller abcdef12');
  });

  it('shows the end day in the page zone, with the year when it is another one', () => {
    page(
      answer({
        runningDiscounts: {
          status: 'ok',
          kpis: { running: 1, rows: [{ ...LAMB, endsAt: '2031-12-31T20:00:00Z' }] },
        },
      }),
    );
    expect(row(/lamb/).textContent).toContain('1 Jan 2032');
  });

  it('says that nothing runs', () => {
    page(answer(NOTHING));
    expect(text(TITLES[2])).toContain('No discount is running now.');
    expect(text(TITLES[2])).not.toContain('0 running');
  });
});
