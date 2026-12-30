import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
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
  withGifts,
  withShopOffers,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import type { PromotionListDependencies } from './promotions-dependencies';
import { CountOwnPromotions } from './use-cases/count-own-promotions.use-case';
import { CreateOwnPromotion } from './use-cases/create-own-promotion.use-case';
import { EditOwnPromotion } from './use-cases/edit-own-promotion.use-case';
import { ExportOwnPromotions } from './use-cases/export-own-promotions.use-case';
import { DecidePromotionReview } from './use-cases/decide-promotion-review.use-case';
import { ListOwnPromotionPage } from './use-cases/list-own-promotion-page.use-case';
import { PausePromotion } from './use-cases/pause-promotion.use-case';
import { PreviewOwnPromotion } from './use-cases/preview-own-promotion.use-case';
import { ResumeOwnPromotion } from './use-cases/resume-own-promotion.use-case';
import { SetPromotionsStatus } from './use-cases/set-promotions-status.use-case';
import { ViewOwnPromotion } from './use-cases/view-own-promotion.use-case';
import { ViewOwnPromotionFormOptions } from './use-cases/view-own-promotion-form-options.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The seller's own promotions (marketing plan PR 0.6) in memory on both Market fixtures (AU: new
// seller under 30 days, review above 50%, maximum 70%; ZZ: 14 days, 40%): the super list, one
// promotion, the form's facts and "You receive", each for the session's seller only.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x5e1);
const OTHER = id<'Seller'>(0x5e2);
const product = (n: number) => id<'Product'>(0x1000 + n);
const at = (hours: number) => T0.add({ hours }).toString();

describe.each([['AU'], ['ZZ']] as const)("a seller's own promotions in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const rules = markets.get(market.marketId).promotions!;
  const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const settings = policy.settings(market)!;

  let clock: FixedClock;
  let promotions: MemoryPromotions;
  let activity: FakeSellerActivity;
  let commission: FakeSellerCommission;
  let deps: PromotionListDependencies;
  const gate = createUseCaseGate(markets, {
    check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
  });

  const session = (population: 'admin' | 'seller' | 'customer', sellerId: Id<'Seller'> | null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x63),
        sellerId,
      }),
      'promo-own-abcdef',
    );
  const seller = session('seller', SELLER);
  const other = session('seller', OTHER);
  const admin = session('admin', null);
  const actingAs = {
    ...seller,
    actor: { ...seller.actor, actingAs: { adminAccountId: id<'Account'>(0xad) } },
  } as unknown as CallContext;

  const make = <U>(type: new (g: typeof gate, d: PromotionListDependencies) => U): U =>
    new type(gate, deps);

  beforeEach(async () => {
    clock = new FixedClock(T0);
    promotions = new MemoryPromotions();
    activity = new FakeSellerActivity();
    commission = new FakeSellerCommission();
    activity.since.set(SELLER, T0.subtract({ hours: 24 * 400 }));
    activity.since.set(OTHER, T0.subtract({ hours: 24 * 400 }));
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      promotions,
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: new MemoryPromotionsSetting(),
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
      sellerCommission: commission,
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      ...phase3Fakes(),
      stepUp: new FakeStepUp(() => clock.now()),
      audit: { record: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
      sellerNames: { storeNames: () => Promise.resolve(new Map()) },
      productNames: { productNames: () => Promise.resolve(new Map()) },
      manageProbe: { execute: () => Promise.resolve({ ok: false }) },
      sheetWriter: new ExceljsSheetWriter(),
    };
    await make(SetPromotionsStatus).execute(admin, { status: 'active' });
  });

  const sale = (extra: Record<string, unknown> = {}) => ({
    type: 'SELLER_SALE',
    name: 'Spring sale',
    funding: 'SELLER',
    startsAt: at(-24),
    reward: { kind: 'PERCENT', bps: 1000 },
    productIds: [product(1)],
    ...extra,
  });
  const cartCode = (extra: Record<string, unknown> = {}) => ({
    ...sale({ type: 'CART_CODE', code: 'SPRING10', ...extra }),
    productIds: [],
  });
  const create = async (body: object, as = seller) => {
    const made = await make(CreateOwnPromotion).execute(as, body);
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    return made.value;
  };

  describe('the super list', () => {
    let sold: Id<'Promotion'>;
    beforeEach(async () => {
      sold = (await create(sale({ name: 'Honey sale', budgetMinor: '1000' }))).id;
      await create(cartCode({ name: 'Code later', startsAt: at(48) }));
      const high = { kind: 'PERCENT', bps: rules.priorApprovalDiscountBps + 100 };
      await create(sale({ name: 'Big sale', reward: high }));
      await create(sale({ name: 'Theirs', budgetMinor: '1000' }), other);
      const spent = {
        usesCount: 4,
        spentMinor: 900n,
        sellerShareMinor: 900n,
        platformShareMinor: 0n,
      };
      for (const record of promotions.records.values()) {
        if (record.budgetMinor !== null) promotions.usage.set(record.id, spent);
      }
    });
    const list = async (query: Record<string, string>, as = seller) => {
      const page = await make(ListOwnPromotionPage).execute(as, { query });
      if (!page.ok) throw new Error(JSON.stringify(page.error));
      return page.value;
    };
    const names = async (query: Record<string, string>) =>
      (await list(query)).items.map((row) => row.name).sort();

    it('holds the promotions of the session seller only, with its own money', async () => {
      expect(await names({})).toEqual(['Big sale', 'Code later', 'Honey sale']);
      expect((await list({}, other)).items.map((row) => row.name)).toEqual(['Theirs']);
      const [row] = (await list({ q: 'honey' })).items;
      expect(row).toMatchObject({
        id: sold,
        status: 'ACTIVE',
        usesCount: 4,
        budgetMinor: 1000n,
        spentMinor: 900n,
        budgetUse: { percent: 90, level: 'warning' },
        currency: settings.currency,
      });
    });

    it('says which customers a discount is for, and the date on a pack', async () => {
      deps = { ...deps, policy: withShopOffers(deps.policy) };
      activity.zone = 'UTC';
      const packDate = { kind: 'USE_BY', date: at(24).slice(0, 10) };
      await create(
        sale({ name: 'New here', type: 'CUSTOMER_GROUP', segment: { kind: 'SELLER_NEW' } }),
      );
      await create(
        sale({
          name: 'Last loaves',
          type: 'FLASH_SALE',
          endsAt: at(1),
          flash: { unitLimit: 5, timeZone: 'UTC', packDate },
        }),
      );
      const facts = (await list({})).items.map((row) => [row.name, row.segmentKind, row.packDate]);
      expect(facts).toContainEqual(['New here', 'SELLER_NEW', null]);
      expect(facts).toContainEqual(['Last loaves', null, packDate]);
      expect(facts).toContainEqual(['Big sale', null, null]);
    });

    it('has tabs, filters, sorts and both paging modes', async () => {
      expect(await names({ view: 'active' })).toEqual(['Honey sale']);
      expect(await names({ view: 'scheduled' })).toEqual(['Code later']);
      expect(await names({ view: 'waiting' })).toEqual(['Big sale']);
      expect(await names({ type: 'CART_CODE,SELLER_SALE', q: 'spring10' })).toEqual(['Code later']);
      expect(await names({ status: 'PENDING_APPROVAL' })).toEqual(['Big sale']);
      // Only its own low budget, never the other seller's.
      expect(await names({ budget: 'warning' })).toEqual(['Honey sale']);
      const first = await list({ sort: 'name', pageSize: '2' });
      expect(first).toMatchObject({ total: 3, hasNext: true, paging: 'pages' });
      expect(first.items.map((row) => row.name)).toEqual(['Big sale', 'Code later']);
      expect(await list({ paging: 'prev-next', pageSize: '2', page: '2' })).toMatchObject({
        total: null,
        hasNext: false,
      });
    });

    it('counts each tab and the low budgets of the seller', async () => {
      const counted = await make(CountOwnPromotions).execute(seller, { query: { q: 's' } });
      expect(counted).toEqual({
        ok: true,
        value: {
          counts: { all: 3, active: 1, scheduled: 1, paused: 0, waiting: 1, ended: 0 },
          budgetWarnings: 1,
        },
      });
    });

    it('writes a file of the chosen rows, and refuses it when one is not the seller own', async () => {
      const file = await make(ExportOwnPromotions).execute(seller, {
        query: { format: 'csv', columns: 'type,status,budget', ids: sold },
      });
      if (!file.ok) throw new Error(JSON.stringify(file.error));
      let text = '';
      for await (const chunk of file.value.chunks) text += chunk.toString();
      expect(file.value.filename).toBe('discounts-2026-10-25.csv');
      expect(text).toContain('Honey sale');
      expect(text).not.toContain('Big sale');
      const [theirs] = (await list({}, other)).items;
      const mixed = await make(ExportOwnPromotions).execute(seller, {
        query: { ids: `${sold},${theirs!.id}` },
      });
      expect(mixed).toEqual({ ok: false, error: { code: 'promotions.not-found' } });
    });

    it.each([
      [{ owner: 'SELLER' }, 'owner'],
      [{ sellerId: OTHER }, 'sellerId'],
      [{ view: 'needs-review' }, 'view'],
      [{ type: 'FREE_SHIPPING' }, 'type'],
      [{ page: 'x' }, 'page'],
    ])('refuses %j', async (query, path) => {
      const page = await make(ListOwnPromotionPage).execute(seller, { query });
      expect(page).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path }] },
      });
    });
  });

  it('answers nobody but a seller of its own session, and nothing while promotions are off', async () => {
    const one = await create(sale());
    const asked = (context: CallContext) => [
      make(ListOwnPromotionPage).execute(context, {}),
      make(CountOwnPromotions).execute(context, {}),
      make(ExportOwnPromotions).execute(context, {}),
      make(ViewOwnPromotion).execute(context, { promotionId: one.id }),
      make(ViewOwnPromotionFormOptions).execute(context, {}),
      make(PreviewOwnPromotion).execute(context, {
        promotion: sale(),
        lines: [{ unitPriceMinor: '1000', quantity: 1 }],
      }),
    ];
    for (const context of [admin, session('customer', null), actingAs]) {
      for (const answer of await Promise.all(asked(context))) {
        expect(answer).toEqual({ ok: false, error: { code: 'access.denied' } });
      }
    }
    await make(SetPromotionsStatus).execute(admin, { status: 'off' });
    for (const answer of await Promise.all(asked(seller))) {
      expect(answer).toEqual({ ok: false, error: { code: 'promotions.disabled' } });
    }
  });

  it('reads one promotion with its state now; another seller gets the answer of an unknown one', async () => {
    const one = await create(sale({ startsAt: at(48) }));
    expect(await make(ViewOwnPromotion).execute(seller, { promotionId: one.id })).toMatchObject({
      ok: true,
      value: { id: one.id, displayStatus: 'SCHEDULED', usesCount: 0 },
    });
    const missing = { ok: false, error: { code: 'promotions.not-found' } };
    expect(await make(ViewOwnPromotion).execute(other, { promotionId: one.id })).toEqual(missing);
    expect(
      await make(ViewOwnPromotion).execute(seller, { promotionId: id<'Promotion'>(0xdead) }),
    ).toEqual(missing);
    expect(await make(ViewOwnPromotion).execute(seller, { promotionId: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
  });

  it('tells the seller why an admin rejected it, and the note', async () => {
    const one = await create(sale());
    const page = () => make(ViewOwnPromotion).execute(seller, { promotionId: one.id });
    expect(await page()).toMatchObject({ ok: true, value: { rejection: null } });
    const [entry] = await deps.reviews.listOpen(market, 1);
    const rejected = await make(DecidePromotionReview).execute(admin, {
      reviewId: entry!.id,
      decision: 'REJECT',
      promotionVersion: one.updatedAt.toString(),
      rejectionReason: 'WRONG_PRODUCTS',
      rejectionNote: 'Leave the honey out.',
    });
    expect(rejected.ok).toBe(true);
    expect(await page()).toMatchObject({
      ok: true,
      value: {
        displayStatus: 'REJECTED',
        rejection: { reason: 'WRONG_PRODUCTS', note: 'Leave the honey out.' },
      },
    });
  });

  it("does not overwrite what changed since the seller's form was opened", async () => {
    const one = await create(sale());
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    await make(PausePromotion).execute(admin, { promotionId: one.id });
    const edit = (expectedUpdatedAt: string) =>
      make(EditOwnPromotion).execute(seller, {
        ...sale({ name: 'Renamed' }),
        promotionId: one.id,
        expectedUpdatedAt,
      });
    expect(await edit(one.updatedAt.toString())).toEqual({
      ok: false,
      error: { code: 'promotions.invalid-state' },
    });
    expect(await edit('yesterday')).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'expectedUpdatedAt' }] },
    });
    expect((await edit(clock.now().toString())).ok).toBe(true);
  });

  it("keeps an admin's pause through any edit of the seller, and the seller cannot resume it", async () => {
    const one = await create(sale());
    await make(PausePromotion).execute(admin, { promotionId: one.id });
    const edit = (bps: number) =>
      make(EditOwnPromotion).execute(seller, {
        ...sale({ reward: { kind: 'PERCENT', bps } }),
        promotionId: one.id,
      });
    const held = { ok: true, value: { status: 'PAUSED', pausedBy: 'ADMIN' } };
    // Up over the approval threshold, then back under it: neither puts it on sale again.
    expect(await edit(rules.priorApprovalDiscountBps + 100)).toMatchObject(held);
    // The new terms were not approved, so the approval threshold still holds once it is resumed.
    expect(promotions.records.get(one.id)?.priorApproved).toBe(false);
    expect(await edit(1000)).toMatchObject(held);
    // Nor does the threshold of a new seller.
    activity.since.set(SELLER, clock.now());
    expect(await edit(1000)).toMatchObject(held);
    expect(await make(ResumeOwnPromotion).execute(seller, { promotionId: one.id })).toEqual({
      ok: false,
      error: { code: 'promotions.invalid-state' },
    });
  });

  it("answers the form with the Market's limits and whether everything waits for approval", async () => {
    await create(sale());
    const options = () => make(ViewOwnPromotionFormOptions).execute(seller, {});
    expect(await options()).toEqual({
      ok: true,
      value: {
        currency: settings.currency,
        timeZone: settings.timeZone,
        hoursTimeZone: settings.timeZone,
        sellerMaxDiscountBps: rules.sellerMaxDiscountBps,
        approvalAboveBps: rules.priorApprovalDiscountBps,
        newSeller: false,
        newSellerDays: rules.newSellerDays,
        activeCount: 1,
        maxActive: settings.maxActivePromotionsPerSeller,
        gifts: false,
        shopCustomerGroups: false,
        returningDays: settings.rules.customerGroupReturningDays ?? null,
        nearExpirySale: false,
      },
    });
    const policy = deps.policy;
    deps = { ...deps, policy: withShopOffers(policy) };
    expect(await options()).toMatchObject({
      ok: true,
      value: { shopCustomerGroups: true, nearExpirySale: true },
    });
    deps = { ...deps, policy };
    activity.since.set(SELLER, T0.subtract({ hours: 24 * (rules.newSellerDays - 1) }));
    expect(await options()).toMatchObject({ ok: true, value: { newSeller: true } });
    // An age that cannot be read is a new seller, as at create.
    activity.since.delete(SELLER);
    expect(await options()).toMatchObject({ ok: true, value: { newSeller: true } });
    // The form opens without the seller's zone; only a discount with hours needs it.
    activity.zoneUnreadable = true;
    expect(await options()).toMatchObject({ ok: true, value: { hoursTimeZone: null } });
  });

  describe('"You receive" of a sample sale', () => {
    const sample = async (promotion: object, lines: object[]) => {
      const answer = await make(PreviewOwnPromotion).execute(seller, { promotion, lines });
      if (!answer.ok) throw new Error(JSON.stringify(answer.error));
      return answer.value;
    };
    const one = [{ unitPriceMinor: '10000', quantity: 1 }];

    it('takes the discount, then the commission on what is left, and saves nothing', async () => {
      const result = await sample(sale({ reward: { kind: 'PERCENT', bps: 2000 } }), one);
      const own = await commission.commissionOn(
        seller,
        8000n,
        settings.pricesIncludeTax,
        1000,
        null,
      );
      expect(result).toEqual({
        currency: settings.currency,
        goods: 10000n,
        discount: 2000n,
        buyerPays: 8000n,
        commissionRateBps: 1500,
        commission: own!.commission,
        ...{ commissionTaxRateBps: null, commissionTaxIncluded: false, commissionTax: 0n },
        sellerReceives: 8000n - own!.commission,
        taxRateEstimated: true,
        approval: null,
        heldUntilReviewed: false,
      });
      expect(promotions.records.size).toBe(0);
    });

    it('takes off the tax on the commission too, once one applies', async () => {
      const input = sale({ reward: { kind: 'PERCENT', bps: 2000 } });
      const before = await sample(input, one);
      commission.commissionTaxBps = 1000;
      const after = await sample(input, one);
      const tax = (after as { commissionTax: bigint }).commissionTax;
      expect(tax).toBeGreaterThan(0n);
      expect(after).toEqual({
        ...(before as object),
        commissionTaxRateBps: 1000,
        commissionTax: tax,
        sellerReceives: (before as { sellerReceives: bigint }).sellerReceives - tax,
      });
    });

    it.each([
      ['a code', () => cartCode(), 1, 1000n],
      ['a cart discount', () => ({ ...cartCode({ type: 'CART_DISCOUNT', code: null }) }), 1, 1000n],
      ['a follower offer', () => sale({ type: 'STORE_FOLLOWER' }), 1, 1000n],
      [
        'a flash sale',
        () =>
          sale({
            type: 'FLASH_SALE',
            endsAt: at(24),
            flash: { unitLimit: 5, timeZone: settings.timeZone },
          }),
        1,
        1000n,
      ],
      [
        'buy 2 get 1 free',
        () =>
          sale({
            type: 'BUY_X_GET_Y',
            buyQty: 2,
            getQty: 1,
            reward: { kind: 'PERCENT', bps: 10000 },
          }),
        3,
        10000n,
      ],
      [
        '3 for 250.00',
        () => sale({ type: 'MULTI_BUY', reward: undefined, groupQty: 3, groupPriceMinor: '25000' }),
        3,
        5000n,
      ],
    ])('works for %s', async (_label, promotion, quantity, discount) => {
      const result = await sample(promotion(), [{ unitPriceMinor: '10000', quantity }]);
      expect(result.discount).toBe(discount);
      expect(result.sellerReceives).toBe(result.buyerPays - result.commission);
    });

    it('prices a discount for new and for returning customers on such a customer', async () => {
      deps = { ...deps, policy: withShopOffers(deps.policy) };
      for (const kind of ['SELLER_NEW', 'SELLER_RETURNING']) {
        const promotion = sale({ type: 'CUSTOMER_GROUP', segment: { kind } });
        expect(await sample(promotion, one)).toMatchObject({ discount: 1000n });
      }
    });

    it('prices a bundle on its own products', async () => {
      const result = await sample(
        sale({
          type: 'BUNDLE',
          productIds: undefined,
          reward: { kind: 'FIXED', amountMinor: '1000' },
          bundleItems: [
            { productId: product(1), quantity: 1 },
            { productId: product(2), quantity: 2 },
          ],
        }),
        [
          { productId: product(1), unitPriceMinor: '6000', quantity: 1 },
          { productId: product(2), unitPriceMinor: '2000', quantity: 2 },
        ],
      );
      expect(result).toMatchObject({ goods: 10000n, discount: 1000n });
    });

    it('prices a gift with purchase: the goods that earn it and the gift', async () => {
      deps = { ...deps, policy: withGifts(policy) };
      const gift = sale({
        type: 'GIFT_WITH_PURCHASE',
        productIds: undefined,
        giftProductId: product(3),
        getQty: 2,
        minSpendMinor: '10000',
        reward: { kind: 'FIXED', amountMinor: '1000' },
      });
      const dates = { productId: product(3), unitPriceMinor: '900', quantity: 2 };
      const result = await sample(gift, [...one, dates]);
      expect(result).toMatchObject({ goods: 11800n, discount: 1800n, buyerPays: 10000n });
      expect(result.sellerReceives).toBe(result.buyerPays - result.commission);
      expect(await sample(gift, one)).toMatchObject({ discount: 0n });
    });

    it('says when the promotion waits for approval, and why', async () => {
      const high = { kind: 'PERCENT', bps: rules.priorApprovalDiscountBps + 100 };
      const result = await sample(sale({ reward: high }), one);
      // Once approved the whole percentage applies.
      expect(result).toMatchObject({
        approval: 'HIGH_DISCOUNT',
        discount: BigInt(high.bps),
        heldUntilReviewed: false,
      });
      activity.since.set(SELLER, T0.subtract({ hours: 24 }));
      expect(await sample(sale(), one)).toMatchObject({ approval: 'NEW_SELLER' });
    });

    it('holds a fixed amount to the approval threshold until it is reviewed, as checkout does', async () => {
      const result = await sample(sale({ reward: { kind: 'FIXED', amountMinor: '6500' } }), one);
      expect(result).toMatchObject({
        approval: null,
        discount: BigInt(rules.priorApprovalDiscountBps),
        heldUntilReviewed: true,
      });
    });

    it('gives no discount below the minimum spend', async () => {
      const result = await sample(cartCode({ minSpendMinor: '20000' }), one);
      expect(result).toMatchObject({ discount: 0n, buyerPays: 10000n });
    });

    it('refuses a draft it would not save and a bad sample, each under its own path', async () => {
      const refused = async (promotion: unknown, lines: unknown) => {
        const answer = await make(PreviewOwnPromotion).execute(seller, { promotion, lines });
        if (answer.ok || answer.error.code !== 'validation.failed') throw new Error('not refused');
        return answer.error.fields.map((field) => field.path);
      };
      expect(await refused(sale({ reward: { kind: 'PERCENT', bps: 9000 } }), one)).toEqual([
        'promotion.reward.bps',
      ]);
      expect(await refused(sale({ funding: 'PLATFORM' }), one)).toContain('promotion.funding');
      expect(await refused(undefined, one)).toEqual(['promotion']);
      expect(await refused(sale(), [])).toEqual(['lines']);
      expect(
        await refused(sale(), [
          { unitPriceMinor: '0', quantity: 1 },
          { unitPriceMinor: '100', quantity: 1.5 },
          { unitPriceMinor: '100', quantity: 1, productId: 'x' },
          null,
        ]),
      ).toEqual(['lines.0.unitPriceMinor', 'lines.1.quantity', 'lines.2.productId', 'lines.3']);
    });

    it('shows no money when the commission or the tax rate cannot be read', async () => {
      const unavailable = { ok: false, error: { code: 'promotions.unavailable' } };
      const ask = () =>
        make(PreviewOwnPromotion).execute(seller, { promotion: sale(), lines: one });
      commission.rate = null;
      expect(await ask()).toEqual(unavailable);
      commission.rate = 1500;
      commission.taxBps = null;
      expect(await ask()).toEqual(unavailable);
    });
  });
});
