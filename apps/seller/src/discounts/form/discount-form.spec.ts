import { describe, expect, it } from 'vitest';
import type { DiscountDetail, FormOptions } from '../types.ts';
import {
  FORM_TYPES,
  approvalOf,
  canDuplicate,
  canEdit,
  duplicateOf,
  emptyForm,
  formOf,
  previewTerms,
  problemsFromApi,
  problemsOf,
  requestOf,
  zoneOf,
  type DiscountForm,
  type FormType,
} from './discount-form.ts';

const NOW = '2026-12-24T00:00:00Z';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
/** Two Markets: two decimals, and none with another zone and other limits. */
const AU: FormOptions = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  hoursTimeZone: 'Australia/Brisbane',
  sellerMaxDiscountBps: 7000,
  approvalAboveBps: 5000,
  newSeller: false,
  newSellerDays: 30,
  activeCount: 1,
  maxActive: 20,
  gifts: true,
};
const ZZ: FormOptions = {
  ...AU,
  currency: 'JPY',
  timeZone: 'Asia/Tokyo',
  hoursTimeZone: 'Asia/Tokyo',
  sellerMaxDiscountBps: 4000,
  approvalAboveBps: 2000,
};
const form = (type: FormType, patch: Partial<DiscountForm> = {}, options = AU): DiscountForm => ({
  ...emptyForm(type, options.timeZone, NOW),
  name: 'Spring',
  ...patch,
});
const problems = (value: DiscountForm, options = AU, spent?: string) =>
  problemsOf(value, options, options.timeZone, spent);
const saved = (patch: Partial<DiscountDetail> = {}): DiscountDetail => ({
  id: id(1),
  type: 'CART_CODE',
  name: 'Spring',
  code: 'SPRING10',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  rejection: null,
  combinable: true,
  startsAt: '2026-12-01T00:00:30Z',
  endsAt: '2026-12-30T00:00:00Z',
  createdAt: NOW,
  updatedAt: NOW,
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 1250, amountMinor: null },
  minSpendMinor: '6000',
  capMinor: '3000',
  maxPerOrderMinor: null,
  budgetMinor: '200000',
  budgetUse: null,
  spentMinor: '1000',
  usesCount: 3,
  maxTotalUses: null,
  maxUsesPerCustomer: 1,
  hours: null,
  productIds: [id(7)],
  categoryIds: [],
  brandIds: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  ...patch,
});

describe('what fails before anything is sent', () => {
  it('asks every type for its name and its discount', () => {
    for (const type of FORM_TYPES) {
      const found = problems({ ...emptyForm(type, AU.timeZone, NOW), name: '' });
      expect(found.name, type).toBe('required');
      expect(Object.keys(found).length, type).toBeGreaterThan(1);
    }
  });

  it('checks a code, a percentage, amounts in the currency, counts and dates', () => {
    const code = { code: 'spring10', percent: '10' };
    expect(problems(form('CART_CODE', code))).toEqual({});
    expect(problems(form('CART_CODE', { ...code, code: 'a b' })).code).toBe('code');
    expect(problems(form('CART_CODE', { ...code, percent: '101' })).percent).toBe('percent');
    expect(problems(form('CART_CODE', { ...code, minSpend: 'ten' })).minSpend).toBe('amount');
    expect(problems(form('CART_CODE', { ...code, totalUses: '0' })).totalUses).toBe('count');
    expect(problems(form('CART_CODE', { ...code, endsAt: '2020-01-01T00:00' })).endsAt).toBe(
      'before-start',
    );
    expect(problems(form('CART_CODE', { ...code, budget: '9' }), AU, '1000').budget).toBe(
      'below-spent',
    );
    expect(problems(form('CART_CODE', { ...code, budget: '5.50' }, ZZ), ZZ).budget).toBe('amount');
  });

  it('refuses more than the Market lets a seller give, per Market', () => {
    const sale = { percent: '45', productIds: [id(7)] };
    expect(problems(form('SELLER_SALE', sale))).toEqual({});
    expect(problems(form('SELLER_SALE', sale, ZZ), ZZ).percent).toBe('exceeds-seller-maximum');
  });

  it('wants products for a sale, and two products with a quantity each for a bundle', () => {
    expect(problems(form('SELLER_SALE', { percent: '10' })).productIds).toBe('products');
    const one = { productId: id(1), quantity: '1' };
    expect(problems(form('BUNDLE', { percent: '10', bundle: [one] })).bundle).toBe('bundle');
    const zero = problems(
      form('BUNDLE', { percent: '10', bundle: [one, { productId: id(2), quantity: '0' }] }),
    );
    expect(zero.bundle).toBeUndefined();
    expect(zero.bundleQuantity).toBe('units');
  });

  it('takes up to 1,000 units in a rule, as the API does, and any number of uses', () => {
    const buy = { buyQty: '1001', getQty: '1000', repeats: '1001', totalUses: '5000' };
    const found = problems(form('BUY_X_GET_Y', { ...buy, productIds: [id(7)] }));
    expect(found).toEqual({ buyQty: 'units', repeats: 'units' });
    const set = { groupQty: '1001', groupPrice: '10', productIds: [id(7)] };
    expect(problems(form('MULTI_BUY', set)).groupQty).toBe('units');
    expect(problems(form('MULTI_BUY', { ...set, groupQty: '1' })).groupQty).toBe('two');
  });

  it('wants an end and a number of units for a flash sale', () => {
    expect(problems(form('FLASH_SALE', { percent: '10', productIds: [id(7)] }))).toMatchObject({
      endsAt: 'required',
      unitLimit: 'required',
    });
  });
});

describe('whether Mondapac checks it first', () => {
  it('is every discount of a new seller, and a percentage above the Market’s threshold', () => {
    const at = (percent: string, options = AU) =>
      approvalOf(form('CART_DISCOUNT', { percent }, options), options);
    expect(at('50')).toBeNull();
    expect(at('50.01')).toBe('HIGH_DISCOUNT');
    expect(at('20', ZZ)).toBeNull();
    expect(at('21', ZZ)).toBe('HIGH_DISCOUNT');
    expect(at('5', { ...AU, newSeller: true })).toBe('NEW_SELLER');
  });
});

describe('what is sent', () => {
  it('sends minor units, basis points, instants of the zone and only the terms of the type', () => {
    const body = requestOf(
      form('CART_CODE', {
        code: ' spring10 ',
        percent: '12.5',
        minSpend: '60',
        startsAt: '2026-12-25T09:00',
      }),
      AU,
      AU.timeZone,
      null,
    );
    expect(body).toMatchObject({
      type: 'CART_CODE',
      funding: 'SELLER',
      name: 'Spring',
      code: 'SPRING10',
      reward: { kind: 'PERCENT', bps: 1250 },
      minSpendMinor: '6000',
      startsAt: '2026-12-24T23:00:00Z',
    });
    // The seller is the session's, and the platform's own terms are not a seller's to send.
    for (const key of ['ownerSellerId', 'sellerIds', 'platformSplitBps', 'testMode']) {
      expect(body, key).not.toHaveProperty(key);
    }
  });

  it('keeps the exact start of a saved discount that was not touched', () => {
    const detail = saved();
    const body = requestOf(formOf(detail, AU.timeZone), AU, AU.timeZone, detail);
    expect(body.startsAt).toBe('2026-12-01T00:00:30Z');
    expect(body.endsAt).toBe('2026-12-30T00:00:00Z');
    expect(body.capMinor).toBe('3000');
  });
});

describe('edit and duplicate', () => {
  it('is only for the types of this form and the states that can still change', () => {
    expect(canEdit({ type: 'CART_CODE', status: 'ACTIVE' })).toBe(true);
    expect(canEdit({ type: 'CART_CODE', status: 'REJECTED' })).toBe(false);
    expect(canEdit({ type: 'CASHBACK', status: 'ACTIVE' })).toBe(false);
    expect(canDuplicate({ type: 'BUNDLE' })).toBe(true);
    expect(canDuplicate({ type: 'CUSTOMER_GROUP' })).toBe(false);
  });

  it('copies the terms without the code, from now and with no end', () => {
    const copy = duplicateOf(saved(), AU.timeZone, NOW, 'Copy of Spring');
    expect(copy).toMatchObject({ name: 'Copy of Spring', code: '', endsAt: '', percent: '12.5' });
    expect(copy.startsAt).toBe('2026-12-24T10:00');
  });

  it('types a flash sale in the zone it was made in, others in the seller’s, else the Market’s', () => {
    expect(zoneOf(AU, 'Australia/Perth', null)).toBe('Australia/Perth');
    expect(zoneOf(AU, null, null)).toBe('Australia/Brisbane');
    expect(
      zoneOf(
        AU,
        'Australia/Perth',
        saved({ type: 'FLASH_SALE', flash: { unitLimit: 5, timeZone: 'Australia/Sydney' } }),
      ),
    ).toBe('Australia/Sydney');
  });
});

describe('the summary and what the API refuses', () => {
  it('has no terms while the rule is wrong', () => {
    expect(previewTerms(form('CART_DISCOUNT'), AU, AU.timeZone)).toBeNull();
    expect(previewTerms(form('CART_DISCOUNT', { percent: '10' }), AU, AU.timeZone)?.reward).toEqual(
      { kind: 'PERCENT', bps: 1000, amountMinor: null },
    );
  });

  it('puts an API error on its field, and says when the form has no such field', () => {
    expect(
      problemsFromApi([{ path: 'reward.bps', code: 'exceeds-seller-maximum' }], 'PERCENT'),
    ).toEqual({ problems: { percent: 'exceeds-seller-maximum' }, unplaced: false });
    expect(problemsFromApi([{ path: 'promotion.name', code: 'odd' }], 'PERCENT').problems).toEqual({
      name: 'value',
    });
    expect(problemsFromApi([{ path: 'somewhere', code: 'odd' }], 'FIXED').unplaced).toBe(true);
  });
});

describe('the hours it runs in', () => {
  const hours = { weekdays: [2], from: '18:00', until: '21:00', timeZone: 'Australia/Brisbane' };

  it('go back as they were saved, and null when they are turned off', () => {
    const form = formOf(saved({ hours }), 'Australia/Brisbane');
    expect(requestOf(form, AU, 'Australia/Brisbane', null)).toMatchObject({
      hours: { weekdays: [2], from: '18:00', until: '21:00' },
    });
    const off = { ...form, hours: { ...form.hours, limited: false } };
    expect(requestOf(off, AU, 'Australia/Brisbane', null)).toMatchObject({ hours: null });
  });

  it('are neither checked nor sent for a flash sale', () => {
    const form = {
      ...formOf(saved({ hours }), 'Australia/Brisbane'),
      type: 'FLASH_SALE' as const,
      hours: { limited: true, weekdays: [], from: '', until: '' },
    };
    expect(requestOf(form, AU, 'Australia/Brisbane', null)).not.toHaveProperty('hours');
    expect(problemsOf(form, AU, 'Australia/Brisbane')).not.toHaveProperty('hours');
  });

  it('take their message from the code the API names', () => {
    expect(
      problemsFromApi([{ path: 'promotion.hours.until', code: 'same-time' }], 'PERCENT'),
    ).toEqual({ problems: { hours: 'same-time' }, unplaced: false });
  });
});

describe('a gift with purchase', () => {
  const GIFT = id(9);
  const gift = (patch: Partial<DiscountForm> = {}, options = AU) =>
    form(
      'GIFT_WITH_PURCHASE',
      { giftProductId: GIFT, amount: '10', minSpend: '50', ...patch },
      options,
    );

  it('asks for the gift, its units, its highest price and the minimum spend', () => {
    expect(problems(gift())).toEqual({});
    expect(problems(gift({ giftProductId: '', getQty: '', amount: '', minSpend: '' }))).toEqual({
      giftProductId: 'gift',
      getQty: 'required',
      amount: 'required',
      minSpend: 'required',
    });
    expect(problems(gift({ getQty: '11' })).getQty).toBe('gift-units');
    expect(problems(gift({ getQty: '2', budget: '19.99' })).budget).toBe('below-one-gift');
  });

  it('sends the gift and never a limit per order', () => {
    const body = requestOf(gift({ getQty: '2', maxPerOrder: '5' }), AU, AU.timeZone, null);
    expect(body).toMatchObject({
      giftProductId: GIFT,
      getQty: 2,
      minSpendMinor: '5000',
      reward: { kind: 'FIXED', amountMinor: '1000' },
      productIds: [],
    });
    expect(body).not.toHaveProperty('maxPerOrderMinor');
  });

  it('reads its share of the smallest cart as the API does, per Market', () => {
    // 10 of 60 is 16.67%; 60 of 110 is 54.55%; 130 of 180 is 72.23%, rounded up.
    expect(approvalOf(gift(), AU)).toBeNull();
    expect(approvalOf(gift({ amount: '60' }), AU)).toBe('HIGH_DISCOUNT');
    expect(problems(gift({ amount: '130' })).amount).toBe('gift-share');
    expect(approvalOf(gift({ amount: '1000', minSpend: '3000' }, ZZ), ZZ)).toBe('HIGH_DISCOUNT');
    expect(problems(gift({ amount: '2001', minSpend: '3000' }, ZZ), ZZ).amount).toBe('gift-share');
  });

  it('opens a saved gift as it was, and puts an API error on its field', () => {
    const stored = saved({
      type: 'GIFT_WITH_PURCHASE',
      code: null,
      giftProductId: GIFT,
      getQty: 2,
      reward: { kind: 'FIXED', bps: null, amountMinor: '1000' },
      minSpendMinor: '5000',
    });
    expect(formOf(stored, AU.timeZone)).toMatchObject({
      giftProductId: GIFT,
      getQty: '2',
      kind: 'FIXED',
      amount: '10.00',
      minSpend: '50.00',
    });
    const fields = [
      { path: 'giftProductId', code: 'required' },
      { path: 'reward.amountMinor', code: 'exceeds-seller-maximum' },
      { path: 'budgetMinor', code: 'below-one-gift' },
    ];
    expect(problemsFromApi(fields, 'FIXED')).toEqual({
      problems: { giftProductId: 'required', amount: 'gift-share', budget: 'below-one-gift' },
      unplaced: false,
    });
  });
});
