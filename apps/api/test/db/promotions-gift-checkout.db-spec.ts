import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import { CheckoutSummaryOf } from '../../src/modules/ordering/application/use-cases/checkout-summary.use-case';
import { PayByCard } from '../../src/modules/ordering/application/use-cases/pay-by-card.use-case';
import type { PromotionsDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import type { PromotionsPolicy } from '../../src/modules/promotions/application/ports/promotions-policy';
import { CheckWasPrice } from '../../src/modules/promotions/application/use-cases/check-was-price.use-case';
import { CreateOwnPromotion } from '../../src/modules/promotions/application/use-cases/create-own-promotion.use-case';
import { DescribeOffer } from '../../src/modules/promotions/application/use-cases/describe-offer.use-case';
import { ListStaleRedemptions } from '../../src/modules/promotions/application/use-cases/list-stale-redemptions.use-case';
import { QuoteDiscounts } from '../../src/modules/promotions/application/use-cases/quote-discounts.use-case';
import { QuoteOwnDiscounts } from '../../src/modules/promotions/application/use-cases/quote-own-discounts.use-case';
import { RedeemDiscounts } from '../../src/modules/promotions/application/use-cases/redeem-discounts.use-case';
import { RedeemOwnDiscounts } from '../../src/modules/promotions/application/use-cases/redeem-own-discounts.use-case';
import { SetPromotionsStatus } from '../../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { SettleRedemptions } from '../../src/modules/promotions/application/use-cases/settle-redemptions.use-case';
import { ViewFreeShippingThreshold } from '../../src/modules/promotions/application/use-cases/view-free-shipping-threshold.use-case';
import { ConfigPromotionsPolicy } from '../../src/modules/promotions/infrastructure/config-promotions-policy';
import { CryptoBatchCodeCrypto } from '../../src/modules/promotions/infrastructure/crypto-batch-code-crypto';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PrismaMarketSettingRepository } from '../../src/modules/promotions/infrastructure/prisma-market-setting.repository';
import { PrismaOptInRepository } from '../../src/modules/promotions/infrastructure/prisma-opt-in.repository';
import { PrismaPromotionRepository } from '../../src/modules/promotions/infrastructure/prisma-promotion.repository';
import { PrismaRedemptionRepository } from '../../src/modules/promotions/infrastructure/prisma-redemption.repository';
import { PrismaReferralRepository } from '../../src/modules/promotions/infrastructure/prisma-referral.repository';
import { PrismaReferralPointsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-points.repository';
import { PrismaReferralTermsRepository } from '../../src/modules/promotions/infrastructure/prisma-referral-terms.repository';
import { PrismaReviewQueueRepository } from '../../src/modules/promotions/infrastructure/prisma-review-queue.repository';
import {
  PrismaFirstOrderSettingsRepository,
  PrismaFreeShippingModeRepository,
  PrismaShippingThresholdRepository,
} from '../../src/modules/promotions/infrastructure/prisma-settings.repository';
import { RedemptionFlashSales } from '../../src/modules/promotions/infrastructure/redemption-flash-sales';
import { PromotionsFacadeImplementation } from '../../src/modules/promotions/presentation/promotions.facade';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  AllowAllDeliveryMethods,
  FakeAttemptLimits,
  FakeCart,
  FakeCommission,
  FakeCommissionRewards,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeCreditGuard,
  FakeOrderWallet,
  FakeLabels,
  FakeOrderSources,
  FakePickupVault,
  FakeReferences,
  FakeSellerZones,
  FakeShipping,
  FakeShipToCipher,
  FakeStoreSchedules,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  MemoryOrders,
  MemoryPickupCodes,
  NO_AUDIT,
  NO_REFUNDS,
  TEST_DELIVERY_ADDRESS,
} from '../support/ordering-fakes';
import { testOrderingPolicy } from '../support/ordering-policy';
import { FakeOrderGoods, FakeOrderProducts } from '../support/ordering-promotions-fakes';
import { FakeUnitOfWork } from '../support/pricing-fakes';
import {
  FakeInvitePoints,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeStepUp,
  phase3Fakes,
  withGifts,
} from '../support/promotions-fakes';
import {
  TEST_CODE_PEPPER,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// Marketing phase 2, PR 2.3: a gift with purchase from the seller's form to the order. The real
// checkout (its summary and Pay) asks the real promotions facade on the real stores; only the cart,
// the stock, the card and the other modules around the price are fakes.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');

describe.each(TEST_MARKETS)('a gift with purchase at checkout in market %s (db)', (code) => {
  const market = marketOf(code);
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const policy: PromotionsPolicy = withGifts(
    new ConfigPromotionsPolicy(markets, new FakeTaxTopics()),
  );
  const as = (
    population: 'admin' | 'seller' | 'customer',
    sellerId: Id<'Seller'> | null = null,
  ): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      'gift-checkout-0001',
    );

  let db: Persistence;
  let deps: PromotionsDependencies;
  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);

  beforeAll(async () => {
    db = createPersistence();
    const redemptions = new PrismaRedemptionRepository(db.service);
    deps = {
      unitOfWork: db.unitOfWork,
      promotions: new PrismaPromotionRepository(db.service),
      optIns: new PrismaOptInRepository(db.service),
      reviews: new PrismaReviewQueueRepository(db.service),
      settings: new PrismaMarketSettingRepository(db.service),
      firstOrder: new PrismaFirstOrderSettingsRepository(db.service),
      thresholds: new PrismaShippingThresholdRepository(db.service),
      freeShipping: new PrismaFreeShippingModeRepository(db.service),
      policy,
      batchCodes: new PrismaBatchCodeRepository(db.service),
      codeCrypto: new CryptoBatchCodeCrypto(TEST_CODE_PEPPER),
      flashSales: new RedemptionFlashSales(db.unitOfWork, redemptions),
      sellerActivity: new FakeSellerActivity(),
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      credits: new PrismaCreditRepository(db.service),
      referrals: new PrismaReferralRepository(db.service),
      referralTerms: new PrismaReferralTermsRepository(db.service),
      referralPoints: new PrismaReferralPointsRepository(db.service),
      invitePoints: new FakeInvitePoints(),
      redemptions,
      stepUp: new FakeStepUp(() => clock.now()),
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
    };
    const on = await make(SetPromotionsStatus).execute(as('admin'), { status: 'active' });
    expect(on.ok).toBe(true);
  });
  afterAll(async () => {
    await db.close();
  });

  /** "Spend 50.00 at this store, get one unit of `gift` free", with a budget of one gift. */
  const giftOf = async (sellerId: Id<'Seller'>, gift: Id<'Product'>) => {
    const activity = deps.sellerActivity as FakeSellerActivity;
    activity.since.set(sellerId, T0.subtract({ hours: 24 * 400 }));
    (deps.sellerCatalogue as FakeSellerCatalogue).sells = new Set([gift]);
    const made = await make(CreateOwnPromotion).execute(as('seller', sellerId), {
      type: 'GIFT_WITH_PURCHASE',
      name: 'Free dates',
      funding: 'SELLER',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      giftProductId: gift,
      getQty: 1,
      minSpendMinor: '5000',
      budgetMinor: '1000',
      reward: { kind: 'FIXED', amountMinor: '1000' },
    });
    if (!made.ok) throw new Error(`create failed: ${JSON.stringify(made.error)}`);
    expect(made.value).toMatchObject({ giftProductId: gift, getQty: 1, minSpendMinor: 5000n });
    return made.value.id;
  };

  /** A buyer's checkout of one store: goods at `prices`, the first of them being `gift` when asked. */
  const checkoutOf = (
    sellerId: Id<'Seller'>,
    gift: Id<'Product'>,
    prices: { readonly goods: bigint; readonly gift: bigint | null },
  ) => {
    const addressId = ids.next<'CustomerAddress'>();
    const context = as('customer');
    const products = new FakeOrderProducts();
    const cart = new FakeCart();
    const line = (amount: bigint, productId: Id<'Product'>) => {
      const offerId = ids.next<'Offer'>();
      products.byOffer.set(offerId, productId);
      return {
        offerId,
        variantId: ids.next<'Variant'>(),
        quantity: 1,
        state: 'buyable' as const,
        sellerId,
        unitPrice: money(amount, currency),
        taxInclusive: true,
        addedAt: T0.subtract({ hours: 1 }),
      };
    };
    cart.lines = [
      ...(prices.gift === null ? [] : [line(prices.gift, gift)]),
      line(prices.goods, ids.next<'Product'>()),
    ];
    const customers = new FakeCustomers();
    customers.addresses.set(addressId, {
      accountId: (context.actor as { accountId: Id<'Account'> }).accountId,
      address: TEST_DELIVERY_ADDRESS,
    });
    const shipping = new FakeShipping();
    shipping.quotedTotals.set(sellerId, money(0n, currency));
    const sellerZones = new FakeSellerZones();
    sellerZones.zones.set(sellerId, 'UTC');
    const orders = new MemoryOrders();
    // A buyer who has ordered before: the Market's first-order discount stays out of the numbers.
    orders.hasPaidOrder = () => Promise.resolve(true);
    const ordering: OrderingDependencies = {
      unitOfWork: new FakeUnitOfWork(),
      orders,
      refunds: NO_REFUNDS,
      audit: NO_AUDIT,
      gateway: new FakeGateway(),
      policy: testOrderingPolicy(markets),
      cart,
      customers,
      shipTo: new FakeShipToCipher(),
      inventory: new FakeInventory(),
      shipping,
      commission: new FakeCommission(),
      commissionRewards: new FakeCommissionRewards(),
      tax: new FakeTax(),
      taxCategories: new FakeTaxCategories(code === 'AU' ? 'taxable' : 'zz_standard'),
      platformDiscountTax: new FakePlatformDiscountTax(),
      products,
      goods: new FakeOrderGoods(),
      promotions: new PromotionsFacadeImplementation(
        make(QuoteDiscounts),
        make(RedeemDiscounts),
        make(CheckWasPrice),
        make(QuoteOwnDiscounts),
        make(RedeemOwnDiscounts),
        make(ListStaleRedemptions),
        make(SettleRedemptions),
        make(DescribeOffer),
        make(ViewFreeShippingThreshold),
      ),
      outbox: { append: () => Promise.resolve() },
      ids,
      clock,
      labels: new FakeLabels(),
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new MemoryPickupCodes(),
      pickupVault: new FakePickupVault(),
      sellerZones,
      references: new FakeReferences(),
      attempts: new FakeAttemptLimits(),
      orderSources: new FakeOrderSources(),
      storeSchedules: new FakeStoreSchedules(),
      wallet: new FakeOrderWallet(),
      identity: new FakeCreditGuard(),
    };
    return {
      orders,
      summary: async () => {
        const read = await new CheckoutSummaryOf(gate, ordering).execute(context, { addressId });
        if (!read.ok) throw new Error(`summary failed: ${JSON.stringify(read.error)}`);
        return read.value;
      },
      pay: async () => {
        const paid = await new PayByCard(gate, ordering).execute(context, {
          confirmationToken: 'ctoken_test_1',
          addressId,
        });
        if (!paid.ok) throw new Error(`pay failed: ${JSON.stringify(paid.error)}`);
        return orders.rows.get(paid.value.orderId)!;
      },
    };
  };
  const shop = async () => {
    const sellerId = ids.next<'Seller'>();
    const gift = ids.next<'Product'>();
    return { sellerId, gift, promotionId: await giftOf(sellerId, gift) };
  };
  const gifts = async (checkout: ReturnType<typeof checkoutOf>) => (await checkout.summary()).gifts;

  it('tells how much more to spend, then that the gift is earned, then gives it', async () => {
    const { sellerId, gift } = await shop();
    const offer = { sellerId, productId: gift, units: 1 };
    const short = checkoutOf(sellerId, gift, { goods: 4400n, gift: null });
    expect(await gifts(short)).toMatchObject([
      {
        ...offer,
        state: 'spend-more',
        remaining: money(600n, currency),
        maxPrice: money(1000n, currency),
      },
    ]);
    const enough = checkoutOf(sellerId, gift, { goods: 5000n, gift: null });
    expect(await gifts(enough)).toMatchObject([{ ...offer, state: 'earned', remaining: null }]);
    const full = await checkoutOf(sellerId, gift, { goods: 5000n, gift: 1000n }).summary();
    expect(full.gifts).toMatchObject([{ ...offer, state: 'given', remaining: null }]);
    expect(full.itemDiscount.amount).toBe(1000n);
    expect(full.discounts).toEqual([{ kind: 'gift', sellerId, amount: money(1000n, currency) }]);
  });

  it('spreads the gift over the lines of the paid order, so that none of them costs nothing', async () => {
    const { sellerId, gift } = await shop();
    const order = await checkoutOf(sellerId, gift, { goods: 5000n, gift: 1000n }).pay();
    const paid = order.lines.map((line) => line.lineAmount - line.discountAmount);
    expect(paid.every((amount) => amount > 0n)).toBe(true);
    expect(paid.reduce((sum, amount) => sum + amount, 0n)).toBe(5000n);
  });

  it('gives a budget of one gift once, and gives it back when that order falls through', async () => {
    const { sellerId, gift, promotionId } = await shop();
    const cart = () => checkoutOf(sellerId, gift, { goods: 5000n, gift: 1000n });
    const order = await cart().pay();
    expect((await cart().summary()).itemDiscount.amount).toBe(0n);

    const settled = await make(SettleRedemptions).execute(
      testCallContext(market, 'system', 'gift-checkout-system'),
      { orderId: order.id, outcome: 'cancelled' },
    );
    expect(settled).toEqual(ok({ outcome: 'released' }));
    expect((await cart().summary()).itemDiscount.amount).toBe(1000n);
    const held = await db.unitOfWork.run(market, async () =>
      ok(await deps.redemptions.forOrder(market, order.id)),
    );
    const row = held.ok ? held.value.find((one) => one.promotionId === promotionId) : undefined;
    expect(row).toMatchObject({ amount: 1000n, sellerShare: 1000n, status: 'RELEASED' });
  });

  it('gives nothing for a gift dearer than the seller said', async () => {
    const { sellerId, gift } = await shop();
    const dearer = await checkoutOf(sellerId, gift, { goods: 5000n, gift: 1001n }).summary();
    expect(dearer.itemDiscount.amount).toBe(0n);
  });
});
