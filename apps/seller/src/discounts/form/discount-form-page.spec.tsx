// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/discounts/new',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { DiscountDetail, FormOptions } from '../types.ts';
import { DiscountFormPage } from './discount-form-page.tsx';
import {
  FORM_TYPES,
  emptyForm,
  formOf,
  type DiscountForm,
  type FormType,
} from './discount-form.ts';
import type { SampleSale } from './sample-sale.tsx';

const call = vi.mocked(callApi);
const NOW = '2026-12-24T00:00:00Z';
const ZONE = 'Australia/Brisbane';
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const ID = id('a1');
const OPTIONS: FormOptions = {
  currency: 'AUD',
  timeZone: ZONE,
  hoursTimeZone: ZONE,
  sellerMaxDiscountBps: 7000,
  approvalAboveBps: 5000,
  newSeller: false,
  newSellerDays: 30,
  activeCount: 1,
  maxActive: 20,
  gifts: true,
  shopCustomerGroups: true,
  returningDays: 60,
  nearExpirySale: true,
};
const SALE: SampleSale = {
  currency: 'AUD',
  goodsMinor: '5000',
  discountMinor: '750',
  buyerPaysMinor: '4250',
  commissionRateBps: 1500,
  commissionMinor: '638',
  commissionTaxRateBps: null,
  commissionTaxIncluded: false,
  commissionTaxMinor: '0',
  sellerReceivesMinor: '3612',
  taxRateEstimated: false,
  approval: null,
  heldUntilReviewed: false,
};
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const answer = (reply: ReturnType<typeof ok> | ReturnType<typeof no>, sample: object = SALE) =>
  call.mockImplementation((method, path) =>
    Promise.resolve(
      method === 'GET'
        ? ok({ items: [], hasNext: false })
        : String(path).endsWith('/preview')
          ? ok(sample)
          : reply,
    ),
  );
const sent = () => call.mock.calls.filter(([method]) => method !== 'GET');

const saved: DiscountDetail = {
  id: ID,
  type: 'CART_CODE',
  name: 'Spring',
  code: 'SPRING15',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  rejection: null,
  combinable: true,
  startsAt: NOW,
  endsAt: null,
  createdAt: NOW,
  updatedAt: '2026-12-24T01:02:03.004Z',
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  minSpendMinor: null,
  capMinor: null,
  maxPerOrderMinor: null,
  budgetMinor: '50000',
  budgetUse: null,
  maxTotalUses: null,
  maxUsesPerCustomer: 1,
  hours: null,
  productIds: [],
  categoryIds: [],
  brandIds: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  segment: null,
  usesCount: 3,
  spentMinor: '1000',
};

const page = (
  type: FormType,
  {
    edit = null,
    options = OPTIONS,
    patch = {},
    products = true,
  }: {
    edit?: DiscountDetail | null;
    options?: FormOptions;
    patch?: Partial<DiscountForm>;
    products?: boolean;
  } = {},
) =>
  render(
    <NextIntlClientProvider
      locale="en-AU"
      messages={messages}
      timeZone="UTC"
      // A text that is missing, or that misses a value, fails the test that shows it.
      onError={(error) => {
        throw error;
      }}
    >
      <DiscountFormPage
        initial={{ ...(edit === null ? emptyForm(type, ZONE, NOW) : formOf(edit, ZONE)), ...patch }}
        saved={edit}
        options={options}
        zone={ZONE}
        canReadProducts={products}
        marketId="AU"
        csrfToken="csrf-1"
      />
    </NextIntlClientProvider>,
  );
const fill = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const spring = () => {
  fill('Name', 'Spring');
  fill('Code', 'spring15');
  fill('Percentage off (%)', '15');
};

beforeEach(() => {
  call.mockReset();
  router.push.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

describe('the discount form', () => {
  it('sends nothing while fields are wrong, and puts the focus on the first one', async () => {
    answer(ok({}));
    page('CART_CODE');
    press('Create discount');
    expect(await screen.findByText('Check the marked fields. Nothing was saved.')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' })),
    );
    expect(sent()).toHaveLength(0);
  });

  it('says the discount in plain words, then creates it', async () => {
    answer(ok({ id: ID }));
    page('CART_CODE');
    spring();
    expect(screen.getByText(/15% off .* with the code SPRING15\./)).toBeTruthy();
    expect(screen.queryByText(/in the cart only/)).toBeNull();
    expect(screen.queryByText('This discount waits for approval')).toBeNull();
    press('Create discount');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/discounts/${ID}`));
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject([
      'POST',
      'promotions/seller/promotions',
      { type: 'CART_CODE', code: 'SPRING15', reward: { kind: 'PERCENT', bps: 1500 } },
      'csrf-1',
    ]);
  });

  it('says before a save that a new seller, or a discount above 50%, waits for approval', () => {
    page('CART_DISCOUNT', { options: { ...OPTIONS, newSeller: true } });
    expect(screen.getByText('This discount waits for approval')).toBeTruthy();
    expect(screen.getByText(/in its first 30 days/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeTruthy();
    cleanup();
    page('CART_DISCOUNT');
    fill('Percentage off (%)', '50');
    expect(screen.queryByText('This discount waits for approval')).toBeNull();
    fill('Percentage off (%)', '51');
    expect(screen.getByText(/A discount of more than 50% is checked by Mondapac/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeTruthy();
  });

  it('limits a discount to hours on the clock the server will put them on', async () => {
    answer(ok({ id: ID }));
    page('CART_CODE', { options: { ...OPTIONS, hoursTimeZone: 'Australia/Perth' } });
    spring();
    fireEvent.click(screen.getByRole('switch', { name: 'Only on certain days or hours' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '22:00' } });
    press('Create discount');
    expect(await screen.findByText('Enter an end time, or leave both times empty.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '02:00' } });
    expect(
      screen.getByText(/^Every day, 10:00.pm to 2:00.am the next day \(Australia\/Perth time\)$/),
    ).toBeTruthy();
    press('Create discount');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[2]).toMatchObject({
      hours: { weekdays: [1, 2, 3, 4, 5, 6, 7], from: '22:00', until: '02:00' },
    });
  });

  it('puts what the API refuses on its field', async () => {
    answer(no(409, 'promotions.code-taken'));
    page('CART_CODE');
    spring();
    press('Create discount');
    expect(await screen.findByText('This code is already used. Try another.')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    answer(
      no(400, 'validation.failed', { fields: [{ path: 'budgetMinor', code: 'below-spent' }] }),
    );
    fill('Code', 'spring16');
    press('Create discount');
    expect(await screen.findByText('Check this value.')).toBeTruthy();
  });

  it('edits with the version it was filled from, with a fixed type and code', async () => {
    answer(no(409, 'promotions.invalid-state'));
    page('CART_CODE', { edit: saved });
    expect(screen.getByText('The type and the code can’t be changed after creation.')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Code' })).toBeNull();
    fill('Percentage off (%)', '20');
    press('Save changes');
    expect(await screen.findByText(/changed while you were editing/)).toBeTruthy();
    expect(sent()[0]).toMatchObject([
      'PATCH',
      `promotions/seller/promotions/${ID}`,
      { expectedUpdatedAt: saved.updatedAt, reward: { bps: 2000 } },
      'csrf-1',
    ]);
    expect(screen.getByRole('link', { name: 'Reload' })).toBeTruthy();
  });

  it('says that an edit takes a running discount away from buyers until it is approved', () => {
    page('CART_CODE', { edit: saved });
    fill('Percentage off (%)', '51');
    expect(screen.getByText(/buyers stop getting this discount until it is approved/)).toBeTruthy();
    cleanup();
    page('CART_CODE', { edit: { ...saved, displayStatus: 'SCHEDULED' } });
    fill('Percentage off (%)', '51');
    expect(screen.queryByText(/buyers stop getting this discount/)).toBeNull();
  });

  it('says that what Mondapac paused stays paused, whatever is saved', () => {
    page('CART_CODE', { edit: { ...saved, displayStatus: 'PAUSED', pausedBy: 'ADMIN' } });
    fill('Percentage off (%)', '51');
    expect(screen.getByText(/it stays paused until Mondapac resumes it/)).toBeTruthy();
    expect(screen.queryByText('This discount waits for approval')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
  });

  it('shows how many products are chosen without the right to read them', () => {
    page('SELLER_SALE', { products: false, patch: { productIds: [id('b1'), id('b2')] } });
    expect(screen.getByText(/2 chosen products\. You need access to offers/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('has its words for every type', () => {
    answer(ok({}));
    for (const type of FORM_TYPES) {
      page(type, {
        patch: {
          bundle: [
            { productId: id('b1'), quantity: '1' },
            { productId: id('b2'), quantity: '1' },
          ],
        },
      });
      press('Create discount');
      cleanup();
    }
  });
});

describe('"You receive"', () => {
  const cart = () => {
    page('CART_DISCOUNT');
    fill('Percentage off (%)', '15');
    fill('Price of one unit (AUD)', '25');
    fill('Units', '2');
  };

  it('shows the GST on the commission as a line of its own, or inside the commission', async () => {
    const taxed = { ...SALE, commissionTaxRateBps: 1000, commissionTaxMinor: '64' };
    answer(ok({}), { ...taxed, sellerReceivesMinor: '3548' });
    cart();
    press('Show what I receive');
    expect(await screen.findByText('Commission (15%)')).toBeTruthy();
    expect(screen.getByText('GST on commission (10%)')).toBeTruthy();
    expect(screen.getByText('−$6.38')).toBeTruthy();
    expect(screen.getByText('−$0.64')).toBeTruthy();
    cleanup();
    answer(ok({}), {
      ...taxed,
      ...{ commissionTaxIncluded: true, commissionMinor: '580', commissionTaxMinor: '58' },
    });
    cart();
    press('Show what I receive');
    // The amount beside 15% is what 15% makes.
    expect(await screen.findByText('Commission (15%, GST included)')).toBeTruthy();
    expect(screen.getByText('−$6.38')).toBeTruthy();
    expect(screen.queryByText(/GST on commission/)).toBeNull();
  });

  it('prices a sample with the server, without a name, and saves nothing', async () => {
    answer(ok({}));
    cart();
    press('Show what I receive');
    expect(await screen.findByText('$36.12')).toBeTruthy();
    expect(screen.getByText('Commission (15%)')).toBeTruthy();
    expect(screen.queryByText(/GST on commission/)).toBeNull();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject([
      'POST',
      'promotions/seller/preview',
      { lines: [{ unitPriceMinor: '2500', quantity: 2 }] },
      'csrf-1',
    ]);
  });

  it('drops the amounts as soon as the discount changes', async () => {
    answer(ok({}));
    cart();
    press('Show what I receive');
    await screen.findByText('$36.12');
    fill('Percentage off (%)', '20');
    expect(screen.queryByText('$36.12')).toBeNull();
    expect(screen.getByText(/Work it out again/)).toBeTruthy();
  });

  it('says when the sale gets no discount, or less until it is reviewed', async () => {
    answer(ok({}), { ...SALE, discountMinor: '0', heldUntilReviewed: true });
    cart();
    press('Show what I receive');
    expect(await screen.findByText(/This sale does not get the discount/)).toBeTruthy();
    expect(screen.getByText(/at most 50% off until Mondapac has checked/)).toBeTruthy();
  });

  it('asks for a price before it sends anything', () => {
    page('CART_DISCOUNT');
    fill('Percentage off (%)', '15');
    press('Show what I receive');
    expect(screen.getByText('Enter a price.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });
});

describe('a gift with purchase', () => {
  it('says it in plain words, warns about a dear gift and prices the sale that earns it', async () => {
    answer(ok({}));
    page('GIFT_WITH_PURCHASE', { patch: { giftProductId: id('b1') } });
    fill('Minimum spend on your products (AUD)', '50');
    fill('Highest price of one gift (AUD)', '60');
    expect(screen.getByText(/A gift worth more than 50% of the whole cart/)).toBeTruthy();
    fill('Highest price of one gift (AUD)', '10');
    expect(screen.queryByText(/of the whole cart is checked/)).toBeNull();
    expect(screen.getByText('Spend $50.00 in your store, get the gift free.')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Most off one order/ })).toBeNull();
    press('Show what I receive');
    expect(await screen.findByText('$36.12')).toBeTruthy();
    expect(sent()[0]?.[2]).toMatchObject({
      lines: [
        { unitPriceMinor: '5000', quantity: 1 },
        { productId: id('b1'), unitPriceMinor: '1000', quantity: 1 },
      ],
    });
  });

  it('asks for the gift before anything is sent', async () => {
    answer(ok({}));
    page('GIFT_WITH_PURCHASE');
    press('Create discount');
    expect(await screen.findByText('Choose the gift.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });
});

describe('a near-expiry sale (PR 2.4)', () => {
  const near = {
    ...saved,
    type: 'FLASH_SALE' as const,
    code: null,
    flash: {
      unitLimit: 12,
      timeZone: ZONE,
      packDate: { kind: 'USE_BY' as const, date: '2026-12-27' },
    },
    productIds: [id('b1')],
    endsAt: '2026-12-27T13:59:00Z',
  };
  const endField = () => screen.getByLabelText<HTMLInputElement>(/^Ends/);

  it('ends the sale with the day on the pack until the seller types another end', async () => {
    answer(ok({ id: ID }));
    page('NEAR_EXPIRY_SALE', { patch: { productIds: [id('b1')] } });
    fill('Name', 'Last loaves');
    fill('Percentage off (%)', '40');
    fill('Units on sale', '12');
    const day = screen.getByLabelText<HTMLInputElement>('Date');
    fireEvent.change(day, { target: { value: '2026-12-27' } });
    expect(endField().value).toBe('2026-12-27T23:59');
    fireEvent.change(day, { target: { value: '2026-12-28' } });
    expect(endField().value).toBe('2026-12-28T23:59');
    fireEvent.change(endField(), { target: { value: '2026-12-26T18:00' } });
    fireEvent.change(day, { target: { value: '2026-12-27' } });
    expect(endField().value).toBe('2026-12-26T18:00');
    // Nobody is guessed to mean "use by": the date is locked after creation.
    press('Create discount');
    expect(await screen.findByText('Choose what the pack says.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    fireEvent.click(screen.getByRole('radio', { name: 'Use by' }));
    expect(screen.getByText('27 Dec 2026')).toBeTruthy();
    press('Create discount');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[2]).toMatchObject({
      type: 'FLASH_SALE',
      flash: { packDate: { kind: 'USE_BY', date: '2026-12-27' } },
    });
  });

  it('cannot change the date buyers were told', () => {
    answer(ok({}));
    page('NEAR_EXPIRY_SALE', { edit: near });
    expect(screen.getByText(/^Buyers were told this date/)).toBeTruthy();
    expect(screen.queryByLabelText('Date')).toBeNull();
  });

  it('says that the type was switched off since the form was opened', async () => {
    answer(
      no(400, 'validation.failed', { fields: [{ path: 'flash.packDate', code: 'unavailable' }] }),
    );
    page('NEAR_EXPIRY_SALE', { edit: near });
    press('Save changes');
    expect(await screen.findByText(/^This type of discount is switched off/)).toBeTruthy();
  });
});

describe('new customers (PR 2.4)', () => {
  it('has no number of uses to fill in, and says who is new', () => {
    page('NEW_CUSTOMERS');
    expect(screen.queryByRole('textbox', { name: /^Uses per customer/ })).toBeNull();
    expect(screen.getByText(/^A new customer has never had an order confirmed/)).toBeTruthy();
  });
});
