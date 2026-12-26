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
  type CampaignLinkSalesKpis,
  type KpiResult,
  type PointsProgramKpis,
} from '../dashboard/kpi-types.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import {
  ALL_ON,
  BUYERS,
  BUYERS_ALL,
  CAMPAIGN,
  COST,
  COST_ALL,
  COST_POINTS,
  COST_REFERRALS,
  COUPONS,
  FAILED,
  FEW_REFERRALS,
  FRIENDS,
  HELD_BACK,
  LAMB,
  LINKS_OFF,
  LINK_SALES,
  NOTHING,
  NUTS,
  PHASE_0,
  POINTS,
  POINTS_CLOSED,
  POINTS_HELD,
  SHOPS,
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
const TITLES = [
  'Marketing cost',
  'New buyers',
  'Running discounts and campaigns',
  'Coupons',
] as const;
const card = (name: (typeof TITLES)[number]) => screen.queryByRole('region', { name });
const text = (name: (typeof TITLES)[number]) => card(name)?.textContent ?? '';
/** The row of a discount in the table (the list below 1280 px has the same words). */
const row = (name: string | RegExp) =>
  within(screen.getByRole('table', { name: TITLES[2] })).getByRole('row', { name });

describe('Analytics > Marketing', () => {
  it('shows the three cards of phase 0, with nothing of what is off, coupons too', () => {
    page(answer(PHASE_0));
    expect(screen.getByRole('heading', { level: 1, name: 'Marketing' })).toBeTruthy();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(TITLES.slice(0, 3));
    const page0 = TITLES.map(text).join(' ');
    for (const off of [
      'Coupons',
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
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(4);
      cleanup();
    }
  });

  it('holds the place of the cards while the read runs', () => {
    page(new Promise<KpiResult>(() => undefined));
    for (const title of TITLES) expect(card(title)).not.toBeNull();
  });

  it('has a row for the commission not taken for shop referrals, and only then', () => {
    page(answer({ ...PHASE_0, discountCost: { status: 'ok', kpis: COST_ALL } }));
    expect(text('Marketing cost')).not.toContain('Shop referrals');
    cleanup();
    page(answer({ ...PHASE_0, discountCost: { status: 'ok', kpis: COST_REFERRALS } }));
    const rows = within(card('Marketing cost')!).getByRole('list', {
      name: 'Marketing cost by kind',
    });
    const last = within(rows).getAllByRole('listitem').at(-1)!.textContent;
    for (const words of [
      'Shop referrals',
      '21 orders',
      '$450.00',
      'Not a discount: commission Mondapac did not charge, after refunds.',
    ]) {
      expect(last).toContain(words);
    }
  });

  it('has a row for what buyers took with points, and only then', () => {
    page(answer({ ...PHASE_0, discountCost: { status: 'ok', kpis: COST_ALL } }));
    expect(text('Marketing cost')).not.toContain('Points rewards');
    cleanup();
    const last = (kpis: typeof COST_POINTS) => {
      cleanup();
      page(answer({ ...PHASE_0, discountCost: { status: 'ok', kpis } }));
      const rows = within(card('Marketing cost')!).getByRole('list', {
        name: 'Marketing cost by kind',
      });
      return within(rows).getAllByRole('listitem').at(-1)!.textContent;
    };
    expect(last(COST_POINTS)).toBe(
      'Points rewards38 rewards' +
        'Taken with points: store credit when given, coupons and free deliveries when used.$300.002%',
    );
    const few = {
      kind: 'points-reward',
      uses: null,
      amount: null,
      platformShare: null,
      shareBp: null,
    } as const;
    const held = last({ ...COST_POINTS, byKind: [...COST_ALL.byKind!, few] });
    expect(held).toContain('Fewer than 5 rewards');
    expect(held).toContain('Held back');
    expect(held).not.toContain('$');
  });

  it('says too few in words, without a figure', () => {
    page(answer(TOO_FEW));
    for (const title of TITLES) {
      expect(within(card(title)!).getAllByText('Not enough data yet').length).toBeGreaterThan(0);
    }
    expect(text('Marketing cost')).not.toContain('$');
    expect(text('New buyers')).not.toContain('$');
    expect(card('New buyers')!.querySelector('[data-chart]')).toBeNull();
    expect(text('Coupons')).not.toContain('$');
    expect(text('Coupons')).not.toContain('3 used');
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
        '/coupons',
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

describe('the Marketing cost card', () => {
  it('gives the share of GMV, who paid and what was given back', () => {
    page(answer(PHASE_0));
    const cost = within(card('Marketing cost')!);
    expect(cost.getByText('4.6% of GMV · 251 discounted orders')).toBeTruthy();
    expect(cost.getByText('100% of the total')).toBeTruthy();
    expect(cost.getByText('6 cancelled orders gave back $142.00 (not in the total).')).toBeTruthy();
    expect(cost.getByText('9 refunded orders gave back $81.50 (not in the total).')).toBeTruthy();
  });

  it('gives the share under both payers once Mondapac pays too', () => {
    page(answer(ALL_ON));
    const cost = within(card('Marketing cost')!);
    expect(cost.getByText('40.5% of the total')).toBeTruthy();
    expect(cost.getByText('59.6% of the total')).toBeTruthy();
    expect(cost.getByText('First-order discount')).toBeTruthy();
  });

  it('says that refunds are not counted yet, not that they are few', () => {
    page(answer(STILL_READING));
    expect(text('Marketing cost')).toContain('given back by refunds are still in the total');
    expect(text('Marketing cost')).not.toContain('fewer than 5');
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
    expect(text('Marketing cost')).toContain(
      'given back by refunds: fewer than 5 orders, not shown',
    );
    expect(text('Marketing cost')).not.toContain('cancelled');
    expect(text('Marketing cost')).not.toContain('GMV');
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

  it('tells how many came by a friend’s invite, and has no line when it is not sent', () => {
    buyers(BUYERS_ALL);
    const shown = within(card('New buyers')!);
    expect(shown.getByText('Came by a friend’s invite')).toBeTruthy();
    expect(shown.getByText('24 of 186 new buyers')).toBeTruthy();
    expect(shown.getByText('12.9%')).toBeTruthy();
    cleanup();
    buyers(BUYERS);
    expect(text('New buyers')).not.toContain('invite');
  });

  it.each([
    [{ status: 'not-enough-data', minimum: 5 } as const, 'Not enough data yet'],
    [{ status: 'unavailable' } as const, "Couldn't load"],
  ])('says %o in words, never as zero', (friendInvites, words) => {
    buyers({ ...BUYERS, friendInvites });
    expect(text('New buyers')).toContain(`Came by a friend’s invite${words}`);
    expect(text('New buyers')).not.toContain('0%');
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

describe('the Coupons card', () => {
  const coupons = (kpis: Partial<typeof COUPONS> = {}) =>
    page(answer({ coupons: { status: 'ok', kpis: { ...COUPONS, ...kpis } } }));

  it('gives the uses, the bar without public codes, the money and what is ready now', () => {
    page(answer(ALL_ON));
    const shown = within(card('Coupons')!);
    expect(text('Coupons')).toContain('92 used');
    expect(shown.getByText('28 of them with a code anybody can type')).toBeTruthy();
    expect(text('Coupons')).toContain('+21.1%');
    expect(
      shown.getByRole('img', { name: 'Used or ended: Used 62.7%, Ended without use 37.3%' }),
    ).toBeTruthy();
    expect(shown.getByText('Codes anybody can type are not in the bar.')).toBeTruthy();
    expect(text('Coupons')).toContain('Discount givenPart of Marketing cost$1,150.00');
    expect(text('Coupons')).toContain('Apology coupons6 orders, part of the amount above$95.00');
    expect(text('Coupons')).toContain('Ready to use410');
    expect(text('Coupons')).toContain('End within 7 days52');
    // The same sum as the row of the cost card.
    expect(text('Marketing cost')).toContain('Coupons92 uses$1,150.00');
  });

  it('keeps past figures without the ones of now while coupons are off', () => {
    coupons({ now: null });
    expect(text('Coupons')).toContain('92 used');
    expect(text('Coupons')).not.toContain('Ready to use');
    expect(text('Coupons')).not.toContain('Now');
  });

  it.each([
    ['without the key of the coupons list', null],
    ['when none was used', { uses: 0, amount: { amountMinor: '0', currency: 'AUD' } }],
  ])('has no apology line %s', (_why, apology) => {
    coupons({ apology });
    expect(text('Coupons')).not.toContain('Apology');
    expect(text('Coupons')).toContain('$1,150.00');
  });

  it('holds back what 1 to 4 did, in the bar, the public line and the apologies', () => {
    coupons({ endedUnused: 2, publicUses: 3, apology: { uses: 2, amount: null } });
    expect(text('Coupons')).toContain('Shown once each part has 5 or more coupons.');
    expect(text('Coupons')).not.toContain('of them with a code');
    expect(text('Coupons')).toContain('2 orders, part of the amount aboveNot enough data yet');
    cleanup();
    // The rest would be told by taking one number from the other.
    coupons({ publicUses: 89 });
    expect(text('Coupons')).not.toContain('of them with a code');
  });

  it('has no bar when only public codes were used, and says that refunds are not counted', () => {
    coupons({ publicUses: 92, endedUnused: 0, refundsCounted: false });
    expect(text('Coupons')).not.toContain('Used or ended');
    expect(text('Coupons')).toContain('still in the amounts');
  });

  it('says a true zero as zero, without an amount of nothing', () => {
    page(answer(NOTHING));
    expect(text('Coupons')).toContain('0 used');
    expect(text('Coupons')).toContain('No coupon was used or ended in this period.');
    expect(text('Coupons')).not.toContain('$');
    expect(text('Coupons')).toContain('Ready to use24');
  });
});

describe('the Sales by campaign link card', () => {
  const NAME = 'Sales by campaign link';
  const KEYS = [...EVERY, ...LINKS, 'marketing.campaign.view'];
  const region = () => screen.queryByRole('region', { name: NAME });
  const words = () => region()?.textContent ?? '';
  const sales = (kpis: CampaignLinkSalesKpis) =>
    page(answer({ campaignLinkSales: { status: 'ok', kpis } }), KEYS);

  it('gives the sales, their share of GMV and one row for each source', () => {
    page(answer(ALL_ON), KEYS);
    expect(words()).toContain('$23,120.00331 orders · 11.4% of GMV');
    const rows = within(screen.getByRole('list', { name: NAME })).getAllByRole('listitem');
    expect(rows.map((one) => one.textContent)).toEqual([
      'Instagram bio$8,420.00Summer barbecue · 121 orders',
      'Mosque noticeboard QR$4,550.00Ramadan 2027 · 64 orders',
      'Community newsletter$2,140.00Ramadan 2027 · 31 orders',
      'Other links$960.0014 orders',
      'Partner codes$4,180.0058 orders',
      'Friend invites$2,870.0043 orders',
    ]);
    expect(
      within(region()!)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/campaigns',
      '/campaigns/campaign-1',
      '/campaigns/campaign-2',
      '/campaigns/campaign-3',
    ]);
    expect(words()).not.toContain('Link counting is off');
    expect(LINK_SALES.rows.reduce((sum, row) => sum + Number(row.sales!.amountMinor), 0)).toBe(
      Number(LINK_SALES.sales.amountMinor),
    );
  });

  it('is absent without the campaigns key, with nothing in its place', () => {
    page(answer(ALL_ON));
    expect(region()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says that links are not counted, whether or not something else sold', () => {
    const off =
      'Link counting is off in this market, so sales from campaign links are not included.';
    sales(LINKS_OFF);
    expect(words()).toContain(off);
    expect(words()).toContain('Partner codes$4,180.00');
    cleanup();
    page(answer(PHASE_0), KEYS);
    expect(words()).toContain('No order came from a partner code or a friend');
    expect(words()).toContain(off);
    expect(words()).not.toContain('$');
  });

  it.each([
    { status: 'not-enough-data', countsLinks: false, none: false, minimum: 5 },
    { status: 'too-many-orders', countsLinks: false },
  ] as const)('does not say that links are left out when it cannot know: $status', (kpis) => {
    sales(kpis);
    expect(words()).toContain('Only orders that links brought earlier can be included.');
    expect(words()).not.toContain('are not included');
    expect(words()).not.toContain('came from a link');
  });

  it('holds back a row in words and says why, never as zero', () => {
    sales(HELD_BACK);
    expect(words()).toContain('Other linksHeld back');
    expect(words()).toContain('Friend invitesHeld back');
    expect(words()).toContain('fewer than 5 orders');
    expect(words()).toContain('Orders that links brought earlier are still included.');
    expect(words()).not.toContain('$0');
    // One bar for the one row with an amount: an empty bar would look like no sales.
    expect(region()!.querySelectorAll('li [aria-hidden="true"]')).toHaveLength(1);
  });

  it.each([
    [
      'Not enough data yet',
      { status: 'not-enough-data', countsLinks: true, none: false, minimum: 5 },
    ],
    [
      'No order came from a link',
      { status: 'not-enough-data', countsLinks: true, none: true, minimum: 5 },
    ],
    ['Too many orders to add up', { status: 'too-many-orders', countsLinks: true }],
    ['Campaigns are not available in this market.', { status: 'off' }],
  ] as const)('says "%s" without a figure', (sentence, kpis) => {
    sales(kpis);
    expect(words()).toContain(sentence);
    expect(words()).not.toContain('$');
  });

  it('fails in place', () => {
    page(answer({ ...ALL_ON, campaignLinkSales: { status: 'error' } }), KEYS);
    expect(within(region()!).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});

describe('the Referrals card', () => {
  const FRIENDS_VIEW = 'promotions.referral.view';
  const SHOPS_VIEW = 'marketing.seller-referral.view';
  const KEYS = [...EVERY, ...LINKS, FRIENDS_VIEW, SHOPS_VIEW];
  const region = () => screen.queryByRole('region', { name: 'Referrals' });
  const words = () => region()?.textContent ?? '';
  const hrefs = () =>
    within(region()!)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
  const halves = () =>
    within(region()!)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
  const [FRIENDS_TITLE, SHOPS_TITLE] = ['Friends invited by buyers', 'Shops referred by sellers'];

  it('gives both halves their counts, rewards and what is held now', () => {
    page(answer(ALL_ON), KEYS);
    expect(halves()).toEqual([FRIENDS_TITLE, SHOPS_TITLE]);
    for (const part of [
      'Invites124',
      'First orders3729.8% of invites',
      'Rewards givenStore credit and coupons, to both sides$740.00',
      'Joined7',
      'Reached the goal3$1,000.00 in 90 days',
      'Rewards givenCommission not charged, part of Marketing cost$450.00',
      'Held for a check nowNeeds review by an admin2',
      'Held for a check nowNeeds review by an admin1',
    ]) {
      expect(words()).toContain(part);
    }
    // The same sum as the row of the cost card.
    expect(text('Marketing cost')).toContain('Shop referrals21 orders');
    expect(hrefs()).toEqual([
      '/buyer-referral',
      '/buyer-referral?tab=review',
      '/seller-referral',
      '/seller-referral?tab=review',
    ]);
    expect(within(region()!).queryByRole('button', { name: 'Export' })).toBeNull();
    // Two links with the same words are told apart by name.
    for (const half of halves()) {
      expect(screen.getByRole('link', { name: `Held for a check now: ${half}` })).toBeTruthy();
    }
  });

  it.each([
    [FRIENDS_VIEW, FRIENDS_TITLE, '/buyer-referral'],
    [SHOPS_VIEW, SHOPS_TITLE, '/seller-referral'],
  ])('shows with %s only its own half, and links only to its page', (key, title, href) => {
    page(answer(ALL_ON), [...EVERY, key]);
    expect(halves()).toEqual([title]);
    expect(hrefs()).toEqual([href, `${href}?tab=review`]);
  });

  it('is absent without the keys of both pages, or without the two of the page', () => {
    for (const keys of [
      [...EVERY, ...LINKS],
      [EVERY[0]!, FRIENDS_VIEW, SHOPS_VIEW],
    ]) {
      page(answer(ALL_ON), keys);
      expect(region()).toBeNull();
      cleanup();
    }
  });

  it('leaves out a half that is off, and the card when both are', () => {
    page(answer(PHASE_0), KEYS);
    expect(region()).toBeNull();
    cleanup();
    page(answer({ ...ALL_ON, friendReferrals: PHASE_0.friendReferrals! }), KEYS);
    expect(halves()).toEqual([SHOPS_TITLE]);
    cleanup();
    // An API from before this card does not send the halves.
    page(answer({ discountCost: ALL_ON.discountCost! }), KEYS);
    expect(region()).toBeNull();
  });

  it('says few and none in words, never as an amount', () => {
    page(answer({ ...ALL_ON, ...FEW_REFERRALS }), KEYS);
    expect(words()).toContain('Rewards givenShown once 5 or more were givenNot enough data yet');
    expect(words()).toContain('part of Marketing costNone in this period');
    expect(words()).toContain('coupons given back by refunds are still in the rewards');
    expect(words()).not.toContain('of invites');
    expect(words()).not.toContain('$0.00');
    // Nothing is held, so there is nothing to open.
    expect(hrefs()).toEqual(['/buyer-referral', '/seller-referral']);
  });

  it('has no row of rewards where none can be given, and no goal before the first terms', () => {
    page(
      answer({
        friendReferrals: { status: 'ok', kpis: { ...FRIENDS, rewards: null } },
        shopReferrals: { status: 'ok', kpis: { ...SHOPS, rewards: null, goal: null } },
      }),
      KEYS,
    );
    expect(words()).not.toContain('Rewards given');
    expect(words()).not.toContain(' days');
    expect(words()).toContain('Held for a check now');
  });

  it('has no row of what is held while promotions are off', () => {
    page(answer({ friendReferrals: { status: 'ok', kpis: { ...FRIENDS, held: null } } }), KEYS);
    expect(words()).toContain('Invites124');
    expect(words()).not.toContain('Held for a check');
  });

  it('fails in one half and keeps the other, or as a whole', () => {
    page(answer({ ...ALL_ON, shopReferrals: { status: 'error' } }), KEYS);
    expect(halves()).toEqual([FRIENDS_TITLE, SHOPS_TITLE]);
    expect(words()).toContain('Invites124');
    expect(within(region()!).getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    cleanup();
    page(answer(FAILED), KEYS);
    expect(within(region()!).getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(words()).not.toContain('Invites');
  });
});

describe('the card of the points program', () => {
  const [PROGRAM, MEMBERS] = ['loyalty.program.view', 'loyalty.member.view'];
  const KEYS = [...EVERY, PROGRAM, MEMBERS];
  const region = (name = 'Mondapoint') => screen.queryByRole('region', { name });
  const words = (name?: string) => region(name)?.textContent ?? '';
  const show = (kpis: PointsProgramKpis, keys = KEYS) =>
    page(answer({ pointsProgram: { status: 'ok', kpis } }), keys);
  const hrefs = () =>
    within(region()!)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));

  it('gives the points of the period, and what is owed, waits and ends now', () => {
    page(answer(ALL_ON), KEYS);
    for (const piece of [
      'Given96,200',
      'Used42,00043.7% of given',
      '318,400 points not used yet',
      'About $3,184.00 owed to customersUnder the warning level',
      'Waiting pointsNot owed yet, from orders that can still be returned18,900',
      'End within 30 days212 members5,200',
      'Members by levelBronze 1,940 · Silver 310 · Gold 882,338',
    ]) {
      expect(words()).toContain(piece);
    }
    expect(words()).not.toContain('No level');
    expect(words()).not.toContain('is off');
    expect(hrefs()).toEqual(['/points-program/members', '/points-program/report']);
    expect(within(region()!).queryByRole('button', { name: 'Export' })).toBeNull();
  });

  it('links to the members only with their key, and is absent without that of the report', () => {
    show(POINTS, [...EVERY, PROGRAM]);
    expect(hrefs()).toEqual(['/points-program/report']);
    cleanup();
    for (const keys of [
      [...EVERY, MEMBERS],
      [EVERY[0]!, PROGRAM, MEMBERS],
    ]) {
      show(POINTS, keys);
      expect(region()).toBeNull();
      cleanup();
    }
  });

  it('says what is held back, and that points have no price, in words', () => {
    show(POINTS_HELD);
    expect(words()).toContain('UsedNot enough data yetShown for 5 or more customers.');
    expect(words()).toContain('No reward in force gives money, so points have no price.');
    expect(words()).toContain(
      'End within 30 days3 members · Shown for 5 or more customers.Not enough data yet',
    );
    expect(words()).toContain('Bronze 36 · No level 541');
    expect(words()).not.toMatch(/warning level|% of given|\$/);
    cleanup();
    show({ ...POINTS, ending: { days: 30, members: 13, points: null } });
    expect(words()).toContain(
      '13 members · Hidden so that a few customers cannot be worked out.Not enough data yet',
    );
    cleanup();
    show({ ...POINTS, owed: null, pending: null });
    expect(words()).toContain('NowNot enough data yet');
    expect(words()).not.toContain('not used yet');
    expect(words()).toContain(
      'can still be returned · Shown for 5 or more customers.Not enough data yet',
    );
    // The report stays open to the admin.
    expect(hrefs()).toContain('/points-program/report');
  });

  it('keeps the figures of a closed program, warns over the level, and names no level it is not told', () => {
    show(POINTS_CLOSED);
    expect(words()).toContain('The points program is off in this Market, so no points are given.');
    expect(words()).toContain('Given0');
    expect(words()).toContain('At or above the warning level');
    expect(words()).toContain('MembersCustomers with points, now or before2,338');
    expect(words()).not.toContain('End within');
  });

  it('names the club of a level when there are two', () => {
    const levels = [
      { programId: '1', programName: 'Club', name: 'Gold', members: 7 },
      { programId: '2', programName: 'Friends', name: 'Gold', members: 2 },
    ];
    show({ ...POINTS, levels, withoutLevel: null });
    expect(words()).toContain('Club, Gold 7 · Friends, Gold 2');
  });

  it('says too few members and none, is absent when off, and fails in place', () => {
    const few = { status: 'not-enough-data' as const, name: null, open: true, minimum: 5 };
    show({ ...few, none: false });
    // Without a name for the points the card has a plain one.
    expect(words('Points program')).toContain('Shown once the program has 5 or more members.');
    cleanup();
    show({ ...few, open: false, none: false });
    expect(words('Points program')).toContain('is off in this Market, and it has fewer than 5');
    cleanup();
    show({ ...few, none: true });
    expect(words('Points program')).toContain('No customer has points yet.');
    cleanup();
    page(answer(PHASE_0), KEYS);
    expect(region('Points program')).toBeNull();
    cleanup();
    // An API from before this card does not send it.
    page(answer({ discountCost: ALL_ON.discountCost! }), KEYS);
    expect(region('Points program')).toBeNull();
    cleanup();
    page(answer(FAILED), KEYS);
    expect(
      within(region('Points program')!).getAllByRole('button', { name: 'Try again' }),
    ).toHaveLength(1);
  });
});
