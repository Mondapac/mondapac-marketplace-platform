// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { CampaignPage } from './campaign-page.tsx';
import { orderLimitOf } from './campaign-terms.tsx';
import { CampaignsList } from './campaigns-list.tsx';
import type { PayoutPreview, SellerCampaign, SellerCampaigns } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const VERSION = '2026-11-20T02:00:00Z';

const campaign = (patch: Partial<SellerCampaign> = {}): SellerCampaign => ({
  id: id('c1'),
  name: 'Ramadan offers',
  startsAt: '2027-02-01T00:00:00Z',
  endsAt: '2027-03-01T00:00:00Z',
  hours: null,
  started: false,
  testMode: false,
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  platformShareBps: 3333,
  sellerPaysBps: 1000,
  platformPaysBps: 500,
  capMinor: null,
  maxPerOrderMinor: null,
  combinable: true,
  currency: 'AUD',
  updatedAt: VERSION,
  optedIn: false,
  optedInAt: null,
  leftAt: null,
  eligible: { scope: 'ALL', count: null, productIds: [], groupIds: [] },
  ...patch,
});
const SALE: PayoutPreview = {
  currency: 'AUD',
  priceMinor: '2000',
  discountMinor: '300',
  sellerFundedMinor: '200',
  platformFundedMinor: '100',
  shopperPaysMinor: '1700',
  commissionRateBps: 1500,
  commissionMinor: '270',
  commissionTaxRateBps: null,
  commissionTaxIncluded: false,
  commissionTaxMinor: '0',
  sellerReceivesMinor: '1530',
  sellerReceivesWithoutMinor: '1700',
  taxRateEstimated: true,
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string) => ({ ok: false as const, failure: { status, code } });
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
/** Answers a path by the first key it starts with. */
function answers(by: Readonly<Record<string, Answer | (() => Answer)>>) {
  call.mockImplementation((_method, path) => {
    const key = Object.keys(by).find((prefix) => String(path).startsWith(prefix));
    const answer = key === undefined ? undefined : by[key];
    return Promise.resolve(
      typeof answer === 'function' ? answer() : (answer ?? no(500, 'test.unanswered')),
    );
  });
}
const paths = (method: string) =>
  call.mock.calls.filter(([m]) => m === method).map(([, path]) => String(path));

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      {node}
    </NextIntlClientProvider>,
  );
const page = (initial: SellerCampaign, access: { products?: boolean; prices?: boolean } = {}) =>
  wrap(
    <CampaignPage
      initial={initial}
      marketId="AU"
      canReadProducts={access.products ?? false}
      canReadPrices={access.prices ?? false}
      csrfToken="tok"
      timeZone="Australia/Brisbane"
    />,
  );
const button = (name: string) => screen.getByRole('button', { name });
const listOf = (patch: Partial<SellerCampaign>): SellerCampaigns => ({
  joined: patch.optedIn === true ? [campaign(patch)] : [],
  available: patch.optedIn === true ? [] : [campaign(patch)],
});

beforeEach(() => {
  call.mockReset();
  // jsdom has neither the modal dialog nor media queries.
  HTMLDialogElement.prototype.showModal = function show(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the campaigns list', () => {
  it('shows joined campaigns apart from open ones, with who pays what', () => {
    wrap(
      <CampaignsList
        timeZone="Australia/Brisbane"
        campaigns={{
          joined: [campaign({ optedIn: true, optedInAt: VERSION, started: true })],
          available: [
            campaign({
              id: id('c2'),
              name: 'Spring test',
              testMode: true,
              reward: { kind: 'FIXED', bps: null, amountMinor: '501' },
              platformShareBps: 5000,
              sellerPaysBps: null,
              platformPaysBps: null,
              eligible: {
                scope: 'LISTED',
                count: 2,
                productIds: [id('01'), id('02')],
                groupIds: [],
              },
            }),
          ],
        }}
      />,
    );
    const joined = within(screen.getByRole('region', { name: 'Joined' }));
    expect(joined.getByText('15% off your products')).toBeTruthy();
    expect(joined.getByText('10% of the price')).toBeTruthy();
    expect(joined.getByText('5% of the price')).toBeTruthy();
    expect(joined.getByText('Running')).toBeTruthy();
    expect(joined.getByRole('link', { name: 'View Ramadan offers' }).getAttribute('href')).toBe(
      `/campaigns/${id('c1')}`,
    );
    const open = within(screen.getByRole('region', { name: 'Open to join' }));
    // The odd cent of an amount is the seller's, as at checkout.
    expect(open.getByText('$2.51 on each unit')).toBeTruthy();
    expect(open.getByText('$2.50 on each unit')).toBeTruthy();
    expect(open.getByText('2 of your products')).toBeTruthy();
    expect(open.getByText('Test')).toBeTruthy();
  });

  it('says so when there is none', () => {
    wrap(<CampaignsList timeZone={null} campaigns={{ joined: [], available: [] }} />);
    expect(screen.getByText('No campaigns right now')).toBeTruthy();
  });
});

describe('joining and leaving', () => {
  it('joins the terms on the page and shows the store as in', async () => {
    answers({
      [`promotions/seller/campaigns/${id('c1')}/opt-in`]: ok({}),
      'promotions/seller/campaigns': ok(listOf({ optedIn: true, optedInAt: VERSION })),
    });
    page(campaign());
    fireEvent.click(button('Join campaign…'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/You pay up to 10% of the price/)).toBeTruthy();
    expect(dialog.getByText(/You can leave until it starts/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Join campaign' }));
    await waitFor(() => button('Leave campaign…'));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `promotions/seller/campaigns/${id('c1')}/opt-in`,
      { optIn: true, expectedUpdatedAt: VERSION },
      'tok',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('warns that a running campaign cannot be left, and offers no Leave once in', () => {
    page(campaign({ started: true }));
    fireEvent.click(button('Join campaign…'));
    expect(screen.getByText(/already started, so you cannot leave it yourself/)).toBeTruthy();
    cleanup();
    page(campaign({ started: true, optedIn: true, optedInAt: VERSION }));
    expect(screen.queryByRole('button', { name: 'Leave campaign…' })).toBeNull();
    expect(screen.getByText(/It has started, so you cannot leave it yourself/)).toBeTruthy();
  });

  it('leaves a campaign that has not started', async () => {
    answers({
      [`promotions/seller/campaigns/${id('c1')}/opt-in`]: ok({}),
      'promotions/seller/campaigns': ok(listOf({ leftAt: VERSION })),
    });
    page(campaign({ optedIn: true, optedInAt: VERSION }));
    fireEvent.click(button('Leave campaign…'));
    fireEvent.click(button('Leave campaign'));
    await waitFor(() => button('Join campaign…'));
    expect(call.mock.calls[0]?.[2]).toEqual({ optIn: false });
    expect(screen.getByText(/Your store has been out of this campaign since/)).toBeTruthy();
  });

  it('joins nothing when the terms changed, and shows the new ones on Reload', async () => {
    answers({
      [`promotions/seller/campaigns/${id('c1')}/opt-in`]: no(409, 'promotions.invalid-state'),
      'promotions/seller/campaigns': ok(listOf({ sellerPaysBps: 1200, updatedAt: 'later' })),
    });
    page(campaign());
    fireEvent.click(button('Join campaign…'));
    fireEvent.click(button('Join campaign'));
    await screen.findByText(/This campaign changed while you were looking/);
    expect(screen.queryByRole('button', { name: 'Join campaign' })).toBeNull();
    fireEvent.click(button('Reload'));
    expect(await screen.findByText('12% of the price')).toBeTruthy();
    expect(button('Join campaign…')).toBeTruthy();
  });

  it('takes Join away when the campaign closed or could not be read again', async () => {
    for (const [answer, words] of [
      [ok({ joined: [], available: [] }), /no longer open/],
      [no(0, 'network'), /could not be loaded again/],
    ] as const) {
      answers({
        [`promotions/seller/campaigns/${id('c1')}/opt-in`]: no(404, 'promotions.not-found'),
        'promotions/seller/campaigns': answer,
      });
      page(campaign());
      fireEvent.click(button('Join campaign…'));
      fireEvent.click(button('Join campaign'));
      fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
      expect(await screen.findByText(words)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Join campaign…' })).toBeNull();
      cleanup();
    }
  });
});

describe('the terms', () => {
  it('names the lower of the two order limits', () => {
    expect(orderLimitOf({ capMinor: '3000', maxPerOrderMinor: '900' })).toBe('900');
    expect(orderLimitOf({ capMinor: '3000', maxPerOrderMinor: null })).toBe('3000');
    expect(orderLimitOf({ capMinor: null, maxPerOrderMinor: null })).toBeNull();
  });

  it.each([
    ['CATEGORIES', 'Your products in 1 chosen category, with the categories under it'],
    ['BRANDS', 'Your products of 1 chosen brand'],
  ] as const)('says that a campaign is for whole %s, and names no product', (scope, words) => {
    page(campaign({ eligible: { scope, count: null, productIds: [], groupIds: [id('d1')] } }), {
      products: false,
      prices: false,
    });
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
    expect(screen.queryByText('Your products in this campaign')).toBeNull();
  });

  it('says on which days and hours the discount runs, also before a join', () => {
    page(
      campaign({
        hours: { weekdays: [2], from: null, until: null, timeZone: 'Australia/Brisbane' },
      }),
    );
    expect(screen.getByText('Tue, all day (Australia/Brisbane time)')).toBeTruthy();
    fireEvent.click(button('Join campaign…'));
    expect(
      screen.getByText(/only at these times: Tue, all day \(Australia\/Brisbane time\)\./),
    ).toBeTruthy();
  });

  it('says when it is a test and when the store sells none of the products', () => {
    page(
      campaign({
        testMode: true,
        eligible: { scope: 'LISTED', count: 0, productIds: [], groupIds: [] },
      }),
      {
        products: true,
        prices: true,
      },
    );
    expect(screen.getByText(/This campaign is a test/)).toBeTruthy();
    expect(screen.getByText(/You do not sell any of the products/)).toBeTruthy();
    expect(button('Join campaign…')).toBeTruthy();
  });
});

describe('what the store receives', () => {
  it('works out a typed price, says it is an estimate, and drops it when the price changes', async () => {
    answers({ 'promotions/seller/payout-preview': ok(SALE) });
    page(campaign());
    expect(screen.queryByRole('combobox')).toBeNull();
    const price = screen.getByRole('textbox', { name: /Price of one unit/ });
    fireEvent.click(button('Show what I receive'));
    expect(screen.getByText('Enter a price.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(price, { target: { value: '20' } });
    fireEvent.click(button('Show what I receive'));
    expect(await screen.findByText('$15.30')).toBeTruthy();
    expect(screen.getByText('−$2.70')).toBeTruthy();
    expect(screen.getByText('You receive without the campaign')).toBeTruthy();
    expect(screen.getByText(/An estimate for one unit/)).toBeTruthy();
    expect(paths('GET')).toEqual([
      `promotions/seller/payout-preview?priceMinor=2000&promotionId=${id('c1')}`,
    ]);
    fireEvent.change(price, { target: { value: '21' } });
    expect(screen.queryByText('$15.30')).toBeNull();
    expect(screen.getByText(/Work it out again/)).toBeTruthy();
  });

  it('says when the limits make the discount smaller, and when there is none', async () => {
    answers({ 'promotions/seller/payout-preview': ok({ ...SALE, discountMinor: '200' }) });
    page(campaign());
    const price = screen.getByRole('textbox', { name: /Price of one unit/ });
    fireEvent.change(price, { target: { value: '20' } });
    fireEvent.click(button('Show what I receive'));
    expect(await screen.findByText(/The discount is smaller here/)).toBeTruthy();
    answers({ 'promotions/seller/payout-preview': ok({ ...SALE, discountMinor: '0' }) });
    fireEvent.change(price, { target: { value: '20.0' } });
    fireEvent.click(button('Show what I receive'));
    expect(await screen.findByText('This sale does not get the discount.')).toBeTruthy();
    expect(screen.queryByText(/The discount is smaller here/)).toBeNull();
  });

  it('uses the price buyers pay now of a chosen product and size', async () => {
    const money = (amount: string) => ({ amount, currency: 'AUD' });
    answers({
      'catalog/seller/offers?': ok({
        items: [
          {
            offerId: id('0f'),
            productId: id('01'),
            sellerSku: 'HONEY',
            product: { name: 'Raw honey', productCode: 'P1', primaryImageId: null, scope: null },
          },
        ],
        hasNext: false,
      }),
      [`catalog/seller/offers/${id('0f')}/sell-units`]: ok({
        units: [
          { variantId: id('b1'), label: '250 g', displaySku: 'H-1', selling: true },
          { variantId: id('b2'), label: '500 g', displaySku: 'H-2', selling: true },
          { variantId: id('b3'), label: '1 kg', displaySku: 'H-3', selling: false },
        ],
      }),
      'pricing/seller/offer-prices': ok({
        currency: 'AUD',
        offers: [
          {
            offerId: id('0f'),
            variants: [
              { variantId: id('b1'), inForce: money('1200'), special: null },
              {
                variantId: id('b2'),
                inForce: money('2200'),
                special: { ...money('2000'), state: 'running' },
              },
              { variantId: id('b3'), inForce: money('4000'), special: null },
            ],
          },
        ],
      }),
      'promotions/seller/payout-preview': ok({ ...SALE, taxRateEstimated: false }),
    });
    page(
      campaign({ eligible: { scope: 'LISTED', count: 1, productIds: [id('01')], groupIds: [] } }),
      {
        products: true,
        prices: true,
      },
    );
    fireEvent.click(screen.getByRole('combobox', { name: /^Product/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Raw honey/ }));
    const size = await screen.findByRole('combobox', { name: 'Size' });
    expect(within(size).queryByText('1 kg')).toBeNull();
    fireEvent.change(size, { target: { value: id('b2') } });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Price of/ }).value).toBe('20.00');
    fireEvent.click(button('Show what I receive'));
    expect(await screen.findByText(/For one unit with your commission rate/)).toBeTruthy();
    expect(paths('GET').at(-1)).toBe(
      `promotions/seller/payout-preview?priceMinor=2000&promotionId=${id('c1')}` +
        `&offerId=${id('0f')}&variantId=${id('b2')}`,
    );
    // Only the products the campaign names are offered.
    expect(paths('GET').some((path) => path.includes(`productIds=${id('01')}`))).toBe(true);
  });
});
