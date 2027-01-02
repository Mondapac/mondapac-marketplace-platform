import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { parseGroupRule } from '../../src/modules/customers/domain/customer-group-rule';
import type { InvitationDependencies } from '../../src/modules/customers/application/seller-invitations-flow';
import type { SellerOrderCustomers } from '../../src/modules/customers/application/use-cases/seller-order-customers.use-case';
import type { ReadCustomerLastOrder } from '../../src/modules/customers/application/use-cases/read-customer-last-order.use-case';
import type { ReadDeliveryAddress } from '../../src/modules/customers/application/use-cases/read-delivery-address.use-case';
import type { ReadOwnLastOrder } from '../../src/modules/customers/application/use-cases/read-own-last-order.use-case';
import { ReadCustomerGroupMembership } from '../../src/modules/customers/application/use-cases/read-customer-group-membership.use-case';
import { ReadExclusiveSeller } from '../../src/modules/customers/application/use-cases/read-exclusive-seller.use-case';
import { ReadCustomerSellerLastOrders } from '../../src/modules/customers/application/use-cases/read-customer-seller-last-orders.use-case';
import { ReadOwnSellerLastOrders } from '../../src/modules/customers/application/use-cases/read-own-seller-last-orders.use-case';
import type { SellerCustomerDependencies } from '../../src/modules/customers/application/seller-customers-flow';
import { PrismaSellerCustomerRepository } from '../../src/modules/customers/infrastructure/prisma-seller-customers.repository';
import { ReadOwnCustomerGroupMembership } from '../../src/modules/customers/application/use-cases/read-own-customer-group-membership.use-case';
import { ReadOwnExclusiveSeller } from '../../src/modules/customers/application/use-cases/read-own-exclusive-seller.use-case';
import { PrismaCustomerGroupRepository } from '../../src/modules/customers/infrastructure/prisma-customer-groups.repository';
import { PrismaCustomerReadModelRepository } from '../../src/modules/customers/infrastructure/prisma-customer-read-models.repository';
import {
  PrismaInviteLinkRepository,
  PrismaSellerAttributionRepository,
} from '../../src/modules/customers/infrastructure/prisma-seller-invitations.repository';
import { CustomersCheckoutFacadeImplementation } from '../../src/modules/customers/presentation/customers-checkout.facade';
import { CustomersReadFacadeImplementation } from '../../src/modules/customers/presentation/customers-read.facade';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import { CheckoutSummaryOf } from '../../src/modules/ordering/application/use-cases/checkout-summary.use-case';
import { PayByCard } from '../../src/modules/ordering/application/use-cases/pay-by-card.use-case';
import type { PromotionsDependencies } from '../../src/modules/promotions/application/promotions-dependencies';
import type { PromotionsPolicy } from '../../src/modules/promotions/application/ports/promotions-policy';
import { CheckWasPrice } from '../../src/modules/promotions/application/use-cases/check-was-price.use-case';
import { CreateOwnPromotion } from '../../src/modules/promotions/application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from '../../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { DescribeOffer } from '../../src/modules/promotions/application/use-cases/describe-offer.use-case';
import { GenerateBatchCodes } from '../../src/modules/promotions/application/use-cases/generate-batch-codes.use-case';
import { GrantCoupon } from '../../src/modules/promotions/application/use-cases/grant-coupon.use-case';
import { ListMyCoupons } from '../../src/modules/promotions/application/use-cases/list-my-coupons.use-case';
import { SaveCode } from '../../src/modules/promotions/application/use-cases/save-code.use-case';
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
import {
  FacadeCustomerGroupMembership,
  FacadeCustomerOrderHistory,
  FacadeExclusiveCustomers,
} from '../../src/modules/promotions/infrastructure/facade-customer-order-history';
import { PrismaBatchCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-batch-code.repository';
import { PrismaCouponRepository } from '../../src/modules/promotions/infrastructure/prisma-coupon.repository';
import { PrismaSavedCodeRepository } from '../../src/modules/promotions/infrastructure/prisma-saved-code.repository';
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
  FakeCreditGuard,
  FakeOrderWallet,
  AllowAllDeliveryMethods,
  FakeAttemptLimits,
  FakeCart,
  FakeCommission,
  FakeCommissionRewards,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeLabels,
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
  FakeOrderSources,
} from '../support/ordering-fakes';
import { testOrderingPolicy } from '../support/ordering-policy';
import { FakeOrderGoods, FakeOrderProducts } from '../support/ordering-promotions-fakes';
import { FakeUnitOfWork } from '../support/pricing-fakes';
import {
  policyOf,
  FakeInvitePoints,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeStepUp,
  phase3Fakes,
  taxTopicsWhile,
  withRoomyGiftLimits,
} from '../support/promotions-fakes';
import {
  TEST_CODE_PEPPER,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { FakeTaxTopics, taxAnsweredIn } from '../support/fake-tax-topics';

// Marketing phase 0, PR 0.2: a customer-group discount reaches the buyer who is in the group. The
// real checkout (its summary and Pay) asks the real promotions facade under the BUYER's own
// context, which asks customers' real facades on the real stores. Only the cart, the stock, the
// card and the other modules around the price are fakes.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');

describe.each(TEST_MARKETS)('customer-group discounts at checkout in market %s (db)', (code) => {
  const market = marketOf(code);
  const taxAnswered = taxAnsweredIn(market.marketId);
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const adminId = ids.next<'Account'>();
  const as = (
    population: 'admin' | 'seller' | 'customer',
    accountId: Id<'Account'>,
    sellerId: Id<'Seller'> | null = null,
  ): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId,
      }),
      'group-checkout-0001',
    );
  const admin = as('admin', adminId);
  // Group discounts are the platform's money: no Market pays them before its tax ruling. The tests
  // take the ruling as confirmed (`confirmed`); without it the Market's own answer holds.
  const own = withRoomyGiftLimits(new ConfigPromotionsPolicy(markets, new FakeTaxTopics()));
  let confirmed = true;
  const policy: PromotionsPolicy = policyOf(
    (m) => {
      const settings = own.settings(m);
      if (settings === null) return null;
      return { ...settings, rules: { ...settings.rules, shopCustomerGroups: true } };
    },
    taxTopicsWhile(() => confirmed || taxAnswered),
  );

  let db: Persistence;
  let directory: PrismaCustomerReadModelRepository;
  let groups: PrismaCustomerGroupRepository;
  let links: PrismaInviteLinkRepository;
  let shopCustomers: PrismaSellerCustomerRepository;
  let attributions: PrismaSellerAttributionRepository;
  let deps: PromotionsDependencies;
  let activity: FakeSellerActivity;
  /** While true every read of a customer's groups fails, as when customers cannot answer. */
  let groupsDown = false;

  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);
  const makeMyCoupons = () =>
    new ListMyCoupons(gate, {
      ...deps,
      publicStores: { storesOf: () => Promise.resolve(new Map()) },
    });
  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  beforeAll(async () => {
    db = createPersistence();
    directory = new PrismaCustomerReadModelRepository(db.service);
    groups = new PrismaCustomerGroupRepository(db.service);
    links = new PrismaInviteLinkRepository(db.service);
    shopCustomers = new PrismaSellerCustomerRepository(db.service);
    attributions = new PrismaSellerAttributionRepository(db.service);
    const membership = {
      unitOfWork: db.unitOfWork,
      clock,
      groups: new Proxy(groups, {
        get: (target, key) =>
          key === 'isMember' && groupsDown
            ? () => Promise.reject(new Error('groups unreachable'))
            : (Reflect.get(target, key) as unknown),
      }),
    };
    const invitations = {
      unitOfWork: db.unitOfWork,
      attributions,
      clock,
    } as unknown as InvitationDependencies;
    const shopOrders = {
      unitOfWork: db.unitOfWork,
      readModels: directory,
      sellerCustomers: shopCustomers,
    } as unknown as SellerCustomerDependencies;
    // The reads this file does not ask about are absent: a call to one fails its test.
    const absent = undefined as unknown;
    const read = new CustomersReadFacadeImplementation(
      absent as ReadCustomerLastOrder,
      absent as ReadOwnLastOrder,
      new ReadCustomerGroupMembership(gate, membership),
      new ReadExclusiveSeller(gate, invitations),
      absent as SellerOrderCustomers,
      new ReadOwnCustomerGroupMembership(gate, membership),
      undefined,
      new ReadCustomerSellerLastOrders(gate, shopOrders),
      new ReadOwnSellerLastOrders(gate, shopOrders),
    );
    const checkout = new CustomersCheckoutFacadeImplementation(
      absent as ReadDeliveryAddress,
      new ReadOwnExclusiveSeller(gate, invitations),
    );
    const redemptions = new PrismaRedemptionRepository(db.service);
    activity = new FakeSellerActivity();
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
      sellerActivity: activity,
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3Fakes(),
      coupons: new PrismaCouponRepository(db.service),
      savedCodes: new PrismaSavedCodeRepository(db.service),
      groupMembership: new FacadeCustomerGroupMembership(read),
      orderHistory: new FacadeCustomerOrderHistory(read),
      exclusiveCustomers: new FacadeExclusiveCustomers(read, checkout),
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
    const on = await make(SetPromotionsStatus).execute(admin, { status: 'active' });
    expect(on.ok).toBe(true);
  });
  beforeEach(() => {
    confirmed = true;
    groupsDown = false;
  });
  afterAll(async () => {
    await db.close();
  });

  const buyer = async (): Promise<Id<'Account'>> => {
    const accountId = ids.next<'Account'>();
    await inUnit(() =>
      directory.upsertDirectory(
        market,
        {
          accountId,
          email: `${accountId}@example.test`,
          displayName: 'Sam',
          status: 'active',
          emailVerified: true,
          signedUpAt: T0,
        },
        T0,
      ),
    );
    return accountId;
  };
  const groupOf = async (
    members: readonly Id<'Account'>[],
    archivedAt: Temporal.Instant | null = null,
  ): Promise<string> => {
    const id = ids.next<'CustomerGroup'>();
    await inUnit(async () => {
      await groups.insert(market, {
        id,
        name: `Butchers ${id}`,
        description: null,
        kind: 'manual',
        rule: null,
        archivedAt,
        createdByAccountId: adminId,
        createdAt: T0,
        updatedAt: T0,
        version: 1,
      });
      await groups.addMembers(market, id, members, adminId, T0);
    });
    return id;
  };
  /** The platform's 10% for one group, live now. */
  const groupDiscount = async (groupId: string) => {
    const made = await make(CreatePromotion).execute(admin, {
      type: 'CUSTOMER_GROUP',
      name: `Wholesale ${groupId}`,
      funding: 'PLATFORM',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      budgetMinor: '100000',
      testMode: false,
      segment: { kind: 'MANUAL_GROUP', groupId },
      reward: { kind: 'PERCENT', bps: 1000 },
    });
    if (!made.ok) throw new Error(`create failed: ${JSON.stringify(made.error)}`);
    return made.value.id;
  };

  /** The buyer's checkout of one 100.00 line of the shop, on ordering's own flow. */
  const checkoutOf = (accountId: Id<'Account'>, sellerId = ids.next<'Seller'>()) => {
    const addressId = ids.next<'CustomerAddress'>();
    const cart = new FakeCart();
    cart.lines = [
      {
        offerId: ids.next<'Offer'>(),
        variantId: ids.next<'Variant'>(),
        quantity: 1,
        state: 'buyable',
        sellerId,
        unitPrice: money(10_000n, currency),
        taxInclusive: true,
        addedAt: T0.subtract({ hours: 1 }),
      },
    ];
    const customers = new FakeCustomers();
    customers.addresses.set(addressId, { accountId, address: TEST_DELIVERY_ADDRESS });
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
      wallet: new FakeOrderWallet(),
      identity: new FakeCreditGuard(),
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
      products: new FakeOrderProducts(),
      goods: new FakeOrderGoods(),
      orderSources: new FakeOrderSources(),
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
      storeSchedules: new FakeStoreSchedules(),
      references: new FakeReferences(),
      attempts: new FakeAttemptLimits(),
    };
    const context = as('customer', accountId);
    return {
      orders,
      summary: async (code: string | null = null) => {
        const read = await new CheckoutSummaryOf(gate, ordering).execute(context, {
          addressId,
          code,
        });
        if (!read.ok) throw new Error(`summary failed: ${JSON.stringify(read.error)}`);
        return read.value;
      },
      pay: (code: string | null = null) =>
        new PayByCard(gate, ordering).execute(context, {
          confirmationToken: 'ctoken_test_1',
          addressId,
          code,
        }),
    };
  };
  const discountOf = async (accountId: Id<'Account'>, sellerId?: Id<'Seller'>) =>
    (await checkoutOf(accountId, sellerId).summary()).itemDiscount.amount;

  it('gives a member the discount in the summary and in the order they pay', async () => {
    const member = await buyer();
    const promotionId = await groupDiscount(await groupOf([member]));
    const checkout = checkoutOf(member);
    expect((await checkout.summary()).itemDiscount.amount).toBe(1000n);

    const paid = await checkout.pay();
    if (!paid.ok) throw new Error(`pay failed: ${JSON.stringify(paid.error)}`);
    expect(checkout.orders.rows.get(paid.value.orderId)!.lines[0]!.discountAmount).toBe(1000n);
    // The redemption asked again under its own locks and held the same discount.
    const held = await inUnit(() => deps.redemptions.forOrder(market, paid.value.orderId));
    expect(held.map((row) => row.promotionId)).toContain(promotionId);
  });

  it('gives the discount of a group with conditions while the buyer meets them (PR 5.2)', async () => {
    const [newcomer, regular] = [await buyer(), await buyer()];
    const orders = (accountId: Id<'Account'>, orderCount: number) =>
      inUnit(() =>
        directory.upsertStats(
          market,
          {
            accountId,
            firstOrderAt: orderCount === 0 ? null : T0,
            lastOrderAt: orderCount === 0 ? null : T0,
            orderCount,
            spentMinor: 0n,
            currency: null,
            refundCount: 0,
            refundedMinor: 0n,
          },
          T0,
        ),
      );
    await orders(newcomer, 0);
    await orders(regular, 2);
    const id = ids.next<'CustomerGroup'>();
    const rule = parseGroupRule({ orders: { max: 0 } });
    if (!rule.ok) throw new Error('rule refused');
    await inUnit(() =>
      groups.insert(market, {
        id,
        name: `Newcomers ${id}`,
        description: null,
        kind: 'rule',
        rule: rule.value,
        archivedAt: null,
        createdByAccountId: adminId,
        createdAt: T0,
        updatedAt: T0,
        version: 1,
      }),
    );
    await groupDiscount(id);
    expect(await discountOf(newcomer)).toBe(1000n);
    expect(await discountOf(regular)).toBe(0n);
    await orders(newcomer, 1);
    expect(await discountOf(newcomer)).toBe(0n);
  });

  it('gives nothing to a buyer outside the group, or once the group is archived', async () => {
    const member = await buyer();
    const outsider = await buyer();
    await groupDiscount(await groupOf([member]));
    expect(await discountOf(outsider)).toBe(0n);
    const former = await buyer();
    await groupDiscount(await groupOf([former], T0));
    expect(await discountOf(former)).toBe(0n);
  });

  it('gives nothing while the membership cannot be read, and the checkout still answers', async () => {
    const member = await buyer();
    await groupDiscount(await groupOf([member]));
    groupsDown = true;
    expect(await discountOf(member)).toBe(0n);
    groupsDown = false;
    expect(await discountOf(member)).toBe(1000n);
  });

  it('never names the group or its promotion to the buyer', async () => {
    const member = await buyer();
    const groupId = await groupOf([member]);
    const promotionId = await groupDiscount(groupId);
    const checkout = checkoutOf(member);
    const summary = await checkout.summary();
    expect(summary.itemDiscount.amount).toBe(1000n);
    const shown = JSON.stringify([summary, await checkout.pay()], (_key, v) =>
      typeof v === 'bigint' ? v.toString() : (v as unknown),
    );
    for (const secret of [groupId, promotionId, 'Butchers', 'Wholesale', 'GROUP']) {
      expect(shown).not.toContain(secret);
    }
  });

  describe("a shop's new and returning customers (marketing plan PR 2.4)", () => {
    const shopDiscount = async (sellerId: Id<'Seller'>, segment: object) => {
      activity.since.set(sellerId, T0.subtract({ hours: 24 * 400 }));
      const made = await make(CreateOwnPromotion).execute(
        as('seller', ids.next<'Account'>(), sellerId),
        {
          type: 'CUSTOMER_GROUP',
          name: 'From this shop',
          funding: 'SELLER',
          startsAt: T0.subtract({ hours: 24 }).toString(),
          segment,
          reward: { kind: 'PERCENT', bps: 1000 },
        },
      );
      if (!made.ok) throw new Error(`create failed: ${JSON.stringify(made.error)}`);
      return made.value.id;
    };
    let codes = 0;
    const ordered = (accountId: Id<'Account'>, sellerId: Id<'Seller'>, daysAgo: number) => {
      codes += 1;
      const at = T0.subtract({ hours: 24 * daysAgo });
      return inUnit(() =>
        shopCustomers.upsert(
          market,
          {
            sellerId,
            accountId,
            orderCount: 1,
            firstOrderAt: at,
            lastOrderAt: at,
            spentMinor: 1_000n,
            currency,
            follower: false,
            followedAt: null,
            exclusive: false,
          },
          `SH7P-${codes.toString().padStart(4, '0')}`,
          T0,
        ),
      );
    };

    it('gives a first order from the shop its discount once, also to a customer of other shops', async () => {
      const shop = ids.next<'Seller'>();
      const promotionId = await shopDiscount(shop, { kind: 'SELLER_NEW' });
      const accountId = await buyer();
      await ordered(accountId, ids.next<'Seller'>(), 3);
      expect(await discountOf(accountId, shop)).toBe(1000n);
      const checkout = checkoutOf(accountId, shop);
      const paid = await checkout.pay();
      if (!paid.ok) throw new Error(`pay failed: ${JSON.stringify(paid.error)}`);
      expect(checkout.orders.rows.get(paid.value.orderId)!.lines[0]!.discountAmount).toBe(1000n);
      const held = await inUnit(() => deps.redemptions.forOrder(market, paid.value.orderId));
      expect(held.map((row) => row.promotionId)).toContain(promotionId);
      // The order is not in customers' own rows yet: the one use already holds the second one.
      expect(await discountOf(accountId, shop)).toBe(0n);
      await ordered(accountId, shop, 0);
      expect(await discountOf(accountId, shop)).toBe(0n);
    });

    it('gives a customer who stayed away the discount, and one who never came nothing', async () => {
      const shop = ids.next<'Seller'>();
      await shopDiscount(shop, { kind: 'SELLER_RETURNING', minDaysSinceLastOrder: 30 });
      const [away, recent, stranger] = [await buyer(), await buyer(), await buyer()];
      await ordered(away, shop, 30);
      await ordered(recent, shop, 29);
      expect(await discountOf(away, shop)).toBe(1000n);
      expect(await discountOf(recent, shop)).toBe(0n);
      expect(await discountOf(stranger, shop)).toBe(0n);
    });

    it('gives nothing to an account customers does not know yet', async () => {
      const shop = ids.next<'Seller'>();
      await shopDiscount(shop, { kind: 'SELLER_NEW' });
      expect(await discountOf(ids.next<'Account'>(), shop)).toBe(0n);
    });
  });

  describe('codes for one group only (marketing phase 1, PR 1.1)', () => {
    /** A public code, and a generated one for two uses, that only the group's members may use. */
    const codesFor = async (groupId: string): Promise<readonly string[]> => {
      const terms = {
        funding: 'PLATFORM',
        startsAt: T0.subtract({ hours: 24 }).toString(),
        budgetMinor: '100000',
        testMode: false,
        segment: { kind: 'MANUAL_GROUP', groupId },
        reward: { kind: 'PERCENT', bps: 1000 },
      };
      const text = `STAFF${ids.next<'code'>().replace(/-/g, '').slice(-12).toUpperCase()}`;
      const shared = await make(CreatePromotion).execute(admin, {
        ...terms,
        type: 'CART_CODE',
        name: `Staff ${text}`,
        code: text,
      });
      const batch = await make(CreatePromotion).execute(admin, {
        ...terms,
        type: 'BATCH_CODE',
        name: `Staff cards ${text}`,
      });
      if (!shared.ok || !batch.ok) throw new Error('create failed');
      const generated = await make(GenerateBatchCodes).execute(admin, {
        promotionId: batch.value.id,
        count: 1,
        maxUses: 2,
      });
      if (!generated.ok) throw new Error('generate failed');
      return [text, ...generated.value.codes];
    };
    /** The discount the buyer's checkout shows with the code entered, or the refusal it answers. */
    const answerTo = async (accountId: Id<'Account'>, entered: string) => {
      const { itemDiscount, discounts, code } = await checkoutOf(accountId).summary(entered);
      return code?.status === 'applied' ? itemDiscount.amount : { code, discounts };
    };
    // One answer for every code this buyer cannot use: that the code is a group's is never said.
    const NOT_USABLE = {
      code: { status: 'refused', reason: 'not-usable', remaining: null },
      discounts: [],
    };

    it('give a member the discount at checkout and in the order, and only when entered', async () => {
      const member = await buyer();
      for (const entered of await codesFor(await groupOf([member]))) {
        const checkout = checkoutOf(member);
        expect((await checkout.summary()).itemDiscount.amount).toBe(0n);
        expect(await answerTo(member, entered)).toBe(1000n);
        const paid = await checkout.pay(entered);
        if (!paid.ok) throw new Error(`pay failed: ${JSON.stringify(paid.error)}`);
        expect(checkout.orders.rows.get(paid.value.orderId)!.lines[0]!.discountAmount).toBe(1000n);
      }
    });

    it('answer a buyer outside the group exactly as a code that does not exist', async () => {
      const [member, outsider] = [await buyer(), await buyer()];
      const archived = await codesFor(await groupOf([outsider], T0));
      const others = await codesFor(await groupOf([member]));
      for (const entered of ['NOSUCHCODE22', ...others, ...archived]) {
        expect(await answerTo(outsider, entered)).toEqual(NOT_USABLE);
        expect(await checkoutOf(outsider).pay(entered)).toEqual({
          ok: false,
          error: {
            code: 'ordering.discount-code-not-applied',
            reason: 'not-usable',
            remaining: null,
          },
        });
      }
    });

    it('give nothing while the membership cannot be read, and no platform money before the tax ruling', async () => {
      const member = await buyer();
      const entered = await codesFor(await groupOf([member]));
      groupsDown = true;
      for (const one of entered) expect(await answerTo(member, one)).toEqual(NOT_USABLE);
      groupsDown = false;
      confirmed = false;
      for (const one of entered) {
        expect(await answerTo(member, one)).toEqual(taxAnswered ? 1000n : NOT_USABLE);
      }
    });
  });

  describe('coupons and added codes (marketing phase 1, PR 1.2)', () => {
    /** 10.00 off by code only, with one single-use code. */
    const codePromotion = async () => {
      const made = await make(CreatePromotion).execute(admin, {
        type: 'BATCH_CODE',
        name: 'Letter codes',
        funding: 'PLATFORM',
        startsAt: T0.subtract({ hours: 24 }).toString(),
        budgetMinor: '100000',
        testMode: false,
        reward: { kind: 'FIXED', amountMinor: '1000' },
      });
      if (!made.ok) throw new Error('create failed');
      const promotionId = made.value.id;
      const generated = await make(GenerateBatchCodes).execute(admin, { promotionId, count: 1 });
      if (!generated.ok) throw new Error('generate failed');
      return { promotionId, text: generated.value.codes[0]! };
    };
    const mine = async (accountId: Id<'Account'>) => {
      const list = await makeMyCoupons().execute(as('customer', accountId), {});
      if (!list.ok) throw new Error('list failed');
      return list.value.coupons;
    };

    it('are taken by the summary and by Pay for their owner, and unknown to everybody else', async () => {
      const [first, second, other] = [await buyer(), await buyer(), await buyer()];
      const { promotionId, text } = await codePromotion();
      const saved = await make(SaveCode).execute(as('customer', first), { code: text });
      expect(saved).toMatchObject({ ok: true, value: { refusal: null } });
      const granted = await make(GrantCoupon).execute(admin, {
        promotionId,
        customerAccountId: second,
        issueKey: `gift:${second}`,
      });
      expect(granted.ok).toBe(true);

      for (const owner of [first, second]) {
        const { use } = (await mine(owner))[0]!;
        const stranger = checkoutOf(other);
        const unknown = await stranger.summary('NOSUCHCODE22');
        expect(unknown.code).toEqual({ status: 'refused', reason: 'not-usable', remaining: null });
        for (const entered of owner === first ? [use, text] : [use]) {
          expect(await stranger.summary(entered)).toEqual(unknown);
          expect(await stranger.pay(entered)).toEqual(await stranger.pay('NOSUCHCODE22'));
        }
        const checkout = checkoutOf(owner);
        expect(await checkout.summary(use)).toMatchObject({
          itemDiscount: { amount: 1000n },
          code: { status: 'applied' },
        });
        const paid = await checkout.pay(use);
        if (!paid.ok) throw new Error(`pay failed: ${JSON.stringify(paid.error)}`);
        expect(checkout.orders.rows.get(paid.value.orderId)!.lines[0]!.discountAmount).toBe(1000n);
        expect((await mine(owner))[0]).toMatchObject({ state: 'held', uses: 1 });
      }
    });
  });

  it('spends no platform money before the Market’s tax ruling', async () => {
    const member = await buyer();
    await groupDiscount(await groupOf([member]));
    expect(await discountOf(member)).toBe(1000n);
    confirmed = false;
    expect(await discountOf(member)).toBe(taxAnswered ? 1000n : 0n);
  });

  it('gives a seller’s exclusive customer that seller’s discount, and nobody else', async () => {
    const sellerId = ids.next<'Seller'>();
    activity.since.set(sellerId, T0.subtract({ hours: 24 * 400 }));
    const made = await make(CreateOwnPromotion).execute(as('seller', adminId, sellerId), {
      type: 'CUSTOMER_GROUP',
      name: 'My invited customers',
      funding: 'SELLER',
      startsAt: T0.subtract({ hours: 24 }).toString(),
      segment: { kind: 'SELLER_EXCLUSIVE' },
      reward: { kind: 'PERCENT', bps: 500 },
    });
    if (!made.ok) throw new Error(`create failed: ${JSON.stringify(made.error)}`);
    const [invited, other] = [await buyer(), await buyer()];
    await inUnit(async () => {
      const link = {
        id: ids.next<'SellerInviteLink'>(),
        sellerId,
        token: 'G'.padEnd(26, '0'),
        createdByAccountId: adminId,
        createdAt: T0,
        revokedAt: null,
      };
      expect(await links.replace(market, link, T0)).toBe('ok');
      await attributions.insert(market, {
        accountId: invited,
        sellerId,
        linkId: link.id,
        attributedAt: T0,
        status: 'active',
        rejectReason: null,
        flags: [],
        decidedByAccountId: null,
        decidedAt: null,
        version: 1,
      });
    });
    confirmed = false; // The seller pays: the platform's tax ruling does not matter.
    expect(await discountOf(invited, sellerId)).toBe(500n);
    expect(await discountOf(other, sellerId)).toBe(0n);
  });
});
