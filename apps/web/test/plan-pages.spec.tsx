// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { HomeSections } from '../src/home/home-sections.tsx';
import { planCosts } from '../src/plans/plan-costs.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { homeFrom } from '../src/storefront/home-source.ts';
import { planNotesOf, planProgramsOf, planSectionOf } from '../src/storefront/plan-source.ts';
import type { HomeSection, PlanSection } from '../src/storefront/types.ts';

// Membership build PR 1.5: `/club` and `/sell/plans` with their cards, comparison and calculator.

const answers = vi.hoisted((): { page: unknown; asked: string[] } => ({ page: null, asked: [] }));
vi.mock('server-only', () => ({}));
vi.mock('../src/storefront/api.ts', async (original) => ({
  ...(await original<object>()),
  apiGet: (path: string) => {
    answers.asked.push(path);
    return Promise.resolve(
      path.startsWith('storefront/pages/') ? answers.page : { kind: 'ok', body: null },
    );
  },
}));
// What the route asks of the one builder of head tags; its own rules are in seo-metadata.spec.ts.
vi.mock('../src/seo/metadata.ts', async (original) => ({
  ...(await original<object>()),
  pageMetadata: (seo: object) => Promise.resolve(seo),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const en = (await import('../messages/en.json')).default;
  return {
    getLocale: () => Promise.resolve('en'),
    getTranslations: (namespace: string) =>
      Promise.resolve(
        createTranslator({ locale: 'en', messages: en, namespace: namespace as never }),
      ),
  };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/club',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
afterEach(cleanup);
beforeEach(() => {
  answers.asked = [];
});

const PROGRAM = '01990000-0000-7000-8000-000000000001';
const commission = (rateBps: number) => ({ key: 'commission.rate', value: { rateBps } });
const fee = (amount: string, months = 1, trialDays = 0) => ({
  kind: 'fee',
  price: { amount, currency: 'AUD' },
  months,
  trialDays,
});
const STARTER = {
  id: 'p1',
  name: 'Starter',
  description: 'For new stores',
  tone: 'neutral',
  isDefault: true,
  offers: [] as unknown[],
  benefits: [
    { key: 'catalog.photo-studio', value: { cutoutMode: 'manual', cutoutsPerMonth: 20 } },
  ] as unknown[],
};
const PRO = {
  ...STARTER,
  id: 'p2',
  name: 'Pro',
  description: null,
  tone: 'brand',
  isDefault: false,
  offers: [fee('3900', 1, 30)] as unknown[],
  benefits: [
    { key: 'catalog.photo-studio', value: { cutoutMode: 'automatic', cutoutsPerMonth: 1500 } },
    {
      key: 'assistant.seller',
      value: {
        messagesPerMonth: 300,
        filesPerMonth: 0,
        rowsPerFile: 500,
        features: ['today', 'mind-reading'],
      },
    },
    { key: 'delivery.free', value: { perMonth: 8 } },
  ] as unknown[],
};
const BUSINESS = { ...PRO, id: 'p3', name: 'Business', offers: [fee('14900')] as unknown[] };

const module = (name: string, config: object = {}) => ({
  id: name,
  module: name,
  config: { programId: PROGRAM, ...config },
});
const body = (
  modules: readonly object[],
  over: {
    plans?: readonly object[];
    audience?: string;
    programs?: readonly object[];
    seo?: object;
  } = {},
) => ({
  kind: 'page',
  page: {
    id: '01990000-0000-7000-8000-0000000000aa',
    kind: 'system',
    title: null,
    seo: over.seo ?? {},
    slots: [{ key: 'main', kind: 'modules', modules }],
    programs: over.programs ?? [
      {
        id: PROGRAM,
        audience: over.audience ?? 'seller',
        plans: over.plans ?? [STARTER, PRO, BUSINESS],
      },
    ],
  },
});
const sectionsOf = (page: unknown) =>
  homeFrom({
    page: { kind: 'ok', body: page },
    tree: { kind: 'ok', body: null },
    shelves: new Map(),
  }).sections;
const page = (sections: readonly HomeSection[], locale = 'en') => (
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="Australia/Brisbane">
    <HomeSections sections={sections} categories={[]} sellers={[]} heading="Plans" />
  </NextIntlClientProvider>
);
const mount = (modules: readonly object[], over = {}, locale = 'en') =>
  render(page(sectionsOf(body(modules, over)), locale));
const cards = () =>
  screen.getAllByRole('heading', { level: 3 }).map((h) => h.closest('li') as HTMLElement);

describe('plan cards', () => {
  it('shows each plan with its price and the benefits in force, from the page answer', () => {
    mount([module('plan-cards', { title: 'Pick a plan', featuredPlanId: 'p2' })]);
    expect(screen.getByRole('heading', { level: 2, name: 'Pick a plan' })).toBeTruthy();
    const [starter, pro, business] = cards();
    expect(starter!.textContent).toContain('Everyone starts on this plan.');
    expect(starter!.textContent).toContain('20 photo backgrounds removed a month');
    // No price is not "free": nothing may say so.
    expect(starter!.textContent).not.toMatch(/free/iu);
    expect(pro!.textContent).toContain('A$39 a month');
    expect(pro!.textContent).toContain('including GST');
    expect(pro!.textContent).toContain('First 30 days free');
    expect(pro!.textContent).toContain('1,500 photo backgrounds removed a month, automatically');
    expect(pro!.textContent).toContain('300 assistant messages a month');
    expect(pro!.textContent).toContain('Recommended');
    expect(business!.textContent).toContain('A$149 a month');
    expect(business!.textContent).not.toContain('Recommended');
    // A count of zero, an unknown feature and a planned benefit are not offered.
    expect(document.body.textContent).not.toMatch(/0 files|mind-reading|delivery/u);
  });

  it('shows the plans an admin chose, in that order, with at most so many benefits', () => {
    mount([module('plan-cards', { planIds: ['p3', 'gone', 'p1'], benefitCount: 1 })]);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Business',
      'Starter',
    ]);
    expect(within(cards()[0]!).getAllByRole('listitem')).toHaveLength(1);
  });

  it('says that a plan without a way to get it has no price yet', () => {
    mount([module('plan-cards')], { plans: [{ ...PRO, offers: [] }] });
    expect(cards()[0]!.textContent).toContain('No price published yet');
  });

  it('sends sellers to sign up and to their panel, buyers to their account', () => {
    mount([module('plan-cards')]);
    expect(screen.getByRole('link', { name: 'Start selling' }).getAttribute('href')).toBe('/sell');
    expect(screen.getByRole('link', { name: 'My plan' }).getAttribute('href')).toBe(
      '/sell/sign-in',
    );
    cleanup();
    mount([module('plan-cards', { ctaLabel: 'Join now' })], {
      audience: 'buyer',
      plans: [{ ...PRO, offers: [{ ...fee('9900', 12), kind: 'pass' }] }],
    });
    expect(screen.getByRole('link', { name: 'Join now' }).getAttribute('href')).toBe(
      '/account/sign-in',
    );
    expect(screen.queryByRole('link', { name: 'My plan' })).toBeNull();
    expect(cards()[0]!.textContent).toContain('A$99 for 12 months');
  });

  it('says the module did not load when its program or a plan cannot be read', () => {
    for (const over of [{ programs: [] }, { plans: [STARTER, { ...PRO, offers: [{}] }] }]) {
      mount([module('plan-cards', { title: 'Our plans' })], over);
      expect(screen.getByText("This section didn't load.")).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
      cleanup();
    }
  });
});

describe('plan comparison', () => {
  const rowsOf = () =>
    screen.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent));

  it('is one table of every plan and benefit', () => {
    mount([module('plan-comparison')]);
    const table = screen.getByRole('table', { name: 'Compare plans' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
    expect(rowsOf()).toEqual([
      ['Benefit', 'Starter', 'Pro', 'Business'],
      ['Price', 'Everyone starts here', 'A$39 a month', 'A$149 a month'],
      ['Assistant messages a month', '–Not included', '300', '300'],
      ['Assistant’s list for today', '–Not included', 'Included', 'Included'],
      ['Photo backgrounds removed a month', '20', '1,500', '1,500'],
      ['Background removal', 'One photo at a time', 'Automatic', 'Automatic'],
    ]);
  });

  it('keeps the rows an admin chose, and only the differences when asked', () => {
    mount([module('plan-comparison', { rows: ['catalog.photo-studio', 'delivery.free'] })]);
    expect(rowsOf().map(([label]) => label)).toEqual([
      'Benefit',
      'Price',
      'Photo backgrounds removed a month',
      'Background removal',
    ]);
    cleanup();
    mount([module('plan-comparison', { show: 'differences' })], { plans: [PRO, BUSINESS] });
    expect(rowsOf().map(([label]) => label)).toEqual(['Benefit', 'Price']);
  });

  it('lets a phone pick two plans, never the same one twice', () => {
    mount([module('plan-comparison')]);
    const shown = () =>
      screen
        .getAllByRole('columnheader')
        .slice(1)
        .filter((cell) => cell.dataset.off === undefined)
        .map((cell) => cell.textContent);
    const first = screen.getByLabelText<HTMLSelectElement>('First plan');
    const second = screen.getByLabelText<HTMLSelectElement>('Second plan');
    expect(shown()).toEqual(['Starter', 'Pro']);
    fireEvent.change(second, { target: { value: '2' } });
    expect(shown()).toEqual(['Starter', 'Business']);
    fireEvent.change(first, { target: { value: '2' } });
    expect([first.value, second.value]).toEqual(['2', '0']);
    expect(shown()).toEqual(['Starter', 'Business']);
  });

  it('is left out for one plan', () => {
    expect(sectionsOf(body([module('plan-comparison')], { plans: [PRO] }))).toEqual([]);
  });

  it('reads whole with no JavaScript, and gives the picker only once it works', () => {
    const html = renderToStaticMarkup(
      page(sectionsOf(body([module('plan-cards'), module('plan-comparison')]))),
    );
    for (const text of ['Starter', 'Pro', 'Business', 'A$149', 'Assistant messages a month']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('<select');
    // The styles that hide columns apply only to `is-ready`.
    expect(html).not.toContain('is-ready');
  });
});

describe('plan calculator', () => {
  const PLANS = [
    { ...STARTER, benefits: [commission(1800)] },
    { ...PRO, benefits: [commission(1650)] },
    { ...BUSINESS, benefits: [commission(1500)] },
  ];
  const calculator = (over = {}, config = {}) =>
    sectionsOf(body([module('plan-calculator', config)], over))[0] as
      Extract<PlanSection, { kind: 'plan-calculator' }> | undefined;

  it('is not drawn while a commission is not in force, or a fee cannot be told', () => {
    expect(calculator()).toBeUndefined();
    expect(calculator({ plans: [PLANS[0], PRO] })).toBeUndefined();
    expect(calculator({ plans: [PLANS[0], { ...PLANS[1], offers: [] }] })).toBeUndefined();
    expect(calculator({ plans: PLANS, audience: 'buyer' })).toBeUndefined();
    const euro = {
      ...PLANS[2],
      offers: [{ ...fee('1'), price: { amount: '1', currency: 'EUR' } }],
    };
    expect(calculator({ plans: [PLANS[1], euro] })).toBeUndefined();
  });

  it('adds fee and commission with the published numbers, and marks the lowest', () => {
    mount([module('plan-calculator', { start: 1000, max: 20000 })], { plans: PLANS });
    const costs = () =>
      screen
        .getAllByRole('listitem')
        .map((item) => [
          item.querySelector('b')!.textContent,
          item.querySelector('strong')!.textContent,
          item.textContent.includes('Lowest cost'),
        ]);
    expect(costs()).toEqual([
      ['Starter', 'A$180.00 a month', true],
      ['Pro', 'A$204.00 a month', false],
      ['Business', 'A$299.00 a month', false],
    ]);
    // A screen reader hears the cheapest plan when it changes, not every amount.
    expect(screen.getByRole('status').textContent).toBe('Lowest cost: Starter');
    const input = screen.getByRole('spinbutton');
    fireEvent.change(input, { target: { value: '10000' } });
    expect(costs().map(([, cost, lowest]) => [cost, lowest])).toEqual([
      ['A$1,800.00 a month', false],
      ['A$1,689.00 a month', false],
      ['A$1,649.00 a month', true],
    ]);
    expect(screen.getByRole('status').textContent).toBe('Lowest cost: Business');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect((input as HTMLInputElement).value).toBe('10000');
    fireEvent.change(input, { target: { value: '999999' } });
    fireEvent.blur(input);
    expect((input as HTMLInputElement).value).toBe('20000');
  });

  it('marks every plan that costs the least', () => {
    const plan = { id: 'a', name: 'A', fee: 100, rateBps: 0 };
    expect(planCosts([plan, { ...plan, id: 'b' }], 5).map(({ lowest }) => lowest)).toEqual([
      true,
      true,
    ]);
  });
});

describe('my membership', () => {
  const texts = { title: 'You', signedOutText: 'Log in', signedInText: 'Your level' };
  it('keeps the texts of an admin, and only for a live buyer program', () => {
    const placed = [module('my-membership', texts)];
    expect(sectionsOf(body(placed, { audience: 'buyer' }))).toMatchObject([
      { kind: 'my-membership', ...texts },
    ]);
    expect(sectionsOf(body(placed))).toEqual([]);
    expect(sectionsOf(body(placed, { programs: [] }))).toMatchObject([
      { kind: 'failed', title: 'You' },
    ]);
  });

  it('is drawn in its place on the page', () => {
    render(
      <StoreProvider>
        {page(sectionsOf(body([module('my-membership', texts)], { audience: 'buyer' })))}
      </StoreProvider>,
    );
    expect(screen.getByRole('region', { name: 'You' }).textContent).toContain('Log in');
  });
});

describe('on a right-to-left page', () => {
  it('keeps each amount and count one left-to-right island', () => {
    mount([module('plan-cards')], {}, 'fa');
    expect(cards()[1]!.querySelector('.plan-price b')!.textContent).toMatch(
      /^\u2066.*39.*\u2069$/u,
    );
    expect(cards()[1]!.textContent).toContain('\u2066300\u2069');
  });
});

describe('the notes of a preview', () => {
  it('names a draft program and the modules the site does not show now', () => {
    const programs = (draft: boolean) => [
      { id: PROGRAM, audience: 'seller', draft, plans: [STARTER, PRO] },
    ];
    const modules = [module('my-membership'), module('plan-calculator')];
    expect(planNotesOf(body(modules, { programs: programs(true) }), modules)).toEqual([
      'draft-program',
      'plan-calculator',
    ]);
    expect(planNotesOf(body([], { programs: programs(false) }), [module('plan-cards')])).toEqual(
      [],
    );
  });
});

describe('what the parser refuses', () => {
  it('drops a program or a number out of shape, and never throws', () => {
    for (const bad of [null, 7, {}, { page: { programs: 'x' } }, { page: { programs: [null] } }]) {
      expect(planProgramsOf(bad).size).toBe(0);
    }
    expect(planProgramsOf(body([], { audience: 'admin' })).size).toBe(0);
    const odd = body([], {
      plans: [{ ...STARTER, tone: 'url(x)', benefits: [commission(20_000), commission(-1), null] }],
    });
    expect(planProgramsOf(odd).get(PROGRAM)!.plans[0]).toMatchObject({
      tone: 'neutral',
      benefits: [],
    });
    expect(planSectionOf('plan-cards', {}, planProgramsOf(odd))).toEqual({ kind: 'failed' });
  });
});

describe.each([
  ['club', '/club', 'Buyer club'],
  ['sell-plans', '/sell/plans', 'Seller plans'],
] as const)('the route of %s', (key, path, name) => {
  const route = async () => {
    const { PlanRoute } = await import('../src/plans/plan-route.tsx');
    return PlanRoute({ page: key });
  };
  const metadata = async () => {
    const { planMetadata } = await import('../src/plans/plan-route.tsx');
    return planMetadata(key);
  };
  const wrap = (node: React.ReactNode) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        {node}
      </NextIntlClientProvider>,
    );

  it('is a 404 while the page is off or unpublished', async () => {
    answers.page = { kind: 'failed', status: 404, code: 'storefront.page-not-found' };
    await expect(route()).rejects.toThrow('NOT_FOUND');
    expect(await metadata()).toEqual({});
    const { planPageIsLive } = await import('../src/storefront/plan-page-source.ts');
    expect(await planPageIsLive(key)).toBe(false);
    expect(answers.asked).toContain(`storefront/pages/${key}`);
  });

  it('says it did not load, with Try again, when the read fails', async () => {
    answers.page = { kind: 'failed', status: 503 };
    wrap(await route());
    expect(screen.getByRole('heading', { level: 1, name })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('draws the page under its own name, or the title of its search settings', async () => {
    answers.page = { kind: 'ok', body: body([module('plan-cards')]) };
    wrap(await route());
    expect(screen.getByRole('heading', { level: 1, name })).toBeTruthy();
    expect(cards()).toHaveLength(3);
    expect(await metadata()).toMatchObject({ name, path, noindex: false });
    cleanup();
    answers.page = {
      kind: 'ok',
      body: body([], {
        seo: { title: 'Plans for you', description: 'All of them', noindex: true },
      }),
    };
    wrap(await route());
    expect(screen.getByRole('heading', { level: 1, name: 'Plans for you' })).toBeTruthy();
    expect(await metadata()).toEqual({
      name: 'Plans for you',
      description: 'All of them',
      path,
      noindex: true,
    });
  });
});

describe('the conditions of a plan', () => {
  const aud = (amount: string) => ({ amount, currency: 'AUD' });
  const spend = { key: 'orders.spend', value: { amount: aud('25000'), days: 90 } };
  const orders = (count: number, minOrder: string) => ({
    key: 'orders.count',
    value: { count, days: 90, minOrder: aud(minOrder) },
  });
  const BRONZE = { ...STARTER, name: 'Bronze', benefits: [], audience: null, entry: null };
  const SILVER = {
    ...BRONZE,
    id: 'p2',
    name: 'Silver',
    isDefault: false,
    entry: { mode: 'any', items: [spend, orders(5, '3000')] },
    stay: { mode: 'all', items: [orders(1, '0')] },
  };
  const GOLD = {
    ...SILVER,
    id: 'p3',
    name: 'Gold',
    offers: [{ kind: 'pass', price: aud('9900'), months: 12, trialDays: 0 }],
    audience: { mode: 'all', items: [spend] },
    entry: { mode: 'all', items: [spend, { mode: 'any', items: [orders(2, '0'), spend] }] },
    stay: null,
  };
  const section = (name: string, plans: readonly object[]) =>
    planSectionOf(
      name,
      { programId: PROGRAM },
      planProgramsOf(body([module(name)], { plans, audience: 'buyer' })),
    );
  const draw = (name: string, plans: readonly object[]) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <HomeSections
          sections={[section(name, plans) as HomeSection]}
          categories={[]}
          sellers={[]}
          heading="Club"
        />
      </NextIntlClientProvider>,
    );
  const cardOf = (name: string) => within(screen.getByRole('heading', { name }).closest('li')!);

  it('says each condition in words on the card, with its numbers', () => {
    draw('plan-cards', [BRONZE, SILVER, GOLD]);
    const silver = cardOf('Silver');
    expect(silver.getByText('Reach it with any one of these')).toBeTruthy();
    expect(silver.getByText('$250 spent in 90 days')).toBeTruthy();
    expect(silver.getByText('5 orders in 90 days, each $30 or more')).toBeTruthy();
    expect(silver.getByText('Keep it with')).toBeTruthy();
    expect(silver.getByText('1 order in 90 days')).toBeTruthy();
    expect(silver.queryByText('No price published yet')).toBeNull();
    const gold = cardOf('Gold');
    expect(gold.getByText('Only for you if you have')).toBeTruthy();
    expect(gold.getByText('Or reach it without paying, with all of these')).toBeTruthy();
    expect(gold.getByText('2 orders in 90 days or $250 spent in 90 days')).toBeTruthy();
    expect(cardOf('Bronze').queryByText(/each it|Keep it/)).toBeNull();
  });

  it('compares how to reach and keep a plan', () => {
    draw('plan-comparison', [BRONZE, SILVER, GOLD]);
    const row = (name: string) =>
      within(screen.getByRole('row', { name: new RegExp(`^${name}`, 'u') }))
        .getAllByRole('cell')
        .map((cell) => cell.textContent);
    expect(row('Price')[1]).toBe('Earned, not bought');
    expect(row('How to reach it')[1]).toBe(
      '$250 spent in 90 days or 5 orders in 90 days, each $30 or more',
    );
    expect(row('How to reach it')[0]).toBe('Everyone starts here');
    expect(row('How to keep it')[1]).toBe('1 order in 90 days');
    expect(row('How to keep it')[2]).toBe('The same again');
    expect(row('Who it is for')).toEqual(['Everyone', 'Everyone', '$250 spent in 90 days']);
    cleanup();
    draw('plan-comparison', [STARTER, PRO]);
    expect(screen.queryByText(/How to|Who it is for/u)).toBeNull();
  });

  it('does not show the plans when a condition has no words here', () => {
    for (const item of [
      { key: 'orders.sellers', value: { count: 3, days: 90 } },
      { key: 'orders.spend', value: { amount: aud('x'), days: 90 } },
      { key: 'orders.count', value: { count: 5, days: 90 } },
      { mode: 'any', items: [] },
      { mode: 'any', items: [{ mode: 'all', items: [{ mode: 'any', items: [spend] }] }] },
    ]) {
      const plan = { ...SILVER, entry: { mode: 'any', items: [spend, item] } };
      expect(section('plan-cards', [BRONZE, plan])).toEqual({ kind: 'failed' });
    }
  });
});

describe('the seller sign-up page', () => {
  const CLOSED = {
    open: false,
    passwordMinLength: 15,
    passwordMaxLength: 128,
    serviceArea: 'North',
    businessIdentifier: null,
    sellerSignInUrl: 'https://seller.example.test',
  };

  it('shows a message, not the form, while the Market takes no new sellers', async () => {
    const { SellPage } = await import('../src/sell/sell-page.tsx');
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        {await SellPage({ setup: CLOSED, plansLive: true, sellerTermsLive: true })}
      </NextIntlClientProvider>,
    );
    expect(
      screen.getByRole('heading', { name: "We're not taking new sellers right now" }),
    ).toBeTruthy();
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Compare seller plans' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'How it works' })).toBeNull();
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Sign in')).toBe('https://seller.example.test');
    expect(href('Contact us')).toBe('/help/contact');
  });

  it.each([
    ['abn', 'Your ABN, business name, address and any certificates you hold.'],
    ['zz-corp-no', 'Your business number, business name, address and any certificates you hold.'],
    [null, 'Your business number, business name, address and any certificates you hold.'],
  ])('names the business number of the Market (%s)', async (businessIdentifier, line) => {
    const { SellPage } = await import('../src/sell/sell-page.tsx');
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        {await SellPage({ setup: { ...CLOSED, open: true, businessIdentifier } })}
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(line)).toBeTruthy();
  });

  it.each([true, false])(
    'links to the seller plans only while that page is open (%s)',
    async (live) => {
      const { SellPage } = await import('../src/sell/sell-page.tsx');
      render(
        <NextIntlClientProvider locale="en" messages={messages}>
          {await SellPage({
            setup: {
              open: true,
              passwordMinLength: 15,
              passwordMaxLength: 128,
              serviceArea: null,
              businessIdentifier: 'abn',
              sellerSignInUrl: 'https://seller.example.test',
            },
            plansLive: live,
          })}
        </NextIntlClientProvider>,
      );
      const link = screen.queryByRole('link', { name: 'Compare seller plans' });
      expect(link?.getAttribute('href')).toBe(live ? '/sell/plans' : undefined);
    },
  );
});
