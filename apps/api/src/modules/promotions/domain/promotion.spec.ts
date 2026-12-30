import {
  approvalReason,
  approvalRewardOf,
  checkDraft,
  layerOf,
  needsFreshSecondFactor,
  parseDraft,
  platformExposure,
  platformShareBps,
  promisesWholeSite,
  PROMOTION_TAX_TOPICS,
  withMarketDefaults,
  type PromotionDraft,
  type PromotionRules,
  taxAllows,
} from './promotion';

const AU_RULES: PromotionRules = {
  sellerMaxDiscountBps: 7000,
  priorApprovalDiscountBps: 5000,
  newSellerDays: 30,
  platformBudgetStepUpMinor: 200000n,
  giftWithPurchase: true,
  customerGroupReturningDays: 60,
  referral: {
    maxRewardMinor: 2000n,
    maxRewardedPerReferrer: 10,
    qualifyWithinDays: 30,
    codeLength: 12,
    alphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  },
  cashback: { maxBps: 1000, maxCapMinor: 5000n, sellerMinBps: 100 },
};
// The synthetic Market: other limits, and every tax answer in.
const ZZ_RULES: PromotionRules = {
  sellerMaxDiscountBps: 5000,
  priorApprovalDiscountBps: 4000,
  newSellerDays: 14,
  platformBudgetStepUpMinor: 300000n,
  openTopics: new Set(PROMOTION_TAX_TOPICS),
  giftWithPurchase: true,
  customerGroupReturningDays: 45,
  referral: {
    maxRewardMinor: 1500n,
    maxRewardedPerReferrer: 5,
    qualifyWithinDays: 14,
    codeLength: 12,
    alphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ2345678901',
  },
  cashback: { maxBps: 500, maxCapMinor: 3000n, sellerMinBps: 50 },
};

const PRODUCT = '01990000-0000-7000-8000-000000001001';
const SELLER = '01990000-0000-7000-8000-0000000005e1';

const rawSale = (over: Record<string, unknown> = {}) => ({
  type: 'SELLER_SALE',
  name: 'Winter sale',
  funding: 'SELLER',
  startsAt: '2026-11-01T00:00:00Z',
  reward: { kind: 'PERCENT', bps: 2000 },
  productIds: [PRODUCT],
  ...over,
});

function parsed(raw: unknown): PromotionDraft {
  const result = parseDraft(raw);
  if (!result.ok) throw new Error(`parse failed: ${JSON.stringify(result.error)}`);
  return result.value;
}

const seller = { kind: 'seller', sellerId: SELLER } as never;
const platform = { kind: 'platform' } as const;

describe('parseDraft', () => {
  it('reads a seller sale', () => {
    const draft = parsed(rawSale({ capMinor: '3000', budgetMinor: '100000', code: undefined }));
    expect(draft).toMatchObject({
      type: 'SELLER_SALE',
      name: 'Winter sale',
      combinable: true,
      testMode: false,
      specialCampaign: false,
      reward: { kind: 'PERCENT', bps: 2000 },
      capMinor: 3000n,
      budgetMinor: 100000n,
      productIds: [PRODUCT],
    });
  });

  it('normalises a code to upper case', () => {
    const draft = parsed(rawSale({ type: 'CART_CODE', code: ' welcome-10 ', productIds: [] }));
    expect(draft.code).toBe('WELCOME-10');
  });

  it('reports paths and codes only, never the value', () => {
    const result = parseDraft({
      type: 'NOPE',
      name: '',
      funding: 'SELLER',
      startsAt: 'yesterday',
      reward: { kind: 'FIXED', amountMinor: '12.5' },
      budgetMinor: '-1',
      productIds: ['not-an-id'],
      zones: ['bad zone'],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual(
      expect.arrayContaining([
        { path: 'type', code: 'value' },
        { path: 'name', code: 'value' },
        { path: 'startsAt', code: 'value' },
        { path: 'reward.amountMinor', code: 'value' },
        { path: 'budgetMinor', code: 'value' },
        { path: 'productIds.0', code: 'value' },
        { path: 'zones.0', code: 'value' },
      ]),
    );
    expect(JSON.stringify(result.error)).not.toContain('12.5');
  });

  it('takes the joiners of Persian and Hindi in a name, but no other hidden character', () => {
    const cashback = 'کش\u200Cبک ویژه';
    const parsed = parseDraft(rawSale({ name: cashback }));
    expect(parsed.ok && parsed.value.name).toBe(cashback);
    for (const name of ['\u200C', ' \u200D \u200C', 'Sale\u202E', 'Sale\u2068', 'Sale\u200B']) {
      expect(parseDraft(rawSale({ name }))).toMatchObject({ ok: false });
    }
  });

  it('refuses a body that is not an object and an over-long name', () => {
    expect(parseDraft([])).toEqual({ ok: false, error: [{ path: '', code: 'type' }] });
    const long = parseDraft(rawSale({ name: 'x'.repeat(121) }));
    expect(long.ok).toBe(false);
  });

  it('refuses a fraction or a number sent for an amount, and too many targets', () => {
    expect(parseDraft(rawSale({ capMinor: 30 })).ok).toBe(false);
    const many = Array.from({ length: 501 }, () => PRODUCT);
    expect(parseDraft(rawSale({ productIds: many })).ok).toBe(false);
  });
});

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)('checkDraft in market %s', (_code, rules) => {
  const codes = (draft: PromotionDraft, owner: Parameters<typeof checkDraft>[1]) =>
    checkDraft(draft, owner, rules).map((i) => `${i.path}:${i.code}`);

  it('accepts a seller sale within the seller maximum', () => {
    expect(codes(parsed(rawSale()), seller)).toEqual([]);
  });

  it('refuses a seller discount above the Market maximum', () => {
    const over = rules.sellerMaxDiscountBps + 1;
    expect(codes(parsed(rawSale({ reward: { kind: 'PERCENT', bps: over } })), seller)).toEqual([
      'reward.bps:exceeds-seller-maximum',
    ]);
    expect(
      codes(
        parsed(rawSale({ reward: { kind: 'PERCENT', bps: rules.sellerMaxDiscountBps } })),
        seller,
      ),
    ).toEqual([]);
  });

  it('keeps a seller to its own money and own kinds of promotion', () => {
    expect(codes(parsed(rawSale({ funding: 'PLATFORM' })), seller)).toContain(
      'funding:seller-money-only',
    );
    expect(
      codes(parsed(rawSale({ type: 'FREE_SHIPPING', minSpendMinor: '5000' })), seller),
    ).toContain('type:not-allowed');
    expect(codes(parsed(rawSale({ specialCampaign: true })), seller)).toContain(
      'specialCampaign:not-allowed',
    );
    expect(codes(parsed(rawSale({ productIds: [] })), seller)).toContain('productIds:required');
  });

  it('wants a code on a code promotion and nowhere else', () => {
    expect(codes(parsed(rawSale({ type: 'CART_CODE', productIds: [] })), seller)).toContain(
      'code:required',
    );
    expect(codes(parsed(rawSale({ code: 'SALE-2026' })), seller)).toContain('code:not-allowed');
  });

  it('wants a total budget on a platform promotion and a split on a co-funded one', () => {
    const base = {
      type: 'CART_DISCOUNT',
      funding: 'PLATFORM',
      productIds: [],
      testMode: true,
    };
    expect(codes(parsed(rawSale({ ...base })), platform)).toContain('budgetMinor:required');
    expect(codes(parsed(rawSale({ ...base, budgetMinor: '100000' })), platform)).toEqual([]);
    const co = { ...base, type: 'CO_FUNDED_CAMPAIGN', funding: 'CO_FUNDED', budgetMinor: '100000' };
    expect(codes(parsed(rawSale(co)), platform)).toContain('platformSplitBps:required');
    expect(codes(parsed(rawSale({ ...co, platformSplitBps: 5000 })), platform)).toEqual([]);
    expect(
      codes(parsed(rawSale({ ...base, budgetMinor: '1', platformSplitBps: 5000 })), platform),
    ).toContain('platformSplitBps:not-allowed');
  });

  it('holds the seller share of a co-funded percent reward to the seller maximum', () => {
    const co = {
      type: 'CO_FUNDED_CAMPAIGN',
      funding: 'CO_FUNDED',
      productIds: [],
      budgetMinor: '100000',
      testMode: true,
    };
    // The seller pays (10000 - split) / 10000 of the discount: 90 % x 100 % is far over the maximum.
    expect(
      codes(
        parsed(rawSale({ ...co, platformSplitBps: 1000, reward: { kind: 'PERCENT', bps: 10000 } })),
        platform,
      ),
    ).toContain('reward.bps:exceeds-seller-maximum');
    // At the boundary it is accepted: a full discount with the platform paying the rest of the
    // maximum leaves the seller exactly the maximum.
    const max = rules.sellerMaxDiscountBps;
    const full = { kind: 'PERCENT', bps: 10000 };
    expect(
      codes(parsed(rawSale({ ...co, platformSplitBps: 10000 - max, reward: full })), platform),
    ).not.toContain('reward.bps:exceeds-seller-maximum');
    expect(
      codes(parsed(rawSale({ ...co, platformSplitBps: 10000 - max - 1, reward: full })), platform),
    ).toContain('reward.bps:exceeds-seller-maximum');
  });

  it('keeps platform money in test mode until the tax ruling is confirmed in the Market', () => {
    const live = rawSale({
      type: 'CART_DISCOUNT',
      funding: 'PLATFORM',
      productIds: [],
      budgetMinor: '100000',
      testMode: false,
    });
    expect(codes(parsed(live), platform).includes('testMode:required')).toBe(
      !taxAllows(rules, 'platform-discounts'),
    );
    expect(codes(parsed({ ...live, testMode: true }), platform)).toEqual([]);
  });

  it('wants a spend threshold on free shipping, platform-funded', () => {
    const shipping = {
      type: 'FREE_SHIPPING',
      funding: 'PLATFORM',
      productIds: [],
      budgetMinor: '100000',
      testMode: true,
      reward: { kind: 'PERCENT', bps: 10000 },
      zones: ['Z1'],
    };
    expect(codes(parsed(rawSale(shipping)), platform)).toContain('minSpendMinor:required');
    expect(codes(parsed(rawSale({ ...shipping, minSpendMinor: '5000' })), platform)).toEqual([]);
  });

  it('refuses an end before the start', () => {
    expect(codes(parsed(rawSale({ endsAt: '2026-10-01T00:00:00Z' })), seller)).toContain(
      'endsAt:before-start',
    );
  });
});

describe('layers and funding', () => {
  it('maps types and owners to layers', () => {
    expect(layerOf('SELLER_SALE', 'seller')).toBe('ITEM');
    expect(layerOf('CO_FUNDED_CAMPAIGN', platform)).toBe('ITEM');
    expect(layerOf('CART_DISCOUNT', 'seller')).toBe('SELLER_CART');
    expect(layerOf('CART_CODE', platform)).toBe('PLATFORM_CART');
    expect(layerOf('FIRST_ORDER', platform)).toBe('PLATFORM_CART');
    expect(layerOf('FREE_SHIPPING', platform)).toBe('SHIPPING');
  });

  it('derives the platform share', () => {
    expect(platformShareBps('SELLER', null)).toBe(0);
    expect(platformShareBps('PLATFORM', null)).toBe(10000);
    expect(platformShareBps('CO_FUNDED', 3000)).toBe(3000);
  });
});

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)('approvalReason in market %s', (_code, rules) => {
  const pct = (bps: number) => ({ kind: 'PERCENT', bps }) as const;

  it('lets an established seller go live with a moderate discount', () => {
    expect(
      approvalReason({ sellerActiveDays: rules.newSellerDays, reward: pct(1000) }, rules),
    ).toBeNull();
    expect(
      approvalReason({ sellerActiveDays: 400, reward: pct(rules.priorApprovalDiscountBps) }, rules),
    ).toBeNull();
  });

  it('asks for approval from a new seller or an unknown age', () => {
    expect(
      approvalReason({ sellerActiveDays: rules.newSellerDays - 1, reward: pct(100) }, rules),
    ).toBe('NEW_SELLER');
    expect(approvalReason({ sellerActiveDays: null, reward: pct(100) }, rules)).toBe('NEW_SELLER');
  });

  it('asks for approval above the discount threshold', () => {
    expect(
      approvalReason(
        { sellerActiveDays: 400, reward: pct(rules.priorApprovalDiscountBps + 1) },
        rules,
      ),
    ).toBe('HIGH_DISCOUNT');
  });
});

describe('needsFreshSecondFactor', () => {
  const draft = (over: Partial<PromotionDraft> = {}) => ({
    funding: 'PLATFORM' as const,
    platformSplitBps: null,
    budgetMinor: 200000n,
    specialCampaign: false,
    testMode: false,
    ...over,
  });

  it('is not needed at or below the threshold', () => {
    expect(needsFreshSecondFactor(null, draft(), AU_RULES)).toBe(false);
  });

  it('is needed for a new platform budget above the threshold, and when a budget grows past it', () => {
    expect(needsFreshSecondFactor(null, draft({ budgetMinor: 200001n }), AU_RULES)).toBe(true);
    expect(
      needsFreshSecondFactor(
        draft({ budgetMinor: 150000n }),
        draft({ budgetMinor: 250000n }),
        AU_RULES,
      ),
    ).toBe(true);
  });

  it('is not needed when an edit leaves a large budget as it was or lowers it', () => {
    const big = draft({ budgetMinor: 500000n });
    expect(needsFreshSecondFactor(big, big, AU_RULES)).toBe(false);
    expect(needsFreshSecondFactor(big, draft({ budgetMinor: 400000n }), AU_RULES)).toBe(false);
  });

  it('counts only the platform share of a co-funded budget', () => {
    const co = draft({ funding: 'CO_FUNDED', platformSplitBps: 2500, budgetMinor: 600000n });
    expect(platformExposure('CO_FUNDED', 2500, 600000n)).toBe(150000n);
    expect(needsFreshSecondFactor(null, co, AU_RULES)).toBe(false);
    expect(needsFreshSecondFactor(null, { ...co, budgetMinor: 900000n }, AU_RULES)).toBe(true);
  });

  it('never applies to a seller-funded promotion', () => {
    expect(
      needsFreshSecondFactor(null, draft({ funding: 'SELLER', budgetMinor: 99999999n }), AU_RULES),
    ).toBe(false);
  });

  it('is needed to flag a special campaign, once', () => {
    const special = draft({ specialCampaign: true, budgetMinor: 1000n });
    expect(needsFreshSecondFactor(null, special, AU_RULES)).toBe(true);
    expect(needsFreshSecondFactor(draft({ budgetMinor: 1000n }), special, AU_RULES)).toBe(true);
    expect(needsFreshSecondFactor(special, special, AU_RULES)).toBe(false);
  });

  it('counts the whole budget as new money when a promotion leaves test mode', () => {
    const test = draft({ testMode: true, budgetMinor: 250000n });
    expect(needsFreshSecondFactor(test, test, AU_RULES)).toBe(false);
    expect(needsFreshSecondFactor(test, { ...test, testMode: false }, AU_RULES)).toBe(true);
  });
});

// Phase 2 types.
const PRODUCT_2 = '01990000-0000-7000-8000-000000001002';
const base = {
  startsAt: '2026-11-01T00:00:00Z',
  endsAt: '2026-11-08T00:00:00Z',
};
const rawTiered = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'TIERED_CART',
  name: 'Spend more',
  funding: 'PLATFORM',
  budgetMinor: '100000',
  testMode: true,
  tiers: [
    { thresholdMinor: '10000', reward: { kind: 'FIXED', amountMinor: '1500' } },
    { thresholdMinor: '5000', reward: { kind: 'FIXED', amountMinor: '500' } },
  ],
  ...over,
});
const rawBxgy = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'BUY_X_GET_Y',
  name: 'Buy 2 get 1',
  funding: 'SELLER',
  buyQty: 2,
  getQty: 1,
  reward: { kind: 'PERCENT', bps: 10000 },
  productIds: [PRODUCT],
  ...over,
});
const rawMulti = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'MULTI_BUY',
  name: '3 for 10',
  funding: 'SELLER',
  groupQty: 3,
  groupPriceMinor: '1000',
  productIds: [PRODUCT],
  ...over,
});
const rawGift = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'GIFT_WITH_PURCHASE',
  name: 'Free dates',
  funding: 'SELLER',
  giftProductId: PRODUCT,
  getQty: 1,
  minSpendMinor: '5000',
  reward: { kind: 'FIXED', amountMinor: '1000' },
  ...over,
});
const rawBundle = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'BUNDLE',
  name: 'Breakfast set',
  funding: 'SELLER',
  reward: { kind: 'FIXED', amountMinor: '400' },
  bundleItems: [
    { productId: PRODUCT, quantity: 1 },
    { productId: PRODUCT_2, quantity: 2 },
  ],
  ...over,
});
const rawFlash = (over: Record<string, unknown> = {}) => ({
  type: 'FLASH_SALE',
  name: 'Tonight only',
  funding: 'SELLER',
  reward: { kind: 'PERCENT', bps: 3000 },
  productIds: [PRODUCT],
  flash: {
    unitLimit: 50,
    timeZone: 'Australia/Brisbane',
    startsLocal: '2026-11-01T18:00',
    endsLocal: '2026-11-01T21:00',
  },
  ...over,
});
const rawBatch = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'BATCH_CODE',
  name: 'Newsletter codes',
  funding: 'PLATFORM',
  reward: { kind: 'FIXED', amountMinor: '500' },
  budgetMinor: '100000',
  testMode: true,
  ...over,
});

describe('phase 2 types: parseDraft', () => {
  it('derives the reward of a tiered cart from its highest tier and sorts the tiers', () => {
    const draft = parsed(rawTiered());
    expect(draft.tiers.map((t) => t.thresholdMinor)).toEqual([5000n, 10000n]);
    expect(draft.reward).toEqual({ kind: 'FIXED', amount: 1500n });
    expect(parseDraft(rawTiered({ reward: { kind: 'FIXED', amountMinor: '1' } })).ok).toBe(false);
    expect(parseDraft(rawTiered({ tiers: [] })).ok).toBe(false);
    expect(parseDraft(rawTiered({ tiers: undefined })).ok).toBe(false);
  });

  it('derives the reward of a multi-buy from its group price', () => {
    const draft = parsed(rawMulti());
    expect(draft).toMatchObject({ groupQty: 3, reward: { kind: 'FIXED', amount: 1000n } });
    expect(parseDraft(rawMulti({ groupPriceMinor: undefined })).ok).toBe(false);
  });

  it('takes the products of a bundle from its items', () => {
    const draft = parsed(rawBundle());
    expect(draft.productIds).toEqual([PRODUCT, PRODUCT_2]);
    expect(draft.bundleItems).toEqual([
      { productId: PRODUCT, quantity: 1 },
      { productId: PRODUCT_2, quantity: 2 },
    ]);
    expect(parseDraft(rawBundle({ productIds: [PRODUCT] })).ok).toBe(false);
    expect(parseDraft(rawBundle({ bundleItems: undefined })).ok).toBe(false);
    const twice = parseDraft(
      rawBundle({
        bundleItems: [
          { productId: PRODUCT, quantity: 1 },
          { productId: PRODUCT, quantity: 1 },
        ],
      }),
    );
    expect(twice.ok).toBe(false);
  });

  it('writes a flash window in the owning zone and stores the instants', () => {
    // Brisbane is UTC+10 all year: 18:00 to 21:00 local is 08:00 to 11:00 UTC.
    const draft = parsed(rawFlash());
    expect(draft.startsAt.toString()).toBe('2026-11-01T08:00:00Z');
    expect(draft.endsAt?.toString()).toBe('2026-11-01T11:00:00Z');
    expect(draft).toMatchObject({ flashUnitLimit: 50, flashTimeZone: 'Australia/Brisbane' });
    // The same wall-clock window in another zone is another instant.
    const berlin = parsed(
      rawFlash({ flash: { ...(rawFlash().flash as object), timeZone: 'Europe/Berlin' } }),
    );
    expect(berlin.startsAt.toString()).toBe('2026-11-01T17:00:00Z');
    // Plain instants work too, with the zone kept.
    const instants = parsed(
      rawFlash({
        ...base,
        flash: { unitLimit: 5, timeZone: 'Pacific/Auckland' },
      }),
    );
    expect(instants.startsAt.toString()).toBe('2026-11-01T00:00:00Z');
  });

  it('refuses a flash window that does not exist or happens twice in the zone, and an unknown zone', () => {
    const flash = (over: object) => ({ ...(rawFlash().flash as object), ...over });
    // Sydney clocks go forward on 2026-10-04 at 02:00 (the hour 02:00-03:00 does not exist) and
    // back on 2027-04-04 at 03:00 (02:00-03:00 happens twice).
    for (const startsLocal of ['2026-10-04T02:30', '2027-04-04T02:30']) {
      const result = parseDraft(
        rawFlash({
          flash: flash({
            timeZone: 'Australia/Sydney',
            startsLocal,
            endsLocal: '2027-04-05T12:00',
          }),
        }),
      );
      expect(result.ok ? [] : result.error).toContainEqual({
        path: 'flash.startsLocal',
        code: 'value',
      });
    }
    expect(parseDraft(rawFlash({ flash: flash({ timeZone: 'Not/AZone' }) })).ok).toBe(false);
    expect(parseDraft(rawFlash({ flash: flash({ unitLimit: 0 }) })).ok).toBe(false);
    expect(parseDraft(rawFlash({ flash: flash({ unitLimit: undefined }) })).ok).toBe(false);
    // Local times and instants together are ambiguous.
    expect(parseDraft(rawFlash({ startsAt: '2026-11-01T00:00:00Z' })).ok).toBe(false);
  });

  it('keeps the usual limits on the unit numbers', () => {
    expect(parseDraft(rawBxgy({ buyQty: 0 })).ok).toBe(false);
    expect(parseDraft(rawBxgy({ getQty: 1.5 })).ok).toBe(false);
    expect(parseDraft(rawBxgy({ buyQty: 100000 })).ok).toBe(false);
    expect(parseDraft(rawBxgy({ maxRepeatsPerOrder: -1 })).ok).toBe(false);
  });
});

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)('phase 2 types: checkDraft in market %s', (_code, rules) => {
  const codes = (draft: PromotionDraft, owner: Parameters<typeof checkDraft>[1]) =>
    checkDraft(draft, owner, rules).map((i) => `${i.path}:${i.code}`);
  // Platform money stays in test mode until the Market's ruling is confirmed.
  const platformDraft = (raw: Record<string, unknown>) => ({
    ...raw,
    testMode: !taxAllows(rules, 'platform-discounts'),
  });

  it('lets a seller make the seller types and an admin the platform ones, not the reverse', () => {
    expect(codes(parsed(rawBxgy()), seller)).toEqual([]);
    expect(codes(parsed(rawMulti()), seller)).toEqual([]);
    expect(codes(parsed(rawBundle()), seller)).toEqual([]);
    expect(codes(parsed(rawFlash()), seller)).toEqual([]);
    expect(codes(parsed(rawTiered(platformDraft({}))), platform)).toEqual([]);
    expect(codes(parsed(rawBatch(platformDraft({}))), platform)).toEqual([]);
    expect(
      codes(
        parsed(rawFlash(platformDraft({ funding: 'PLATFORM', budgetMinor: '50000' }))),
        platform,
      ),
    ).toEqual([]);

    expect(codes(parsed(rawTiered({ funding: 'SELLER' })), seller)).toContain('type:not-allowed');
    expect(codes(parsed(rawBatch({ funding: 'SELLER' })), seller)).toContain('type:not-allowed');
    expect(
      codes(
        parsed(rawBxgy({ funding: 'PLATFORM', budgetMinor: '1000', testMode: true })),
        platform,
      ),
    ).toContain('type:not-allowed');
    expect(
      codes(
        parsed(rawMulti({ funding: 'PLATFORM', budgetMinor: '1000', testMode: true })),
        platform,
      ),
    ).toContain('type:not-allowed');
    expect(
      codes(
        parsed(rawBundle({ funding: 'PLATFORM', budgetMinor: '1000', testMode: true })),
        platform,
      ),
    ).toContain('type:not-allowed');
  });

  it('names the products of every item offer, and no code on a batch', () => {
    expect(codes(parsed(rawBxgy({ productIds: [] })), seller)).toContain('productIds:required');
    expect(codes(parsed(rawMulti({ productIds: [] })), seller)).toContain('productIds:required');
    expect(codes(parsed(rawFlash({ productIds: [] })), seller)).toContain('productIds:required');
    expect(codes(parsed(rawBatch(platformDraft({ code: 'SOMETHING' }))), platform)).toContain(
      'code:not-allowed',
    );
  });

  it('wants rising tiers of one kind, each fixed amount below its threshold', () => {
    const tiers = (list: unknown[]) =>
      codes(parsed(rawTiered(platformDraft({ tiers: list }))), platform);
    expect(
      tiers([
        { thresholdMinor: '5000', reward: { kind: 'PERCENT', bps: 500 } },
        { thresholdMinor: '10000', reward: { kind: 'FIXED', amountMinor: '900' } },
      ]),
    ).toContain('tiers.1.reward:mixed-kinds');
    expect(
      tiers([
        { thresholdMinor: '5000', reward: { kind: 'FIXED', amountMinor: '500' } },
        { thresholdMinor: '10000', reward: { kind: 'FIXED', amountMinor: '500' } },
      ]),
    ).toContain('tiers.1.reward:not-increasing');
    expect(
      tiers([{ thresholdMinor: '5000', reward: { kind: 'FIXED', amountMinor: '5000' } }]),
    ).toContain('tiers.0.reward.amountMinor:exceeds-threshold');
    expect(
      tiers([
        { thresholdMinor: '5000', reward: { kind: 'PERCENT', bps: 500 } },
        { thresholdMinor: '10000', reward: { kind: 'PERCENT', bps: 400 } },
      ]),
    ).toContain('tiers.1.reward:not-increasing');
    expect(codes(parsed(rawTiered(platformDraft({ minSpendMinor: '100' }))), platform)).toContain(
      'minSpendMinor:not-allowed',
    );
  });

  it('refuses the fields of another type and a flash sale without a real end', () => {
    expect(codes(parsed(rawBxgy({ groupQty: 3 })), seller)).toContain('groupQty:not-allowed');
    expect(codes(parsed(rawSale({ buyQty: 2 })), seller)).toContain('buyQty:not-allowed');
    expect(codes(parsed(rawSale({ maxRepeatsPerOrder: 2 })), seller)).toContain(
      'maxRepeatsPerOrder:not-allowed',
    );
    expect(
      codes(parsed(rawSale({ flash: { unitLimit: 5, timeZone: 'Australia/Brisbane' } })), seller),
    ).toContain('flash:not-allowed');
    expect(
      codes(
        parsed(
          rawFlash({
            flash: { unitLimit: 5, timeZone: 'Australia/Brisbane' },
            startsAt: '2026-11-01T00:00:00Z',
          }),
        ),
        seller,
      ),
    ).toContain('endsAt:required');
    expect(codes(parsed(rawMulti({ groupQty: 1 })), seller)).toContain('groupQty:value');
    expect(
      codes(parsed(rawBundle({ bundleItems: [{ productId: PRODUCT, quantity: 1 }] })), seller),
    ).toContain('bundleItems:too-few');
    expect(codes(parsed(rawBundle({ reward: { kind: 'PERCENT', bps: 1000 } })), seller)).toContain(
      'reward.kind:value',
    );
  });

  it('reads "buy X get Y" against the seller maximum as the share of a group it takes off', () => {
    // Buy 2 get 1 free is 3333 bps of a group: inside every Market's maximum.
    expect(codes(parsed(rawBxgy()), seller)).toEqual([]);
    // Buy 1 get 1 free is 5000 bps: at ZZ's maximum, which is allowed.
    const half = codes(parsed(rawBxgy({ buyQty: 1, getQty: 1 })), seller);
    expect(half).toEqual([]);
    // Buy 1 get 3 free is 7500 bps: above both Markets' maximum.
    expect(codes(parsed(rawBxgy({ buyQty: 1, getQty: 3 })), seller)).toEqual([
      'getQty:exceeds-seller-maximum',
    ]);
  });

  it('asks a new seller, and a deep "buy X get Y", for approval like a percent sale', () => {
    const facts = (draft: PromotionDraft, days: number | null) =>
      approvalReason({ sellerActiveDays: days, reward: approvalRewardOf(draft) }, rules);
    expect(facts(parsed(rawBxgy()), 400)).toBeNull();
    expect(facts(parsed(rawBxgy()), 1)).toBe('NEW_SELLER');
    // 5000 bps of a group is above ZZ's approval threshold (4000) and not above AU's (5000).
    expect(facts(parsed(rawBxgy({ buyQty: 1, getQty: 1 })), 400)).toBe(
      rules.priorApprovalDiscountBps < 5000 ? 'HIGH_DISCOUNT' : null,
    );
    // A group price and an amount off a set cannot be compared with a price here.
    expect(facts(parsed(rawMulti()), 400)).toBeNull();
    expect(facts(parsed(rawBundle()), 400)).toBeNull();
  });

  it('keeps the funding of the platform types and the layers', () => {
    expect(layerOf('TIERED_CART', platform)).toBe('PLATFORM_CART');
    expect(layerOf('BATCH_CODE', platform)).toBe('PLATFORM_CART');
    for (const type of ['BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE', 'FLASH_SALE'] as const) {
      expect(layerOf(type, 'seller')).toBe('ITEM');
    }
    expect(codes(parsed(rawTiered(platformDraft({ budgetMinor: undefined }))), platform)).toContain(
      'budgetMinor:required',
    );
  });
});

// ---- phase 3: customer group, store follower, referral, cashback ------------------------------

const rawGroup = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'CUSTOMER_GROUP',
  name: 'Welcome back',
  funding: 'PLATFORM',
  reward: { kind: 'PERCENT', bps: 500 },
  budgetMinor: '100000',
  testMode: true,
  segment: { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: 60 },
  ...over,
});
const rawFollower = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'STORE_FOLLOWER',
  name: 'For followers',
  funding: 'SELLER',
  reward: { kind: 'PERCENT', bps: 1000 },
  ...over,
});
const rawReferral = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'REFERRAL',
  name: 'Refer a friend',
  funding: 'PLATFORM',
  reward: { kind: 'FIXED', amountMinor: '1000' },
  refereeRewardMinor: '1000',
  maxUsesPerCustomer: 3,
  budgetMinor: '100000',
  testMode: true,
  ...over,
});
const rawCashback = (over: Record<string, unknown> = {}) => ({
  ...base,
  type: 'CASHBACK',
  name: 'Cashback',
  funding: 'PLATFORM',
  reward: { kind: 'PERCENT', bps: 500 },
  capMinor: '2000',
  budgetMinor: '100000',
  testMode: true,
  ...over,
});

describe('phase 3 types: parseDraft', () => {
  it('reads the segment and the new customer’s reward', () => {
    const group = parsed(rawGroup());
    expect(group.segmentKind).toBe('RETURNING_CUSTOMER');
    expect(group.segmentMinDays).toBe(60);
    expect(parsed(rawReferral()).refereeRewardMinor).toBe(1000n);
    expect(parsed(rawSale()).segmentKind).toBeNull();
  });

  it('refuses a malformed segment or reward', () => {
    expect(parseDraft(rawGroup({ segment: { kind: 'EVERYONE' } })).ok).toBe(false);
    expect(
      parseDraft(rawGroup({ segment: { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: 0 } }))
        .ok,
    ).toBe(false);
    expect(
      parseDraft(rawGroup({ segment: { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: 1.5 } }))
        .ok,
    ).toBe(false);
    expect(
      parseDraft(
        rawGroup({ segment: { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: 99999 } }),
      ).ok,
    ).toBe(false);
    expect(parseDraft(rawReferral({ refereeRewardMinor: '-1' })).ok).toBe(false);
    expect(parseDraft(rawReferral({ refereeRewardMinor: 10 })).ok).toBe(false);
  });
});

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)('phase 3 types: checkDraft in market %s', (_code, rules) => {
  const codes = (draft: PromotionDraft, owner: Parameters<typeof checkDraft>[1]) =>
    checkDraft(draft, owner, rules).map((i) => `${i.path}:${i.code}`);
  const platformDraft = (raw: Record<string, unknown>) => ({
    ...raw,
    testMode: !taxAllows(rules, 'platform-discounts'),
  });

  it('lets an admin make the platform types and a seller only the follower offer', () => {
    expect(codes(parsed(rawGroup(platformDraft({}))), platform)).toEqual([]);
    expect(codes(parsed(rawReferral(platformDraft({}))), platform)).toEqual([]);
    expect(codes(parsed(rawCashback(platformDraft({}))), platform)).toEqual([]);
    expect(codes(parsed(rawFollower()), seller)).toEqual([]);

    expect(codes(parsed({ ...rawReferral(), funding: 'SELLER' }), seller)).toContain(
      'type:not-allowed',
    );
    // A seller's cashback is for its exclusive customers only (customers phase 4c).
    expect(codes(parsed({ ...rawCashback(), funding: 'SELLER' }), seller)).toContain(
      'segment.kind:required',
    );
    // A seller's customer-group discount is for its exclusive customers only.
    expect(codes(parsed({ ...rawGroup(), funding: 'SELLER' }), seller)).toContain(
      'segment.kind:not-allowed',
    );
    expect(codes(parsed(rawFollower()), platform)).toContain('type:not-allowed');
  });

  it('lets the platform, and only the platform, keep a code to one manual group', () => {
    const groupId = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const member = { kind: 'MANUAL_GROUP', groupId };
    for (const type of [{ type: 'CART_CODE', code: 'STAFF' }, { type: 'BATCH_CODE' }]) {
      const code = (over: Record<string, unknown> = {}) =>
        parsed(rawGroup(platformDraft({ ...type, segment: member, ...over })));
      expect(codes(code(), platform)).toEqual([]);
      expect(codes(code({ segment: undefined }), platform)).toEqual([]);
      expect(codes(code({ segment: { kind: 'MANUAL_GROUP' } }), platform)).toEqual([
        'segment.groupId:required',
      ]);
      for (const kind of ['DELIVERY_ZONE', 'SELLER_EXCLUSIVE', 'RETURNING_CUSTOMER']) {
        expect(codes(code({ segment: { kind } }), platform)).toContain('segment.kind:not-allowed');
      }
      expect(
        codes(code({ segment: { ...member, minDaysSinceLastOrder: 30 } }), platform),
      ).toContain('segment.minDaysSinceLastOrder:not-allowed');
      // A seller may make a public code, but not for a group; it generates no codes at all.
      expect(codes(code({ funding: 'SELLER', budgetMinor: undefined }), seller)).toContain(
        type.type === 'CART_CODE' ? 'segment.kind:not-allowed' : 'type:not-allowed',
      );
    }
  });

  it('lets a seller, and only a seller, make the exclusive-customer discount (customers phase 4a)', () => {
    const exclusive = (over: Record<string, unknown> = {}) =>
      parsed(
        rawGroup({
          funding: 'SELLER',
          budgetMinor: undefined,
          testMode: false,
          segment: { kind: 'SELLER_EXCLUSIVE' },
          ...over,
        }),
      );
    expect(codes(exclusive(), seller)).toEqual([]);
    expect(layerOf('CUSTOMER_GROUP', 'seller')).toBe('SELLER_CART');
    expect(layerOf('CUSTOMER_GROUP', platform)).toBe('PLATFORM_CART');
    expect(codes(exclusive({ zones: ['BRIS-1'] }), seller)).toContain('zones:not-allowed');
    expect(
      codes(
        exclusive({ reward: { kind: 'PERCENT', bps: rules.sellerMaxDiscountBps + 1 } }),
        seller,
      ),
    ).toContain('reward.bps:exceeds-seller-maximum');
    expect(
      codes(parsed(rawGroup(platformDraft({ segment: { kind: 'SELLER_EXCLUSIVE' } }))), platform),
    ).toContain('segment.kind:not-allowed');
  });

  it('lets a seller, and only a seller, give its exclusive customers cashback (customers phase 4c)', () => {
    const maxBps = rules.cashback!.maxBps;
    const minBps = rules.cashback!.sellerMinBps!;
    const sellerCashback = (over: Record<string, unknown> = {}) =>
      parsed(
        rawCashback({
          funding: 'SELLER',
          budgetMinor: undefined,
          testMode: false,
          reward: { kind: 'PERCENT', bps: maxBps },
          segment: { kind: 'SELLER_EXCLUSIVE' },
          ...over,
        }),
      );
    // No tax-ruling test mode for the seller's own money.
    expect(codes(sellerCashback(), seller)).toEqual([]);
    expect(codes(sellerCashback({ reward: { kind: 'PERCENT', bps: minBps } }), seller)).toEqual([]);
    expect(
      codes(sellerCashback({ reward: { kind: 'PERCENT', bps: minBps - 1 } }), seller),
    ).toContain('reward.bps:below-market-minimum');
    expect(
      codes(sellerCashback({ reward: { kind: 'PERCENT', bps: maxBps + 1 } }), seller),
    ).toContain('reward.bps:exceeds-market-limit');
    expect(codes(sellerCashback({ capMinor: undefined }), seller)).toContain('capMinor:required');
    // Without the exclusive segment a seller cannot make one; a platform one never has it.
    expect(codes(sellerCashback({ segment: undefined }), seller)).toContain(
      'segment.kind:required',
    );
    expect(
      codes(
        parsed(rawCashback(platformDraft({ segment: { kind: 'SELLER_EXCLUSIVE' } }))),
        platform,
      ),
    ).toContain('segment.kind:not-allowed');
    expect(
      codes(
        sellerCashback({ segment: { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: 30 } }),
        seller,
      ),
    ).toContain('segment.kind:not-allowed');
    // The platform's minimum for seller money does not bind the platform's own cashback.
    expect(
      codes(
        parsed(rawCashback(platformDraft({ reward: { kind: 'PERCENT', bps: minBps - 1 } }))),
        platform,
      ),
    ).toEqual([]);
  });

  it('keeps the follower offer seller-funded and the platform types platform-funded', () => {
    expect(
      codes(
        parsed(rawFollower({ funding: 'PLATFORM', budgetMinor: '1000', testMode: true })),
        platform,
      ),
    ).not.toEqual([]);
    expect(parseDraft(rawGroup({ funding: 'SELLER' })).ok).toBe(true);
    expect(codes(parsed(rawGroup({ funding: 'SELLER' })), platform)).not.toEqual([]);
  });

  it('needs a platform budget and, until the ruling is confirmed, test mode', () => {
    expect(codes(parsed(rawReferral({ budgetMinor: undefined })), platform)).toContain(
      'budgetMinor:required',
    );
    if (!taxAllows(rules, 'platform-discounts')) {
      expect(codes(parsed(rawCashback({ testMode: false })), platform)).toContain(
        'testMode:required',
      );
    } else {
      expect(codes(parsed(rawCashback({ testMode: false })), platform)).toEqual([]);
    }
  });

  it('checks the segment: its fields go with its kind', () => {
    expect(codes(parsed(rawGroup(platformDraft({ segment: undefined }))), platform)).toContain(
      'segment.kind:required',
    );
    expect(
      codes(parsed(rawGroup(platformDraft({ segment: { kind: 'RETURNING_CUSTOMER' } }))), platform),
    ).toContain('segment.minDaysSinceLastOrder:required');
    expect(
      codes(
        parsed(
          rawGroup(
            platformDraft({
              segment: { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: 30 },
              zones: ['Z1'],
            }),
          ),
        ),
        platform,
      ),
    ).toContain('zones:not-allowed');
    expect(
      codes(parsed(rawGroup(platformDraft({ segment: { kind: 'DELIVERY_ZONE' } }))), platform),
    ).toContain('zones:required');
    expect(
      codes(
        parsed(
          rawGroup(
            platformDraft({
              segment: { kind: 'DELIVERY_ZONE', minDaysSinceLastOrder: 3 },
              zones: ['Z1'],
            }),
          ),
        ),
        platform,
      ),
    ).toContain('segment.minDaysSinceLastOrder:not-allowed');
    expect(
      codes(
        parsed(rawGroup(platformDraft({ segment: { kind: 'DELIVERY_ZONE' }, zones: ['Z1'] }))),
        platform,
      ),
    ).toEqual([]);
    // A segment goes with the customer-group type only.
    expect(codes(parsed(rawSale({ segment: { kind: 'DELIVERY_ZONE' } })), seller)).toContain(
      'segment:not-allowed',
    );
  });

  it('fills the Market default days of a returning-customer segment, never over an explicit one', () => {
    const empty = parsed(rawGroup({ segment: { kind: 'RETURNING_CUSTOMER' } }));
    expect(empty.segmentMinDays).toBeNull();
    expect(withMarketDefaults(empty, rules).segmentMinDays).toBe(rules.customerGroupReturningDays);
    const explicit = parsed(rawGroup());
    expect(withMarketDefaults(explicit, rules).segmentMinDays).toBe(60);
    expect(
      withMarketDefaults(empty, { ...rules, customerGroupReturningDays: null }).segmentMinDays,
    ).toBeNull();
  });

  it('holds a referral to the Market’s limits and its own terms', () => {
    const referral = rules.referral!;
    const over = (referral.maxRewardMinor + 1n).toString();
    expect(
      codes(
        parsed(rawReferral(platformDraft({ reward: { kind: 'FIXED', amountMinor: over } }))),
        platform,
      ),
    ).toContain('reward.amountMinor:exceeds-market-limit');
    expect(
      codes(parsed(rawReferral(platformDraft({ refereeRewardMinor: over }))), platform),
    ).toContain('refereeRewardMinor:exceeds-market-limit');
    expect(
      codes(
        parsed(
          rawReferral(platformDraft({ maxUsesPerCustomer: referral.maxRewardedPerReferrer + 1 })),
        ),
        platform,
      ),
    ).toContain('maxUsesPerCustomer:exceeds-market-limit');
    expect(
      codes(parsed(rawReferral(platformDraft({ maxUsesPerCustomer: undefined }))), platform),
    ).toContain('maxUsesPerCustomer:required');
    expect(
      codes(parsed(rawReferral(platformDraft({ refereeRewardMinor: undefined }))), platform),
    ).toContain('refereeRewardMinor:required');
    expect(
      codes(
        parsed(rawReferral(platformDraft({ reward: { kind: 'PERCENT', bps: 100 } }))),
        platform,
      ),
    ).toContain('reward.kind:value');
    expect(
      codes(parsed(rawReferral(platformDraft({ productIds: [PRODUCT] }))), platform),
    ).toContain('productIds:not-allowed');
    expect(
      codes(parsed(rawReferral(platformDraft({ refereeRewardMinor: '1' }))), platform),
    ).toEqual([]);
  });

  it('holds cashback to the Market’s percent and per-order cap, and needs a cap', () => {
    const cashback = rules.cashback!;
    expect(
      codes(
        parsed(
          rawCashback(platformDraft({ reward: { kind: 'PERCENT', bps: cashback.maxBps + 1 } })),
        ),
        platform,
      ),
    ).toContain('reward.bps:exceeds-market-limit');
    expect(
      codes(
        parsed(rawCashback(platformDraft({ capMinor: (cashback.maxCapMinor + 1n).toString() }))),
        platform,
      ),
    ).toContain('capMinor:exceeds-market-limit');
    expect(codes(parsed(rawCashback(platformDraft({ capMinor: undefined }))), platform)).toContain(
      'capMinor:required',
    );
    expect(
      codes(
        parsed(rawCashback(platformDraft({ reward: { kind: 'FIXED', amountMinor: '100' } }))),
        platform,
      ),
    ).toContain('reward.kind:value');
    expect(codes(parsed(rawCashback(platformDraft({ sellerIds: [SELLER] }))), platform)).toContain(
      'sellerIds:not-allowed',
    );
  });

  it('is unavailable in a Market with no referral or cashback limits (fail closed)', () => {
    const bare = { ...rules, referral: null, cashback: null };
    expect(
      checkDraft(parsed(rawReferral(platformDraft({}))), platform, bare).map((i) => i.code),
    ).toContain('unavailable');
    expect(
      checkDraft(parsed(rawCashback(platformDraft({}))), platform, bare).map((i) => i.code),
    ).toContain('unavailable');
  });

  it('puts the new types on the layer the engine applies them in', () => {
    expect(layerOf('CUSTOMER_GROUP', platform)).toBe('PLATFORM_CART');
    expect(layerOf('STORE_FOLLOWER', seller)).toBe('SELLER_CART');
  });
});

describe('a claim on the whole marketplace', () => {
  it.each([
    'Sitewide sale',
    'site-wide 10%',
    'STOREWIDE10',
    'All products',
    'The whole shop',
    'تخفیف همه محصولات',
    'همه\u200cی محصولات',
    'همه\u0654 محصولات',
    'هم\u06c0 محصولات',
    'همه محصو\u200dلات',
    'Site\u200cwide sale',
    'every\u200dthing',
    'shop\u200call products',
    'تخفیف کل سایت',
    'خصم على كل المنتجات',
  ])('is read in "%s"', (text) => expect(promisesWholeSite(text)).toBe(true));

  it.each(['Small items', 'Ramadan week', 'HALLSTORE', 'Cinder shops', 'Spring sale', 'شکل سایت'])(
    'is not read in "%s"',
    (text) => expect(promisesWholeSite(text)).toBe(false),
  );
});

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)('goods groups: checkDraft in market %s', (_code, rules) => {
  const GROUP = '01990000-0000-7000-8000-00000000ca01';
  const OTHER = '01990000-0000-7000-8000-00000000ca02';
  const FIELDS = ['categoryIds', 'brandIds', 'collectionIds'] as const;
  const platformRaw = (over: Record<string, unknown>) => ({
    type: 'CART_DISCOUNT',
    name: 'Spice week',
    funding: 'PLATFORM',
    startsAt: '2026-11-01T00:00:00Z',
    reward: { kind: 'PERCENT', bps: 1000 },
    budgetMinor: '100000',
    testMode: true,
    ...over,
  });
  const issuesOf = (raw: unknown, owner: Parameters<typeof checkDraft>[1]) =>
    checkDraft(parsed(raw), owner, rules);

  it.each(FIELDS)('reads %s, drops repeats and refuses what is not an id', (field) => {
    expect(parsed(platformRaw({ [field]: [GROUP, OTHER, GROUP] }))[field]).toEqual([GROUP, OTHER]);
    expect(parsed(platformRaw({}))[field]).toEqual([]);
    expect(parseDraft(platformRaw({ [field]: ['spices'] }))).toEqual({
      ok: false,
      error: [{ path: `${field}.0`, code: 'value' }],
    });
    expect(parseDraft(platformRaw({ [field]: Array.from({ length: 51 }, () => GROUP) }))).toEqual({
      ok: false,
      error: [{ path: field, code: 'too-many' }],
    });
  });

  it.each(FIELDS)('lets the platform aim a discount at %s alone', (field) => {
    expect(issuesOf(platformRaw({ [field]: [GROUP] }), platform)).toEqual([]);
    expect(issuesOf(platformRaw({ [field]: [GROUP], sellerIds: [SELLER] }), platform)).toEqual([]);
  });

  it('takes one kind of goods only', () => {
    expect(
      issuesOf(platformRaw({ productIds: [PRODUCT], categoryIds: [GROUP] }), platform),
    ).toEqual([{ path: 'categoryIds', code: 'one-kind-only' }]);
    expect(
      issuesOf(
        platformRaw({ categoryIds: [GROUP], brandIds: [GROUP], collectionIds: [GROUP] }),
        platform,
      ),
    ).toEqual([
      { path: 'brandIds', code: 'one-kind-only' },
      { path: 'collectionIds', code: 'one-kind-only' },
    ]);
  });

  it('satisfies a type that needs goods with a category or a brand, for a seller too', () => {
    for (const field of ['categoryIds', 'brandIds'] as const) {
      const sale = { ...rawSale(), productIds: undefined, [field]: [GROUP] };
      expect(issuesOf(sale, seller)).toEqual([]);
    }
    expect(issuesOf({ ...rawSale(), productIds: [] }, seller)).toEqual([
      { path: 'productIds', code: 'required' },
    ]);
  });

  it('keeps collections with the platform, and out of a campaign sellers join', () => {
    const notAllowed = { path: 'collectionIds', code: 'not-allowed' };
    expect(
      issuesOf({ ...rawSale(), productIds: undefined, collectionIds: [GROUP] }, seller),
    ).toEqual([notAllowed]);
    const campaign = {
      type: 'CO_FUNDED_CAMPAIGN',
      funding: 'CO_FUNDED',
      platformSplitBps: 5000,
    };
    expect(issuesOf(platformRaw({ ...campaign, collectionIds: [GROUP] }), platform)).toEqual([
      notAllowed,
    ]);
    expect(issuesOf(platformRaw({ ...campaign, categoryIds: [GROUP] }), platform)).toEqual([]);
  });

  it.each(FIELDS)('refuses %s where there are no goods to choose', (field) => {
    const refused = expect.arrayContaining([{ path: field, code: 'not-allowed' }]) as unknown;
    expect(
      issuesOf(
        platformRaw({ type: 'FREE_SHIPPING', minSpendMinor: '1', [field]: [GROUP] }),
        platform,
      ),
    ).toEqual(refused);
    expect(issuesOf(platformRaw({ type: 'REFERRAL', [field]: [GROUP] }), platform)).toEqual(
      refused,
    );
    expect(issuesOf(platformRaw({ type: 'CASHBACK', [field]: [GROUP] }), platform)).toEqual(
      refused,
    );
    expect(
      issuesOf(
        {
          ...rawSale({ type: 'BUNDLE', reward: { kind: 'FIXED', amountMinor: '100' } }),
          productIds: undefined,
          bundleItems: [{ productId: PRODUCT }, { productId: OTHER }],
          [field]: [GROUP],
        },
        seller,
      ),
    ).toEqual(refused);
  });

  it.each(FIELDS)('may not promise the whole site when it is for %s only', (field) => {
    expect(issuesOf(platformRaw({ name: 'Sitewide sale', [field]: [GROUP] }), platform)).toEqual([
      { path: 'name', code: 'whole-site-claim' },
    ]);
  });
});

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)(
  'gift with purchase (marketing phase 2, PR 2.3): checkDraft in market %s',
  (_code, rules) => {
    const codes = (draft: PromotionDraft, owner: Parameters<typeof checkDraft>[1] = seller) =>
      checkDraft(draft, owner, rules).map((i) => `${i.path}:${i.code}`);
    const platformGift = (over: Record<string, unknown> = {}) =>
      parsed(
        rawGift({
          funding: 'PLATFORM',
          budgetMinor: '100000',
          sellerIds: [SELLER],
          testMode: !taxAllows(rules, 'platform-discounts'),
          ...over,
        }),
      );

    it('reads the gift, its units, its highest price and the spend that earns it', () => {
      expect(parsed(rawGift({ getQty: 2 }))).toMatchObject({
        giftProductId: PRODUCT,
        getQty: 2,
        minSpendMinor: 5000n,
        reward: { kind: 'FIXED', amount: 1000n },
      });
      expect(parseDraft(rawGift({ giftProductId: 'dates' }))).toMatchObject({
        ok: false,
        error: [{ path: 'giftProductId', code: 'value' }],
      });
    });

    it('is a store’s or the platform’s, in the cart layer of whoever pays for it', () => {
      expect(codes(parsed(rawGift()))).toEqual([]);
      expect(codes(platformGift(), platform)).toEqual([]);
      expect(layerOf('GIFT_WITH_PURCHASE', 'seller')).toBe('SELLER_CART');
      expect(layerOf('GIFT_WITH_PURCHASE', platform)).toBe('PLATFORM_CART');
    });

    it.each([
      [{ giftProductId: undefined }, 'giftProductId:required'],
      [{ getQty: undefined }, 'getQty:required'],
      [{ getQty: 11 }, 'getQty:value'],
      [{ minSpendMinor: undefined }, 'minSpendMinor:required'],
      [{ reward: { kind: 'PERCENT', bps: 1000 } }, 'reward.kind:value'],
      [{ maxPerOrderMinor: '500' }, 'maxPerOrderMinor:not-allowed'],
      [{ getQty: 2, budgetMinor: '1999' }, 'budgetMinor:below-one-gift'],
      [{ buyQty: 1 }, 'buyQty:not-allowed'],
    ])('refuses %j', (over, issue) => {
      expect(codes(parsed(rawGift(over)))).toContain(issue);
    });

    it('keeps the gift product to this type, and a platform gift to one store', () => {
      expect(codes(parsed(rawSale({ giftProductId: PRODUCT })))).toContain(
        'giftProductId:not-allowed',
      );
      for (const sellerIds of [[], [SELLER, PRODUCT]]) {
        expect(codes(platformGift({ sellerIds }), platform)).toContain('sellerIds:one-store');
      }
    });

    it('never spends platform money before the tax ruling', () => {
      expect(codes(platformGift({ testMode: false }), platform).length > 0).toBe(
        !taxAllows(rules, 'platform-discounts'),
      );
    });

    it('holds the highest price, as a share of the smallest cart that earns it, to the seller maximum', () => {
      const at = (amount: number, spend: number) =>
        parsed(
          rawGift({
            reward: { kind: 'FIXED', amountMinor: `${amount}` },
            minSpendMinor: `${spend}`,
          }),
        );
      const max = rules.sellerMaxDiscountBps;
      expect(codes(at(max, 10000 - max))).toEqual([]);
      expect(codes(at(max + 1, 10000 - max - 1))).toEqual([
        'reward.amountMinor:exceeds-seller-maximum',
      ]);

      const reason = (draft: PromotionDraft) =>
        approvalReason({ sellerActiveDays: 400, reward: approvalRewardOf(draft) }, rules);
      const prior = rules.priorApprovalDiscountBps;
      expect(reason(at(prior, 10000 - prior))).toBeNull();
      expect(reason(at(prior + 1, 10000 - prior - 1))).toBe('HIGH_DISCOUNT');
      // Every unit counts, and a share between two basis points is the higher one.
      expect(approvalRewardOf(parsed(rawGift({ getQty: 2 })))).toEqual({
        kind: 'PERCENT',
        bps: 2858,
      });
    });
  },
);

describe.each([
  ['AU', AU_RULES],
  ['ZZ', ZZ_RULES],
] as const)("a shop's customers and near-expiry sales (PR 2.4) in market %s", (_code, own) => {
  const rules: PromotionRules = { ...own, shopCustomerGroups: true, nearExpirySale: true };
  const codes = (
    draft: PromotionDraft,
    owner: Parameters<typeof checkDraft>[1] = seller,
    withRules: PromotionRules = rules,
  ) => checkDraft(draft, owner, withRules).map((i) => `${i.path}:${i.code}`);
  const shopGroup = (segment: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    withMarketDefaults(
      parsed(
        rawGroup({
          funding: 'SELLER',
          budgetMinor: undefined,
          testMode: false,
          segment,
          ...over,
        }),
      ),
      rules,
    );
  const NEW = { kind: 'SELLER_NEW' };
  const RETURNING = { kind: 'SELLER_RETURNING' };
  const nearExpiry = (packDate: unknown, over: Record<string, unknown> = {}) =>
    rawFlash({ flash: { ...(rawFlash().flash as object), packDate }, ...over });
  const DAY = { kind: 'USE_BY', date: '2026-11-01' };

  it('gives a first order from the shop one use, and no days', () => {
    expect(shopGroup(NEW)).toMatchObject({ segmentKind: 'SELLER_NEW', maxUsesPerCustomer: 1 });
    expect(codes(shopGroup(NEW))).toEqual([]);
    expect(codes(shopGroup(NEW, { maxUsesPerCustomer: 2 }))).toContain('maxUsesPerCustomer:value');
    expect(codes(shopGroup({ ...NEW, minDaysSinceLastOrder: 30 }))).toContain(
      'segment.minDaysSinceLastOrder:not-allowed',
    );
  });

  it("takes the days of a returning customer from the seller, else from the Market's rules", () => {
    expect(shopGroup(RETURNING).segmentMinDays).toBe(rules.customerGroupReturningDays);
    expect(codes(shopGroup(RETURNING))).toEqual([]);
    expect(shopGroup({ ...RETURNING, minDaysSinceLastOrder: 90 }).segmentMinDays).toBe(90);
    const bare = parsed(rawGroup({ funding: 'SELLER', segment: RETURNING, testMode: false }));
    expect(codes(bare)).toContain('segment.minDaysSinceLastOrder:required');
  });

  it("are a seller's only, and wait for the switch of the Market", () => {
    for (const segment of [NEW, RETURNING]) {
      expect(codes(shopGroup(segment), seller, own)).toContain('segment.kind:unavailable');
      expect(codes(shopGroup(segment), platform)).toContain('segment.kind:not-allowed');
      expect(codes(shopGroup(segment, { zones: ['BRIS-1'] }))).toContain('zones:not-allowed');
      expect(codes(shopGroup(segment, { type: 'CASHBACK' }))).toContain('segment.kind:required');
    }
  });

  it('reads the date on the pack and names each part that is wrong', () => {
    expect(parsed(nearExpiry(DAY)).packDate).toEqual(DAY);
    expect(parsed(rawFlash()).packDate).toBeNull();
    const issues = (packDate: unknown) => {
      const read = parseDraft(nearExpiry(packDate));
      return read.ok ? [] : read.error.map((i) => `${i.path}:${i.code}`);
    };
    expect(issues('2026-11-01')).toEqual(['flash.packDate:type']);
    expect(issues({ kind: 'SELL_BY', date: '2026-02-30' })).toEqual([
      'flash.packDate.kind:value',
      'flash.packDate.date:value',
    ]);
    expect(issues({ kind: 'USE_BY', date: '' })).toEqual(['flash.packDate.date:required']);
  });

  it('ends a near-expiry sale by the end of the date on the pack', () => {
    // The window is 18:00 to 21:00 on 1 November in Brisbane.
    expect(codes(parsed(nearExpiry(DAY)))).toEqual([]);
    expect(codes(parsed(nearExpiry({ ...DAY, date: '2026-10-31' })))).toEqual([
      'endsAt:after-pack-date',
    ]);
    const midnight = { ...(rawFlash().flash as object), endsLocal: '2026-11-02T00:00' };
    expect(codes(parsed(rawFlash({ flash: { ...midnight, packDate: DAY } })))).toEqual([]);
  });

  it("is a seller's flash sale of listed products, behind its own switch", () => {
    expect(codes(parsed(nearExpiry(DAY)), seller, own)).toContain('flash.packDate:unavailable');
    expect(codes(parsed(nearExpiry(DAY, { funding: 'PLATFORM' })), platform)).toContain(
      'flash.packDate:not-allowed',
    );
    const category = { productIds: undefined, categoryIds: [PRODUCT] };
    expect(codes(parsed(nearExpiry(DAY, category)))).toContain('categoryIds:not-allowed');
    const brand = { productIds: undefined, brandIds: [PRODUCT] };
    expect(codes(parsed(nearExpiry(DAY, brand)))).toContain('brandIds:not-allowed');
  });
});
