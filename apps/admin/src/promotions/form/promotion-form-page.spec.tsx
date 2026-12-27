// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/promotions/new',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { StepUpProvider } from '../../step-up/step-up.tsx';
import { GenerateCodesDialog } from '../generate-codes.tsx';
import type { PromotionDetail } from '../types.ts';
import { NewPromotion } from './new-promotion.tsx';
import { PromotionFormPage } from './promotion-form-page.tsx';
import {
  emptyForm,
  formOf,
  type FormOptions,
  type FormType,
  type PromotionForm,
} from './promotion-form.ts';

const call = vi.mocked(callApi);
const NOW = '2026-11-02T00:00:00Z';
const ID = '0190a000-0000-7000-8000-0000000000a1';
const OPTIONS: FormOptions = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  testModeOnly: true,
  gifts: true,
  stepUpAboveMinor: '100000',
  sellerMaxDiscountBps: 7000,
  codeWarningBps: 1000,
  returningDays: 60,
  batchCodes: { maxPerBatch: 1000, maxPerPromotion: 10000 },
};
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const answer = (reply: ReturnType<typeof ok> | ReturnType<typeof no>) =>
  call.mockImplementation((method, path) =>
    Promise.resolve(
      method === 'GET' || String(path).endsWith('/by-ids') ? ok({ items: [] }) : reply,
    ),
  );
const sent = () => call.mock.calls.filter(([method]) => method !== 'GET');

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <StepUpProvider>{node}</StepUpProvider>
    </NextIntlClientProvider>,
  );
const page = (type: FormType, saved: PromotionDetail | null = null, customers = false) =>
  wrap(
    <PromotionFormPage
      initial={saved === null ? emptyForm(type, OPTIONS, NOW) : formOf(saved, OPTIONS)}
      saved={saved}
      options={OPTIONS}
      gates={{
        products: false,
        brands: false,
        collections: false,
        sellers: false,
        customers,
      }}
      csrfToken="csrf-1"
    />,
  );
const fill = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const spring = () => {
  fill('Name', 'Spring');
  fill('Code', 'spring15');
  fill('Percentage off (%)', '15');
  fill('Total budget (AUD)', '500');
};

const saved: PromotionDetail = {
  id: ID,
  type: 'CART_CODE',
  name: 'Spring',
  code: 'SPRING15',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  testMode: true,
  specialCampaign: false,
  funding: 'PLATFORM',
  platformSplitBps: null,
  seller: null,
  openReviewId: null,
  openApproval: null,
  rejection: null,
  combinable: true,
  startsAt: NOW,
  endsAt: null,
  createdAt: NOW,
  updatedAt: '2026-11-02T01:02:03.004Z',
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
  collectionIds: [],
  sellerIds: [],
  zones: [],
  tiers: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  segment: null,
  refereeRewardMinor: null,
  usage: { usesCount: 3, spentMinor: '1000', sellerShareMinor: '0', platformShareMinor: '1000' },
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
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('New promotion', () => {
  it('asks what the promotion does, grouped by goal, and links to its form', async () => {
    call.mockResolvedValue(ok({ gifts: true }));
    wrap(<NewPromotion />);
    press('New promotion');
    const dialog = screen.getByRole('dialog', { name: 'New promotion' });
    const cart = within(dialog).getByRole('region', { name: 'Get bigger or more orders' });
    // A gift with purchase only where the Market has them on.
    expect(within(cart).getAllByRole('link')).toHaveLength(4);
    await waitFor(() => expect(within(cart).getAllByRole('link')).toHaveLength(5));
    expect(
      within(dialog)
        .getByRole('link', { name: /^Free delivery/ })
        .getAttribute('href'),
    ).toBe('/promotions/new?type=FREE_SHIPPING');
  });
});

describe('the form', () => {
  it('sends nothing while fields are wrong, and puts the focus on the first one', async () => {
    answer(ok({}));
    page('CART_CODE');
    press('Create promotion');
    expect(await screen.findByText('Check the marked fields. Nothing was saved.')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' })),
    );
    expect(sent()).toHaveLength(0);
  });

  it('warns about a code above 10%, says it in plain words and creates it', async () => {
    answer(ok({ id: ID }));
    page('CART_CODE');
    spring();
    expect(screen.getByText(/This code gives more than 10% off/)).toBeTruthy();
    expect(screen.getByText('15% off the cart with the code SPRING15.')).toBeTruthy();
    expect(screen.getByText(/Mondapac pays the whole discount/)).toBeTruthy();
    expect(screen.queryByText(/in the cart only/)).toBeNull();
    press('Create promotion');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/promotions/${ID}`));
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject([
      'POST',
      'promotions/admin/promotions',
      { type: 'CART_CODE', code: 'SPRING15', budgetMinor: '50000', testMode: true },
      'csrf-1',
    ]);
  });

  it('says before saving that a large budget asks for a fresh code', () => {
    page('CART_DISCOUNT');
    fill('Total budget (AUD)', '1000');
    expect(screen.queryByText(/asks for a fresh sign-in code/)).toBeNull();
    fill('Total budget (AUD)', '1000.01');
    expect(screen.getByText(/A budget above \$1,000\.00 of platform money/)).toBeTruthy();
  });

  it('puts a taken code and a refused “sitewide” name on their fields', async () => {
    answer(no(409, 'promotions.code-taken'));
    page('CART_CODE');
    spring();
    press('Create promotion');
    expect(await screen.findByText('This code is already used. Try another.')).toBeTruthy();
    fill('Code', 'SPRING16');
    expect(screen.queryByText('This code is already used. Try another.')).toBeNull();
    answer(no(400, 'validation.failed', { fields: [{ path: 'name', code: 'whole-site-claim' }] }));
    press('Create promotion');
    expect(await screen.findByText(/do not call it sitewide or storewide/)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('opens the Codes tab after a promotion with unique codes is created', async () => {
    answer(ok({ id: ID }));
    page('BATCH_CODE');
    expect(screen.queryByRole('textbox', { name: 'Code' })).toBeNull();
    fill('Name', 'Newsletter');
    fill('Percentage off (%)', '5');
    fill('Total budget (AUD)', '100');
    press('Create promotion');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/promotions/${ID}?tab=codes`));
  });

  it('makes a code for one customer group, and asks which one before it saves', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path === 'customers/admin/groups'
          ? ok({ items: [{ groupId: 'g-1', name: 'Staff', memberCount: 4, archived: false }] })
          : method === 'GET'
            ? ok({ items: [] })
            : ok({ id: ID }),
      ),
    );
    page('CART_CODE', null, true);
    spring();
    const onlyGroup = screen.getByRole('switch', { name: 'Only for one customer group' });
    expect(screen.queryByRole('combobox', { name: /^Customer group/ })).toBeNull();
    fireEvent.click(onlyGroup);
    expect(
      screen.getByText(/the code SPRING15, only for customers in one customer group\./),
    ).toBeTruthy();
    press('Create promotion');
    expect(await screen.findByText('Choose a customer group.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    fireEvent.click(screen.getByRole('combobox', { name: /^Customer group/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Staff/ }));
    expect(await screen.findByText(/only for customers in the group “Staff”\./)).toBeTruthy();
    // The test cart asks whether its customer is in the group.
    expect(screen.getByRole('switch', { name: 'The customer belongs to the group' })).toBeTruthy();
    press('Create promotion');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[2]).toMatchObject({ segment: { kind: 'MANUAL_GROUP', groupId: 'g-1' } });
  });

  it('keeps the group of a saved code for an admin who may not read the groups', () => {
    page('CART_CODE', {
      ...saved,
      segment: { kind: 'MANUAL_GROUP', minDaysSinceLastOrder: null, groupId: 'g-1' },
    });
    const onlyGroup = screen.getByRole<HTMLButtonElement>('switch', {
      name: 'Only for one customer group',
    });
    expect(onlyGroup.getAttribute('aria-checked')).toBe('true');
    expect(onlyGroup.disabled).toBe(true);
    expect(screen.getByText('You need access to customers to choose a group.')).toBeTruthy();
  });

  it('empties the discounts of the steps when the kind changes', () => {
    page('TIERED_CART');
    const first = () => within(screen.getByRole('group', { name: 'Step 1' }));
    const type = (name: string, value: string) =>
      fireEvent.change(first().getByRole('textbox', { name }), { target: { value } });
    type('Cart from (AUD)', '50');
    type('Percentage off (%)', '10');
    fireEvent.click(screen.getByText('Fixed amount'));
    expect(first().getByRole<HTMLInputElement>('textbox', { name: 'Amount off (AUD)' }).value).toBe(
      '',
    );
    expect(first().getByRole<HTMLInputElement>('textbox', { name: 'Cart from (AUD)' }).value).toBe(
      '50',
    );
  });

  it('limits a promotion to days and hours on the clock of the Market', async () => {
    answer(ok({ id: ID }));
    page('CART_CODE');
    spring();
    fireEvent.click(screen.getByRole('switch', { name: 'Only on certain days or hours' }));
    press('Create promotion');
    expect(await screen.findByText(/This leaves no time out/)).toBeTruthy();
    expect(sent()).toHaveLength(0);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Monday' }));
    expect(screen.queryByText(/This leaves no time out/)).toBeNull();
    expect(
      screen.getByText(`Days and hours are on the clock of ${OPTIONS.timeZone}.`),
    ).toBeTruthy();
    expect(screen.getByText(/^Tue, .* and Sun, all day \(/)).toBeTruthy();
    press('Create promotion');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[2]).toMatchObject({
      hours: { weekdays: [2, 3, 4, 5, 6, 7], from: null, until: null },
    });
  });

  it('has no hours for a flash sale', () => {
    page('FLASH_SALE');
    expect(screen.queryByRole('switch', { name: 'Only on certain days or hours' })).toBeNull();
  });

  it('asks before a step of a tiered cart is removed', async () => {
    page('TIERED_CART');
    press('Add a step');
    press('Remove step 3');
    const dialog = await screen.findByRole('dialog', { name: /Step 3/ });
    expect(screen.getAllByRole('group', { name: /^Step/ })).toHaveLength(3);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.getAllByRole('group', { name: /^Step/ })).toHaveLength(2));
  });

  it('says that one that ran keeps its test mode and group', async () => {
    answer(no(400, 'validation.failed', { fields: [{ path: 'testMode', code: 'immutable' }] }));
    page('CART_CODE', saved);
    press('Save changes');
    expect(
      await screen.findByText(/has already run, so it can’t go back to test mode/),
    ).toBeTruthy();
  });

  it('edits with the version it was opened with, and never its code or type', async () => {
    answer(no(409, 'promotions.invalid-state'));
    page('CART_CODE', saved);
    expect(screen.queryByRole('textbox', { name: 'Code' })).toBeNull();
    expect(screen.getByText('Changes apply to new orders only.')).toBeTruthy();
    fill('Total budget (AUD)', '5');
    press('Save changes');
    expect(
      await screen.findByText('The budget cannot be less than the $10.00 already used.'),
    ).toBeTruthy();
    fill('Total budget (AUD)', '600');
    press('Save changes');
    expect(await screen.findByText(/changed while you were editing/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Reload' }).getAttribute('href')).toBe(
      `/promotions/${ID}/edit`,
    );
    expect(sent()[0]).toMatchObject([
      'PATCH',
      `promotions/admin/promotions/${ID}`,
      { budgetMinor: '60000', expectedUpdatedAt: saved.updatedAt },
      'csrf-1',
    ]);
  });
});

const quote = {
  currency: 'AUD',
  applied: [
    { promotionId: ID, amountMinor: '300', sellerShareMinor: '0', platformShareMinor: '300' },
    { promotionId: 'x', amountMinor: '100', sellerShareMinor: '100', platformShareMinor: '0' },
  ],
  totals: { goodsGrossMinor: '5000', shippingGrossMinor: '0', payableMinor: '1600' },
  draft: { promotionId: ID, limitedByCommission: true, commissionRateBps: 1500 },
};

describe('the goods', () => {
  const CATEGORIES = [
    { id: 'c1', parentId: null, name: 'Pantry', slug: 'pantry', inMenu: true },
    { id: 'c2', parentId: 'c1', name: 'Spices', slug: 'spices', inMenu: true },
  ];
  const appliesTo = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Applies to' });
  const mountWith = (gate: boolean, patch: Partial<PromotionForm> = {}) => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path === 'catalog/categories'
          ? ok({ categories: CATEGORIES })
          : ok(
              method === 'GET'
                ? { items: [], total: 0 }
                : String(path).endsWith('preview-quote')
                  ? quote
                  : { id: ID },
            ),
      ),
    );
    wrap(
      <PromotionFormPage
        initial={{
          ...emptyForm('CART_DISCOUNT', OPTIONS, NOW),
          name: 'Spice week',
          percent: '10',
          budget: '100',
          ...patch,
        }}
        saved={null}
        options={OPTIONS}
        gates={{
          products: gate,
          brands: gate,
          collections: gate,
          sellers: false,
          customers: false,
        }}
        csrfToken="csrf-1"
      />,
    );
  };

  it('aims a discount at a category, says so, and asks for one before it saves', async () => {
    mountWith(true);
    fireEvent.change(appliesTo(), { target: { value: 'CATEGORY' } });
    press('Create promotion');
    expect(await screen.findByText('Choose at least one category.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
    fireEvent.click(screen.getByRole('combobox', { name: 'Add to Categories' }));
    fireEvent.click(await screen.findByRole('option', { name: /Spices/ }));
    expect(screen.getByText('1 chosen category, with the categories under it')).toBeTruthy();
    press('Create promotion');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[2]).toMatchObject({ categoryIds: ['c2'], productIds: [], brandIds: [] });
  });

  it('tries a cart with an item that stands for the chosen goods, and one outside them', async () => {
    mountWith(true, { goods: 'BRAND', brandIds: ['b1'] });
    fill('An item outside the promotion (AUD)', '9.00');
    press('Try this cart');
    await waitFor(() => expect(sent()).toHaveLength(1));
    const body = sent()[0]?.[2] as {
      insideProductIds: string[];
      lines: { productId: string }[];
    };
    expect(body.insideProductIds).toEqual([body.lines[0]?.productId]);
    expect(body.lines[1]?.productId).not.toBe(body.lines[0]?.productId);
  });

  it('offers no list the admin may not read, and keeps the picks of a saved promotion', () => {
    mountWith(false, { goods: 'COLLECTION', collectionIds: ['s1', 's2'] });
    expect([...appliesTo().options].map((option) => option.value)).toEqual([
      'ALL',
      'CATEGORY',
      'COLLECTION',
    ]);
    expect(screen.getByText(/^2 chosen collections\. You need access/)).toBeTruthy();
  });
});

describe('the test cart', () => {
  it('prices a cart with the unsaved promotion, says who pays, and drops an old answer', async () => {
    answer(ok(quote));
    page('CART_CODE');
    fill('Code', 'SPRING15');
    fill('Percentage off (%)', '15');
    fill('Total budget (AUD)', '500');
    press('Try this cart');
    expect(await screen.findByText('$16.00')).toBeTruthy();
    expect(screen.getAllByText('−$3.00')).toHaveLength(1);
    expect(screen.getByText('Sellers pay')).toBeTruthy();
    expect(screen.getByText(/market’s standard 15%/)).toBeTruthy();
    // No name was typed: the cart can be tried before.
    expect(sent()[0]).toMatchObject([
      'POST',
      'promotions/admin/preview-quote',
      {
        lines: [{ unitPriceMinor: '2500', quantity: 2 }],
        testMode: true,
        promotion: { type: 'CART_CODE', budgetMinor: '50000' },
      },
      'csrf-1',
    ]);
    fill('Percentage off (%)', '20');
    expect(screen.queryByText('$16.00')).toBeNull();
    expect(screen.getByText('The promotion or the cart changed. Try it again.')).toBeTruthy();
  });

  const zoned = (patch: Partial<PromotionForm>, type: FormType) =>
    wrap(
      <PromotionFormPage
        initial={{ ...emptyForm(type, OPTIONS, NOW), percent: '15', budget: '500', ...patch }}
        saved={null}
        options={OPTIONS}
        gates={{
          products: false,
          brands: false,
          collections: false,
          sellers: false,
          customers: false,
        }}
        csrfToken="csrf-1"
      />,
    );

  it('sends the zone of the address also with no delivery fee', async () => {
    answer(ok(quote));
    zoned({ segment: 'DELIVERY_ZONE', zones: ['BNE-1'] }, 'CUSTOMER_GROUP');
    press('Try this cart');
    expect(await screen.findByText('$16.00')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Delivery address' }), {
      target: { value: 'no' },
    });
    press('Try this cart');
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[0]?.[2]).toMatchObject({ shipping: [{ zoneCode: 'BNE-1', amountMinor: '0' }] });
    expect(sent()[1]?.[2]).toMatchObject({ shipping: [{ zoneCode: 'other-zone' }] });
  });

  it('asks for a delivery fee before free delivery is tried', async () => {
    answer(ok(quote));
    zoned({ minSpend: '50' }, 'FREE_SHIPPING');
    press('Try this cart');
    expect(screen.getByText(/Enter a delivery fee to try this promotion/)).toBeTruthy();
    expect(sent()).toHaveLength(0);
    fill('Delivery fee (AUD)', '9.50');
    press('Try this cart');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.[2]).toMatchObject({ shipping: [{ amountMinor: '950' }] });
  });

  it('asks for the promotion’s own fields first', () => {
    page('CART_CODE');
    press('Try this cart');
    expect(screen.getByText('Fill in the marked fields of the promotion first.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });
});

describe('Generate codes', () => {
  const dialog = (onMade = vi.fn(), madeUses = 0) => {
    wrap(
      <GenerateCodesDialog
        promotion={{ id: ID, maxTotalUses: 300, maxUsesPerCustomer: 1 }}
        most={500}
        madeUses={madeUses}
        csrfToken="c"
        onClose={vi.fn()}
        onMade={onMade}
      />,
    );
    return onMade;
  };

  it('makes no more than what is left, and saves the file once', async () => {
    const send = vi.fn(() => Promise.resolve(new Response('code\r\nAB12\r\n', { status: 201 })));
    vi.stubGlobal('fetch', send);
    const createObjectURL = vi.fn(() => 'blob:x');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const onMade = dialog();
    fill('How many codes', '501');
    press('Generate and download');
    expect(screen.getByText('Enter a whole number from 1 to 500.')).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fill('How many codes', '200');
    press('Generate and download');
    await waitFor(() => expect(onMade).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledTimes(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const [address, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(address).toBe(`/api/promotions/admin/promotions/${ID}/batch-codes`);
    expect(init).toMatchObject({
      method: 'POST',
      body: '{"count":200,"maxUses":1,"maxUsesPerAccount":1}',
    });
  });

  it('makes codes for several orders, and says what they allow before it does', async () => {
    const send = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'validation.failed',
            details: { fields: [{ path: 'maxUsesPerAccount', code: 'too-many' }] },
          }),
          { status: 400 },
        ),
      ),
    );
    vi.stubGlobal('fetch', send);
    dialog();
    const each = 'Orders per customer with the same code';
    // One order has one customer, so there is nothing more to ask.
    expect(screen.queryByRole('textbox', { name: each })).toBeNull();
    fill('How many codes', '200');
    expect(screen.getByText(/^200 codes, each good for one order\./)).toBeTruthy();
    fill('Orders per code', '1001');
    press('Generate and download');
    expect(screen.getByText('Enter a whole number from 1 to 1,000.')).toBeTruthy();
    // The wrong field takes the focus, so it is seen on a phone and read out.
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Orders per code' }));
    fill('Orders per code', '5');
    fill(each, '6');
    press('Generate and download');
    expect(screen.getByText('Enter a whole number from 1 to 5.')).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fill(each, '2');
    expect(
      screen.getByText(/^200 codes, each good for 5 orders, at most 2 by the same customer/)
        .textContent,
    ).toContain('up to 1,000 orders. You can’t change this');
    // The limits of the promotion are tighter than the codes.
    expect(screen.getByText(/^Not all of these orders .* stops after 300 orders/)).toBeTruthy();
    expect(screen.getByText(/^Each customer gets the discount on 1 order at most/)).toBeTruthy();
    press('Generate and download');
    expect(await screen.findByText('Enter a whole number from 1 to 5.')).toBeTruthy();
    const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBe('{"count":200,"maxUses":5,"maxUsesPerAccount":2}');
  });

  it('counts the codes made before when it compares with the total limit', () => {
    dialog(vi.fn(), 200);
    fill('How many codes', '100');
    expect(screen.queryByText(/^Not all of these orders/)).toBeNull();
    fill('How many codes', '101');
    expect(screen.getByText(/^Not all of these orders .* stops after 300 orders/)).toBeTruthy();
  });

  it('tells to look at the number made when the answer is lost', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('gone'))),
    );
    const onMade = dialog();
    fill('How many codes', '5');
    press('Generate and download');
    expect(await screen.findByText(/Check the number of codes made on this tab/)).toBeTruthy();
    expect(onMade).not.toHaveBeenCalled();
  });
});

describe('a gift with purchase', () => {
  it('says it in plain words, warns about the commission and tries it with and without the gift', async () => {
    answer(ok(quote));
    wrap(
      <PromotionFormPage
        initial={{
          ...emptyForm('GIFT_WITH_PURCHASE', OPTIONS, NOW),
          giftProductId: 'gift-1',
          sellerIds: ['store-1'],
        }}
        saved={null}
        options={OPTIONS}
        gates={{
          products: false,
          brands: false,
          collections: false,
          sellers: false,
          customers: false,
        }}
        csrfToken="csrf-1"
      />,
    );
    fill('Highest price of one gift (AUD)', '10');
    fill('Minimum spend (AUD)', '50');
    fill('Total budget (AUD)', '500');
    expect(screen.getByText('Spend $50.00 at the store, get the gift free.')).toBeTruthy();
    expect(screen.getByText(/only when its commission on the order covers/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /^Most off one order/ })).toBeNull();
    press('Try this cart');
    expect(await screen.findByText(/does not cover the gift/)).toBeTruthy();
    expect(sent()[0]?.[2]).toMatchObject({
      lines: [
        { id: 'goods', sellerId: 'store-1' },
        {
          id: 'gift',
          productId: 'gift-1',
          sellerId: 'store-1',
          unitPriceMinor: '1000',
          quantity: 1,
        },
      ],
    });
    fireEvent.click(screen.getByRole('switch', { name: 'The gift is in the cart' }));
    press('Try this cart');
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect((sent()[1]?.[2] as { lines: unknown[] }).lines).toHaveLength(1);
  });
});
