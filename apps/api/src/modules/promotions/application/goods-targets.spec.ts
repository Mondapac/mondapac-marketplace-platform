import { money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  FakeBatchCodeCrypto,
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeStepUp,
  MemoryBatchCodes,
  MemoryFirstOrder,
  MemoryFreeShipping,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryReviewQueue,
  MemoryThresholds,
  phase3Fakes,
  withRoomyGiftLimits,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { QuoteRequest } from '../contracts/promotions.facade';
import { summaryOf } from '../domain/redemption';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { CreateOwnPromotion } from './use-cases/create-own-promotion.use-case';
import { PreviewOwnPromotion } from './use-cases/preview-own-promotion.use-case';
import { CreatePromotion } from './use-cases/create-promotion.use-case';
import { DescribeOffer } from './use-cases/describe-offer.use-case';
import { EditPromotion } from './use-cases/edit-promotion.use-case';
import { ListSellerCampaigns } from './use-cases/list-seller-campaigns.use-case';
import { ListStoreOffers } from './use-cases/list-store-offers.use-case';
import { PreviewQuote } from './use-cases/preview-quote.use-case';
import { PreviewSellerPayout } from './use-cases/preview-seller-payout.use-case';
import { QuoteDiscounts } from './use-cases/quote-discounts.use-case';
import { QuoteOwnDiscounts } from './use-cases/quote-own-discounts.use-case';
import { RedeemDiscounts } from './use-cases/redeem-discounts.use-case';
import { SetCoFundingOptIn } from './use-cases/set-co-funding-opt-in.use-case';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// Marketing plan PR 2.1: a promotion aimed at a category, a brand or a collection, from the write
// to the redemption, on both Market fixtures. Which products are in the group is another module's
// fact: read only when a live promotion needs it, outside any unit, and unknown means no discount.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x5e1);
const SELLER_2 = id<'Seller'>(0x5e2);
const BUYER = id<'Account'>(0xb1);
const SAFFRON = id<'Product'>(0x1001);
const RICE = id<'Product'>(0x1002);
const SOAP = id<'Product'>(0x1003);
const FOOD = id<'Category'>(0xca01);
const SPICES = id<'Category'>(0xca02);
const HOME = id<'Category'>(0xca03);
const ZAR = id<'Brand'>(0xba01);
const RAMADAN = id<'StorefrontShowcase'>(0x5c01);
const BEST_SELLERS = id<'StorefrontShowcase'>(0x5c02);

describe.each([['AU'], ['ZZ']] as const)('promotions for goods groups in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const policy = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  const settings = policy.settings(market)!;
  const { currency } = settings;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let phase3: ReturnType<typeof phase3Fakes>;
  let units: FakeUnitOfWork;
  let audits: AuditEntry[];
  let deps: PromotionsDependencies;

  const as = (population: 'admin' | 'seller' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x62),
        sellerId: population === 'seller' ? SELLER : null,
      }),
      `goods-${population}-abcdef`,
    );
  const admin = as('admin', id<'Account'>(0xad));
  const seller = as('seller', id<'Account'>(0xa1));
  const customer = as('customer', BUYER);
  const system = testCallContext(market, 'system', 'goods-system-abcdef');
  const visitor = testCallContext(market, 'anonymous', 'goods-anonymous-abcdef');
  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);

  beforeEach(() => {
    const clock = new FixedClock(T0);
    phase3 = phase3Fakes();
    phase3.goodsGroups.products
      .set(SAFFRON, { categoryIds: [SPICES, FOOD], brandIds: [ZAR] })
      .set(RICE, { categoryIds: [FOOD], brandIds: [] })
      .set(SOAP, { categoryIds: [HOME], brandIds: [] });
    phase3.goodsGroups.lists.set(RAMADAN, [RICE, SOAP]);
    units = new FakeUnitOfWork();
    audits = [];
    const setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    const activity = new FakeSellerActivity();
    activity.since.set(SELLER, T0.subtract({ hours: 24 * 400 }));
    deps = {
      unitOfWork: units,
      promotions: new MemoryPromotions(),
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: setting,
      firstOrder: new MemoryFirstOrder(),
      thresholds: new MemoryThresholds(),
      freeShipping: new MemoryFreeShipping(),
      policy,
      batchCodes: new MemoryBatchCodes(),
      codeCrypto: new FakeBatchCodeCrypto(),
      flashSales: new FakeFlashSales(),
      sellerActivity: activity,
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3,
      stepUp: new FakeStepUp(() => clock.now()),
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const platform = (extra: Record<string, unknown> = {}) => ({
    type: 'CART_DISCOUNT',
    name: 'Spice week',
    funding: 'PLATFORM',
    startsAt: T0.subtract({ hours: 24 }).toString(),
    budgetMinor: '100000',
    testMode: !taxAnswered,
    reward: { kind: 'PERCENT', bps: 1000 },
    ...extra,
  });
  const created = async (input: Record<string, unknown>) => {
    const result = await make(CreatePromotion).execute(admin, input);
    if (!result.ok) throw new Error(`create failed: ${JSON.stringify(result.error)}`);
    return result.value;
  };
  const line = (productId: Id<'Product'>, amount: bigint, sellerId = SELLER) => ({
    id: `l-${productId.slice(-4)}-${sellerId.slice(-3)}`,
    sellerId,
    productId,
    unitPrice: money(amount, currency),
    quantity: 1,
  });
  const cart = (
    lines = [line(SAFFRON, 1000n), line(RICE, 2000n), line(SOAP, 4000n)],
    extra: Partial<QuoteRequest> = {},
  ): QuoteRequest => ({
    lines,
    shipping: [],
    code: null,
    isFirstOrder: false,
    customerAccountId: BUYER,
    testMode: true,
    orderCommission: money(1_000_000n, currency),
    ...extra,
  });
  const quoted = async (request = cart(), context = system) => {
    const result = await make(QuoteDiscounts).execute(context, request);
    if (!result.ok) throw new Error(`quote failed: ${JSON.stringify(result.error)}`);
    return result.value;
  };
  const offPerLine = async (request?: QuoteRequest) =>
    (await quoted(request)).lines.map((priced) => priced.gross - priced.net);

  it.each([
    ['a category', { categoryIds: [SPICES] }, [100n, 0n, 0n]],
    ['a category with what is below it', { categoryIds: [FOOD] }, [100n, 200n, 0n]],
    ['several categories', { categoryIds: [SPICES, HOME] }, [100n, 0n, 400n]],
    ['a brand', { brandIds: [ZAR] }, [100n, 0n, 0n]],
    ['a collection', { collectionIds: [RAMADAN] }, [0n, 200n, 400n]],
  ])('takes the discount off %s only', async (_name, goods, off) => {
    await created(platform(goods));
    expect(await offPerLine()).toEqual(off);
  });

  it('counts the minimum spend on the goods of the group only', async () => {
    await created(platform({ categoryIds: [FOOD], minSpendMinor: '3001' }));
    expect(await offPerLine()).toEqual([0n, 0n, 0n]);
    expect(await offPerLine(cart([line(SAFFRON, 1001n), line(RICE, 2000n)]))).not.toEqual([0n, 0n]);
  });

  it('keeps the sellers of a promotion as a second condition', async () => {
    await created(platform({ categoryIds: [FOOD], sellerIds: [SELLER_2] }));
    expect(await offPerLine(cart([line(RICE, 2000n), line(RICE, 2000n, SELLER_2)]))).toEqual([
      0n,
      200n,
    ]);
  });

  it("gives a seller's own category sale on the seller's goods only", async () => {
    const sale = await make(CreateOwnPromotion).execute(seller, {
      type: 'SELLER_SALE',
      name: 'Pantry week',
      funding: 'SELLER',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      reward: { kind: 'PERCENT', bps: 1000 },
      categoryIds: [FOOD],
    });
    expect(sale.ok).toBe(true);
    expect(
      await offPerLine(cart([line(RICE, 2000n), line(RICE, 2000n, SELLER_2), line(SOAP, 4000n)])),
    ).toEqual([200n, 0n, 0n]);
  });

  it('prices the sample sale of a seller on the goods of its category', async () => {
    const line = (productId?: string) => ({
      ...(productId === undefined ? {} : { productId }),
      unitPriceMinor: '2000',
      quantity: 1,
    });
    const discount = async (lines: object[]) => {
      const result = await make(PreviewOwnPromotion).execute(seller, {
        promotion: {
          type: 'SELLER_SALE',
          name: 'Pantry week',
          funding: 'SELLER',
          startsAt: T0.toString(),
          reward: { kind: 'PERCENT', bps: 1000 },
          categoryIds: [FOOD],
        },
        lines,
      });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value.discount;
    };
    // No product named: one the discount is for. A named one counts only when it is in the group.
    expect(await discount([line()])).toBe(200n);
    expect(await discount([line(RICE), line(SOAP)])).toBe(200n);
  });

  it("answers the signed-in customer's own checkout the same way", async () => {
    // A real order: only a promotion that is not a test one applies.
    const sale = await make(CreateOwnPromotion).execute(seller, {
      type: 'SELLER_SALE',
      name: 'Zar week',
      funding: 'SELLER',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      reward: { kind: 'PERCENT', bps: 1000 },
      brandIds: [ZAR],
    });
    expect(sale.ok).toBe(true);
    const result = await make(QuoteOwnDiscounts).execute(
      customer,
      cart(undefined, { testMode: false }),
    );
    expect(result.ok && result.value.totals.goodsDiscount).toBe(100n);
  });

  it('asks nobody when no live promotion names a group', async () => {
    await created(platform({ productIds: [RICE] }));
    expect(await offPerLine()).toEqual([0n, 200n, 0n]);
    expect(phase3.goodsGroups.catalogReads).toBe(0);
    expect(phase3.goodsGroups.collectionReads).toBe(0);
    await created(platform({ name: 'Ramadan', collectionIds: [RAMADAN] }));
    phase3.goodsGroups.collectionReads = 0;
    await quoted();
    expect(phase3.goodsGroups.catalogReads).toBe(0);
    expect(phase3.goodsGroups.collectionReads).toBe(1);
  });

  it.each(['broken', 'throws'] as const)(
    'gives nothing, and never fails the cart, when the groups cannot be read (%s)',
    async (fault) => {
      await created(platform({ categoryIds: [FOOD] }));
      await created(platform({ name: 'Ramadan', collectionIds: [RAMADAN] }));
      await created(platform({ name: 'Rice', productIds: [RICE] }));
      phase3.goodsGroups[fault] = true;
      expect(await offPerLine()).toEqual([0n, 200n, 0n]);
    },
  );

  it('gives nothing for a collection that is no longer a hand-picked showcase', async () => {
    await created(platform({ collectionIds: [RAMADAN] }));
    phase3.goodsGroups.lists.clear();
    expect(await offPerLine()).toEqual([0n, 0n, 0n]);
  });

  describe('the redemption', () => {
    const redeem = (request: QuoteRequest, expected: ReturnType<typeof summaryOf>) =>
      make(RedeemDiscounts).execute(system, {
        orderId: id<'Order'>(0x0de1),
        customerAccountId: BUYER,
        request,
        expected,
      });

    it('writes what the quote gave', async () => {
      await created(platform({ categoryIds: [FOOD] }));
      const request = cart();
      const result = await redeem(request, summaryOf(await quoted(request)));
      expect(result).toEqual({ ok: true, value: { outcome: 'redeemed' } });
      expect(phase3.redemptions.discounts.map((row) => row.amount)).toEqual([300n]);
    });

    it('answers the fresh quote when a product left the group meanwhile', async () => {
      await created(platform({ categoryIds: [FOOD] }));
      const request = cart();
      const expected = summaryOf(await quoted(request));
      phase3.goodsGroups.products.set(RICE, { categoryIds: [HOME], brandIds: [] });
      const result = await redeem(request, expected);
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'promotions.quote-changed', quote: { totals: { goodsDiscount: 100n } } },
      });
      expect(phase3.redemptions.discounts).toEqual([]);
    });
  });

  it('tells a buyer how much more of the goods of a code is needed', async () => {
    await created(
      platform({ type: 'CART_CODE', code: 'SPICE10', categoryIds: [FOOD], minSpendMinor: '5000' }),
    );
    const { codeRefusal } = await quoted(cart(undefined, { code: 'SPICE10' }));
    // The soap is not food: 3 000 of the 5 000 is in the cart.
    expect(codeRefusal).toEqual({ reason: 'minimum-spend', remaining: 2000n });
    const none = await quoted(cart([line(SOAP, 9000n)], { code: 'SPICE10' }));
    expect(none.codeRefusal).toEqual({ reason: 'no-saving', remaining: null });
  });

  describe('writing', () => {
    it('stores the groups, shows them and audits the kind only', async () => {
      const promotion = await created(platform({ categoryIds: [SPICES, HOME] }));
      expect(promotion).toMatchObject({
        productIds: [],
        categoryIds: [SPICES, HOME],
        brandIds: [],
        collectionIds: [],
      });
      expect(
        JSON.stringify(audits, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v)),
      ).not.toContain(SPICES);
      expect(audits[0]).toMatchObject({ after: { goodsTarget: 'category' } });
    });

    it('takes a collection only when its products are picked by hand and published', async () => {
      const refused = await make(CreatePromotion).execute(
        admin,
        platform({ collectionIds: [RAMADAN, BEST_SELLERS] }),
      );
      expect(refused).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'collectionIds.1', code: 'not-hand-picked' }],
        },
      });
      phase3.goodsGroups.broken = true;
      expect(
        await make(CreatePromotion).execute(admin, platform({ collectionIds: [RAMADAN] })),
      ).toEqual({ ok: false, error: { code: 'promotions.unavailable' } });
    });

    it('changes the kind of goods in an edit', async () => {
      const promotion = await created(platform({ categoryIds: [SPICES] }));
      const edited = await make(EditPromotion).execute(admin, {
        ...platform({ brandIds: [ZAR] }),
        promotionId: promotion.id,
      });
      expect(edited).toMatchObject({ ok: true, value: { categoryIds: [], brandIds: [ZAR] } });
    });

    it('asks sellers again when the goods of a campaign change', async () => {
      const campaign = platform({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 5000,
        categoryIds: [SPICES],
      });
      const promotion = await created(campaign);
      await make(SetCoFundingOptIn).execute(seller, {
        promotionId: promotion.id,
        optIn: true,
        expectedUpdatedAt: promotion.updatedAt.toString(),
      });
      const joined = async () =>
        (await deps.optIns.liveSellers(market, [promotion.id])).get(promotion.id) ?? [];
      const edit = (over: Record<string, unknown>) =>
        make(EditPromotion).execute(admin, { ...campaign, ...over, promotionId: promotion.id });
      expect((await edit({ name: 'Spices' })).ok).toBe(true);
      expect(await joined()).toEqual([SELLER]);
      expect((await edit({ categoryIds: [FOOD] })).ok).toBe(true);
      expect(await joined()).toEqual([]);
    });
  });

  it('tells a seller which categories a campaign is for, and what a sale there pays', async () => {
    const promotion = await created(
      platform({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 5000,
        categoryIds: [SPICES],
      }),
    );
    const campaigns = await make(ListSellerCampaigns).execute(seller, {});
    expect(campaigns.ok && campaigns.value[0]!.eligible).toEqual({
      scope: 'CATEGORIES',
      count: null,
      productIds: [],
      groupIds: [SPICES],
    });
    const discount = async (unit: object = {}) => {
      const payout = await make(PreviewSellerPayout).execute(seller, {
        promotionId: promotion.id,
        priceMinor: '10000',
        ...unit,
      });
      return payout.ok && payout.value.discount;
    };
    expect(await discount()).toBe(1000n);
    // A product of its own that it asks about: only one in the category gets the discount.
    const catalogue = deps.sellerCatalogue as FakeSellerCatalogue;
    const unit = { offerId: id<'Offer'>(0xf1), variantId: id<'Variant'>(0xf2) };
    (deps.sellerCommission as FakeSellerCommission).offerTaxBps.set(unit.offerId, 0);
    catalogue.product = SAFFRON;
    expect(await discount(unit)).toBe(1000n);
    catalogue.product = SOAP;
    expect(await discount(unit)).toBe(0n);
    catalogue.product = SAFFRON;
    phase3.goodsGroups.broken = true;
    expect(await discount(unit)).toBe(0n);
  });

  it('never advertises it as a discount on everything', async () => {
    const promotion = await created(platform({ brandIds: [ZAR], testMode: true }));
    const offer = await make(DescribeOffer).execute(visitor, {
      kind: 'promotion',
      id: promotion.id,
    });
    expect(offer).toMatchObject({ ok: true, value: { limitedItems: true } });
  });

  it('does not say a store has an offer that may match none of its goods', async () => {
    const sale = (goods: Record<string, unknown>) =>
      make(CreateOwnPromotion).execute(seller, {
        type: 'SELLER_SALE',
        name: 'Store week',
        funding: 'SELLER',
        startsAt: T0.subtract({ hours: 24 }).toString(),
        reward: { kind: 'PERCENT', bps: 1000 },
        ...goods,
      });
    expect((await sale({ categoryIds: [HOME] })).ok).toBe(true);
    expect(await make(ListStoreOffers).execute(visitor, {})).toEqual(ok([]));
    expect((await sale({ productIds: [RICE] })).ok).toBe(true);
    const offers = await make(ListStoreOffers).execute(visitor, {});
    expect(offers.ok && offers.value.map((offer) => offer.productIds)).toEqual([[RICE]]);
  });

  describe('"Try a cart" of a promotion that is not saved', () => {
    const preview = (promotion: Record<string, unknown>, inside?: readonly string[]) =>
      make(PreviewQuote).execute(admin, {
        lines: [
          { id: 'in', productId: id(0x71), sellerId: SELLER, unitPriceMinor: '1000', quantity: 1 },
          { id: 'out', productId: id(0x72), sellerId: SELLER, unitPriceMinor: '1000', quantity: 1 },
        ],
        testMode: true,
        promotion,
        ...(inside === undefined ? {} : { insideProductIds: inside }),
      });
    const off = async (...args: Parameters<typeof preview>) => {
      const result = await preview(...args);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value.lines.map((priced) => priced.gross - priced.net);
    };

    it('takes the discount off the lines that stand for its goods', async () => {
      for (const goods of [
        { categoryIds: [SPICES] },
        { brandIds: [ZAR] },
        { collectionIds: [RAMADAN] },
      ]) {
        expect(await off(platform({ ...goods, testMode: true }), [id(0x71)])).toEqual([100n, 0n]);
        expect(await off(platform({ ...goods, testMode: true }))).toEqual([0n, 0n]);
      }
    });

    it('refuses a stand-in that is not a product id', async () => {
      expect(await preview(platform({ categoryIds: [SPICES] }), ['spice'])).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'insideProductIds.0', code: 'value' }],
        },
      });
    });
  });
});
