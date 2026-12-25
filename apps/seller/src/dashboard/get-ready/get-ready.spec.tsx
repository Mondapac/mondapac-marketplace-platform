// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import type { SellerSession } from '../../server/session.ts';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../server/support-email.ts', () => ({
  supportEmail: () => Promise.resolve('help@example.com'),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));

import { SellerDashboard } from '../dashboard.tsx';
import { startSellerDashboard } from '../load.ts';
import type { SellerDashboardData } from '../types.ts';
import { choiceOf, choiceText, GET_READY_COOKIE, type GetReady, type StepId } from './types.ts';

const SELLER = '0190a000-0000-7000-8000-000000000001';
const OFFER = '0190a000-0000-7000-8000-0000000000aa';
const OWNER_KEYS = [
  'identity.seller-role.edit',
  'sellers.business-identity.edit',
  'catalog.own-product.view',
  'payments.payout-account.view',
  'inventory.stock.view',
  'sellers.store-hours.view',
];
const session = (over: Partial<SellerSession> = {}) =>
  ({
    sellerId: SELLER,
    sellerAccessState: 'approved',
    permissionKeys: OWNER_KEYS,
    secondFactorActive: false,
    ...over,
  }) as SellerSession;

const ok = (body: unknown) => ({ kind: 'ok', body });
const failed = { kind: 'unavailable' };
const offers = (
  counts: Partial<Record<'draft' | 'pendingFirstPublish' | 'changesNeeded' | 'published', number>>,
  items: readonly { offerId: string; status: string; firstPublishedAt: string | null }[] = [],
) =>
  ok({
    items,
    counts: { draft: 0, pendingFirstPublish: 0, changesNeeded: 0, published: 0, ...counts },
  });
const products = (drafts: number, inReview: number) => ok({ counts: { drafts, inReview } });
const hoursView = (over: Record<string, unknown> = {}) =>
  ok({
    enabled: true,
    version: 1,
    zone: 'Australia/Brisbane',
    week: null,
    marketWeek: [],
    specialDays: [],
    limits: { periodsPerDayMax: 3, specialDaysMax: 60, daysAheadMax: 365, closedDaysMax: 60 },
    calendar: { holidays: [], occasions: [] },
    ...over,
  });
const payoutBody = (over: Record<string, unknown> = {}) =>
  ok({ status: 'not-connected', ready: false, requirementsDue: 0, changes: [], ...over });
const stockOf = (onHand: number, retired = false) =>
  ok({
    offers: [{ offerId: OFFER, variants: [{ variantId: 'v', sources: [{ onHand, retired }] }] }],
  });
const DRAFT_OFFER = [{ offerId: OFFER, status: 'draft', firstPublishedAt: null }];

/** A shop approved a minute ago: nothing done yet. */
const NEW_SHOP: Readonly<Record<string, unknown>> = {
  'catalog/seller/offers': offers({}),
  'catalog/seller/products': products(0, 0),
  'sellers/store-hours': hoursView(),
  'sellers/my-file': ok({
    address: { line1: '12 Example Street', suburb: 'Underwood', state: 'QLD', postcode: '4119' },
  }),
  'payments/seller/payout-account': payoutBody(),
  'inventory/seller/sources': ok({ version: 1, max: 5, sources: [{ id: 's' }] }),
  'inventory/seller/offer-stock': stockOf(0),
};

function answers(over: Readonly<Record<string, unknown>> = {}) {
  const all: Record<string, unknown> = { ...NEW_SHOP, ...over };
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve(all[path.split('?')[0] ?? ''] ?? failed),
  );
}
const asked = () => mocks.get.mock.calls.map(([path]) => String(path).split('?')[0]);

async function load(over: Readonly<Record<string, unknown>> = {}, who = session()) {
  answers(over);
  return startSellerDashboard(who).getReady;
}
async function stepOf(id: StepId, over: Readonly<Record<string, unknown>> = {}, who = session()) {
  const ready = await load(over, who);
  return ready?.steps.find((step) => step.id === id);
}

beforeEach(() => {
  mocks.get.mockReset();
});
afterEach(() => {
  cleanup();
  document.cookie = `${GET_READY_COOKIE}=; path=/; max-age=0`;
});

describe('who sees "Get ready to sell", and when', () => {
  it('is for the owner of a shop with nothing live yet, with all six steps', async () => {
    const ready = await load();
    expect(ready?.steps.map((step) => step.id)).toEqual([
      'two-step',
      'hours',
      'product',
      'payout',
      'pickup',
      'stock',
    ]);
    expect(ready?.address).toBe('12 Example Street\nUnderwood QLD 4119');
    expect(ready?.supportEmail).toBe('help@example.com');
  });

  it.each(['identity.seller-role.edit', 'sellers.business-identity.edit'])(
    'reads nothing for a member without the owner key %s',
    async (missing) => {
      const keys = OWNER_KEYS.filter((key) => key !== missing);
      expect(await load({}, session({ permissionKeys: keys }))).toBeNull();
      expect(asked()).not.toContain('catalog/seller/offers');
      expect(asked()).not.toContain('sellers/my-file');
    },
  );

  it('is gone once an offer is live, and then costs one read', async () => {
    expect(await load({ 'catalog/seller/offers': offers({ published: 1, draft: 3 }) })).toBeNull();
    expect(asked()).toContain('catalog/seller/offers');
    for (const path of ['sellers/my-file', 'sellers/store-hours', 'catalog/seller/products']) {
      expect(asked()).not.toContain(path);
    }
  });

  it('does not come back when the only offer that was on sale is taken down', async () => {
    const taken = [
      { offerId: OFFER, status: 'changes-needed', firstPublishedAt: '2026-12-01T00:00:00.000Z' },
    ];
    expect(await load({ 'catalog/seller/offers': offers({ changesNeeded: 1 }, taken) })).toBeNull();
  });

  it('stays away when the offers cannot be read: the shop may be selling already', async () => {
    expect(await load({ 'catalog/seller/offers': failed })).toBeNull();
  });

  it('sends a rejected session to sign-in', async () => {
    await expect(load({ 'catalog/seller/offers': { kind: 'signed-out' } })).rejects.toThrow(
      'redirect:/session-ended',
    );
  });
});

describe('what each step says', () => {
  it('two-step sign-in follows the session', async () => {
    expect(await stepOf('two-step')).toMatchObject({
      state: 'todo',
      action: { href: '/account/security' },
    });
    expect(await stepOf('two-step', {}, session({ secondFactorActive: true }))).toMatchObject({
      state: 'done',
    });
  });

  it('opening hours are done with a week of their own, and left out while switched off', async () => {
    expect(await stepOf('hours')).toMatchObject({ state: 'todo' });
    const own = hoursView({ week: [{ startDay: 1, startMinute: 540, lengthMinutes: 480 }] });
    expect(await stepOf('hours', { 'sellers/store-hours': own })).toMatchObject({ state: 'done' });
    const off = hoursView({ enabled: false });
    expect(await stepOf('hours', { 'sellers/store-hours': off })).toBeUndefined();
    const keys = OWNER_KEYS.filter((key) => key !== 'sellers.store-hours.view');
    expect(await stepOf('hours', {}, session({ permissionKeys: keys }))).toBeUndefined();
    expect(await stepOf('hours', { 'sellers/store-hours': ok({}) })).toMatchObject({
      state: 'unknown',
    });
  });

  it.each([
    ['nothing yet', offers({}), products(0, 0), 'todo', 'todo', '/products/new'],
    // A new product brings a draft offer of its own: the product is what must be sent.
    [
      'a draft product',
      offers({ draft: 1 }, DRAFT_OFFER),
      products(1, 0),
      'todo',
      'drafts',
      '/products?view=drafts',
    ],
    [
      'a product in review',
      offers({ draft: 1 }, DRAFT_OFFER),
      products(1, 1),
      'done',
      'checking-product',
      undefined,
    ],
    [
      'an approved product whose offer is a draft',
      offers({ draft: 1 }, DRAFT_OFFER),
      products(0, 0),
      'todo',
      'offer-drafts',
      `/offers/${OFFER}`,
    ],
    [
      'an approved product whose offer is a draft, while another product is in review',
      offers({ draft: 2 }, DRAFT_OFFER),
      products(1, 1),
      'todo',
      'offer-drafts',
      '/offers',
    ],
    [
      'an offer in review',
      offers({ pendingFirstPublish: 1 }),
      products(0, 0),
      'done',
      'checking',
      undefined,
    ],
    [
      'an offer sent back, while another waits',
      offers({ changesNeeded: 2, pendingFirstPublish: 1 }),
      products(0, 0),
      'todo',
      'changes',
      '/offers',
    ],
  ])('first product: %s', async (_, offerAnswer, productAnswer, state, text, href) => {
    const step = await stepOf('product', {
      'catalog/seller/offers': offerAnswer,
      'catalog/seller/products': productAnswer,
    });
    expect(step).toMatchObject({ state, text });
    expect(step?.action?.href).toBe(href);
  });

  it.each([
    ['two-step sign-in is off', {}, false, 'waiting', 'two-step-first'],
    ['nothing is connected', {}, true, 'todo', 'todo'],
    ['Stripe is checking', { status: 'pending' }, true, 'waiting', 'pending'],
    ['Stripe asks for more', { status: 'pending', requirementsDue: 2 }, true, 'todo', 'details'],
    ['Stripe refused', { status: 'rejected' }, true, 'todo', 'rejected'],
    ['the waiting period runs', { status: 'enabled' }, true, 'waiting', 'waiting-period'],
    ['it is ready', { status: 'enabled', ready: true }, false, 'done', 'done'],
  ])('bank account: %s', async (_, body, secondFactorActive, state, text) => {
    const step = await stepOf(
      'payout',
      { 'payments/seller/payout-account': payoutBody(body) },
      session({ secondFactorActive }),
    );
    expect(step).toMatchObject({ state, text });
  });

  it('stock waits for a product, then asks for a level, and counts no retired row', async () => {
    expect(await stepOf('stock')).toMatchObject({ state: 'waiting', text: 'product-first' });
    const one = { 'catalog/seller/offers': offers({ draft: 1 }, DRAFT_OFFER) };
    expect(await stepOf('stock', one)).toMatchObject({
      state: 'todo',
      action: { href: `/offers/${OFFER}/stock` },
    });
    const level = (answer: unknown) =>
      stepOf('stock', { ...one, 'inventory/seller/offer-stock': answer });
    expect(await level(stockOf(4))).toMatchObject({ state: 'done' });
    expect(await level(stockOf(4, true))).toMatchObject({ state: 'todo' });
    expect(await level(failed)).toMatchObject({ state: 'unknown' });
  });

  it('stock asks for a location first when there is none (the notice it stands in for)', async () => {
    const none = { 'inventory/seller/sources': ok({ version: 1, max: 5, sources: [] }) };
    expect(await stepOf('stock', none)).toMatchObject({
      state: 'todo',
      text: 'location-first',
      action: { href: '/settings/stock-locations' },
    });
  });

  it('one failed read leaves its own step unchecked and the others as they are', async () => {
    const ready = await load({ 'sellers/my-file': failed, 'catalog/seller/products': failed });
    const states = Object.fromEntries(ready?.steps.map((step) => [step.id, step.state]) ?? []);
    expect(states).toMatchObject({ pickup: 'unknown', product: 'unknown', 'two-step': 'todo' });
  });
});

describe('the card', () => {
  async function show(over: Readonly<Record<string, unknown>> = {}, cookie?: string) {
    answers(over);
    const sources = startSellerDashboard(session());
    const data = {
      tasks: null,
      lowStock: null,
      certificates: null,
      health: null,
      payout: await sources.payout,
      sources: await sources.sources,
      getReady: await sources.getReady,
    } as SellerDashboardData;
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SellerDashboard
          today="2026-12-25"
          title="Dashboard"
          data={data}
          permissionKeys={[]}
          getReadyCookie={cookie}
        />
      </NextIntlClientProvider>,
    );
    return data.getReady as GetReady;
  }
  const card = () => within(screen.getByRole('region', { name: 'Get ready to sell' }));
  const button = (name: string) => screen.getByRole('button', { name });
  const saved = () =>
    document.cookie
      .split('; ')
      .find((part) => part.startsWith(`${GET_READY_COOKIE}=`))
      ?.split('=')[1];

  it('has words for every step and stands in for the payout and stock notices', async () => {
    await show({ 'inventory/seller/sources': ok({ version: 1, max: 5, sources: [] }) });
    expect(card().getByRole('status').textContent).toBe('0 of 6 done');
    expect(card().getAllByRole('listitem')).toHaveLength(6);
    expect(card().getByRole('link', { name: 'Turn on' }).getAttribute('href')).toBe(
      '/account/security',
    );
    expect(card().getByRole('link', { name: 'Contact us' }).getAttribute('href')).toBe(
      'mailto:help@example.com?subject=Change%20my%20pickup%20address',
    );
    expect(document.body.textContent).not.toContain('get-ready.');
    expect(screen.queryByText('Your payout account is not ready')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Set up payouts' })).toBeNull();
  });

  it('says that the offer must still be sent after the product is approved', async () => {
    await show({
      'catalog/seller/offers': offers({ draft: 1 }, DRAFT_OFFER),
      'catalog/seller/products': products(1, 1),
    });
    expect(card().getByText(/After we approve it, come back and submit its offer/)).toBeTruthy();
  });

  it('describes each short button by its step', async () => {
    await show();
    const described = (element: HTMLElement) =>
      document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(described(card().getByRole('link', { name: 'Turn on' }))).toContain('two-step sign-in');
    expect(described(button("It's right"))).toContain('pickup address');
    expect(described(button('Hide'))).toBe('Get ready to sell');
  });

  it('hides to one line, brings the notices back, and Show undoes it', async () => {
    const { sellerId } = await show();
    fireEvent.click(button('Hide'));
    expect(document.activeElement).toBe(button('Show'));
    expect(card().queryByRole('listitem')).toBeNull();
    expect(card().getByRole('status').textContent).toBe('0 of 6 done');
    expect(screen.getByRole('link', { name: 'Set up payouts' })).toBeTruthy();
    expect(choiceOf(saved(), sellerId).hidden).toBe(true);
    fireEvent.click(button('Show'));
    expect(document.activeElement).toBe(button('Hide'));
    expect(screen.queryByRole('link', { name: 'Set up payouts' })).toBeNull();
    expect(choiceOf(saved(), sellerId).hidden).toBe(false);
  });

  it('opens hidden when it was hidden on this browser', async () => {
    await show({}, choiceText(SELLER, { hidden: true, addressChecked: false }));
    expect(button('Show')).toBeTruthy();
  });

  it('takes the owner’s word for the pickup address and keeps the focus on the step', async () => {
    const { sellerId } = await show();
    expect(card().getByText(/12 Example Street/)).toBeTruthy();
    fireEvent.click(button("It's right"));
    expect(screen.queryByRole('button', { name: "It's right" })).toBeNull();
    expect(document.activeElement?.textContent).toContain('Check your pickup address');
    expect(card().getByRole('status').textContent).toBe('1 of 6 done');
    expect(choiceOf(saved(), sellerId)).toEqual({ hidden: false, addressChecked: true });
  });

  it('shows the notices as always when there is no card', async () => {
    await show({ 'catalog/seller/offers': offers({ published: 1 }) });
    expect(screen.queryByRole('region', { name: 'Get ready to sell' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Set up payouts' })).toBeTruthy();
  });
});

describe('the saved choice', () => {
  it('belongs to one shop, and nonsense is no choice', () => {
    const text = choiceText(SELLER, { hidden: true, addressChecked: true });
    expect(choiceOf(text, SELLER)).toEqual({ hidden: true, addressChecked: true });
    for (const cookie of [undefined, '', 'x', text]) {
      expect(choiceOf(cookie, 'another')).toEqual({ hidden: false, addressChecked: false });
    }
  });
});
