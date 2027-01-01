import { PLATFORM_DISCOUNT_TAX } from '../../src/modules/ordering/domain/discounts';
import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
} from '../support/ordering-promotions-fakes';
import {
  testAreas,
  testAcceptance,
  testPaymentWindow,
  testPickupDays,
} from '../support/ordering-policy';
import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import { AdminRefundOrder } from '../../src/modules/ordering/application/use-cases/admin-refund-order.use-case';
import { ConfirmPayment } from '../../src/modules/ordering/application/use-cases/confirm-payment.use-case';
import { ORDERING_AUDIT_ACTIONS } from '../../src/modules/ordering/domain/audit';
import type {
  ChargedDeliveryQuote,
  FreeDeliveryReason,
  OrderState,
} from '../../src/modules/ordering/domain/order';
import { ConfigOrderingPolicy } from '../../src/modules/ordering/infrastructure/config-ordering-policy';
import { DeliveriesMatchingQuery } from '../../src/modules/ordering/application/use-cases/deliveries-matching.use-case';
import { DeliveriesOverCostCapQuery } from '../../src/modules/ordering/application/use-cases/deliveries-over-cost-cap.use-case';
import { DeliveryRowLabelsQuery } from '../../src/modules/ordering/application/use-cases/delivery-row-labels.use-case';
import { OrderLabelsQuery } from '../../src/modules/ordering/application/use-cases/order-labels.use-case';
import { OrderOfReferenceQuery } from '../../src/modules/ordering/application/use-cases/order-of-reference.use-case';
import { OwnOrderLabelsQuery } from '../../src/modules/ordering/application/use-cases/own-order-labels.use-case';
import { OwnOrderOfReferenceQuery } from '../../src/modules/ordering/application/use-cases/own-order-of-reference.use-case';
import { PrismaOrderLabelsReader } from '../../src/modules/ordering/infrastructure/prisma-order-labels.reader';
import { SellerOrderReferencesQuery } from '../../src/modules/ordering/application/use-cases/seller-order-references.use-case';
import { DeliveryReportFactsQuery } from '../../src/modules/ordering/application/use-cases/delivery-report-facts.use-case';
import { OrderNetRevenueFactsQuery } from '../../src/modules/ordering/application/use-cases/order-net-revenue-facts.use-case';
import { CountRepeatBuyers } from '../../src/modules/ordering/application/use-cases/count-repeat-buyers.use-case';
import { ViewOwnSavings } from '../../src/modules/ordering/application/use-cases/view-own-savings.use-case';
import { PrismaOwnSavingsReader } from '../../src/modules/ordering/infrastructure/prisma-own-savings.reader';
import { OrderDiscountFactsQuery } from '../../src/modules/ordering/application/use-cases/order-discount-facts.use-case';
import { PrismaOrderDiscountsReader } from '../../src/modules/ordering/infrastructure/prisma-order-discounts.reader';
import { PrismaNetRevenueReader } from '../../src/modules/ordering/infrastructure/prisma-net-revenue.reader';
import { RefundReportFactsQuery } from '../../src/modules/ordering/application/use-cases/refund-report-facts.use-case';
import { RefundsSucceededQuery } from '../../src/modules/ordering/application/use-cases/refunds-succeeded.use-case';
import { CapturedPaymentsQuery } from '../../src/modules/ordering/application/use-cases/captured-payments.use-case';
import { PurchaseIdsQuery } from '../../src/modules/ordering/application/use-cases/purchase-ids.use-case';
import { RefundedSellerOrderIdsQuery } from '../../src/modules/ordering/application/use-cases/refunded-seller-order-ids.use-case';
import { MoneyOnItsWayBackQuery } from '../../src/modules/ordering/application/use-cases/money-on-its-way-back.use-case';
import { PurchaseHistoryQuery } from '../../src/modules/ordering/application/use-cases/purchase-history.use-case';
import { PurchaseQuery } from '../../src/modules/ordering/application/use-cases/purchase.use-case';
import { PrismaPurchaseIdsReader } from '../../src/modules/ordering/infrastructure/prisma-purchase-ids.reader';
import { FirstOrdersPaidBeforeQuery } from '../../src/modules/ordering/application/use-cases/first-orders-paid-before.use-case';
import { CheckoutsStartedQuery } from '../../src/modules/ordering/application/use-cases/checkouts-started.use-case';
import { SettleRefunds } from '../../src/modules/ordering/application/use-cases/settle-refunds.use-case';
import { SellerOrdersChangedQuery } from '../../src/modules/ordering/application/use-cases/seller-orders-changed.use-case';
import { SellerOrderReportFactsQuery } from '../../src/modules/ordering/application/use-cases/seller-order-report-facts.use-case';
import { PrismaCapturedPaymentsReader } from '../../src/modules/ordering/infrastructure/prisma-captured-payments.reader';
import { PrismaDeliveryReportReader } from '../../src/modules/ordering/infrastructure/prisma-delivery-report.reader';
import { PrismaReportingChangesReader } from '../../src/modules/ordering/infrastructure/prisma-reporting-changes.reader';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaPickupCodeRepository } from '../../src/modules/ordering/infrastructure/prisma-pickup-code.repository';
import { PrismaRefundRepository } from '../../src/modules/ordering/infrastructure/prisma-refund.repository';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { PrismaAdminDocumentListReader } from '../../src/modules/ordering/infrastructure/prisma-admin-document-list.reader';
import type {
  RefundReportFacts,
  SellerOrderReportFacts,
} from '../../src/modules/ordering/contracts/ordering-reporting.facade';
import { FactRecorder } from '../../src/modules/reporting/application/fact-recorder';
import { parseMarketDay, UNKNOWN_DELIVERY } from '../../src/modules/reporting/domain/facts';
import {
  sellerTaxGoods,
  sellerTaxRows,
  type SellerTaxRow,
} from '../../src/modules/reporting/domain/seller-tax';
import { PrismaFactStore } from '../../src/modules/reporting/infrastructure/prisma-fact-store';
import { PrismaRollupStore } from '../../src/modules/reporting/infrastructure/prisma-rollup-store';
import { PrismaSellerTaxReader } from '../../src/modules/reporting/infrastructure/prisma-seller-tax-reader';
import {
  refundSource,
  sellerOrderSource,
} from '../../src/modules/reporting/infrastructure/facade-report-sources';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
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
  FakeSellerZones,
  FakeStoreSchedules,
  FakeShipping,
  FakeShipToCipher,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  FakeReferences,
  testReference,
  FakeOrderSources,
} from '../support/ordering-fakes';
import { expectSystemOnly, nonSystemCallers } from '../support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { orderingReportingReadsTestDatabaseUrl } from './test-database';
import { FixedServiceAreaReader } from '../../src/platform/market-config/service-area-reader';

// What reporting reads of ordering on PostgreSQL (dashboards upgrade phase 3), for both Market
// fixtures: a paid seller order's facts (goods after discount with tax, shipping, paid time), a
// succeeded refund's facts with the Offer of each line, a pending or failed refund absent, the
// changes of a window paged by id, and another Market's rows never seen.

const T0 = Temporal.Instant.from('2026-11-15T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

class RefundsOn extends ConfigOrderingPolicy {
  override refundsEnabled(): boolean {
    return true;
  }
}

describe.each(TEST_MARKETS)('ordering reporting reads in market %s (database)', (code) => {
  const market = marketOf(code);
  const inclusive = code === 'AU';
  const currency = inclusive ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let gateway: FakeGateway;
  let deps: OrderingDependencies;
  let admin: CallContext;
  let system: CallContext;
  let audit: AuditWriter;

  beforeAll(() => {
    db = createPersistence({ databaseUrl: orderingReportingReadsTestDatabaseUrl() });
    admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    system = testCallContext(market, 'system');
    const catalogue = new AuditActionCatalogue();
    catalogue.register('ordering', ORDERING_AUDIT_ACTIONS);
    catalogue.seal();
    audit = PersistenceModule.auditWriterFor('ordering').useFactory(
      catalogue,
      ids,
      clock,
      NO_PERMISSION_KEYS,
    ) as AuditWriter;
  });
  afterAll(() => db.close());
  beforeEach(() => {
    gateway = new FakeGateway();
    deps = {
      unitOfWork: db.unitOfWork,
      orders: new PrismaOrderRepository(db.service),
      refunds: new PrismaRefundRepository(db.service),
      gateway,
      wallet: new FakeOrderWallet(),
      identity: new FakeCreditGuard(),
      policy: new RefundsOn(
        markets,
        new FixedServiceAreaReader(testAreas),
        testAcceptance,
        testPickupDays(markets),
        testPaymentWindow,
      ),
      cart: new FakeCart(),
      customers: new FakeCustomers(),
      shipTo: new FakeShipToCipher(),
      inventory: new FakeInventory(),
      shipping: new FakeShipping(),
      commission: new FakeCommission(),
      commissionRewards: new FakeCommissionRewards(),
      tax: new FakeTax(),
      taxCategories: new FakeTaxCategories('taxable'),
      platformDiscountTax: new FakePlatformDiscountTax(),
      products: new FakeOrderProducts(),
      goods: new FakeOrderGoods(),
      orderSources: new FakeOrderSources(),
      promotions: new FakePromotions(),
      outbox: { append: () => Promise.resolve() },
      audit,
      ids,
      clock,
      labels: new FakeLabels(),
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new PrismaPickupCodeRepository(db.service),
      pickupVault: new FakePickupVault(),
      sellerZones: new FakeSellerZones(),
      storeSchedules: new FakeStoreSchedules(),
      references: new FakeReferences(),
      attempts: new FakeAttemptLimits(),
    };
  });

  const lineTax = inclusive ? 300n : 451n;
  const shipping = inclusive ? 550n : 500n;
  const shippingTax = inclusive ? 50n : 75n;
  const total = inclusive ? 3300n + 550n : 3300n + 451n + 500n + 75n;

  /** A paid order of one seller with one line of three units of 11.00 (or 1100). */
  const paidOrder = async (
    sellerId: Id<'Seller'>,
    accountId = ids.next<'Account'>(),
    options: {
      readonly pay?: boolean;
      readonly quote?: ChargedDeliveryQuote;
      /** Off the delivery price; the tax is on what is left. */
      readonly shippingDiscount?: bigint;
      readonly freeDeliveryReason?: FreeDeliveryReason;
      /** Changes the order before it is stored: a line discount, another seller's part. */
      readonly alter?: (order: OrderState) => OrderState;
    } = {},
  ) => {
    const orderId = ids.next<'Order'>();
    const sellerOrderId = ids.next<'SellerOrder'>();
    const lineId = ids.next<'OrderLine'>();
    const discount = options.shippingDiscount ?? 0n;
    const charged = shipping - discount;
    const deliveryTax = inclusive ? charged / 11n : (charged * 15n) / 100n;
    const orderTotal = total - shipping - (inclusive ? 0n : shippingTax - deliveryTax) + charged;
    const plain: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId,
      status: 'pending-payment',
      cancelReason: null,
      paymentState: 'none',
      total: money(orderTotal, currency),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: null,
      paymentExpiresAt: T0.add({ minutes: 30 }),
      createdAt: T0,
      confirmedAt: null,
      cancelledAt: null,
      version: 1,
      taxStrategyId: null,
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: null,
      sellerOrders: [
        {
          id: sellerOrderId,
          sellerId,
          position: 1,
          subtotal: 3300n,
          shipping,
          discount: 0n,
          shippingDiscount: discount,
          freeDeliveryReason: options.freeDeliveryReason ?? null,
          shippingTaxRateBps: inclusive ? 1000 : 1500,
          shippingTax: deliveryTax,
          shippingTaxInclusive: inclusive,
          sellerRegistered: null,
          registrationPeriodId: null,
          total: orderTotal,
          fulfilment: 'to-ship',
          carrier: null,
          trackingRef: null,
          shippedAt: null,
          deliveredAt: null,
          inventoryRecordedAt: null,
          cancelledAt: null,
          ledgerState: 'pending',
          deliveryMethod: 'instant',
          deliveryWindow: null,
          readyAt: null,
          readyPrepMinutes: null,
          acceptedAt: null,
          acceptBy: null,
          acceptTargetAt: null,
          readyDeadlineAt: null,
          collectDeadlineAt: null,
          cancelKind: null,
          rejectReason: null,
          deliveryAttention: null,
          buyerFirst: null,
          deliveryQuote: options.quote ?? null,
        },
      ],
      lines: [
        {
          id: lineId,
          sellerOrderId,
          offerId: ids.next<'Offer'>(),
          variantId: ids.next<'Variant'>(),
          quantity: 3,
          unitPrice: money(1100n, currency),
          lineAmount: 3300n,
          discountAmount: 0n,
          discountSellerShare: 0n,
          discountPlatformShare: 0n,
          taxInclusive: inclusive,
          reservationLineId: ids.next<'ReservationLine'>(),
          commissionRateBps: 1500,
          commissionRateReason: 'standard',
          exclusiveSeller: false,
          taxRateBps: inclusive ? 1000 : 1500,
          taxAmount: lineTax,
          taxCategoryCode: inclusive ? 'taxable' : 'zz_standard',
        },
      ],
    };
    const order = options.alter?.(plain) ?? plain;
    const stored = await db.unitOfWork.run(market, async () => {
      await deps.orders.insert(market, order);
      return ok(undefined);
    });
    if (!stored.ok) throw new Error('could not store the order');
    if (options.pay === false) return { orderId, sellerOrderId, lineId, accountId };
    const confirmed = await new ConfirmPayment(gate, deps).execute(system, {
      captured: false,
      attempt: 1,
      orderId,
      paymentIntentId: `pi_${orderId.replaceAll('-', '')}`,
      card: { methodType: 'card', brand: 'visa' },
      amount: order.total,
    });
    if (!confirmed.ok) throw new Error(`could not confirm: ${confirmed.error.code}`);
    return { orderId, sellerOrderId, lineId, accountId };
  };

  /**
   * A refund of `units` units, ending as Stripe answers; the clock moves a minute after it unless
   * `sameInstant` keeps it (to request several refunds at one time).
   */
  const refunded = async (
    sellerId: Id<'Seller'>,
    units: number,
    answer: 'succeeded' | 'pending' | 'failed',
    options: {
      accountId?: Id<'Account'>;
      reason?: string;
      platform?: boolean;
      sameInstant?: boolean;
    } = {},
  ) => {
    const o = await paidOrder(sellerId, options.accountId);
    gateway.refundAnswers = answer;
    const result = await new AdminRefundOrder(gate, deps).execute(admin, {
      orderId: o.orderId,
      sellerOrderId: o.sellerOrderId,
      lines: [{ orderLineId: o.lineId, quantity: units }],
      shippingAmount: undefined,
      reason: options.reason ?? 'damaged',
      ...(options.platform === true ? { lossBearer: 'platform', lossReasonCode: 'goodwill' } : {}),
    });
    if (options.sameInstant !== true) clock.advance(Temporal.Duration.from({ minutes: 1 }));
    if (result.ok) return { ...o, refundId: result.value.refundId };
    throw new Error(`could not refund: ${result.error.code}`);
  };

  const changesDeps = () => ({
    unitOfWork: db.unitOfWork,
    changes: new PrismaReportingChangesReader(db.service),
  });
  const discountDeps = () => ({
    unitOfWork: db.unitOfWork,
    discounts: new PrismaOrderDiscountsReader(db.service),
  });
  const other = marketOf(code === 'AU' ? 'ZZ' : 'AU');
  const otherSystem = () => testCallContext(other, 'system');

  it('answers a paid seller order with its goods, shipping and paid time, ids and money only', async () => {
    const sellerId = ids.next<'Seller'>();
    const o = await paidOrder(sellerId);
    const facts = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
      sellerOrders: [{ orderId: o.orderId, sellerOrderId: o.sellerOrderId }],
    });
    if (!facts.ok) throw new Error(facts.error.code);
    expect(facts.value).toHaveLength(1);
    const fact = facts.value[0]!;
    expect(fact).toMatchObject({
      orderId: o.orderId,
      sellerOrderId: o.sellerOrderId,
      sellerId,
      currency,
      cancelledAt: null,
      shippedAt: null,
      shippedOnTime: null,
      deliveredAt: null,
      // The method and shipping's quote id only (dashboards v2): never the ship-to address.
      deliveryMethod: 'instant',
      deliveryQuoteId: null,
      // The buyer's first paid order (dashboards v2): two flags, never the account id.
      buyerFirstOrder: true,
      buyerFirstWithSeller: true,
    });
    expect(fact.paidAt).not.toBeNull();
    expect(fact.lines.map((line) => [line.quantity, line.goods])).toEqual([
      [3, inclusive ? { amount: 3300n, tax: 300n } : { amount: 3751n, tax: 451n }],
    ]);
    expect(typeof fact.lines[0]?.offerId).toBe('string');
    expect(fact.lines[0]?.taxRateBps).toBe(inclusive ? 1000 : 1500);
    // Placed before the seller's registration was kept: unknown, never "not registered".
    expect(fact.sellerRegistered).toBeNull();
    expect(fact.platformRegistered).toBeNull();
    expect(fact.shippingTaxRecorded).toBe(true);
    expect(fact.shipping).toEqual(
      inclusive ? { amount: 550n, tax: 50n } : { amount: 575n, tax: 75n },
    );
    expect(Object.keys(fact).sort()).toEqual(
      [
        'buyerFirstOrder',
        'buyerFirstWithSeller',
        'cancelledAt',
        'currency',
        'deliveredAt',
        'deliveryMethod',
        'deliveryQuoteId',
        'lines',
        'orderId',
        'paidAt',
        'platformRegistered',
        'sellerId',
        'sellerOrderId',
        'sellerRegistered',
        'shippedAt',
        'shippedOnTime',
        'shipping',
        'shippingTaxRecorded',
      ].sort(),
    );

    // A null seller order asks for every seller order of the order.
    const whole = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
      sellerOrders: [{ orderId: o.orderId, sellerOrderId: null }],
    });
    expect(whole.ok && whole.value.map((f) => f.sellerOrderId)).toEqual([o.sellerOrderId]);

    // Another Market's system actor never sees it; a mismatched order id answers nothing.
    const elsewhere = await new SellerOrderReportFactsQuery(gate, deps).execute(otherSystem(), {
      sellerOrders: [{ orderId: o.orderId, sellerOrderId: o.sellerOrderId }],
    });
    expect(elsewhere.ok && elsewhere.value).toEqual([]);
    const mismatched = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
      sellerOrders: [{ orderId: ids.next<'Order'>(), sellerOrderId: o.sellerOrderId }],
    });
    expect(mismatched.ok && mismatched.value).toEqual([]);
  });

  it('answers the buyer-first flags frozen at payment, for a returning buyer too', async () => {
    const accountId = ids.next<'Account'>();
    const [s1, s2] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const first = await paidOrder(s1, accountId);
    const again = await paidOrder(s1, accountId);
    const elsewhere = await paidOrder(s2, accountId);
    const facts = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
      sellerOrders: [first, again, elsewhere].map(({ orderId, sellerOrderId }) => ({
        orderId,
        sellerOrderId,
      })),
    });
    if (!facts.ok) throw new Error(facts.error.code);
    const flagsOf = (sellerOrderId: string) => {
      const fact = facts.value.find((candidate) => candidate.sellerOrderId === sellerOrderId);
      return [fact?.buyerFirstOrder, fact?.buyerFirstWithSeller];
    };
    expect(flagsOf(first.sellerOrderId)).toEqual([true, true]);
    expect(flagsOf(again.sellerOrderId)).toEqual([false, false]);
    expect(flagsOf(elsewhere.sellerOrderId)).toEqual([false, true]);
    expect(
      JSON.stringify(facts.value, (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
      ),
    ).not.toContain(accountId);
  });

  /** The fleet's 400 and the platform's margin: together the price before its discount (CHECK). */
  const quoteOf = (): ChargedDeliveryQuote => ({
    quoteId: ids.next<'DeliveryQuote'>(),
    fleet: 'uber_direct',
    quoteAmount: 400n,
    marginAmount: shipping - 400n,
    parcel: null,
    quotedAt: T0,
    expiresAt: T0.add({ minutes: 15 }),
  });
  const deliveryFacts = () =>
    new DeliveryReportFactsQuery(gate, {
      unitOfWork: db.unitOfWork,
      deliveries: new PrismaDeliveryReportReader(db.service),
    });
  const factsOf = async (sellerOrderIds: readonly Id<'SellerOrder'>[], context = system) => {
    const read = await deliveryFacts().execute(context, { sellerOrderIds });
    if (!read.ok) throw new Error(read.error.code);
    return read.value;
  };
  /** The delivery price the buyer sees with nothing off: 5.50 with GST, or 500 plus 15 %. */
  const fullPrice = inclusive ? 550n : 575n;

  it('answers the delivery facts of paid courier seller orders only (delivery cost report)', async () => {
    const sellerId = ids.next<'Seller'>();
    const accountId = ids.next<'Account'>();
    const quote = quoteOf();
    const quoted = await paidOrder(sellerId, accountId, { quote });
    const unquoted = await paidOrder(sellerId);
    const unpaid = await paidOrder(sellerId, undefined, { pay: false, quote: quoteOf() });
    const asked = [quoted, unquoted, unpaid].map((order) => order.sellerOrderId);

    const facts = await factsOf([...asked, quoted.sellerOrderId, ids.next<'SellerOrder'>()]);
    const of = (id: string) => facts.filter((fact) => fact.sellerOrderId === id);
    expect(facts).toHaveLength(2);
    // Placed before quotes were kept: there, and its cost was never recorded.
    expect(of(unquoted.sellerOrderId)).toEqual([
      expect.objectContaining({ quote: null, price: fullPrice, freeDeliveryReason: null }),
    ]);
    // Exactly these fields: no account, reference, address, carrier text or tracking.
    expect(of(quoted.sellerOrderId)).toEqual([
      {
        orderId: quoted.orderId,
        sellerOrderId: quoted.sellerOrderId,
        sellerId,
        currency,
        paidAt: facts[0]?.paidAt,
        deliveryMethod: 'instant',
        stage: facts[0]?.stage,
        fulfilment: 'to-ship',
        attention: null,
        cancelledAt: null,
        refundedInFull: false,
        courierBookedAt: null,
        quote: {
          quoteId: quote.quoteId,
          fleet: 'uber_direct',
          amount: 400n,
          margin: shipping - 400n,
        },
        price: fullPrice,
        discount: 0n,
        freeDeliveryReason: null,
        refunded: 0n,
      },
    ]);
    expect(facts[0]?.paidAt.epochMilliseconds).toBe(clock.now().epochMilliseconds);
    expect(['awaiting-acceptance', 'to-prepare']).toContain(facts[0]?.stage);

    const bookedAt = clock.now().add({ minutes: 5 });
    await db.unitOfWork.run(market, async () => {
      await deps.orders.saveCourierBooked(market, quoted.sellerOrderId, bookedAt);
      return ok(undefined);
    });
    const [booked] = await factsOf([quoted.sellerOrderId]);
    expect(booked?.courierBookedAt?.epochMilliseconds).toBe(bookedAt.epochMilliseconds);

    // A fleet that never answered: the report must be able to say that the cost is unknown.
    await db.unitOfWork.run(market, async () => {
      const order = await deps.orders.findById(market, quoted.orderId);
      const part = order?.sellerOrders[0];
      if (part === undefined) throw new Error('the seller order is not there');
      const flagged = { ...part, deliveryAttention: 'carrier-unknown' as const };
      return ok(await deps.orders.saveAttention(market, flagged));
    });
    const [quiet] = await factsOf([quoted.sellerOrderId]);
    expect(quiet).toMatchObject({ attention: 'carrier-unknown', fulfilment: 'to-ship' });

    // Another Market's system actor never sees it.
    expect(await factsOf(asked, otherSystem())).toEqual([]);
  });

  it('answers free delivery and a partial delivery discount as the price and its discount', async () => {
    const sellerId = ids.next<'Seller'>();
    const free = await paidOrder(sellerId, undefined, {
      quote: quoteOf(),
      shippingDiscount: shipping,
      freeDeliveryReason: 'both',
    });
    const partial = await paidOrder(sellerId, undefined, {
      quote: quoteOf(),
      shippingDiscount: 200n,
    });
    const facts = await factsOf([free.sellerOrderId, partial.sellerOrderId]);
    const of = (id: string) => facts.find((fact) => fact.sellerOrderId === id);
    expect(of(free.sellerOrderId)).toMatchObject({
      discount: shipping,
      price: shipping,
      freeDeliveryReason: 'both',
    });
    // What the buyer paid is price - discount: 3.50 with GST, or 300 plus 15 %.
    const left = of(partial.sellerOrderId);
    // A discount from before the reason was kept.
    expect(left).toMatchObject({ discount: 200n, freeDeliveryReason: null });
    expect((left?.price ?? 0n) - (left?.discount ?? 0n)).toBe(inclusive ? 350n : 345n);
  });

  it('sums the delivery part of succeeded refunds only, and shows a full refund as its stage', async () => {
    const sellerId = ids.next<'Seller'>();
    const part = await paidOrder(sellerId, undefined, { quote: quoteOf() });
    const whole = await paidOrder(sellerId, undefined, { quote: quoteOf() });
    const refund = async (
      o: typeof part,
      answer: 'succeeded' | 'pending' | 'failed',
      units: number,
      shippingAmount: string | undefined,
    ) => {
      gateway.refundAnswers = answer;
      const result = await new AdminRefundOrder(gate, deps).execute(admin, {
        orderId: o.orderId,
        sellerOrderId: o.sellerOrderId,
        lines: units === 0 ? [] : [{ orderLineId: o.lineId, quantity: units }],
        shippingAmount,
        reason: 'damaged',
      });
      // A refund Stripe refuses is stored as failed and answered as rejected.
      expect(result.ok ? 'taken' : result.error.code).toBe(
        answer === 'failed' ? 'ordering.refund-rejected' : 'taken',
      );
    };
    const refunded = async () => (await factsOf([part.sellerOrderId]))[0]?.refunded;

    // Goods only: nothing of the delivery came back.
    await refund(part, 'succeeded', 1, undefined);
    expect(await refunded()).toBe(0n);
    await refund(part, 'succeeded', 0, '100');
    expect(await refunded()).toBe(100n);
    await refund(part, 'succeeded', 0, '25');
    expect(await refunded()).toBe(125n);
    await refund(part, 'failed', 0, '50');
    expect(await refunded()).toBe(125n);
    await refund(part, 'pending', 0, '50');
    expect(await refunded()).toBe(125n);

    await refund(whole, 'succeeded', 3, String(fullPrice));
    const [fact] = await factsOf([whole.sellerOrderId]);
    expect(fact).toMatchObject({
      refunded: fullPrice,
      stage: 'refunded',
      refundedInFull: true,
      cancelledAt: null,
    });
  });

  it('names seller orders by their reference for a platform admin only (delivery cost report)', async () => {
    const references = new SellerOrderReferencesQuery(gate, {
      unitOfWork: db.unitOfWork,
      deliveries: new PrismaDeliveryReportReader(db.service),
    });
    expect(SellerOrderReferencesQuery.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['ordering.order.view'],
    });
    const { orderId, sellerOrderId } = await paidOrder(ids.next<'Seller'>());
    const order = await db.unitOfWork.run(
      market,
      async () => ok(await deps.orders.findById(market, orderId)),
      { readOnly: true },
    );
    const code = (order.ok && order.value?.reference) as string;
    expect(
      await references.execute(admin, {
        sellerOrderIds: [sellerOrderId, sellerOrderId, ids.next<'SellerOrder'>()],
      }),
    ).toEqual(ok([{ sellerOrderId, reference: `MP-${code.slice(0, 4)}-${code.slice(4)}-1` }]));
    expect(await references.execute(admin, { sellerOrderIds: ['nope'] })).toEqual(
      err({ code: 'validation.failed' }),
    );
    expect(await references.execute(system, { sellerOrderIds: [sellerOrderId] })).toEqual(
      err({ code: 'access.denied' }),
    );
  });

  it('labels orders and seller orders, and finds an order by its reference (payouts and disputes)', async () => {
    const reads = { unitOfWork: db.unitOfWork, labels: new PrismaOrderLabelsReader(db.service) };
    const labels = new OrderLabelsQuery(gate, reads);
    const ofReference = new OrderOfReferenceQuery(gate, reads);
    const secondId = ids.next<'SellerOrder'>();
    const sellerId = ids.next<'Seller'>();
    const { orderId, sellerOrderId } = await paidOrder(sellerId, undefined, {
      pay: false,
      alter: (order) => ({
        ...order,
        total: money(order.total.amount * 2n, currency),
        sellerOrders: [
          order.sellerOrders[0]!,
          { ...order.sellerOrders[0]!, id: secondId, sellerId: ids.next<'Seller'>(), position: 2 },
        ],
      }),
    });
    const answer = await labels.execute(admin, {
      orderIds: [orderId, orderId, ids.next<'Order'>()],
      sellerOrderIds: [sellerOrderId, secondId, ids.next<'SellerOrder'>()],
    });
    if (!answer.ok) throw new Error('no labels');
    const reference = answer.value.orders.get(orderId)!;
    expect(reference).toMatch(/^MP-.{4}-.{4}$/);
    expect(answer.value.orders.size).toBe(1);
    expect([...answer.value.sellerOrders]).toEqual(
      expect.arrayContaining([
        [sellerOrderId, { orderId, reference: `${reference}-1` }],
        [secondId, { orderId, reference: `${reference}-2` }],
      ]),
    );
    expect(answer.value.sellerOrders.size).toBe(2);
    for (const typed of [reference, `${reference}-1`, `${reference}-2`, reference.toLowerCase()]) {
      expect(await ofReference.execute(admin, { reference: typed })).toEqual(ok(orderId));
    }
    // A part the order does not have names no order.
    expect(await ofReference.execute(admin, { reference: `${reference}-9` })).toEqual(ok(null));
    // A seller gets its own part of the order only, and no order it has no part in.
    const sellerContext = (own: Id<'Seller'>) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: own,
        }),
      );
    const ownLabels = new OwnOrderLabelsQuery(gate, reads);
    const ownOfReference = new OwnOrderOfReferenceQuery(gate, reads);
    const mine = await ownLabels.execute(sellerContext(sellerId), {
      sellerOrderIds: [sellerOrderId, secondId],
    });
    expect(mine.ok && [...mine.value.sellerOrders]).toEqual([
      [sellerOrderId, { orderId, reference: `${reference}-1` }],
    ]);
    const findAs = (own: Id<'Seller'>, typed: string) =>
      ownOfReference.execute(sellerContext(own), { reference: typed });
    expect(await findAs(sellerId, reference)).toEqual(ok(orderId));
    expect(await findAs(sellerId, `${reference}-2`)).toEqual(ok(null));
    expect(await findAs(ids.next<'Seller'>(), reference)).toEqual(ok(null));
    // Another Market sees neither.
    const other = otherMarketOf(code);
    const theirs = testCallContext(
      marketOf(other),
      testAuthenticatedActor(marketOf(other), {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
      'order-labels-other',
    );
    expect(await ofReference.execute(theirs, { reference })).toEqual(ok(null));
    expect(
      await labels.execute(theirs, { orderIds: [orderId], sellerOrderIds: [sellerOrderId] }),
    ).toEqual(ok({ orders: new Map(), sellerOrders: new Map() }));
  });

  it('labels, finds and flags the rows of the Deliveries list for a platform admin only', async () => {
    const labels = new FakeLabels();
    const reads = {
      unitOfWork: db.unitOfWork,
      deliveries: new PrismaDeliveryReportReader(db.service),
      labels,
    };
    const rowLabels = new DeliveryRowLabelsQuery(gate, reads);
    const matching = new DeliveriesMatchingQuery(gate, reads);
    const overCap = new DeliveriesOverCostCapQuery(gate, reads);
    for (const { access } of [
      DeliveryRowLabelsQuery,
      DeliveriesMatchingQuery,
      DeliveriesOverCostCapQuery,
    ]) {
      expect(access.rule).toEqual({ kind: 'permissions', allOf: ['ordering.order.view'] });
    }
    const [open, closed] = [
      await paidOrder(ids.next<'Seller'>()),
      await paidOrder(ids.next<'Seller'>()),
    ];
    const unpaid = await paidOrder(ids.next<'Seller'>(), open.accountId, { pay: false });
    const flagged = await db.unitOfWork.run(market, async () => {
      const at = new Date(T0.epochMilliseconds);
      for (const [id, more] of [
        [open.sellerOrderId, {}],
        [closed.sellerOrderId, { cancelledAt: at, cancelKind: 'admin' }],
      ] as const) {
        await db.service.tx(market).orderingSellerOrder.updateMany({
          where: { marketId: market.marketId, id },
          data: { fallbackOverCapAt: at, ...more },
        });
      }
      return ok(undefined);
    });
    expect(flagged.ok).toBe(true);
    labels.customers.set(open.accountId, { displayName: 'Dana Q', email: 'dana@example.com' });

    const asked = await rowLabels.execute(admin, {
      sellerOrderIds: [open.sellerOrderId, closed.sellerOrderId, ids.next<'SellerOrder'>()],
    });
    if (!asked.ok) throw new Error(asked.error.code);
    expect(asked.value.customersFailed).toBe(false);
    const rows = new Map(asked.value.rows.map((row) => [row.sellerOrderId, row]));
    expect(rows.size).toBe(2);
    expect(rows.get(open.sellerOrderId)).toMatchObject({
      reference: expect.stringMatching(/^MP-.{4}-.{4}-1$/) as string,
      accountId: open.accountId,
      customer: { displayName: 'Dana Q', email: 'dana@example.com' },
      costOverCap: 'open',
    });
    expect(rows.get(closed.sellerOrderId)).toMatchObject({ customer: null, costOverCap: 'closed' });

    const over = await overCap.execute(admin, {});
    if (!over.ok) throw new Error(over.error.code);
    expect(over.value.sellerOrderIds).toContain(open.sellerOrderId);
    expect(over.value.sellerOrderIds).not.toContain(closed.sellerOrderId);

    // By reference and by the customer's name; never the unpaid order of the same customer.
    const hit = ok({ sellerOrderIds: [open.sellerOrderId], capped: false, searched: true });
    const { reference } = rows.get(open.sellerOrderId)!;
    expect(await matching.execute(admin, { reference })).toEqual(hit);
    expect(await matching.execute(admin, { reference: reference.slice(0, -2) })).toEqual(hit);
    expect(await matching.execute(admin, { customerName: 'dana' })).toEqual(hit);
    expect(await matching.execute(admin, { customerName: 'nobody' })).toEqual(
      ok({ sellerOrderIds: [], capped: false, searched: true }),
    );
    expect(unpaid.accountId).toBe(open.accountId);
    labels.customerSearchDenied = true;
    expect(await matching.execute(admin, { customerName: 'dana' })).toEqual(
      ok({ sellerOrderIds: [], capped: false, searched: false }),
    );
    for (const bad of [{ reference: 'hello' }, { customerName: 'd' }, {}, null]) {
      expect(await matching.execute(admin, bad as never)).toEqual(
        err({ code: 'validation.failed' }),
      );
    }
    // identity away: a failed search is said, a missing name too.
    labels.fail.add('customers');
    expect(await matching.execute(admin, { customerName: 'dana' })).toEqual(
      err({ code: 'access.unavailable' }),
    );
    expect(await rowLabels.execute(admin, { sellerOrderIds: [open.sellerOrderId] })).toMatchObject({
      ok: true,
      value: { rows: [{ customer: null }], customersFailed: true },
    });

    // Another Market's admin finds none of it, and nobody but a platform admin asks.
    const theirs = testCallContext(
      other,
      testAuthenticatedActor(other, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    expect(await matching.execute(theirs, { reference })).toMatchObject({
      value: { sellerOrderIds: [] },
    });
    expect(await rowLabels.execute(theirs, { sellerOrderIds: [open.sellerOrderId] })).toMatchObject(
      { value: { rows: [] } },
    );
    const denied = err({ code: 'access.denied' });
    const { customer } = nonSystemCallers(code);
    for (const caller of [system, customer!]) {
      expect(await rowLabels.execute(caller, { sellerOrderIds: [] })).toEqual(denied);
      expect(await matching.execute(caller, { reference })).toEqual(denied);
      expect(await overCap.execute(caller, {})).toEqual(denied);
    }
  });

  it('refuses a malformed or oversized delivery facts request, and every human actor', async () => {
    const query = deliveryFacts();
    for (const sellerOrderIds of [
      null,
      ['not-an-id'],
      Array.from({ length: 101 }, () => ids.next<'SellerOrder'>()),
    ]) {
      const refused = await query.execute(system, { sellerOrderIds } as never);
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
    }
    expect(await query.execute(system, { sellerOrderIds: [] })).toEqual(ok([]));
    await expectSystemOnly(code, (context) => query.execute(context, { sellerOrderIds: [] }));
  });

  it('answers only a succeeded refund, with the Offer of each line', async () => {
    const sellerId = ids.next<'Seller'>();
    const done = await refunded(sellerId, 1, 'succeeded');
    const waiting = await refunded(sellerId, 1, 'pending');
    const facts = await new RefundReportFactsQuery(gate, deps).execute(system, {
      refundIds: [done.refundId, waiting.refundId],
    });
    if (!facts.ok) throw new Error(facts.error.code);
    expect(facts.value.map((fact) => fact.refundId)).toEqual([done.refundId]);
    const fact = facts.value[0]!;
    expect(fact).toMatchObject({ sellerOrderId: done.sellerOrderId, sellerId, currency });
    expect(fact.lines).toHaveLength(1);
    expect(fact.lines[0]?.quantity).toBe(1);
    expect(typeof fact.lines[0]?.offerId).toBe('string');
    expect(fact.refundedAt).not.toBeNull();
    // Positive totals, tax inside the amount; no shipping was refunded, so the total is the goods.
    const line = fact.lines[0]!.goods;
    expect(line.amount).toBeGreaterThan(0n);
    expect(line.tax).toBeGreaterThan(0n);
    expect(line.tax).toBeLessThan(line.amount);
    expect(fact.shipping).toEqual({ amount: 0n, tax: 0n });
    expect(fact.total).toEqual(line);
    // One unit of three: the inclusive line is 1100 with 100 tax.
    if (inclusive) expect(line).toEqual({ amount: 1100n, tax: 100n });

    // Another Market's system actor never sees it.
    const elsewhere = await new RefundReportFactsQuery(gate, deps).execute(otherSystem(), {
      refundIds: [done.refundId],
    });
    expect(elsewhere.ok && elsewhere.value).toEqual([]);
  });

  /** The seller's rows of the tax report after the facts went through reporting's writer. */
  const reported = async (
    sellerId: Id<'Seller'>,
    sales: readonly SellerOrderReportFacts[],
    refunds: readonly RefundReportFacts[],
  ): Promise<SellerTaxRow[]> => {
    const now = () => Temporal.Now.instant();
    const recorder = new FactRecorder({
      facts: new PrismaFactStore(db.service, now),
      rollups: new PrismaRollupStore(db.service, now),
      zone: { zoneOf: () => 'UTC', currencyOf: () => currency },
    });
    const written = await db.unitOfWork.run(
      market,
      async () => {
        await recorder.recordBatch(market, {
          sellerOrders: sales.map((f) => sellerOrderSource(f, new Map(), UNKNOWN_DELIVERY, null)),
          refunds: refunds.map((f) => refundSource(f, new Map(), null)),
        });
        return ok(undefined);
      },
      { isolation: 'serializable' },
    );
    if (!written.ok) throw new Error('could not record the facts');
    const groups = await db.unitOfWork.run(
      market,
      async () =>
        ok(
          await new PrismaSellerTaxReader(db.service).groups(market, currency, {
            from: parseMarketDay('2026-01-01'),
            to: parseMarketDay('2027-12-31'),
          }),
        ),
      { readOnly: true },
    );
    if (!groups.ok) throw new Error('could not read the tax facts');
    return sellerTaxRows(groups.value.filter((group) => group.sellerId === sellerId));
  };
  /** The seller's documents of one kind on the Invoices list, added up; an unknown tax is null. */
  const printed = async (sellerId: Id<'Seller'>, kind: 'order-confirmation' | 'credit-note') => {
    const read = await db.unitOfWork.run(
      market,
      async () =>
        ok(
          await new PrismaAdminDocumentListReader(db.service).page(
            market,
            {
              ids: null,
              kind,
              reference: null,
              sellerId,
              from: null,
              to: null,
              minAmount: null,
              maxAmount: null,
              parties: null,
            },
            { key: 'issued', direction: 'desc' },
            0,
            50,
          ),
        ),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('could not read the documents');
    return read.value.reduce<{ amount: bigint; tax: bigint | null }>(
      (sum, row) => ({
        amount: sum.amount + row.total.amount,
        tax: sum.tax === null || row.tax === null ? null : sum.tax + row.tax.amount,
      }),
      { amount: 0n, tax: 0n },
    );
  };

  it.each([true, false, null])(
    "gives the sellers' tax report the documents to the minor unit (seller registered: %s)",
    async (registered) => {
      const sellerId = ids.next<'Seller'>();
      const [taxedId, freeId] = [ids.next<'OrderLine'>(), ids.next<'OrderLine'>()];
      // A seller who is not registered charges no tax at all; delivery is Mondapac's, always taxed.
      const rate = registered === false ? 0 : inclusive ? 1000 : 1500;
      const taxed = 3200n;
      const tax = rate === 0 ? 0n : inclusive ? 291n : 480n;
      const added = inclusive ? 0n : tax;
      const free = 777n;
      const o = await paidOrder(sellerId, undefined, {
        alter: (order) => {
          const [part, line] = [order.sellerOrders[0]!, order.lines[0]!];
          const delivery = part.shipping + (inclusive ? 0n : (part.shippingTax ?? 0n));
          const whole = taxed + added + free + delivery;
          return {
            ...order,
            total: money(whole, currency),
            sellerOrders: [
              {
                ...part,
                subtotal: 3300n + free,
                discount: 100n,
                total: whole,
                sellerRegistered: registered,
                registrationPeriodId:
                  registered === null ? null : ids.next<'TaxRegistrationPeriod'>(),
              },
            ],
            lines: [
              {
                ...line,
                id: taxedId,
                discountAmount: 100n,
                discountSellerShare: 100n,
                taxRateBps: rate,
                taxAmount: tax,
              },
              {
                ...line,
                id: freeId,
                offerId: ids.next<'Offer'>(),
                variantId: ids.next<'Variant'>(),
                reservationLineId: ids.next<'ReservationLine'>(),
                quantity: 1,
                unitPrice: money(free, currency),
                lineAmount: free,
                taxRateBps: 0,
                taxAmount: 0n,
              },
            ],
          };
        },
      });
      gateway.refundAnswers = 'succeeded';
      const refundIds: Id<'Refund'>[] = [];
      // One unit of three at a time, so the last refund takes what rounding left over.
      for (const [quantity, withFree, shippingAmount] of [
        [1, false, '100'],
        [1, true, undefined],
        [1, false, undefined],
        [0, false, '50'],
      ] as const) {
        const done = await new AdminRefundOrder(gate, deps).execute(admin, {
          orderId: o.orderId,
          sellerOrderId: o.sellerOrderId,
          lines: [
            ...(quantity > 0 ? [{ orderLineId: taxedId, quantity }] : []),
            ...(withFree ? [{ orderLineId: freeId, quantity: 1 }] : []),
          ],
          shippingAmount,
          reason: 'damaged',
        });
        if (!done.ok) throw new Error(done.error.code);
        refundIds.push(done.value.refundId);
      }

      const [sales, refunds] = [
        await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
          sellerOrders: [{ orderId: o.orderId, sellerOrderId: o.sellerOrderId }],
        }),
        await new RefundReportFactsQuery(gate, deps).execute(system, { refundIds }),
      ];
      if (!sales.ok || !refunds.ok) throw new Error('could not read the facts');
      const report = await reported(sellerId, sales.value, refunds.value);

      // The goods of the tax report and the delivery of the facts are the documents, to the minor unit.
      const [row, ...others] = report;
      expect(others).toEqual([]);
      const plus = (
        totals: SellerTaxRow['sales'],
        shippings: readonly { readonly amount: bigint; readonly tax: bigint }[],
      ) =>
        shippings.reduce(
          (sum, part) => ({ amount: sum.amount + part.amount, tax: sum.tax + part.tax }),
          { amount: sellerTaxGoods(totals), tax: totals.tax },
        );
      expect(
        plus(
          row!.sales,
          sales.value.map((fact) => fact.shipping),
        ),
      ).toEqual(await printed(sellerId, 'order-confirmation'));
      expect(refunds.value).toHaveLength(4);
      expect(
        plus(
          row!.refunds,
          refunds.value.map((fact) => fact.shipping),
        ),
      ).toEqual(await printed(sellerId, 'credit-note'));

      // Each amount in the part it belongs to; all goods refunded, every part is given back.
      const parts =
        registered === false
          ? { taxable: 0n, taxFree: 0n, unregistered: taxed + free, unrecorded: 0n, tax: 0n }
          : { taxable: taxed + added, taxFree: free, unregistered: 0n, unrecorded: 0n, tax };
      expect(row).toEqual({
        sellerId,
        status: registered === null ? 'unknown' : registered ? 'registered' : 'not-registered',
        sales: { documents: 1, withoutTax: 0, ...parts },
        // The refund of the delivery alone is Mondapac's, not a document of the seller's tax.
        refunds: { documents: 3, withoutTax: 0, ...parts },
      });
    },
  );

  it.each(PLATFORM_DISCOUNT_TAX)(
    'follows the rule frozen on the order in the tax report: %s',
    async (rule) => {
      const sellerId = ids.next<'Seller'>();
      // 3 × 11.00 with 8.00 off: 1.00 paid by the seller and 7.00 by Mondapac. The tax is on 32.00, or on
      // 25.00 where that discount reduces it.
      const platform = 700n;
      const [sold, tax] =
        rule === 'reduces' ? [2500n, inclusive ? 227n : 375n] : [3200n, inclusive ? 291n : 480n];
      const o = await paidOrder(sellerId, undefined, {
        alter: (order) => {
          const off = 800n + (inclusive ? 0n : lineTax - tax);
          return {
            ...order,
            platformDiscountTax: rule,
            total: money(order.total.amount - off, currency),
            sellerOrders: order.sellerOrders.map((part) => ({
              ...part,
              discount: 800n,
              total: part.total - off,
            })),
            lines: order.lines.map((line) => ({
              ...line,
              discountAmount: 800n,
              discountSellerShare: 100n,
              discountPlatformShare: platform,
              taxAmount: tax,
            })),
          };
        },
      });
      gateway.refundAnswers = 'succeeded';
      const refundIds: Id<'Refund'>[] = [];
      for (const quantity of [1, 2]) {
        const done = await new AdminRefundOrder(gate, deps).execute(admin, {
          orderId: o.orderId,
          sellerOrderId: o.sellerOrderId,
          lines: [{ orderLineId: o.lineId, quantity }],
          shippingAmount: undefined,
          reason: 'damaged',
        });
        if (!done.ok) throw new Error(done.error.code);
        refundIds.push(done.value.refundId);
      }
      const sales = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
        sellerOrders: [{ orderId: o.orderId, sellerOrderId: o.sellerOrderId }],
      });
      const refunds = await new RefundReportFactsQuery(gate, deps).execute(system, { refundIds });
      if (!sales.ok || !refunds.ok) throw new Error('could not read the facts');

      const added = inclusive ? 0n : tax;
      const goods = { amount: 2500n + added, tax };
      const sumOf = (lines: readonly { readonly goods: { amount: bigint; tax: bigint } }[]) =>
        lines.reduce(
          (sum, line) => ({
            amount: sum.amount + line.goods.amount,
            tax: sum.tax + line.goods.tax,
          }),
          { amount: 0n, tax: 0n },
        );
      // The money of the buyer is what they paid, and all of it came back with its tax.
      expect(sumOf(sales.value.flatMap((fact) => fact.lines))).toEqual(goods);
      expect(sumOf(refunds.value.flatMap((fact) => fact.lines))).toEqual(goods);

      const parts = { taxable: sold + added, taxFree: 0n, unregistered: 0n, unrecorded: 0n, tax };
      expect(await reported(sellerId, sales.value, refunds.value)).toEqual([
        {
          sellerId,
          status: 'unknown',
          sales: { documents: 1, withoutTax: 0, ...parts },
          refunds: { documents: 2, withoutTax: 0, ...parts },
        },
      ]);
    },
  );

  it("counts an order placed before tax was recorded as without a tax in the sellers' tax report", async () => {
    const sellerId = ids.next<'Seller'>();
    const o = await paidOrder(sellerId, undefined, {
      alter: (order) => ({
        ...order,
        total: money(order.total.amount - (inclusive ? 0n : lineTax), currency),
        sellerOrders: order.sellerOrders.map((part) => ({
          ...part,
          total: part.total - (inclusive ? 0n : lineTax),
        })),
        lines: order.lines.map((line) => ({
          ...line,
          taxRateBps: null,
          taxAmount: null,
          taxCategoryCode: null,
        })),
      }),
    });
    const sales = await new SellerOrderReportFactsQuery(gate, deps).execute(system, {
      sellerOrders: [{ orderId: o.orderId, sellerOrderId: o.sellerOrderId }],
    });
    if (!sales.ok) throw new Error(sales.error.code);
    const none = { taxable: 0n, taxFree: 0n, unregistered: 0n, unrecorded: 0n, tax: 0n };
    expect(await reported(sellerId, sales.value, [])).toEqual([
      {
        sellerId,
        status: 'unknown',
        sales: { ...none, documents: 1, withoutTax: 1, unrecorded: 3300n },
        refunds: { ...none, documents: 0, withoutTax: 0 },
      },
    ]);
    // The document says the same: a total, and a tax nobody knows.
    expect((await printed(sellerId, 'order-confirmation')).tax).toBeNull();
  });

  describe('the net revenue facts of an order', () => {
    const query = () =>
      new OrderNetRevenueFactsQuery(gate, {
        unitOfWork: db.unitOfWork,
        netRevenue: new PrismaNetRevenueReader(db.service),
      });
    const netFacts = async (orderIds: readonly Id<'Order'>[], context = system) => {
      const read = await query().execute(context, { orderIds });
      if (!read.ok) throw new Error(read.error.code);
      return read.value;
    };
    /** 3300 less 500 (seller 200, platform 300) as priced, and the tax on 3300 less the seller's 200. */
    const charged = 2800n;
    const chargedTax = inclusive ? 282n : 465n;
    const discounted = (order: OrderState): OrderState => {
      const line = {
        ...order.lines[0]!,
        discountAmount: 500n,
        discountSellerShare: 200n,
        discountPlatformShare: 300n,
        taxAmount: chargedTax,
      };
      const part = order.sellerOrders[0]!;
      const off = 500n + (inclusive ? 0n : lineTax - chargedTax);
      return {
        ...order,
        total: money(order.total.amount - off, currency),
        sellerOrders: [{ ...part, discount: 500n, total: part.total - off }],
        lines: [line],
      };
    };
    const goodsOfLine = {
      amount: inclusive ? charged : charged + chargedTax,
      tax: chargedTax,
    };
    const refund = async (
      o: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'>; lineId: Id<'OrderLine'> },
      units: number,
      options: {
        answer?: 'succeeded' | 'pending';
        platform?: boolean;
        shippingAmount?: string;
      } = {},
    ) => {
      gateway.refundAnswers = options.answer ?? 'succeeded';
      const result = await new AdminRefundOrder(gate, deps).execute(admin, {
        orderId: o.orderId,
        sellerOrderId: o.sellerOrderId,
        lines: units === 0 ? [] : [{ orderLineId: o.lineId, quantity: units }],
        shippingAmount: options.shippingAmount,
        reason: 'damaged',
        ...(options.platform === true
          ? { lossBearer: 'platform', lossReasonCode: 'goodwill' }
          : {}),
      });
      if (!result.ok) throw new Error(result.error.code);
      return result.value.refundId;
    };

    it("answers the platform's share of a line's discount on the price as set, ids and money only", async () => {
      const sellerId = ids.next<'Seller'>();
      const o = await paidOrder(sellerId, undefined, { alter: discounted });
      const [fact, ...rest] = await netFacts([o.orderId, o.orderId]);
      expect(rest).toEqual([]);
      // Exactly these fields: no account, reference, address or Offer.
      expect(fact).toEqual({
        orderId: o.orderId,
        currency,
        paidAt: fact?.paidAt,
        sellerOrders: [
          {
            sellerOrderId: o.sellerOrderId,
            sellerId,
            ledgerState: 'pending',
            lines: [
              {
                orderLineId: o.lineId,
                quantity: 3,
                goods: goodsOfLine,
                taxInclusive: inclusive,
                platformDiscount: 300n,
              },
            ],
          },
        ],
        refunds: [],
      });
      expect(fact?.paidAt.epochMilliseconds).toBe(clock.now().epochMilliseconds);
    });

    it('answers who bears each succeeded refund, its goods per line and when the ledger had it', async () => {
      const o = await paidOrder(ids.next<'Seller'>(), undefined, { alter: discounted });
      const byPlatform = await refund(o, 1, { platform: true });
      const bySeller = await refund(o, 2);
      const deliveryOnly = await refund(o, 0, { shippingAmount: '100' });
      await refund(o, 0, { shippingAmount: '50', answer: 'pending' });

      const read = async () => (await netFacts([o.orderId]))[0]!;
      const before = await read();
      const of = (facts: typeof before, id: string) =>
        facts.refunds.find((item) => item.refundId === id);
      // The pending refund is not there.
      expect(before.refunds.map((item) => item.refundId).sort()).toEqual(
        [byPlatform, bySeller, deliveryOnly].sort(),
      );
      expect(before.refunds.map((item) => item.ledgerRecordedAt)).toEqual([null, null, null]);
      expect(of(before, byPlatform)).toMatchObject({
        sellerOrderId: o.sellerOrderId,
        lossBearer: 'platform',
        lines: [{ orderLineId: o.lineId, quantity: 1 }],
      });
      expect(of(before, bySeller)).toMatchObject({
        lossBearer: 'seller',
        lines: [{ orderLineId: o.lineId, quantity: 2 }],
      });
      expect(of(before, deliveryOnly)).toMatchObject({ lossBearer: 'seller', lines: [] });
      // One unit, then two of three: together the whole line to the last cent, on both tax bases.
      const goods = [byPlatform, bySeller].map((id) => of(before, id)!.lines[0]!.goods);
      const sum = (key: 'amount' | 'tax') => goods.reduce((total, item) => total + item[key], 0n);
      expect({ amount: sum('amount'), tax: sum('tax') }).toEqual(goodsOfLine);

      const at = clock.now().add({ minutes: 3 });
      await db.unitOfWork.run(market, async () => {
        await deps.orders.markLedgerRecorded(market, o.sellerOrderId);
        await deps.refunds.markLedgerRecorded(market, bySeller, at);
        return ok(undefined);
      });
      const after = await read();
      expect(after.sellerOrders[0]?.ledgerState).toBe('recorded');
      expect(of(after, bySeller)?.ledgerRecordedAt?.epochMilliseconds).toBe(at.epochMilliseconds);
      expect(of(after, byPlatform)?.ledgerRecordedAt).toBeNull();
    });

    it("keeps each seller's lines, ledger state and refunds apart, and each order's", async () => {
      const [first, second] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
      const twoSellers = (order: OrderState): OrderState => {
        const [part, line] = [order.sellerOrders[0]!, order.lines[0]!];
        const sellerOrderId = ids.next<'SellerOrder'>();
        const { amount } = order.total;
        return {
          ...order,
          total: money(amount * 2n, currency),
          sellerOrders: [
            part,
            {
              ...part,
              id: sellerOrderId,
              sellerId: second,
              position: 2,
              ledgerState: 'not-applicable',
            },
          ],
          lines: [
            line,
            {
              ...line,
              id: ids.next<'OrderLine'>(),
              sellerOrderId,
              offerId: ids.next<'Offer'>(),
              variantId: ids.next<'Variant'>(),
              reservationLineId: ids.next<'ReservationLine'>(),
            },
          ],
        };
      };
      const o = await paidOrder(first, undefined, { alter: twoSellers });
      const single = await paidOrder(first);
      const refundId = await refund(o, 1);
      const singleRefundId = await refund(single, 3);

      const facts = await netFacts([single.orderId, o.orderId]);
      expect(facts.map((fact) => fact.orderId)).toEqual([o.orderId, single.orderId].sort());
      const both = facts.find((fact) => fact.orderId === o.orderId)!;
      expect(both.sellerOrders).toHaveLength(2);
      const partOf = (sellerId: string) =>
        both.sellerOrders.find((part) => part.sellerId === sellerId);
      expect(partOf(first)).toMatchObject({
        sellerOrderId: o.sellerOrderId,
        ledgerState: 'pending',
        lines: [{ orderLineId: o.lineId, platformDiscount: 0n }],
      });
      expect(partOf(second)?.ledgerState).toBe('not-applicable');
      expect(partOf(second)?.lines).toHaveLength(1);
      expect(partOf(second)?.lines[0]?.orderLineId).not.toBe(o.lineId);
      expect(both.refunds).toMatchObject([{ refundId, sellerOrderId: o.sellerOrderId }]);
      expect(facts.find((fact) => fact.orderId === single.orderId)?.refunds).toMatchObject([
        { refundId: singleRefundId, sellerOrderId: single.sellerOrderId },
      ]);
    });

    it('answers the goods and discount of each seller order, and what its own refunds gave back', async () => {
      const read = (orderIds: readonly Id<'Order'>[], context = system) =>
        new OrderDiscountFactsQuery(gate, discountDeps()).execute(context, { orderIds });
      const sellerId = ids.next<'Seller'>();
      const o = await paidOrder(sellerId, undefined, { alter: discounted });
      const facts = (returned: object) =>
        ok([
          {
            orderId: o.orderId,
            sellerOrders: [
              {
                sellerOrderId: o.sellerOrderId,
                sellerId,
                goodsAmount: goodsOfLine.amount,
                discount: { sellerShare: 200n, platformShare: 300n },
                returned,
              },
            ],
          },
        ]);
      const asked = [o.orderId, ids.next<'Order'>()];
      expect(await read(asked)).toEqual(facts({ sellerShare: 0n, platformShare: 0n }));
      // One the platform bears, a pending one and one of the delivery give no discount back.
      await refund(o, 1, { platform: true });
      await refund(o, 0, { shippingAmount: '100' });
      expect(await read(asked)).toEqual(facts({ sellerShare: 0n, platformShare: 0n }));
      await refund(o, 1);
      expect(await read(asked)).toEqual(facts({ sellerShare: 66n, platformShare: 100n }));
      expect(await read(asked, otherSystem())).toEqual(ok([]));
      expect(await read([])).toEqual(ok([]));
      const many = Array.from({ length: 101 }, () => ids.next<'Order'>());
      expect(await read(many)).toEqual(err({ code: 'validation.failed' }));
      await expectSystemOnly(code, (context) => read(asked, context));
    });

    it('tells a buyer what they saved this year, on what they bought and kept (marketing plan PR 3.9)', async () => {
      const [accountId, sellerId] = [ids.next<'Account'>(), ids.next<'Seller'>()];
      const as = (account: Id<'Account'>, population: 'customer' | 'seller' = 'customer') =>
        testCallContext(
          market,
          testAuthenticatedActor(market, {
            population,
            accountId: account,
            sessionId: ids.next<'Session'>(),
            sellerId: population === 'seller' ? sellerId : null,
          }),
        );
      const saved = (context = as(accountId), now: Temporal.Instant = clock.now()) =>
        new ViewOwnSavings(gate, {
          unitOfWork: db.unitOfWork,
          savings: new PrismaOwnSavingsReader(db.service),
          wallet: { ownPromoCreditSpent: () => Promise.resolve(ok(money(70n, currency))) },
          policy: deps.policy,
          zones: { zoneOf: () => markets.get(market.marketId).timezone },
          clock: new FixedClock(now),
        }).execute(context, {});
      const is = (goodsMinor: bigint, deliveryMinor: bigint, creditMinor = 70n) =>
        ok({ year: 2026, currency, goodsMinor, deliveryMinor, creditMinor });
      expect(await saved()).toEqual(is(0n, 0n));

      const first = await paidOrder(sellerId, accountId, { alter: discounted });
      const delivered = await paidOrder(sellerId, accountId, { shippingDiscount: 100n });
      // Neither an unpaid order nor somebody else's is a saving of this buyer.
      await paidOrder(sellerId, accountId, { alter: discounted, pay: false });
      await paidOrder(sellerId, ids.next<'Account'>(), { alter: discounted });
      expect(await saved()).toEqual(is(500n, 100n));
      expect(await saved(as(ids.next<'Account'>()))).toEqual(is(0n, 0n));

      // One unit of three goes back, still on its way: its part of the discount is no saving.
      await refund(first, 1, { answer: 'pending' });
      expect(await saved()).toEqual(is(333n, 100n));
      // All of it gone: the seller order counts for nothing.
      const whole = await paidOrder(sellerId, accountId, { alter: discounted });
      expect(await saved()).toEqual(is(833n, 100n));
      await refund(whole, 3);
      expect(await saved()).toEqual(is(333n, 100n));
      // Some of the delivery paid for goes back: its part of the delivery discount goes too.
      await refund(delivered, 0, { shippingAmount: '100' });
      const { value } = (await saved()) as { value: { deliveryMinor: bigint } };
      expect(value.deliveryMinor).toBeGreaterThan(0n);
      expect(value.deliveryMinor).toBeLessThan(100n);

      // The next calendar year starts at nothing.
      expect(await saved(undefined, Temporal.Instant.from('2027-02-01T00:00:00Z'))).toEqual(
        ok({ year: 2027, currency, goodsMinor: 0n, deliveryMinor: 0n, creditMinor: 70n }),
      );
      expect(await saved(as(accountId, 'seller'))).toEqual(err({ code: 'access.denied' }));
      expect(await saved(system)).toMatchObject({ ok: false });
    });

    it("leaves out an unpaid, an unknown and another Market's order", async () => {
      const paid = await paidOrder(ids.next<'Seller'>());
      const unpaid = await paidOrder(ids.next<'Seller'>(), undefined, { pay: false });
      const asked = [paid.orderId, unpaid.orderId, ids.next<'Order'>()];
      expect((await netFacts(asked)).map((fact) => fact.orderId)).toEqual([paid.orderId]);
      expect(await netFacts(asked, otherSystem())).toEqual([]);
    });

    it('takes at most 100 well-formed ids, and only from the system', async () => {
      const many = (length: number) => Array.from({ length }, () => ids.next<'Order'>());
      for (const orderIds of [null, ['not-an-id'], many(101)]) {
        expect(await query().execute(system, { orderIds } as never)).toEqual(
          err({ code: 'validation.failed' }),
        );
      }
      expect(await query().execute(system, { orderIds: many(100) })).toEqual(ok([]));
      expect(await query().execute(system, { orderIds: [] })).toEqual(ok([]));
      await expectSystemOnly(code, (context) => query().execute(context, { orderIds: [] }));
    });
  });

  it('denies every reporting read to a human actor, admin or seller', async () => {
    const seller = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: ids.next<'Seller'>(),
      }),
    );
    const at = clock.now();
    const page = { window: { from: null, to: at }, after: null, limit: 10 };
    for (const human of [admin, seller]) {
      const results = [
        await new SellerOrderReportFactsQuery(gate, deps).execute(human, { sellerOrders: [] }),
        await new RefundReportFactsQuery(gate, deps).execute(human, { refundIds: [] }),
        await new SellerOrdersChangedQuery(gate, changesDeps()).execute(human, page),
        await new RefundsSucceededQuery(gate, changesDeps()).execute(human, page),
      ];
      for (const result of results) expect(!result.ok && result.error.code).toBe('access.denied');
    }
  });

  it('sees an acceptance, a courier booking and a cancellation of the seller order alone', async () => {
    const o = await paidOrder(ids.next<'Seller'>(), undefined, { quote: quoteOf() });
    const paidAt = clock.now();
    const changedAt = async (minutes: number) => {
      const from = paidAt.add({ minutes });
      const page = await new SellerOrdersChangedQuery(gate, changesDeps()).execute(system, {
        window: { from, to: from.add({ minutes: 1 }) },
        after: null,
        limit: 500,
      });
      if (!page.ok) throw new Error(page.error.code);
      return page.value.items.some((item) => item.sellerOrderId === o.sellerOrderId);
    };
    const write = (data: object) =>
      db.unitOfWork.run(market, async () => {
        const written = await db.service.tx(market).orderingSellerOrder.updateMany({
          where: { marketId: market.marketId, id: o.sellerOrderId },
          data,
        });
        expect(written.count).toBe(1);
        return ok(undefined);
      });
    const at = (minutes: number) => new Date(paidAt.add({ minutes }).epochMilliseconds);
    expect([await changedAt(2), await changedAt(4), await changedAt(6)]).toEqual([
      false,
      false,
      false,
    ]);
    await write({ acceptedAt: at(2) });
    await write({ courierBookedAt: at(4) });
    await write({ cancelledAt: at(6), cancelKind: 'admin' });
    expect([await changedAt(2), await changedAt(4), await changedAt(6)]).toEqual([
      true,
      true,
      true,
    ]);
    expect(await changedAt(8)).toBe(false);
  });

  it('sees the seller order of a refund that failed, which closes it no longer', async () => {
    const o = await paidOrder(ids.next<'Seller'>(), undefined, { quote: quoteOf() });
    clock.advance(Temporal.Duration.from({ minutes: 10 }));
    const from = clock.now();
    const seen = async () => {
      const page = await new SellerOrdersChangedQuery(gate, changesDeps()).execute(system, {
        window: { from, to: from.add({ minutes: 1 }) },
        after: null,
        limit: 500,
      });
      if (!page.ok) throw new Error(page.error.code);
      return page.value.items.some((item) => item.sellerOrderId === o.sellerOrderId);
    };
    expect(await seen()).toBe(false);
    gateway.refundAnswers = 'failed';
    const result = await new AdminRefundOrder(gate, deps).execute(admin, {
      orderId: o.orderId,
      sellerOrderId: o.sellerOrderId,
      lines: [{ orderLineId: o.lineId, quantity: 3 }],
      shippingAmount: String(fullPrice),
      reason: 'damaged',
    });
    expect(result.ok ? 'taken' : result.error.code).toBe('ordering.refund-rejected');
    expect(await seen()).toBe(true);
    expect(await factsOf([o.sellerOrderId])).toMatchObject([
      { refunded: 0n, refundedInFull: false },
    ]);
  });

  it('pages the seller orders and refunds of a window by id, and nothing of another Market', async () => {
    const from = clock.now();
    const sellerId = ids.next<'Seller'>();
    const a = await refunded(sellerId, 1, 'succeeded');
    const b = await refunded(sellerId, 1, 'succeeded');
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    const to = clock.now();
    const window = { from, to };

    const mine = new Set([a.sellerOrderId, b.sellerOrderId]);
    const seen: string[] = [];
    let after: string | null = null;
    for (let guard = 0; guard < 1000; guard += 1) {
      const page = await new SellerOrdersChangedQuery(gate, changesDeps()).execute(system, {
        window,
        after,
        limit: 1,
      });
      if (!page.ok) throw new Error(page.error.code);
      seen.push(...page.value.items.map((item) => item.sellerOrderId));
      if (page.value.next === null) break;
      after = page.value.next;
    }
    expect(seen.filter((id) => mine.has(id as Id<'SellerOrder'>)).sort()).toEqual([...mine].sort());
    expect([...seen].sort()).toEqual(seen);
    const otherOrders = await new SellerOrdersChangedQuery(gate, changesDeps()).execute(
      otherSystem(),
      { window, after: null, limit: 500 },
    );
    if (!otherOrders.ok) throw new Error(otherOrders.error.code);
    expect(otherOrders.value.items.some((item) => mine.has(item.sellerOrderId))).toBe(false);

    const refunds = await new RefundsSucceededQuery(gate, changesDeps()).execute(system, {
      window,
      after: null,
      limit: 500,
    });
    if (!refunds.ok) throw new Error(refunds.error.code);
    expect(refunds.value.items).toEqual(expect.arrayContaining([a.refundId, b.refundId]));

    const later = await new RefundsSucceededQuery(gate, changesDeps()).execute(system, {
      window: { from: to, to: to.add({ hours: 1 }) },
      after: null,
      limit: 500,
    });
    expect(later.ok && later.value.items).not.toEqual(expect.arrayContaining([a.refundId]));
    const elsewhere = await new RefundsSucceededQuery(gate, changesDeps()).execute(otherSystem(), {
      window,
      after: null,
      limit: 500,
    });
    expect(elsewhere.ok && elsewhere.value.items).not.toEqual(expect.arrayContaining([a.refundId]));
  });

  it('pages the captured payments of a window by id, for the system only (net revenue PR 1.3)', async () => {
    const query = new CapturedPaymentsQuery(gate, {
      unitOfWork: db.unitOfWork,
      payments: new PrismaCapturedPaymentsReader(db.service),
    });
    // Ids sort by their millisecond only: one for the cursor, after the orders of the other tests,
    // and one for each order.
    clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
    const before = ids.next<'Order'>();
    const paid: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
      paid.push((await paidOrder(ids.next<'Seller'>())).orderId);
    }
    const open = await paidOrder(ids.next<'Seller'>(), undefined, { pay: false });
    const window = { from: null, to: T0.add({ seconds: 1 }) };
    const ask = async (request: Parameters<typeof query.execute>[1], context = system) => {
      const page = await query.execute(context, request);
      if (!page.ok) throw new Error(page.error.code);
      return page.value;
    };

    const first = await ask({ window, after: before, limit: 2 });
    expect(first).toEqual({
      items: paid.slice(0, 2).map((orderId) => ({
        orderId,
        paymentIntentId: `pi_${orderId.replaceAll('-', '')}`,
        withoutCard: false,
      })),
      next: paid[1],
    });
    const second = await ask({ window, after: first.next, limit: 2 });
    expect(second.items.map((item) => item.orderId)).toEqual([paid[2]]);
    expect(second.items.map((item) => item.orderId)).not.toContain(open.orderId);
    expect(second.next).toBeNull();
    // The window is half open on the time the order was placed.
    expect(await ask({ window: { from: null, to: T0 }, after: before, limit: 5 })).toEqual({
      items: [],
      next: null,
    });
    expect(
      (await ask({ window: { from: T0, to: window.to }, after: before, limit: 5 })).items,
    ).toHaveLength(3);
    const elsewhere = await ask({ window, after: before, limit: 500 }, otherSystem());
    expect(elsewhere.items.filter((item) => paid.includes(item.orderId))).toEqual([]);

    for (const bad of [
      { window: { from: T0, to: T0 }, after: null, limit: 5 },
      { window, after: 'nope', limit: 5 },
      { window, after: null, limit: 0 },
      { window, after: null, limit: 501 },
    ]) {
      expect(await query.execute(system, bad)).toEqual(err({ code: 'validation.failed' }));
    }
    await expectSystemOnly(code, (context) =>
      query.execute(context, { window, after: null, limit: 5 }),
    );
  });

  it('answers a paid order as its points need it, and nothing before it is paid (marketing PR 6.1)', async () => {
    const query = new PurchaseQuery(gate, deps);
    const ask = (orderId: string, context = system) => query.execute(context, { orderId });
    // 3 units of 1100: the buyer paid the tax on top where prices exclude it.
    const goods = inclusive ? 3300n : 3300n + lineTax;
    const paid = await paidOrder(ids.next<'Seller'>());
    const read = await ask(paid.orderId);
    expect(read).toMatchObject({
      ok: true,
      value: {
        orderId: paid.orderId,
        accountId: paid.accountId,
        currency,
        placedAt: T0,
        parts: [
          {
            sellerOrderId: paid.sellerOrderId,
            goods,
            total,
            credit: 0n,
            refundedGoods: 0n,
            lines: [{ goods, refundedGoods: 0n }],
          },
        ],
      },
    });
    const partOf = async (orderId: string) => {
      const answer = await ask(orderId);
      return answer.ok ? answer.value.parts[0] : answer.error;
    };
    // Its tax is rounded up to a whole unit.
    const third = (await refunded(ids.next<'Seller'>(), 1, 'succeeded')).orderId;
    expect(await partOf(third)).toMatchObject({
      refundedGoods: (goods + 2n) / 3n,
      refundPending: false,
      lines: [{ goods, refundedGoods: (goods + 2n) / 3n }],
    });
    const pending = (await refunded(ids.next<'Seller'>(), 1, 'pending')).orderId;
    expect(await partOf(pending)).toMatchObject({
      refundedGoods: 0n,
      refundPending: true,
      lines: [{ refundedGoods: 0n }],
    });
    // What came back of the delivery takes no points of the goods.
    const withDelivery = await paidOrder(ids.next<'Seller'>());
    gateway.refundAnswers = 'succeeded';
    const back = await new AdminRefundOrder(gate, deps).execute(admin, {
      orderId: withDelivery.orderId,
      sellerOrderId: withDelivery.sellerOrderId,
      lines: [{ orderLineId: withDelivery.lineId, quantity: 3 }],
      shippingAmount: String(shipping + (inclusive ? 0n : shippingTax)),
      reason: 'damaged',
    });
    expect(back.ok).toBe(true);
    expect(await partOf(withDelivery.orderId)).toMatchObject({ goods, refundedGoods: goods });

    const open = await paidOrder(ids.next<'Seller'>(), undefined, { pay: false });
    expect(await ask(open.orderId)).toEqual(err({ code: 'ordering.facts-unavailable' }));
    const missing = err({ code: 'ordering.order-not-found' });
    expect(await ask(ids.next())).toEqual(missing);
    expect(await ask(paid.orderId, otherSystem())).toEqual(missing);
    expect(await ask('nope')).toEqual(err({ code: 'validation.failed' }));
    await expectSystemOnly(code, (context) => ask(paid.orderId, context));
  });

  it('pages recent paid orders and refunded seller orders, for the system only (marketing PR 6.1)', async () => {
    const readers = {
      unitOfWork: db.unitOfWork,
      purchases: new PrismaPurchaseIdsReader(db.service),
    };
    const orders = new PurchaseIdsQuery(gate, readers);
    const refunds = new RefundedSellerOrderIdsQuery(gate, readers);
    const tick = () => clock.advance(Temporal.Duration.from({ milliseconds: 1 }));
    tick();
    const after = ids.next();
    const refundsFrom = clock.now();
    const paid: string[] = [];
    const givenBack: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      tick();
      const one = await refunded(ids.next<'Seller'>(), 1, 'succeeded');
      paid.push(one.orderId);
      givenBack.push(one.sellerOrderId);
    }
    const open = await paidOrder(ids.next<'Seller'>(), undefined, { pay: false });
    const waiting = await refunded(ids.next<'Seller'>(), 1, 'pending');
    paid.push(waiting.orderId);

    const all = async (query: typeof orders | typeof refunds, from: Temporal.Instant) => {
      const found: string[] = [];
      let next: string | null = after;
      do {
        const page: Awaited<ReturnType<typeof query.execute>> = await query.execute(system, {
          from,
          to: clock.now(),
          after: next,
          limit: 2,
        });
        if (!page.ok) throw new Error(page.error.code);
        found.push(...page.value.ids);
        next = page.value.next;
      } while (next !== null);
      return found;
    };
    expect(await all(orders, T0)).toEqual(paid);
    expect(paid).not.toContain(open.orderId);
    expect(await all(refunds, refundsFrom)).toEqual(givenBack);
    // A refund counts from when it succeeded, not from when it was asked for.
    const settledFrom = clock.now();
    clock.advance(Temporal.Duration.from({ minutes: 5 }));
    expect((await new SettleRefunds(gate, deps).execute(system, {})).ok).toBe(true);
    tick();
    const late = await all(refunds, settledFrom);
    expect(late).toContain(waiting.sellerOrderId);
    expect(late.filter((id) => givenBack.includes(id))).toEqual([]);

    const request = { from: T0, to: clock.now(), after, limit: 500 };
    const early = { ...request, from: T0.subtract({ hours: 1 }), to: T0 };
    for (const query of [orders, refunds]) {
      expect(await query.execute(system, early)).toEqual(ok({ ids: [], next: null }));
      const elsewhere = await query.execute(otherSystem(), request);
      const seen = elsewhere.ok ? elsewhere.value.ids : null;
      expect(seen?.filter((id) => [...paid, ...givenBack].includes(id))).toEqual([]);
      for (const bad of [
        { ...request, to: T0 },
        { ...request, after: 'nope' },
        { ...request, limit: 0 },
        { ...request, limit: 501 },
      ]) {
        expect(await query.execute(system, bad)).toEqual(err({ code: 'validation.failed' }));
      }
      await expectSystemOnly(code, (context) => query.execute(context, request));
    }
  });

  it('answers what a buyer kept of earlier orders, for the system only (marketing PR 6.5)', async () => {
    const query = new PurchaseHistoryQuery(gate, {
      unitOfWork: db.unitOfWork,
      purchases: new PrismaPurchaseIdsReader(db.service),
    });
    const ask = (orderId: string, context = system) => query.execute(context, { orderId });
    const accountId = ids.next<'Account'>();
    const later = () => clock.advance(Temporal.Duration.from({ minutes: 1 }));
    const [first, second] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const kept = await paidOrder(first, accountId);
    later();
    // One unit of three came back: the rest was kept. Then all of an order.
    const part = await refunded(second, 1, 'succeeded', { accountId });
    later();
    await refunded(ids.next<'Seller'>(), 3, 'succeeded', { accountId });
    later();
    await paidOrder(ids.next<'Seller'>(), accountId, { pay: false });
    await paidOrder(first);
    const now = await paidOrder(first, accountId);
    later();
    await paidOrder(first, accountId);

    const read = await ask(now.orderId);
    if (!read.ok) throw new Error(read.error.code);
    expect(read.value.parts).toMatchObject([{ sellerOrderId: now.sellerOrderId, sellerId: first }]);
    expect(read.value.parts[0]!.offerIds).toHaveLength(1);
    expect(read.value.before.map(({ sellerOrderId }) => sellerOrderId)).toEqual([
      part.sellerOrderId,
      kept.sellerOrderId,
    ]);
    expect(await ask(kept.orderId)).toMatchObject({ ok: true, value: { before: [] } });

    const open = await paidOrder(first, accountId, { pay: false });
    expect(await ask(open.orderId)).toEqual(err({ code: 'ordering.facts-unavailable' }));
    const missing = err({ code: 'ordering.order-not-found' });
    expect(await ask(now.orderId, otherSystem())).toEqual(missing);
    expect(await ask('nope')).toEqual(err({ code: 'validation.failed' }));
    await expectSystemOnly(code, (context) => ask(now.orderId, context));
  });

  it('tells whether a refund of a buyer is on its way, for the system only (marketing PR 6.3)', async () => {
    const query = new MoneyOnItsWayBackQuery(gate, {
      unitOfWork: db.unitOfWork,
      purchases: new PrismaPurchaseIdsReader(db.service),
    });
    const accountId = ids.next<'Account'>();
    const ask = (over: object = {}, context = system) =>
      query.execute(context, { accountId, since: T0, ...over });
    const none = ok({ refundPending: false, orderIds: [] });
    await paidOrder(ids.next<'Seller'>(), accountId, { pay: false });
    // Of another buyer.
    await refunded(ids.next<'Seller'>(), 1, 'pending');
    expect(await ask()).toEqual(none);
    const done = await refunded(ids.next<'Seller'>(), 1, 'succeeded', { accountId });
    expect(await ask()).toEqual(ok({ refundPending: false, orderIds: [done.orderId] }));
    const waiting = await refunded(ids.next<'Seller'>(), 1, 'pending', { accountId });
    const found = await ask();
    expect(found).toMatchObject({ ok: true, value: { refundPending: true } });
    expect(found.ok && [...found.value.orderIds].sort()).toEqual(
      [done.orderId, waiting.orderId].sort(),
    );
    expect(await ask({ since: T0.add({ hours: 1 }) })).toEqual(none);
    expect(await ask({}, otherSystem())).toEqual(none);
    for (const bad of [{ accountId: 'nope' }, { since: 'yesterday' }]) {
      expect(await ask(bad)).toEqual(err({ code: 'validation.failed' }));
    }
    await expectSystemOnly(code, (context) => ask({}, context));
  });

  it('refuses a backwards window, a bad cursor and an oversized page', async () => {
    const at = clock.now();
    const query = new SellerOrdersChangedQuery(gate, changesDeps());
    for (const request of [
      { window: { from: at, to: at }, after: null, limit: 10 },
      { window: { from: null, to: at }, after: 'nope', limit: 10 },
      { window: { from: null, to: at }, after: null, limit: 501 },
    ]) {
      const result = await query.execute(system, request);
      expect(!result.ok && result.error.code).toBe('validation.failed');
    }
  });

  it('answers each account that placed an order in the window once, paid if one order was (dashboards v2)', async () => {
    const sellerId = ids.next<'Seller'>();
    const twice = ids.next<'Account'>();
    const unpaid = ids.next<'Account'>();
    // Orders are created at T0 (the order's own time, not the clock's).
    await paidOrder(sellerId, twice, { pay: false });
    await paidOrder(sellerId, twice);
    await paidOrder(sellerId, unpaid, { pay: false });
    const query = new CheckoutsStartedQuery(gate, changesDeps());
    const window = { from: T0.subtract({ hours: 1 }), to: T0.add({ hours: 1 }) };
    const out = await query.execute(system, { window });
    if (!out.ok) throw new Error(out.error.code);
    expect(out.value.complete).toBe(true);
    const mine = out.value.items.filter((row) => [twice, unpaid].includes(row.accountId));
    expect(mine).toEqual(
      [
        { accountId: twice, paid: true },
        { accountId: unpaid, paid: false },
      ].sort((a, b) => a.accountId.localeCompare(b.accountId)),
    );
    const before = await query.execute(system, {
      window: { from: T0.subtract({ hours: 2 }), to: T0 },
    });
    expect(before.ok && before.value.items.filter((row) => row.accountId === twice)).toEqual([]);
    const elsewhere = await query.execute(otherSystem(), { window });
    expect(elsewhere.ok && elsewhere.value.items.filter((row) => row.accountId === twice)).toEqual(
      [],
    );
    for (const bad of [
      { window: { from: T0, to: T0 } },
      { window: { from: T0, to: T0.add({ hours: 27 }) } },
      { window: { from: null, to: T0 } },
    ]) {
      const refused = await query.execute(system, bad as never);
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
    }
    expect((await query.execute(admin, { window })).ok).toBe(false);
  });

  it('answers which accounts paid their first order before a moment (guest sign-up PR 1.2)', async () => {
    const sellerId = ids.next<'Seller'>();
    const [bought, later, unpaid, none] = Array.from({ length: 4 }, () => ids.next<'Account'>());
    await paidOrder(sellerId, bought);
    await paidOrder(sellerId, unpaid, { pay: false });
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    const before = clock.now();
    await paidOrder(sellerId, later);
    // A second order changes nothing.
    await paidOrder(sellerId, bought);
    const query = new FirstOrdersPaidBeforeQuery(gate, changesDeps());
    const accountIds = [bought!, later!, unpaid!, none!];
    expect(await query.execute(system, { accountIds, before })).toEqual(ok([bought]));
    const after = before.add({ minutes: 1 });
    const all = await query.execute(system, { accountIds, before: after });
    expect(all.ok && [...all.value].sort()).toEqual([bought, later].sort());
    expect(await query.execute(system, { accountIds: [], before })).toEqual(ok([]));
    expect(await query.execute(otherSystem(), { accountIds, before: after })).toEqual(ok([]));
    for (const bad of [
      { accountIds: ['nope'], before },
      { accountIds: Array.from({ length: 1001 }, () => bought!), before },
      { accountIds, before: null },
    ]) {
      expect(await query.execute(system, bad as never)).toEqual(err({ code: 'validation.failed' }));
    }
    await expectSystemOnly(code, (context) => query.execute(context, { accountIds, before }));
  });

  it('counts who of a group of new buyers paid another order in time (marketing plan PR 0.8)', async () => {
    const day = Temporal.Duration.from({ hours: 24 });
    // Days of their own, past every other test's first orders.
    clock.advance(Temporal.Duration.from({ hours: 24 * 100 }));
    const from = clock.now();
    const sellerId = ids.next<'Seller'>();
    const buyers = Array.from({ length: 4 }, () => ids.next<'Account'>());
    const [again, late, once, unpaid] = buyers;
    for (const accountId of buyers) await paidOrder(sellerId, accountId);
    clock.advance(day);
    const to = clock.now();
    // Not of the group: first bought after it.
    await paidOrder(sellerId, ids.next<'Account'>());
    await paidOrder(sellerId, unpaid, { pay: false });
    clock.advance(Temporal.Duration.from({ hours: 24 * 9 }));
    await paidOrder(sellerId, again);
    await paidOrder(sellerId, again);
    clock.advance(Temporal.Duration.from({ minutes: 1 }));
    await paidOrder(sellerId, late);
    expect(once).toBeDefined();
    const count = (withinDays: number, context = admin) =>
      new CountRepeatBuyers(gate, discountDeps()).execute(context, {
        window: { from, to },
        withinDays,
      });
    expect(await count(10)).toEqual(ok({ buyers: 4, boughtAgain: 1 }));
    expect(await count(11)).toEqual(ok({ buyers: 4, boughtAgain: 2 }));

    // Read in pages of one, every buyer counts once, also those who paid at the same moment.
    const reader = new PrismaOrderDiscountsReader(db.service);
    let after: Parameters<typeof reader.repeatBuyers>[3] = null;
    const pages: number[] = [];
    do {
      const read = await db.unitOfWork.run(
        market,
        async () => ok(await reader.repeatBuyers(market, { from, to }, 240, after, 1)),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('unit failed');
      pages.push(read.value.buyers * 10 + read.value.boughtAgain);
      after = read.value.next;
    } while (after !== null);
    expect(pages.sort()).toEqual([10, 10, 10, 11]);
  });
});
