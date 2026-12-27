import { describe, expect, it } from 'vitest';
import type { PromotionDetail } from '../types.ts';
import {
  FORM_TYPES,
  canDuplicate,
  canEdit,
  duplicateOf,
  emptyForm,
  fieldOfPath,
  formOf,
  goodsChoices,
  isLargeCode,
  isLimited,
  needsFreshCode,
  previewDetail,
  problemsFromApi,
  problemsOf,
  requestOf,
  type FormOptions,
  type PromotionForm,
} from './promotion-form.ts';

const NOW = '2026-11-02T00:00:00Z';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
/** Two Markets: two decimals, and none with another zone. */
const AU: FormOptions = {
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
const ZZ: FormOptions = {
  ...AU,
  currency: 'JPY',
  timeZone: 'Asia/Tokyo',
  testModeOnly: false,
  gifts: true,
  returningDays: null,
  batchCodes: null,
};
const code = (patch: Partial<PromotionForm> = {}, options = AU): PromotionForm => ({
  ...emptyForm('CART_CODE', options, NOW),
  name: 'Spring',
  code: 'spring10',
  percent: '10',
  budget: '500',
  ...patch,
});
const problems = (form: PromotionForm, options = AU, spent?: string) =>
  problemsOf(form, options, options.timeZone, spent);
const saved = (patch: Partial<PromotionDetail> = {}): PromotionDetail => ({
  id: id(1),
  type: 'CART_CODE',
  name: 'Spring',
  code: 'SPRING10',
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
  startsAt: '2026-11-01T00:00:30Z',
  endsAt: '2026-11-30T00:00:00Z',
  createdAt: NOW,
  updatedAt: NOW,
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 1250, amountMinor: null },
  minSpendMinor: '6000',
  capMinor: '3000',
  maxPerOrderMinor: null,
  budgetMinor: '200000',
  budgetUse: null,
  maxTotalUses: null,
  maxUsesPerCustomer: 1,
  hours: null,
  productIds: [id(7)],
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
  ...patch,
});

describe('what fails before anything is sent', () => {
  it('asks for the name, the discount and the budget of every type', () => {
    for (const type of FORM_TYPES) {
      const found = problems(emptyForm(type, AU, NOW));
      expect(found, type).toMatchObject({ name: 'required', budget: 'required' });
    }
    expect(problems(code())).toEqual({});
  });

  it('checks the code, a percentage, amounts, counts and dates', () => {
    expect(problems(code({ code: 'a b' })).code).toBe('code');
    expect(problems(code({ percent: '101' })).percent).toBe('percent');
    expect(problems(code({ minSpend: 'ten' })).minSpend).toBe('amount');
    expect(problems(code({ totalUses: '0' })).totalUses).toBe('count');
    expect(problems(code({ endsAt: '2026-01-01T00:00' })).endsAt).toBe('before-start');
    expect(problems(code({ budget: '5.50' }, ZZ), ZZ).budget).toBe('amount');
    expect(problems(code({ budget: '9' }), AU, '1000').budget).toBe('below-spent');
  });

  it('wants each step of a tiered cart bigger than the one before', () => {
    const tiered = (tiers: PromotionForm['tiers'], kind: PromotionForm['kind'] = 'PERCENT') =>
      problems({ ...emptyForm('TIERED_CART', AU, NOW), name: 'T', budget: '100', kind, tiers });
    expect(
      tiered([
        { threshold: '50', value: '5' },
        { threshold: '100', value: '10' },
      ]),
    ).toEqual({});
    expect(
      Object.values(
        tiered([
          { threshold: '50', value: '5' },
          { threshold: '40', value: '10' },
        ]),
      ),
    ).toContain('not-increasing');
    expect(tiered([{ threshold: '50', value: '50' }], 'FIXED')['tiers.0.value']).toBe(
      'exceeds-threshold',
    );
  });

  it('refuses “sitewide” wording only when something is left out', () => {
    // The API holds the wording rule; the form places its answer on the field.
    const { problems: found } = problemsFromApi(
      [{ path: 'promotion.name', code: 'whole-site-claim' }],
      'PERCENT',
    );
    expect(found).toEqual({ name: 'whole-site-claim' });
  });
});

describe('the body', () => {
  it('is in minor units, UTC instants and the currency of the Market', () => {
    expect(requestOf(code({ minSpend: '60', endsAt: '2026-11-30T10:00' }), AU, null)).toMatchObject(
      {
        type: 'CART_CODE',
        funding: 'PLATFORM',
        code: 'SPRING10',
        reward: { kind: 'PERCENT', bps: 1000 },
        minSpendMinor: '6000',
        budgetMinor: '50000',
        testMode: true,
        startsAt: '2026-11-02T00:00:00.000Z',
        endsAt: '2026-11-30T00:00:00.000Z',
      },
    );
    expect(requestOf(code({ endsAt: '2026-11-30T09:00' }, ZZ), ZZ, null)).toMatchObject({
      budgetMinor: '500',
      testMode: false,
      endsAt: '2026-11-30T00:00:00.000Z',
    });
  });

  it('keeps in test mode only the types that wait for the tax adviser', () => {
    const options = { ...AU, testModeOnly: false, testModeTypes: ['GIFT_WITH_PURCHASE'] };
    expect(emptyForm('CART_CODE', options, NOW).testMode).toBe(false);
    expect(emptyForm('GIFT_WITH_PURCHASE', options, NOW).testMode).toBe(true);
    expect(formOf(saved({ testMode: false }), options).testMode).toBe(false);
  });

  it('never sends a field the type does not have', () => {
    const body = requestOf(
      {
        ...emptyForm('CART_DISCOUNT', AU, NOW),
        name: 'X',
        code: 'LEFTOVER',
        percent: '5',
        zones: ['z'],
      },
      AU,
      null,
    );
    for (const key of ['code', 'zones', 'segment', 'flash', 'platformSplitBps', 'tiers']) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it.each(['CART_CODE', 'BATCH_CODE'] as const)(
    'keeps a %s for one customer group with that group, edited or copied',
    (type) => {
      const segment = {
        kind: 'MANUAL_GROUP',
        minDaysSinceLastOrder: null,
        groupId: id(9),
      } as const;
      const promotion = saved({ type, segment });
      const kept = { segment: { kind: 'MANUAL_GROUP', groupId: id(9) } };
      expect(requestOf(formOf(promotion, AU), AU, promotion)).toMatchObject(kept);
      expect(requestOf(duplicateOf(promotion, AU, NOW, 'Copy'), AU, null)).toMatchObject(kept);
    },
  );

  it('opens a code to everybody again when the group is turned off, and keeps the pick', () => {
    const segment = { kind: 'MANUAL_GROUP', minDaysSinceLastOrder: null, groupId: id(9) } as const;
    const open = { ...formOf(saved({ segment }), AU), segment: 'RETURNING_CUSTOMER' } as const;
    expect(open.groupId).toBe(id(9));
    expect(problemsOf({ ...open, groupId: '' }, AU, AU.timeZone)).not.toHaveProperty('groupId');
    expect(requestOf(open, AU, saved({ segment }))).not.toHaveProperty('segment');
  });

  it('gives a saved promotion back unchanged when nothing was edited', () => {
    const promotion = saved({ specialCampaign: true });
    const body = requestOf(formOf(promotion, AU), AU, promotion);
    expect(body).toMatchObject({
      // The seconds the field cannot show are kept.
      startsAt: promotion.startsAt,
      endsAt: promotion.endsAt,
      reward: { kind: 'PERCENT', bps: 1250 },
      minSpendMinor: '6000',
      capMinor: '3000',
      budgetMinor: '200000',
      maxUsesPerCustomer: 1,
      productIds: [id(7)],
      specialCampaign: true,
    });
  });
});

describe('the goods it is for', () => {
  it('offers a type only what the API takes for it', () => {
    expect(goodsChoices('CART_CODE')).toEqual([
      'ALL',
      'PRODUCT',
      'CATEGORY',
      'BRAND',
      'COLLECTION',
    ]);
    expect(goodsChoices('FLASH_SALE')).not.toContain('ALL');
    expect(goodsChoices('CO_FUNDED_CAMPAIGN')).not.toContain('COLLECTION');
    expect(goodsChoices('FREE_SHIPPING')).toEqual(['ALL', 'PRODUCT']);
  });

  it('sends the picks of the chosen kind only', () => {
    const form = code({ goods: 'CATEGORY', productIds: [id(7)], categoryIds: [id(8)] });
    expect(requestOf(form, AU, null)).toMatchObject({
      productIds: [],
      categoryIds: [id(8)],
      brandIds: [],
      collectionIds: [],
    });
    expect(requestOf({ ...form, goods: 'ALL' }, AU, null)).toMatchObject({
      productIds: [],
      categoryIds: [],
    });
  });

  it('never saves a chosen kind with nothing picked, which would be every product', () => {
    expect(problems(code({ goods: 'BRAND', productIds: [id(7)] }))).toEqual({
      brandIds: 'goods-BRAND',
    });
    expect(problems(code({ goods: 'BRAND', brandIds: [id(9)] }))).toEqual({});
  });

  it('opens a saved promotion on its own kind', () => {
    const brands = saved({ productIds: [], brandIds: [id(9)] });
    const form = formOf(brands, AU);
    expect(form.goods).toBe('BRAND');
    expect(isLimited(form)).toBe(true);
    expect(requestOf(form, AU, brands)).toMatchObject({ productIds: [], brandIds: [id(9)] });
    expect(formOf(saved({ productIds: [] }), AU).goods).toBe('ALL');
  });

  it('places a refused collection on its field', () => {
    expect(
      problemsFromApi([{ path: 'promotion.collectionIds.1', code: 'not-hand-picked' }], 'PERCENT'),
    ).toEqual({ problems: { collectionIds: 'not-hand-picked' }, unplaced: false });
  });
});

describe('edit and duplicate', () => {
  it('are for the platform’s own promotions of a type made here', () => {
    const seller = { id: id(5), storeName: 'Shop' };
    expect(canEdit({ type: 'CART_CODE', seller: null, status: 'PAUSED' })).toBe(true);
    expect(canEdit({ type: 'CART_CODE', seller: null, status: 'REJECTED' })).toBe(false);
    expect(canEdit({ type: 'SELLER_SALE', seller, status: 'ACTIVE' })).toBe(false);
    expect(canEdit({ type: 'REFERRAL', seller: null, status: 'ACTIVE' })).toBe(false);
    expect(canDuplicate({ type: 'CART_CODE', seller: null })).toBe(true);
    expect(canDuplicate({ type: 'FLASH_SALE', seller })).toBe(false);
  });

  it('copies everything but the code and the dates', () => {
    expect(duplicateOf(saved(), AU, NOW, 'Copy of Spring')).toMatchObject({
      name: 'Copy of Spring',
      code: '',
      percent: '12.5',
      startsAt: '2026-11-02T10:00',
      endsAt: '',
      productIds: [id(7)],
    });
  });
});

describe('the warnings', () => {
  it('calls a code large above the Market’s level, as a share of the smallest cart', () => {
    expect(isLargeCode(code({ percent: '10' }), AU)).toBe(false);
    expect(isLargeCode(code({ percent: '10.5' }), AU)).toBe(true);
    expect(isLargeCode(code({ kind: 'FIXED', amount: '5', minSpend: '50' }), AU)).toBe(false);
    expect(isLargeCode(code({ kind: 'FIXED', amount: '6', minSpend: '50' }), AU)).toBe(true);
    expect(isLargeCode(code({ kind: 'FIXED', amount: '5' }), AU)).toBe(true);
    expect(isLargeCode({ ...code({ percent: '50' }), type: 'CART_DISCOUNT' }, AU)).toBe(false);
  });

  it('says a fresh code is needed when more platform money is at stake than the limit', () => {
    expect(needsFreshCode(code({ budget: '1000' }), AU, null)).toBe(false);
    expect(needsFreshCode(code({ budget: '1000.01' }), AU, null)).toBe(true);
    const campaign = {
      ...code({ budget: '1500', split: '50' }),
      type: 'CO_FUNDED_CAMPAIGN' as const,
    };
    expect(needsFreshCode(campaign, AU, null)).toBe(false);
    // The saved budget was approved already.
    expect(needsFreshCode(code({ budget: '2000' }), AU, saved())).toBe(false);
    expect(needsFreshCode(code({ budget: '2001' }), AU, saved())).toBe(true);
  });
});

describe('the answers and the summary', () => {
  it('finds the field of a path, and tells when one has none', () => {
    expect(fieldOfPath('reward.bps', 'PERCENT')).toBe('percent');
    expect(fieldOfPath('reward', 'FIXED')).toBe('amount');
    expect(fieldOfPath('promotion.tiers.2.reward.bps', 'PERCENT')).toBe('tiers.2.value');
    expect(fieldOfPath('productIds.4', 'PERCENT')).toBe('productIds');
    expect(
      problemsFromApi(
        [
          { path: 'capMinor', code: 'odd' },
          { path: 'funding', code: 'value' },
        ],
        'PERCENT',
      ),
    ).toEqual({ problems: { cap: 'value' }, unplaced: true });
  });

  it('has a summary as soon as the discount is filled in', () => {
    expect(previewDetail(code({ percent: '' }), AU, AU.timeZone)).toBeNull();
    expect(previewDetail(code({ name: '', budget: '' }), AU, AU.timeZone)).toMatchObject({
      reward: { kind: 'PERCENT', bps: 1000, amountMinor: null },
      budgetMinor: null,
    });
  });
});

describe('the hours it runs in', () => {
  const hours = { weekdays: [2], from: '18:00', until: '21:00', timeZone: 'Australia/Brisbane' };

  it('go back as they were saved, and null when they are turned off', () => {
    const form = formOf(saved({ hours }), AU);
    expect(requestOf(form, AU, null)).toMatchObject({
      hours: { weekdays: [2], from: '18:00', until: '21:00' },
    });
    const off = { ...form, hours: { ...form.hours, limited: false } };
    expect(requestOf(off, AU, null)).toMatchObject({ hours: null });
  });

  it('are neither checked nor sent for a flash sale', () => {
    const form = {
      ...formOf(saved({ hours }), AU),
      type: 'FLASH_SALE' as const,
      hours: { limited: true, weekdays: [], from: '', until: '' },
    };
    expect(requestOf(form, AU, null)).not.toHaveProperty('hours');
    expect(problems(form)).not.toHaveProperty('hours');
  });

  it('take their message from the code the API names', () => {
    expect(
      problemsFromApi([{ path: 'promotion.hours.until', code: 'same-time' }], 'PERCENT'),
    ).toEqual({ problems: { hours: 'same-time' }, unplaced: false });
  });
});

describe('a gift with purchase', () => {
  const gift = (patch: Partial<PromotionForm> = {}, options = AU): PromotionForm => ({
    ...emptyForm('GIFT_WITH_PURCHASE', options, NOW),
    name: 'Free dates',
    giftProductId: id(9),
    amount: '10',
    minSpend: '50',
    sellerIds: [id(5)],
    budget: '500',
    ...patch,
  });

  it('asks for the gift, its units, its price, the spend and exactly one store', () => {
    expect(problems(gift())).toEqual({});
    expect(
      problems(
        gift({ giftProductId: '', giftUnits: '11', amount: '', minSpend: '', sellerIds: [] }),
      ),
    ).toEqual({
      giftProductId: 'gift',
      giftUnits: 'gift-units',
      amount: 'required',
      minSpend: 'required',
      sellerIds: 'one-store',
    });
    expect(problems(gift({ sellerIds: [id(5), id(6)] })).sellerIds).toBe('one-store');
    expect(problems(gift({ giftUnits: '2', budget: '19.99' })).budget).toBe('below-one-gift');
    expect(problems(gift({ giftUnits: '2', amount: '300', budget: '599' }, ZZ), ZZ).budget).toBe(
      'below-one-gift',
    );
  });

  it('sends the gift and never a limit per order, and says it in the summary', () => {
    const form = gift({ giftUnits: '2', maxPerOrder: '5' });
    const body = requestOf(form, AU, null);
    expect(body).toMatchObject({
      funding: 'PLATFORM',
      giftProductId: id(9),
      getQty: 2,
      minSpendMinor: '5000',
      reward: { kind: 'FIXED', amountMinor: '1000' },
      sellerIds: [id(5)],
    });
    expect(body).not.toHaveProperty('maxPerOrderMinor');
    expect(previewDetail(form, AU, AU.timeZone)).toMatchObject({
      giftProductId: id(9),
      getQty: 2,
      minSpendMinor: '5000',
    });
    expect(previewDetail(gift({ minSpend: '' }), AU, AU.timeZone)).toBeNull();
  });

  it('opens a saved gift as it was, and places what the API refuses', () => {
    const stored = saved({
      type: 'GIFT_WITH_PURCHASE',
      code: null,
      giftProductId: id(9),
      getQty: 2,
      reward: { kind: 'FIXED', bps: null, amountMinor: '1000' },
    });
    expect(formOf(stored, AU)).toMatchObject({
      giftProductId: id(9),
      giftUnits: '2',
      kind: 'FIXED',
      amount: '10.00',
    });
    const fields = [
      { path: 'getQty', code: 'value' },
      { path: 'sellerIds', code: 'one-store' },
      { path: 'budgetMinor', code: 'below-one-gift' },
    ];
    expect(problemsFromApi(fields, 'FIXED')).toEqual({
      problems: { giftUnits: 'value', sellerIds: 'one-store', budget: 'below-one-gift' },
      unplaced: false,
    });
  });
});
