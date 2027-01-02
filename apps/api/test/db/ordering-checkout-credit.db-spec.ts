import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext, Id, PendingEvent } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CommissionPayoutsDependencies } from '../../src/modules/commission-payouts/application/commission-payouts-dependencies';
import { CommissionRates } from '../../src/modules/commission-payouts/application/use-cases/commission-rates.use-case';
import { GrantCommissionRewards } from '../../src/modules/commission-payouts/application/use-cases/grant-commission-rewards.use-case';
import { HoldCommissionRewards } from '../../src/modules/commission-payouts/application/use-cases/hold-commission-rewards.use-case';
import { RecordSellerOrderPaid } from '../../src/modules/commission-payouts/application/use-cases/record-seller-order-paid.use-case';
import { SettleRewardHolds } from '../../src/modules/commission-payouts/application/use-cases/settle-reward-holds.use-case';
import { StaleRewardHolds } from '../../src/modules/commission-payouts/application/use-cases/stale-reward-holds.use-case';
import { MarketCommissionReader } from '../../src/modules/commission-payouts/application/market-commission-reader';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { PrismaCommissionRewardRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-reward.repository';
import { PrismaOfferCategoryRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-offer-category.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import { CheckoutSummaryOf } from '../../src/modules/ordering/application/use-cases/checkout-summary.use-case';
import { ConfirmPayment } from '../../src/modules/ordering/application/use-cases/confirm-payment.use-case';
import { PayByCard } from '../../src/modules/ordering/application/use-cases/pay-by-card.use-case';
import { ConfirmCreditOrder } from '../../src/modules/ordering/application/use-cases/confirm-credit-order.use-case';
import { OrderNetRevenueFactsQuery } from '../../src/modules/ordering/application/use-cases/order-net-revenue-facts.use-case';
import { PurchaseQuery } from '../../src/modules/ordering/application/use-cases/purchase.use-case';
import { RecordLedger } from '../../src/modules/ordering/application/use-cases/record-ledger.use-case';
import { SellerOrderReportFactsQuery } from '../../src/modules/ordering/application/use-cases/seller-order-report-facts.use-case';
import { SettleCancelledCredit } from '../../src/modules/ordering/application/use-cases/settle-cancelled-credit.use-case';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaRefundRepository } from '../../src/modules/ordering/infrastructure/prisma-refund.repository';
import { PrismaNetRevenueReader } from '../../src/modules/ordering/infrastructure/prisma-net-revenue.reader';
import type { WalletDependencies } from '../../src/modules/wallet/application/wallet-dependencies';
import { BalanceOf } from '../../src/modules/wallet/application/use-cases/balance-of.use-case';
import { CaptureHold } from '../../src/modules/wallet/application/use-cases/capture-hold.use-case';
import { GrantCredit } from '../../src/modules/wallet/application/use-cases/grant-credit.use-case';
import { HoldOwnCredit } from '../../src/modules/wallet/application/use-cases/hold-own-credit.use-case';
import { OwnSpendableCredit } from '../../src/modules/wallet/application/use-cases/own-spendable-credit.use-case';
import { ReleaseHold } from '../../src/modules/wallet/application/use-cases/release-hold.use-case';
import { ReleaseOwnCredit } from '../../src/modules/wallet/application/use-cases/release-own-credit.use-case';
import { SetWalletStatus } from '../../src/modules/wallet/application/use-cases/set-wallet-status.use-case';
import { ReturnCredit } from '../../src/modules/wallet/application/use-cases/return-credit.use-case';
import { WALLET_AUDIT_ACTIONS } from '../../src/modules/wallet/domain/audit';
import { WALLET_EVENTS } from '../../src/modules/wallet/domain/events';
import { startingLimitsReader } from '../../src/modules/wallet/application/testing/starting-limits';
import { ConfigWalletPolicy } from '../../src/modules/wallet/infrastructure/config-wallet-policy';
import { PrismaMarketSettingRepository } from '../../src/modules/wallet/infrastructure/prisma-market-setting.repository';
import { PrismaWalletRepository } from '../../src/modules/wallet/infrastructure/prisma-wallet.repository';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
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
  FakeCreditGuard,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeLabels,
  FakeOrderSources,
  FakePickupVault,
  FakeSellerZones,
  FakeShipping,
  FakeShipToCipher,
  FakeStoreSchedules,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  MemoryPickupCodes,
  NO_AUDIT,
  NO_REFUNDS,
  TEST_DELIVERY_ADDRESS,
  testReference,
} from '../support/ordering-fakes';
import { testOrderingPolicy } from '../support/ordering-policy';
import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
} from '../support/ordering-promotions-fakes';
import { RecordingModuleOutbox } from '../support/recording-module-outbox';
import { RecordingReview } from '../support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { dbChangeTrail } from './change-trail-support';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { checkoutCreditTestDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';
import { FakeCommissionTax } from '../support/fake-commission-tax';

// Marketing 3.1b part 3: a checkout paid partly with store credit, from the buyer's session to the
// paid or cancelled order, on the real order store and the real wallet. The hold crosses two modules,
// so only their real rules show that the buyer's credit is never lost, spent twice or left held.
// The cart, the stock, the card and the other modules around the price are fakes.

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('store credit at checkout in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = markets.get(market.marketId).defaultCurrency;
  const amount = (minor: bigint) => money(minor, currency);
  const sent = (minor: bigint) => ({ amount: minor.toString(), currency });
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'checkout-credit-system');
  const as = (population: 'admin' | 'customer', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'checkout-credit-0001',
    );

  let db: Persistence;
  let sql: Client;
  let wallet: WalletDependencies;
  let orders: PrismaOrderRepository;

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: checkoutCreditTestDatabaseUrl() });
    sql = new Client({ connectionString: checkoutCreditTestDatabaseUrl() });
    await sql.connect();
    orders = new PrismaOrderRepository(db.service);
    const catalogue = new AuditActionCatalogue();
    catalogue.register('wallet', WALLET_AUDIT_ACTIONS);
    catalogue.seal();
    wallet = {
      unitOfWork: db.unitOfWork,
      wallet: new PrismaWalletRepository(db.service, ids),
      outbox: new RecordingModuleOutbox(WALLET_EVENTS),
      settings: new PrismaMarketSettingRepository(db.service),
      policy: new ConfigWalletPolicy(markets),
      limits: startingLimitsReader(new ConfigWalletPolicy(markets)),
      review: new RecordingReview(),
      audit: { record: () => Promise.resolve() },
      ids,
      clock,
      stepUp: {
        consume: (context) =>
          Promise.resolve(
            ok({
              sessionId: (context.actor as { sessionId: Id<'Session'> }).sessionId,
              verifiedAt: clock.now(),
            }),
          ),
      },
      trail: dbChangeTrail('wallet', catalogue, db.unitOfWork),
    };
    const on = await new SetWalletStatus(gate, wallet).execute(as('admin', ids.next<'Account'>()), {
      status: 'active',
      reasonCode: undefined,
      expectedVersion: 0,
    });
    expect(on.ok).toBe(true);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  /** A buyer with this much credit and a cart of two sellers for 40.00 (or 4,000 yen). */
  const TOTAL = 4000n;
  const buyerWith = async (
    credit: bigint,
    fromRefund = 0n,
    real: Partial<OrderingDependencies> = {},
  ) => {
    const accountId = ids.next<'Account'>();
    for (const [source, minor] of [
      ['promo', credit],
      ['refund', fromRefund],
    ] as const) {
      if (minor === 0n) continue;
      const granted = await new GrantCredit(gate, wallet).execute(system, {
        customerAccountId: accountId,
        source,
        amount: amount(minor),
        reasonCode: 'welcome',
        idempotencyKey: `grant-${source}-${accountId}`,
      });
      if (!granted.ok) throw new Error(granted.error.code);
    }
    const sellers = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const addressId = ids.next<'CustomerAddress'>();
    const cart = new FakeCart();
    cart.lines = sellers.map((sellerId, index) => ({
      offerId: ids.next<'Offer'>(),
      variantId: ids.next<'Variant'>(),
      quantity: 1,
      state: 'buyable' as const,
      sellerId,
      unitPrice: amount(index === 0 ? 3000n : 1000n),
      taxInclusive: true,
      addedAt: T0.subtract({ hours: 1 }),
    }));
    const customers = new FakeCustomers();
    customers.addresses.set(addressId, { accountId, address: TEST_DELIVERY_ADDRESS });
    const shipping = new FakeShipping();
    const sellerZones = new FakeSellerZones();
    for (const sellerId of sellers) {
      shipping.quotedTotals.set(sellerId, amount(0n));
      sellerZones.zones.set(sellerId, 'UTC');
    }
    const policy = testOrderingPolicy(markets);
    // No Market may switch it on yet (its config is refused at start-up).
    policy.storeCredit = () => ({ minimumCardMinor: 50n });
    const limits = { confirmAbove: 1500n };
    const gateway = new FakeGateway();
    gateway.intentPrefix = `pi_${accountId.replaceAll('-', '')}_`;
    // A ciphertext the order store accepts.
    const shipTo = new FakeShipToCipher();
    shipTo.seal = () => Promise.resolve(ok(`v1.ship-to-of-${accountId}`));
    const inventory = new FakeInventory();
    const events: PendingEvent[] = [];
    const guard = new FakeCreditGuard();
    const deps: OrderingDependencies = {
      unitOfWork: db.unitOfWork,
      orders,
      refunds: NO_REFUNDS,
      audit: NO_AUDIT,
      gateway,
      wallet: {
        ownSpendConfirmLimit: () => Promise.resolve(ok(amount(limits.confirmAbove))),
        ownSpendableCredit: (c) => new OwnSpendableCredit(gate, wallet).execute(c, {}),
        holdOwnCredit: (c, r) => new HoldOwnCredit(gate, wallet).execute(c, r),
        releaseOwnCredit: (c, r) => new ReleaseOwnCredit(gate, wallet).execute(c, r),
        captureHold: (c, r) => new CaptureHold(gate, wallet).execute(c, r),
        releaseHold: (c, r) => new ReleaseHold(gate, wallet).execute(c, r),
        returnCredit: (c, r) => new ReturnCredit(gate, wallet).execute(c, r),
      },
      identity: guard,
      policy,
      cart,
      customers,
      shipTo,
      inventory,
      shipping,
      commission: new FakeCommission(),
      commissionRewards: new FakeCommissionRewards(),
      tax: new FakeTax(),
      taxCategories: new FakeTaxCategories(code === 'AU' ? 'taxable' : 'zz_standard'),
      platformDiscountTax: new FakePlatformDiscountTax(),
      products: new FakeOrderProducts(),
      goods: new FakeOrderGoods(),
      promotions: new FakePromotions(),
      outbox: {
        append: (_context, appended) => {
          events.push(...appended);
          return Promise.resolve();
        },
      },
      ids,
      clock,
      labels: new FakeLabels(),
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new MemoryPickupCodes(),
      pickupVault: new FakePickupVault(),
      sellerZones,
      orderSources: new FakeOrderSources(),
      storeSchedules: new FakeStoreSchedules(),
      references: { next: testReference },
      attempts: new FakeAttemptLimits(),
      ...real,
    };
    const context = as('customer', accountId);
    return {
      deps,
      sellers,
      gateway,
      inventory,
      events,
      guard,
      limits,
      cart,
      policy,
      /** What is left of the buyer's promo credit and of their credit from refunds. */
      lots: async () =>
        (
          await sql.query<{ source: string; left: string }>(
            `SELECT l.source, sum(l.remaining_minor)::text AS left
               FROM wallet.lots l JOIN wallet.accounts a ON a.id = l.wallet_account_id
              WHERE a.customer_account_id = $1 GROUP BY l.source ORDER BY l.source`,
            [accountId],
          )
        ).rows.map(({ source, left }) => [source, left]),
      /** The credit of the account's orders since then, as the Market's limit counts it. */
      spentSince: async (since: Temporal.Instant, by = accountId) => {
        const read = await db.unitOfWork.run<bigint, never>(market, async () =>
          ok(await orders.creditSpentSince(market, by, since)),
        );
        if (!read.ok) throw new Error('unreadable');
        return read.value;
      },
      summary: async () => {
        const read = await new CheckoutSummaryOf(gate, deps).execute(context, { addressId });
        if (!read.ok) throw new Error(read.error.code);
        return read.value;
      },
      pay: (expected: bigint, confirmationToken: string | null = 'ctoken_test_1') =>
        new PayByCard(gate, deps).execute(context, {
          confirmationToken,
          addressId,
          expectedTotal: sent(TOTAL),
          useCredit: true,
          expectedCredit: sent(expected),
        }),
      payByCardAlone: () =>
        new PayByCard(gate, deps).execute(context, {
          confirmationToken: 'ctoken_test_1',
          addressId,
          expectedTotal: sent(TOTAL),
        }),
      confirm: (orderId: string, cardAmount: bigint) =>
        new ConfirmPayment(gate, deps).execute(system, {
          orderId,
          paymentIntentId: `${gateway.intentPrefix}1`,
          amount: amount(cardAmount),
          card: { methodType: 'card', brand: 'visa' },
          captured: false,
          attempt: 1,
        }),
      confirmCovered: (orderId: Id<'Order'>) =>
        new ConfirmCreditOrder(gate, deps).execute(system, { orderId, attempt: 1 }),
      settleCancelled: (orderId: Id<'Order'>) =>
        new SettleCancelledCredit(gate, deps).execute(system, { orderId }),
      balance: async () => {
        const read = await new BalanceOf(gate, wallet).execute(system, {
          customerAccountId: accountId,
        });
        if (!read.ok) throw new Error(read.error.code);
        return [read.value.available.amount, read.value.held.amount];
      },
      /** The buyer's orders as stored: status, credit, and the credit of each seller order. */
      stored: async () =>
        (
          await sql.query<{ id: Id<'Order'>; status: string; credit: string; parts: string[] }>(
            `SELECT o.id, o.status, o.credit_amount::text AS credit,
                    array_agg(s.credit_amount::text ORDER BY s.total_amount DESC) AS parts
               FROM ordering.orders o JOIN ordering.seller_orders s ON s.order_id = o.id
              WHERE o.account_id = $1 GROUP BY o.id ORDER BY o.id`,
            [accountId],
          )
        ).rows,
    };
  };

  it('holds the credit, takes it when the card holds its part, and pays the order', async () => {
    const buyer = await buyerWith(1001n);
    expect((await buyer.summary()).credit).toEqual({
      available: amount(1001n),
      usable: amount(1001n),
      held: amount(0n),
      withoutPromo: false,
      needsConfirmation: false,
      lockedUntil: null,
    });
    const paid = await buyer.pay(1001n);
    if (!paid.ok) throw new Error(JSON.stringify(paid.error));
    expect(buyer.gateway.cardPayments[0]!.amount).toBe(TOTAL - 1001n);
    expect(await buyer.stored()).toEqual([
      { id: paid.value.orderId, status: 'pending-payment', credit: '1001', parts: ['751', '250'] },
    ]);
    expect(await buyer.balance()).toEqual([0n, 1001n]);

    expect(await buyer.confirm(paid.value.orderId, TOTAL - 1001n)).toEqual(ok('confirmed'));
    expect(await buyer.balance()).toEqual([0n, 0n]);
    expect((await buyer.stored())[0]!.status).toBe('confirmed');

    // What the points of the purchase are counted from: each part names the credit in it.
    const purchase = await new PurchaseQuery(gate, {
      ...buyer.deps,
      refunds: new PrismaRefundRepository(db.service),
    }).execute(system, { orderId: paid.value.orderId });
    const parts = purchase.ok
      ? purchase.value.parts.map(({ total, credit }) => [total, credit])
      : [];
    expect(parts).toHaveLength(2);
    expect(parts).toEqual(
      expect.arrayContaining([
        [3000n, 751n],
        [1000n, 250n],
      ]),
    );
  });

  it('holds a shop’s commission reward as commission-payouts keeps it, down to the ledger', async () => {
    const ledger = new PrismaLedgerRepository(db.service);
    const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
    const cp = {
      unitOfWork: db.unitOfWork,
      commissionTax: new FakeCommissionTax(),
      marketCommission: new MarketCommissionReader(
        policy,
        new PrismaMarketCommissionRepository(db.service),
      ),
      sellerSettings: new PrismaSellerSettingRepository(db.service),
      offerCategories: new PrismaOfferCategoryRepository(db.service),
      ledger,
      rewards: new PrismaCommissionRewardRepository(db.service),
      policy: {
        settings: (at: MarketContext) => policy.settings(at),
        rewardsOpen: () => Promise.resolve(true),
      },
      audit: { record: () => Promise.resolve() },
      outbox: { append: () => Promise.resolve() },
      ids,
      clock,
    } as unknown as CommissionPayoutsDependencies;
    const commission = new FakeCommission();
    commission.commissionRates = (c, sellers) =>
      new CommissionRates(gate, cp).execute(c, { sellers });
    commission.recordSellerOrderPaid = (c, paid) =>
      new RecordSellerOrderPaid(gate, cp).execute(c, paid);
    const buyer = await buyerWith(1n, 0n, {
      commission,
      commissionRewards: {
        holdCommissionRewards: (c, r) => new HoldCommissionRewards(gate, cp).execute(c, r),
        staleRewardHolds: (c, q) => new StaleRewardHolds(gate, cp).execute(c, q),
        settleRewardHolds: (c, r) => new SettleRewardHolds(gate, cp).execute(c, r),
      },
    });
    const [sellerId] = buyer.sellers;
    const given = await new GrantCommissionRewards(gate, cp).execute(system, {
      source: { kind: 'SELLER_REFERRAL', id: ids.next() },
      grants: [{ part: 'SHOP_AMOUNT', sellerId, amountMinor: 70n, months: 1 }],
    });
    expect(given).toEqual(ok('granted'));

    const paid = await buyer.payByCardAlone();
    if (!paid.ok) throw new Error(JSON.stringify(paid.error));
    expect(await buyer.confirm(paid.value.orderId, TOTAL)).toEqual(ok('confirmed'));
    await new RecordLedger(gate, buyer.deps).execute(system, {});
    const { rows } = await sql.query<{ seller_id: string; full: string; reward: string | null }>(
      `SELECT seller_id, (amount + COALESCE(reward_amount, 0))::text AS full, reward_amount::text AS reward
         FROM commission_payouts.ledger_entries WHERE order_id = $1 AND kind = 'commission'`,
      [paid.value.orderId],
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.seller_id === sellerId)!.reward).toBe('70');
    expect(rows.find((row) => row.seller_id !== sellerId)!.reward).toBeNull();
    expect(rows.every((row) => BigInt(row.full) > 70n)).toBe(true);
  });

  it('counts the credit of the orders of a day, without cancelled and foreign ones', async () => {
    const buyer = await buyerWith(1501n);
    expect(await buyer.spentSince(T0)).toBe(0n);
    await buyer.summary();
    expect(buyer.guard.aboveLimit).toEqual([true]);
    const paid = await buyer.pay(1501n);
    if (!paid.ok) throw new Error(JSON.stringify(paid.error));
    expect(await buyer.spentSince(T0)).toBe(1501n);
    expect(await buyer.spentSince(T0.add({ milliseconds: 1 }))).toBe(0n);
    expect(await buyer.spentSince(T0, ids.next<'Account'>())).toBe(0n);

    const declined = await buyerWith(1001n);
    declined.gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: null };
    expect((await declined.pay(1001n)).ok).toBe(false);
    expect((await declined.stored())[0]!.status).toBe('cancelled');
    expect(await declined.spentSince(T0)).toBe(0n);
  });

  it('writes, holds and charges nothing while the buyer has not confirmed', async () => {
    const buyer = await buyerWith(1001n);
    buyer.guard.answer = { code: 'confirmation-required' };
    expect(await buyer.pay(1001n)).toEqual(err({ code: 'ordering.credit-confirmation-required' }));
    expect(await buyer.stored()).toEqual([]);
    expect(await buyer.balance()).toEqual([1001n, 0n]);
    expect(buyer.inventory.calls).toEqual([]);
    expect(buyer.gateway.cardPayments).toEqual([]);
  });

  it('pays a whole order with credit: no card, one event, and the money is taken once', async () => {
    const buyer = await buyerWith(TOTAL + 500n);
    expect((await buyer.summary()).credit?.usable).toEqual(amount(TOTAL));
    const paid = await buyer.pay(TOTAL, null);
    if (!paid.ok) throw new Error(JSON.stringify(paid.error));
    const { orderId } = paid.value;
    expect(await buyer.stored()).toEqual([
      { id: orderId, status: 'pending-payment', credit: '4000', parts: ['3000', '1000'] },
    ]);
    expect(await buyer.balance()).toEqual([500n, TOTAL]);
    expect(buyer.events.map((event) => event.type)).toEqual([
      'ordering.order-covered-by-credit.v1',
    ]);

    // The event and the worker may meet on it.
    const answers = await Promise.all([
      buyer.confirmCovered(orderId),
      buyer.confirmCovered(orderId),
    ]);
    expect(answers).toContainEqual(ok('confirmed'));
    expect(await buyer.confirmCovered(orderId)).toEqual(ok('already-confirmed'));
    expect((await buyer.stored())[0]!.status).toBe('confirmed');
    expect(await buyer.balance()).toEqual([500n, 0n]);
    expect(buyer.gateway.cardPayments).toEqual([]);
    expect(buyer.gateway.captured).toEqual([]);
  });

  it('spends no promo credit in a shop of the buyer, and all of it elsewhere (R7)', async () => {
    const buyer = await buyerWith(900n, 400n);
    buyer.guard.tiedTo = [buyer.sellers[1]!];
    expect((await buyer.summary()).credit?.usable).toEqual(amount(400n));
    expect(await buyer.pay(1300n)).toMatchObject({ error: { code: 'ordering.credit-changed' } });
    const own = await buyer.pay(400n);
    if (!own.ok) throw new Error(JSON.stringify(own.error));
    expect(await buyer.lots()).toEqual([
      ['promo', '900'],
      ['refund', '0'],
    ]);
    expect(await buyer.confirm(own.value.orderId, TOTAL - 400n)).toEqual(ok('confirmed'));
    expect(await buyer.balance()).toEqual([900n, 0n]);

    const other = await buyerWith(900n, 400n);
    expect((await other.pay(1300n)).ok).toBe(true);
    expect(await other.lots()).toEqual([
      ['promo', '0'],
      ['refund', '0'],
    ]);
  });

  it('counts the stored order when it reads the limit of a day again', async () => {
    const buyer = await buyerWith(1501n);
    let asks = 0;
    const check = buyer.guard.creditSpendCheck.bind(buyer.guard);
    buyer.guard.creditSpendCheck = (context, input) => {
      asks += 1;
      buyer.guard.answer = asks === 1 ? { code: 'allowed' } : { code: 'confirmation-required' };
      return check(context, input);
    };
    expect(await buyer.pay(1501n)).toEqual(err({ code: 'ordering.credit-confirmation-required' }));
    // The second sum is the stored order alone, once.
    expect(buyer.guard.aboveLimit).toEqual([true, true]);
    const [given] = await buyer.stored();
    expect(given!.status).toBe('cancelled');
    expect(await buyer.balance()).toEqual([1501n, 0n]);
    expect(buyer.gateway.cardPayments).toEqual([]);
    expect(await buyer.settleCancelled(given!.id)).toEqual(ok('nothing'));
  });

  it('gives an order up when another cart was paid meanwhile and both pass the limit of a day', async () => {
    const buyer = await buyerWith(2n * TOTAL);
    buyer.limits.confirmAbove = TOTAL;
    const first = buyer.cart.lines;
    const other = first.map((line) => ({ ...line, variantId: ids.next<'Variant'>() }));
    const check = buyer.guard.creditSpendCheck.bind(buyer.guard);
    let paidMeanwhile: Awaited<ReturnType<typeof buyer.pay>> | null = null;
    buyer.guard.creditSpendCheck = async (context, input) => {
      if (paidMeanwhile === null && buyer.cart.lines === first) {
        // The other cart is paid and confirmed between this payment's first read and its order.
        buyer.cart.lines = other;
        paidMeanwhile = await buyer.pay(TOTAL, null);
        if (!paidMeanwhile.ok) throw new Error(JSON.stringify(paidMeanwhile.error));
        await buyer.confirmCovered(paidMeanwhile.value.orderId);
      }
      buyer.guard.answer = { code: input.aboveLimit ? 'confirmation-required' : 'allowed' };
      return check(context, input);
    };
    expect(await buyer.pay(TOTAL, null)).toEqual(
      err({ code: 'ordering.credit-confirmation-required' }),
    );
    expect((await buyer.stored()).map(({ status }) => status).sort()).toEqual([
      'cancelled',
      'confirmed',
    ]);
    // Only the one that went through took credit.
    expect(await buyer.balance()).toEqual([TOTAL, 0n]);
  });

  it('gives all of it back when the stock of a whole order is gone', async () => {
    const buyer = await buyerWith(TOTAL);
    const paid = await buyer.pay(TOTAL, null);
    if (!paid.ok) throw new Error(JSON.stringify(paid.error));
    buyer.inventory.commitFails = { code: 'inventory.reservation.not-found' };
    expect(await buyer.confirmCovered(paid.value.orderId)).toEqual(ok('voided'));
    expect(await buyer.settleCancelled(paid.value.orderId)).toEqual(ok('released'));
    expect(await buyer.balance()).toEqual([TOTAL, 0n]);
  });

  it('gives the credit back at once when the card is declined, once, and it can be used again', async () => {
    const buyer = await buyerWith(800n);
    buyer.gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: null };
    expect(await buyer.pay(800n)).toEqual(err({ code: 'ordering.card-declined' }));
    expect(await buyer.balance()).toEqual([800n, 0n]);
    // The cancelled order's own event comes a moment later.
    const [declined] = await buyer.stored();
    expect(declined!.status).toBe('cancelled');
    expect(await buyer.settleCancelled(declined!.id)).toEqual(ok('released'));
    expect(await buyer.balance()).toEqual([800n, 0n]);

    buyer.gateway.cardFails = null;
    expect((await buyer.pay(800n)).ok).toBe(true);
    expect(await buyer.balance()).toEqual([0n, 800n]);
  });

  it('never spends the same credit in two checkouts at once', async () => {
    const buyer = await buyerWith(900n);
    const answers = await Promise.all([buyer.pay(900n), buyer.pay(900n)]);
    const paid = answers.filter((answer) => answer.ok).length;
    expect(paid).toBeLessThanOrEqual(1);
    const rows = await buyer.stored();
    for (const row of rows.filter(({ status }) => status === 'cancelled')) {
      expect((await buyer.settleCancelled(row.id)).ok).toBe(true);
    }
    // What is held is exactly what the orders still waiting for their card hold.
    expect(await buyer.balance()).toEqual(paid === 1 ? [0n, 900n] : [900n, 0n]);
    expect(rows.filter(({ status }) => status === 'pending-payment')).toHaveLength(paid);
  });

  it('gives the seller ledger and the reports the same order however it was paid', async () => {
    const byCard = await buyerWith(1001n);
    const byBoth = await buyerWith(1001n);
    const byCredit = await buyerWith(TOTAL);
    const orderOf = (paid: Awaited<ReturnType<typeof byCard.pay>>): Id<'Order'> => {
      if (!paid.ok) throw new Error(JSON.stringify(paid.error));
      return paid.value.orderId;
    };
    const card = orderOf(await byCard.payByCardAlone());
    const both = orderOf(await byBoth.pay(1001n));
    const credit = orderOf(await byCredit.pay(TOTAL, null));
    expect(await byCard.confirm(card, TOTAL)).toEqual(ok('confirmed'));
    expect(await byBoth.confirm(both, TOTAL - 1001n)).toEqual(ok('confirmed'));
    expect(await byCredit.confirmCovered(credit)).toEqual(ok('confirmed'));

    const { deps } = byCard;
    const commission = deps.commission as FakeCommission;
    expect((await new RecordLedger(gate, deps).execute(system, {})).ok).toBe(true);
    /** Everything but the ids, which differ between two orders. */
    const figures = (value: unknown): string =>
      JSON.stringify(value, (key, each: unknown) =>
        typeof each === 'bigint'
          ? each.toString()
          : /id$/iu.test(key) && typeof each === 'string'
            ? 'id'
            : each,
      );
    const factsOf = async (orderId: Id<'Order'>) => {
      const report = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
        sellerOrders: [{ orderId, sellerOrderId: null }],
      });
      const netRevenue = await new OrderNetRevenueFactsQuery(gate, {
        unitOfWork: db.unitOfWork,
        netRevenue: new PrismaNetRevenueReader(db.service),
      }).execute(system, { orderIds: [orderId] });
      if (!report.ok || !netRevenue.ok) throw new Error('reads failed');
      const ledger = commission.recorded.filter((paid) => paid.orderId === orderId);
      expect([report.value.length, netRevenue.value.length, ledger.length]).toEqual([2, 1, 2]);
      const { sellerOrders, ...order } = netRevenue.value[0]!;
      // The reads give the two seller orders in id order, which is not their order in the cart.
      const sorted = (rows: readonly unknown[]) => rows.map(figures).sort();
      return {
        report: sorted(report.value),
        order: figures(order),
        netRevenue: sorted(sellerOrders),
        ledger: sorted(ledger),
      };
    };
    const paidByCard = await factsOf(card);
    expect(paidByCard.ledger.join()).toContain('"lineAmount":"3000"');
    expect(await factsOf(both)).toEqual(paidByCard);
    expect(await factsOf(credit)).toEqual(paidByCard);
  });
});
