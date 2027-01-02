import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
} from '../../../../test/support/ordering-promotions-fakes';
import {
  testAreas,
  testOrderingPolicy,
  TEST_ACCEPTANCE_RULES,
  testAcceptance,
  testPaymentWindow,
  testPickupDays,
} from '../../../../test/support/ordering-policy';
import { addBusinessMinutes, type AcceptanceRules } from '../domain/acceptance';
import { SellerAcceptOrder } from './use-cases/seller-accept-order.use-case';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, PendingEvent } from '@mondapac/shared-kernel';
import type { RefundRepository } from './ports/refund.repository';
import { paidGoodsOf } from '../domain/paid-goods';
import type { Refund } from '../domain/refund';
import type { QuoteRequest } from '../../promotions';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeCreditGuard,
  FakeOrderWallet,
  FakeCart,
  FakeGateway,
  FakeInventory,
  FakeCommission,
  FakeCommissionRewards,
  FakeCustomers,
  FakeLabels,
  FakeAttemptLimits,
  FakePickupVault,
  FakeSellerZones,
  FakeStoreSchedules,
  AllowAllDeliveryMethods,
  FakeShipping,
  FakeShipToCipher,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  MemoryOrders,
  MemoryPickupCodes,
  NO_AUDIT,
  NO_REFUNDS,
  TEST_DELIVERY_ADDRESS,
  FakeReferences,
  fakeReference,
  OrderingAuditWriter,
  FakeOrderSources,
} from '../../../../test/support/ordering-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/reviews-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { OutboxWriteRefusedError } from '../../../platform/events/outbox-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CheckoutLine } from '../../cart';
import { ConfigOrderingPolicy } from '../infrastructure/config-ordering-policy';
import type { OrderingDependencies } from './checkout-flow';
import { weekOfBusinessHours, type StoreSchedule } from '../../sellers';
import { adminListOrders, sellerListOrders } from '../../../../test/support/order-list-fakes';
import { AdminExportOrders } from './use-cases/admin-export-orders.use-case';
import { SellerExportOrders } from './use-cases/seller-export-orders.use-case';
import { CancelCarrierAfterRefund } from './use-cases/cancel-carrier-after-refund.use-case';
import { AdminViewOrderDocument } from './use-cases/admin-view-order-document.use-case';
import { AdminViewOrder } from './use-cases/admin-view-order.use-case';
import { DisputedOrderBuyerQuery } from './use-cases/disputed-order-buyer.use-case';
import { CancelPayment } from './use-cases/cancel-payment.use-case';
import { SettleStaleRedemptions } from './use-cases/settle-stale-redemptions.use-case';
import { AdminRebookDelivery } from './use-cases/admin-rebook-delivery.use-case';
import { AdminMarkDeliveryChecked } from './use-cases/admin-mark-delivery-checked.use-case';
import { ConfirmPayment } from './use-cases/confirm-payment.use-case';
import { CountOwnOrders } from './use-cases/count-own-orders.use-case';
import { ListOrders } from './use-cases/list-orders.use-case';
import { OwnOrderStatuses } from './use-cases/own-order-statuses.use-case';
import { AdminCustomerRefunds } from './use-cases/admin-customer-refunds.use-case';
import { AdminOrderAccountOf } from './use-cases/admin-order-account-of.use-case';
import { AdminOpenObligationsOfQuery } from './use-cases/admin-open-obligations-of.use-case';
import { OpenObligationsOfQuery } from './use-cases/open-obligations-of.use-case';
import { OwnOpenObligationsQuery } from './use-cases/own-open-obligations.use-case';
import { ShipmentNoticeQuery } from './use-cases/shipment-notice.use-case';
import { DeliveryQuotes } from './use-cases/delivery-quotes.use-case';
import { PayByCard } from './use-cases/pay-by-card.use-case';
import { formatOrderReference } from '../domain/order-reference';
import { RecordCarrierProgress } from './use-cases/record-carrier-progress.use-case';
import { RecordFallbackOverCap } from './use-cases/record-fallback-over-cap.use-case';
import { RecordDeliveryAnchor } from './use-cases/record-delivery-anchor.use-case';
import { RecordLedger } from './use-cases/record-ledger.use-case';
import { RecordShipments } from './use-cases/record-shipments.use-case';
import { SellerDeliverOrder } from './use-cases/seller-deliver-order.use-case';
import type { OrderState, ShipTo } from '../domain/order';
import { NO_ORDER_STAGE_COUNTS } from '../domain/fulfilment-stage';
import { SellerMarkOrderReady } from './use-cases/seller-mark-order-ready.use-case';
import { SellerHealthCountsQuery } from './use-cases/seller-health-counts.use-case';
import { carrierRequestOf } from './carrier-flow';
import { BookReadyCarrierDelivery } from './use-cases/book-ready-carrier-delivery.use-case';
import { BookAcceptedCarrierDelivery } from './use-cases/book-accepted-carrier-delivery.use-case';
import { DeliveredPaidGoodsQuery } from './use-cases/delivered-paid-goods.use-case';
import { DeliveredSellerOrderFactsQuery } from './use-cases/delivered-seller-order-facts.use-case';
import { MyDeliveredSellerOrders } from './use-cases/my-delivered-seller-orders.use-case';
import { SellerOrderCustomerNames } from './use-cases/seller-order-customer-names.use-case';
import { SellerViewOrderDocument } from './use-cases/seller-view-order-document.use-case';
import {
  MAX_BULK_DOCUMENTS,
  SellerViewOrderDocuments,
} from './use-cases/seller-view-order-documents.use-case';
import { ComparablePaymentsQuery } from './use-cases/comparable-payments.use-case';
import { CompareOrderContact } from './use-cases/compare-order-contact.use-case';
import { CONFIRM_ALERT_ATTEMPTS, finishWait } from './finish-credit-orders';
import { CheckoutSummaryOf } from './use-cases/checkout-summary.use-case';
import { ClaimUnconfirmedPayments } from './use-cases/claim-unconfirmed-payments.use-case';
import { FinishCreditOrders } from './use-cases/finish-credit-orders.use-case';
import { SettleCancelledCredit } from './use-cases/settle-cancelled-credit.use-case';
import { OrderPaymentRefQuery } from './use-cases/order-payment-ref.use-case';
import { SellerViewOrder } from './use-cases/seller-view-order.use-case';
import { ViewOrderDocument } from './use-cases/view-order-document.use-case';
import { ViewOrder } from './use-cases/view-order.use-case';
import { encodeSellerCursor } from './fulfilment-flow';
import { encodeCursor } from './read-flow';
import { FixedServiceAreaReader } from '../../../platform/market-config/service-area-reader';

/** When the fixture cart lines came into the cart: before any order of a test. */
const CART_ADDED_AT = Temporal.Instant.from('2020-01-01T00:00:00Z');

// Checkout, payment confirmation and the order reads in memory on both Market fixtures (AU in
// AUD, ZZ in JPY): the seller split and totals, stock reserved before the card is charged,
// committed before the money is captured, every failure releasing what it took, and repeats
// changing nothing. Orders are placed by the card payment on the MondaPac page (`pay-by-card`,
// the only checkout since the hosted page was removed); its own rules (token, card brand, the
// attempt limit, 3DS) are in card-payment.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xa1);
const OTHER = id<'Account'>(0xa2);
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
/**
 * Both sellers work in UTC, where T0 (10:00 on a Wednesday) is inside the Market's business hours:
 * with acceptance Manual, checkout offers fast methods only inside the seller's hours.
 */
const atWork = (zones: unknown) => {
  for (const seller of [SELLER_A, SELLER_B]) (zones as FakeSellerZones).zones.set(seller, 'UTC');
};
const OFFER_1 = id<'Offer'>(0x01);
const OFFER_2 = id<'Offer'>(0x02);
const OFFER_3 = id<'Offer'>(0x03);
const VARIANT = id<'Variant'>(0x10);
const ADDRESS = id<'CustomerAddress'>(0xad);

const textOf = async (chunks: AsyncIterable<string | Uint8Array>): Promise<string> => {
  let text = '';
  for await (const chunk of chunks) text += String(chunk);
  return text;
};

describe.each([['AU'], ['ZZ']] as const)('ordering use cases in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const customerOf = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'order-0001-abcd',
    );
  const customer = customerOf(ACCOUNT);
  const system = testCallContext(market, 'system', 'order-0002-abcd');
  const anonymous = testCallContext(market, 'anonymous', 'order-0003-abcd');

  let orders: MemoryOrders;
  let gateway: FakeGateway;
  let inventory: FakeInventory;
  let cart: FakeCart;
  let shipping: FakeShipping;
  let commission: FakeCommission;
  let commissionRewards: FakeCommissionRewards;
  let tax: FakeTax;
  let taxCategories: FakeTaxCategories;
  let promotions: FakePromotions;
  let labels: FakeLabels;
  let customers: FakeCustomers;
  let shipToCipher: FakeShipToCipher;
  let codeAttempts: FakeAttemptLimits;
  let deps: OrderingDependencies;
  let written: PendingEvent[];

  const line = (
    offerId: Id<'Offer'>,
    sellerId: Id<'Seller'>,
    unit: bigint,
    quantity: number,
    overrides: Partial<CheckoutLine> = {},
  ): CheckoutLine => ({
    offerId,
    variantId: VARIANT,
    quantity,
    state: 'buyable',
    sellerId,
    unitPrice: money(unit, currency),
    taxInclusive: true,
    addedAt: CART_ADDED_AT,
    ...overrides,
  });

  beforeEach(() => {
    codeAttempts = new FakeAttemptLimits();
    orders = new MemoryOrders();
    gateway = new FakeGateway();
    inventory = new FakeInventory();
    cart = new FakeCart();
    shipping = new FakeShipping();
    commission = new FakeCommission();
    commissionRewards = new FakeCommissionRewards();
    tax = new FakeTax();
    taxCategories = new FakeTaxCategories(code === 'AU' ? 'taxable' : 'zz_standard');
    promotions = new FakePromotions();
    labels = new FakeLabels();
    customers = new FakeCustomers();
    customers.addresses.set(ADDRESS, { accountId: ACCOUNT, address: TEST_DELIVERY_ADDRESS });
    shipToCipher = new FakeShipToCipher();
    written = [];
    // Seller A charges a flat 5.00 for delivery; seller B delivers free (an explicit zero).
    shipping.quotedTotals.set(SELLER_A, money(500n, currency));
    shipping.quotedTotals.set(SELLER_B, money(0n, currency));
    // Both sellers have an approved pickup address (pickup is offered only with one).
    shipping.pickupApproved = new Set([SELLER_A, SELLER_B]);
    cart.lines = [
      line(OFFER_1, SELLER_A, 1000n, 2),
      line(OFFER_2, SELLER_B, 250n, 3),
      line(OFFER_3, SELLER_A, 99n, 1),
    ];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      orders,
      refunds: NO_REFUNDS,
      audit: NO_AUDIT,
      gateway,
      wallet: new FakeOrderWallet(),
      identity: new FakeCreditGuard(),
      policy: testOrderingPolicy(markets),
      cart,
      customers,
      shipTo: shipToCipher,
      inventory,
      shipping,
      commission,
      commissionRewards,
      tax,
      taxCategories,
      platformDiscountTax: new FakePlatformDiscountTax(),
      products: new FakeOrderProducts(),
      goods: new FakeOrderGoods(),
      orderSources: new FakeOrderSources(),
      promotions,
      outbox: {
        append: (_context, events) => {
          written.push(...events);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      labels,
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new MemoryPickupCodes(),
      pickupVault: new FakePickupVault(),
      sellerZones: new FakeSellerZones(),
      storeSchedules: new FakeStoreSchedules(),
      references: new FakeReferences(),
      // The card payment's own attempt limit is tested in card-payment.spec.ts and never reached
      // here; the discount-code attempts are counted as they are in production.
      attempts: {
        count: (subject: string) =>
          subject.startsWith('discount-code')
            ? codeAttempts.count(subject)
            : Promise.resolve({ count: 1, retryAfterSeconds: 0 }),
        giveBack: (subject: string) => codeAttempts.giveBack(subject),
      },
    };
    // The PaymentIntent of the n-th card payment is pi_test_<n>.
    gateway.intentPrefix = 'pi_test_';
  });

  /** Checkout: the card payment on the MondaPac page, with a test ConfirmationToken. */
  const start = (
    context: CallContext = customer,
    input: {
      readonly addressId: unknown;
      readonly deliveryMethods?: unknown;
      readonly clientOrigin?: string | null;
    } = {
      addressId: ADDRESS,
    },
  ) =>
    new PayByCard(gate, deps).execute(context, {
      confirmationToken: 'ctoken_test_1',
      ...input,
    });
  /** A pending order from the default cart, read back from the store. */
  const placed = async () => {
    const result = await start();
    if (!result.ok) throw new Error('checkout failed');
    return orders.rows.get(result.value.orderId)!;
  };
  /**
   * Stripe's signed hold event for an order, as payments reports it: by default the PaymentIntent
   * the order's card payment linked at checkout, holding a Visa card.
   */
  const confirm = (orderId: string, amount?: bigint, paymentIntentId?: string) =>
    new ConfirmPayment(gate, deps).execute(system, {
      captured: false,
      attempt: 1,
      orderId,
      paymentIntentId:
        paymentIntentId ?? orders.rows.get(orderId)?.stripePaymentIntentId ?? 'pi_test_1',
      amount: money(amount ?? [...orders.rows.values()][0]!.total.amount, currency),
      card: { methodType: 'card', brand: 'visa' },
    });

  describe('start-checkout', () => {
    it('hands the client origin to the stock hold, for the per-origin limit (inventory design 5.4)', async () => {
      const started = await start(customer, { addressId: ADDRESS, clientOrigin: '192.0.2.9' });

      expect(started.ok).toBe(true);
      expect(inventory.reserved[0]?.clientOrigin).toBe('192.0.2.9');
    });

    describe('the order reference (owner decision 2026-11-29)', () => {
      const references = () => deps.references as FakeReferences;
      /** The first order, moved to another customer so the next checkout has no rival. */
      const elsewhere = async () => {
        const first = await placed();
        orders.rows.clear();
        const moved = {
          ...first,
          id: '01990000-0000-7000-8000-0000000000fe' as Id<'Order'>,
          accountId: '01990000-0000-7000-8000-0000000000ff' as Id<'Account'>,
        };
        orders.rows.set(moved.id, moved);
        return moved;
      };

      it('gives the order a reference and each seller order its place, in seller id order', async () => {
        const order = await placed();
        expect(order.reference).toBe(fakeReference(1));
        expect(order.sellerOrders.map((s) => [s.sellerId, s.position])).toEqual([
          [SELLER_A, 1],
          [SELLER_B, 2],
        ]);
      });

      it('draws again when the Market already has the reference', async () => {
        const taken = await elsewhere();
        references().repeatNext(taken.reference, 1);
        const started = await start();
        expect(started.ok).toBe(true);
        if (!started.ok) return;
        expect(orders.rows.get(started.value.orderId)!.reference).toBe(fakeReference(2));
      });

      it('gives up, places nothing and frees the stock when every draw is taken', async () => {
        const taken = await elsewhere();
        references().repeatNext(taken.reference, 3);
        expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
        expect([...orders.rows.keys()]).toEqual([taken.id]);
      });
    });

    it('gives an order the payment time limit in force when it is placed, and keeps it', async () => {
      let minutes: number | null = 45;
      deps.policy.paymentWindowMinutes = () => Promise.resolve(minutes);
      const first = await placed();
      minutes = 10;
      const second = await start();
      if (!second.ok) throw new Error('not placed');
      expect(second.value.payBy).toEqual(T0.add({ minutes: 10 }));
      expect(orders.rows.get(first.id)!.paymentExpiresAt).toEqual(T0.add({ minutes: 45 }));
    });

    it('opens no order and holds no goods when the payment time limit cannot be read', async () => {
      deps.policy.paymentWindowMinutes = () => Promise.resolve(null);
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('splits the cart by seller, totals it, reserves the stock and authorises the card', async () => {
      const started = await start();

      expect(started.ok).toBe(true);
      if (!started.ok) return;
      expect(started.value.status).toBe('authorised');
      expect(started.value.total).toEqual(money(2000n + 750n + 99n + 500n, currency));
      expect(started.value.payBy.epochMilliseconds).toBe(T0.add({ minutes: 30 }).epochMilliseconds);

      const order = orders.rows.get(started.value.orderId)!;
      expect(order).toMatchObject({
        status: 'pending-payment',
        paymentState: 'none',
        accountId: ACCOUNT,
        stripePaymentIntentId: 'pi_test_1',
        stripeIdempotencyKey: `checkout-${order.id}`,
      });
      // Two sellers, each with its own subtotal and flat delivery fee (B's is an explicit zero).
      expect(order.sellerOrders.map((s) => [s.sellerId, s.subtotal, s.shipping, s.total])).toEqual([
        [SELLER_A, 2099n, 500n, 2599n],
        [SELLER_B, 750n, 0n, 750n],
      ]);
      expect(order.lines).toHaveLength(3);
      expect(
        order.lines.every((l) => l.lineAmount === l.unitPrice.amount * BigInt(l.quantity)),
      ).toBe(true);
      // The reservation is made for the order id and covers every line; nothing is committed yet.
      expect(inventory.reserved[0]?.checkoutRef).toBe(order.id);
      expect(inventory.reserved[0]?.lines).toHaveLength(3);
      // No origin in the input: inventory is told so (null) and fails closed itself.
      expect(inventory.reserved[0]?.clientOrigin).toBeNull();
      expect(inventory.calls).toEqual(['reserve']);
      // The card payment: manual capture is the adapter's job; here, the order's own total, key
      // and the page the bank check returns to.
      expect(gateway.cardPayments).toHaveLength(1);
      const payment = gateway.cardPayments[0]!;
      expect(payment).toMatchObject({
        orderId: order.id,
        marketId: code,
        currency,
        amount: order.total.amount,
        idempotencyKey: order.stripeIdempotencyKey,
      });
      expect(payment.returnUrl).toMatch(/^https:\/\/storefront\..+\/checkout\/success\?order=/);
      expect(payment.returnUrl).toContain(order.id);
      expect(cart.cleared).toEqual([]);
    });

    it('refuses an empty cart and a line that cannot be bought, taking nothing', async () => {
      cart.lines = [];
      expect(await start()).toEqual(err({ code: 'ordering.cart-empty' }));

      cart.lines = [
        line(OFFER_1, SELLER_A, 1000n, 1),
        line(OFFER_2, SELLER_B, 250n, 1, { state: 'unavailable', unitPrice: null }),
      ];
      expect(await start()).toEqual(
        err({ code: 'ordering.cart-not-purchasable', lineIndexes: [1] }),
      );

      cart.down = true;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      cart.down = false;
      const sellers = [
        { sellerId: SELLER_A, reason: 'below-minimum' as const, minimum: money(4000n, currency) },
      ];
      cart.notReady = { code: 'cart.not-ready', details: { sellers } };
      expect(await start()).toEqual(err({ code: 'ordering.cart-not-ready', sellers }));
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('refuses a cart that mixes currencies or carries a free line', async () => {
      cart.lines = [
        line(OFFER_1, SELLER_A, 1000n, 1),
        line(OFFER_2, SELLER_B, 250n, 1, {
          unitPrice: money(250n, currency === 'AUD' ? 'JPY' : 'AUD'),
        }),
        line(OFFER_3, SELLER_B, 0n, 1),
      ];
      expect(await start()).toEqual(
        err({ code: 'ordering.cart-not-purchasable', lineIndexes: [1, 2] }),
      );
    });

    it('answers the stock refusal per line and stores no order', async () => {
      inventory.reserveFails = {
        code: 'inventory.insufficient',
        details: { lines: [{ offerId: OFFER_2, variantId: VARIANT, reason: 'not-enough' }] },
      };
      const refused = await start();

      expect(refused).toEqual(
        err({
          code: 'ordering.stock-insufficient',
          lines: [{ offerId: OFFER_2, variantId: VARIANT, reason: 'not-enough' }],
        }),
      );
      expect(orders.rows.size).toBe(0);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('passes the rate limit through and retries a lock timeout once only', async () => {
      inventory.reserveFails = { code: 'request.throttled', retryAfterSeconds: 120 };
      expect(await start()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 120 }));
      expect(inventory.calls).toEqual(['reserve']);

      inventory.calls = [];
      inventory.reserveFails = { code: 'conflict.retry' };
      inventory.reserveFailuresLeft = 5;
      expect(await start()).toEqual(err({ code: 'conflict.retry' }));
      expect(inventory.calls).toEqual(['reserve', 'reserve']);

      inventory.calls = [];
      inventory.reserveFailuresLeft = 1;
      expect((await start()).ok).toBe(true);
      expect(inventory.calls).toEqual(['reserve', 'reserve']);
    });

    it('releases the hold and cancels the order when the card payment cannot be started', async () => {
      gateway.cardFails = { code: 'payment.provider-unavailable' };
      const refused = await start();

      expect(refused).toEqual(err({ code: 'ordering.payment-unavailable' }));
      expect(inventory.calls).toEqual(['reserve', 'release-own']);
      const [order] = [...orders.rows.values()];
      expect(order).toMatchObject({ status: 'cancelled', cancelReason: 'provider-failed' });
    });

    it('cancels the earlier unpaid order of the customer and stops its card payment', async () => {
      const first = await start();
      const second = await start();

      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(orders.rows.get(first.value.orderId)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'superseded',
      });
      expect(orders.rows.get(second.value.orderId)?.status).toBe('pending-payment');
      expect(gateway.voided).toEqual([['pi_test_1', 'void-pi_test_1']]);
    });

    it('is for a signed-in customer only', async () => {
      expect(await start(anonymous)).toMatchObject({ ok: false });
      expect(inventory.calls).toEqual([]);
    });

    it("stores the buyer's method per seller order, with the window for a scheduled one", async () => {
      const windowStart = T0.add({ hours: 30 });
      const windowEnd = T0.add({ hours: 32 });
      const started = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: {
          [SELLER_A]: {
            method: 'scheduled',
            windowStart: windowStart.toString(),
            windowEnd: windowEnd.toString(),
          },
          [SELLER_B]: { method: 'pickup' },
          [id<'Seller'>(0xdead)]: { method: 'same_day' },
        },
      });

      expect(started.ok).toBe(true);
      const stored = orders.rows.get(started.ok ? started.value.orderId : '')!;
      expect(
        stored.sellerOrders.map((s) => [s.sellerId, s.deliveryMethod, s.deliveryWindow]),
      ).toEqual([
        [SELLER_A, 'scheduled', { start: windowStart, end: windowEnd }],
        [SELLER_B, 'pickup', null],
      ]);
      expect(stored.sellerOrders.every((s) => s.readyAt === null)).toBe(true);
    });

    it('defaults to instant when the buyer names no method', async () => {
      const order = await placed();
      expect(order.sellerOrders.map((s) => [s.deliveryMethod, s.deliveryWindow])).toEqual([
        ['instant', null],
        ['instant', null],
      ]);
    });

    it('refuses an unknown method, a scheduled one without a valid window and a window on another', async () => {
      const future = T0.add({ hours: 5 });
      const bad = async (entry: unknown) => {
        const result = await start(customer, {
          addressId: ADDRESS,
          deliveryMethods: { [SELLER_A]: entry },
        });
        return result.ok ? 'ok' : (result.error as { fields?: unknown }).fields;
      };
      const path = `deliveryMethods.${SELLER_A}`;
      expect(await bad({ method: 'drone' })).toEqual([{ path: `${path}.method`, code: 'value' }]);
      expect(await bad({ method: 'scheduled' })).toEqual([
        { path: `${path}.windowStart`, code: 'format' },
        { path: `${path}.windowEnd`, code: 'format' },
      ]);
      expect(
        await bad({
          method: 'scheduled',
          windowStart: T0.subtract({ hours: 1 }).toString(),
          windowEnd: future.toString(),
        }),
      ).toEqual([{ path: `${path}.windowStart`, code: 'past' }]);
      expect(
        await bad({
          method: 'scheduled',
          windowStart: future.toString(),
          windowEnd: future.toString(),
        }),
      ).toEqual([{ path: `${path}.windowEnd`, code: 'range' }]);
      expect(await bad({ method: 'instant', windowStart: future.toString() })).toEqual([
        { path: `${path}.window`, code: 'not-allowed' },
      ]);
      expect(await bad('instant')).toEqual([{ path, code: 'type' }]);
      expect(orders.rows.size).toBe(0);
    });

    it('asks the delivery-method policy for every seller order and reserves nothing when refused', async () => {
      const asked: [string, string][] = [];
      deps = {
        ...deps,
        deliveryMethods: {
          readyPrepMinutes: () => Promise.resolve(60),
          allows: (_c, sellerId, method) => {
            asked.push([sellerId, method]);
            return Promise.resolve(!(sellerId === SELLER_B && method === 'instant'));
          },
        },
      };

      const refused = await start();

      expect(refused).toEqual(
        err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: [SELLER_B] }),
      );
      expect(asked).toEqual([
        [SELLER_A, 'instant'],
        [SELLER_B, 'instant'],
      ]);
      expect(inventory.reserved ?? []).toEqual([]);
      expect(orders.rows.size).toBe(0);
      const other = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: { [SELLER_B]: { method: 'pickup' } },
      });
      expect(other.ok).toBe(true);
    });

    it('gives the policy the scheduled window and null for every other method', async () => {
      const seen: [string, string, string | null][] = [];
      deps = {
        ...deps,
        deliveryMethods: {
          readyPrepMinutes: () => Promise.resolve(60),
          allows: (_c, sellerId, method, window) => {
            seen.push([
              sellerId,
              method,
              window === null || window === undefined
                ? null
                : `${window.start.toString()}/${window.end.toString()}`,
            ]);
            return Promise.resolve(true);
          },
        },
      };
      const windowStart = T0.add({ hours: 30 });
      const windowEnd = T0.add({ hours: 32 });

      const started = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: {
          [SELLER_A]: {
            method: 'scheduled',
            windowStart: windowStart.toString(),
            windowEnd: windowEnd.toString(),
          },
        },
      });

      expect(started.ok).toBe(true);
      expect(seen).toEqual([
        [SELLER_A, 'scheduled', `${windowStart.toString()}/${windowEnd.toString()}`],
        [SELLER_B, 'instant', null],
      ]);
    });

    it('freezes the preparation minutes of each seller order as the policy gave them', async () => {
      deps = {
        ...deps,
        deliveryMethods: {
          readyPrepMinutes: (_c, sellerId) => Promise.resolve(sellerId === SELLER_A ? 45 : 120),
          allows: () => Promise.resolve(true),
        },
      };

      const order = await placed();

      expect(order.sellerOrders.map((s) => [s.sellerId, s.readyPrepMinutes])).toEqual([
        [SELLER_A, 45],
        [SELLER_B, 120],
      ]);
    });
  });

  describe('delivery address', () => {
    it('copies the chosen address onto the order, sealed under the account', async () => {
      const order = await placed();

      expect(customers.calls).toEqual([ADDRESS]);
      expect(order.shipToSealed).toBe(`sealed:${ACCOUNT}:${JSON.stringify(TEST_DELIVERY_ADDRESS)}`);
      const view = await new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
      expect(view.ok && view.value.shipTo).toEqual(TEST_DELIVERY_ADDRESS);
    });

    it('keeps the placed copy when the address book changes later', async () => {
      const order = await placed();
      customers.addresses.set(ADDRESS, {
        accountId: ACCOUNT,
        address: { ...TEST_DELIVERY_ADDRESS, line1: '99 Other Road' },
      });

      const view = await new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
      expect(view.ok && view.value.shipTo?.line1).toBe('12 Example Street');
    });

    it('refuses a missing, malformed or foreign address before reading the cart', async () => {
      customers.addresses.set(id<'CustomerAddress'>(0xae), {
        accountId: OTHER,
        address: TEST_DELIVERY_ADDRESS,
      });

      expect(await start(customer, { addressId: undefined })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'addressId', code: 'required' }] }),
      );
      expect(await start(customer, { addressId: 'not-an-id' })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'addressId', code: 'format' }] }),
      );
      expect(await start(customer, { addressId: id<'CustomerAddress'>(0xae) })).toEqual(
        err({ code: 'ordering.address-not-found' }),
      );
      expect(await start(customer, { addressId: id<'CustomerAddress'>(0xaf) })).toEqual(
        err({ code: 'ordering.address-not-found' }),
      );
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('stops when the address book cannot be read or the account was erased', async () => {
      customers.failure = { code: 'customers.unavailable' };
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      customers.failure = null;
      shipToCipher.destroyed.add(ACCOUNT);
      expect(await start()).toEqual(err({ code: 'ordering.address-not-found' }));
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('shows no address on an order placed before it was recorded or after erasure', async () => {
      const order = await placed();
      const other = await placed();
      orders.rows.set(order.id, { ...orders.rows.get(order.id)!, shipToSealed: null });
      const view = new ViewOrder(gate, deps);

      const older = await view.execute(customer, { orderId: order.id });
      expect(older.ok && older.value.shipTo).toBeNull();
      shipToCipher.destroyed.add(ACCOUNT);
      const erased = await view.execute(customer, { orderId: other.id });
      expect(erased.ok && erased.value.shipTo).toBeNull();
    });

    it('still answers a seller step when the copy fails its integrity check', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      orders.rows.set(order.id, { ...orders.rows.get(order.id)!, shipToSealed: 'damaged' });
      const sellerOrderId = order.sellerOrders[0]!.id;
      const seller = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: id<'Account'>(0x71),
          sessionId: id<'Session'>(0x171),
          sellerId: order.sellerOrders[0]!.sellerId,
        }),
        'order-seller-damaged',
      );

      const ready = await new SellerMarkOrderReady(gate, deps).execute(seller, { sellerOrderId });
      expect(ready.ok && ready.value.readyAt).toEqual(T0);
      expect(ready.ok && ready.value.customer).toBeNull();
    });
  });

  describe('confirm-payment', () => {
    const started = async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      return orders.rows.get(result.value.orderId)!;
    };

    it('commits the stock, then captures, then confirms and clears the cart', async () => {
      const order = await started();
      const confirmed = await confirm(order.id);

      expect(confirmed).toEqual(ok('confirmed'));
      expect(inventory.calls).toEqual(['reserve', 'commit']);
      expect(inventory.committed[0]).toMatchObject({
        reservationId: order.reservationId,
        checkoutRef: order.id,
      });
      expect(
        (inventory.committed[0] as { lines: { orderLineId: string }[] }).lines.map(
          (l) => l.orderLineId,
        ),
      ).toEqual(order.lines.map((l) => l.id));
      expect(gateway.captured).toEqual([['pi_test_1', `capture-${order.id}`]]);
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'confirmed',
        paymentState: 'captured',
        stripePaymentIntentId: 'pi_test_1',
      });
      expect(cart.cleared).toEqual([
        {
          accountId: ACCOUNT,
          units: order.lines.map((l) => ({ offerId: l.offerId, variantId: l.variantId })),
        },
      ]);
    });

    it('writes one ordering.order-paid.v1 event with ids only, in the confirming unit', async () => {
      const order = await started();
      await confirm(order.id);

      // Accepted at payment (the fixtures keep the step off): one accepted event per seller order
      // follows the order's own, like a seller's Accept (one process).
      expect(written.map((e) => e.type)).toEqual([
        'ordering.order-paid.v1',
        ...order.sellerOrders.map(() => 'ordering.seller-order-accepted.v1'),
      ]);
      expect(written.slice(1).map((e) => [e.aggregateId, e.payload])).toEqual(
        order.sellerOrders.map((so) => [
          so.id,
          { orderId: order.id, sellerOrderId: so.id, sellerId: so.sellerId },
        ]),
      );
      const event = written[0]!;
      expect(event).toMatchObject({
        type: 'ordering.order-paid.v1',
        aggregateType: 'order',
        aggregateId: order.id,
      });
      expect(event.payload).toEqual({
        orderId: order.id,
        sellerOrderIds: order.sellerOrders.map((so) => so.id),
        sellerIds: order.sellerOrders.map((so) => so.sellerId),
      });
      // Ids only: nothing like an address, a name or an amount.
      expect(JSON.stringify(event.payload)).not.toMatch(/@|email|amount/i);
    });

    describe('buyer-first flags (dashboards v2)', () => {
      const pay = (order: OrderState) =>
        new ConfirmPayment(gate, deps).execute(system, {
          captured: false,
          attempt: 1,
          orderId: order.id,
          paymentIntentId: order.stripePaymentIntentId!,
          amount: order.total,
          card: { methodType: 'card', brand: 'visa' },
        });
      const flagsOf = (order: OrderState) =>
        Object.fromEntries(
          orders.rows
            .get(order.id)!
            .sellerOrders.map((sellerOrder) => [sellerOrder.sellerId, sellerOrder.buyerFirst]),
        );

      it("freezes the buyer's first order on every seller order of it, at payment only", async () => {
        const order = await started();
        // Placed but not paid: unknown.
        expect(Object.values(flagsOf(order))).toEqual([null, null]);
        expect(await pay(order)).toEqual(ok('confirmed'));
        expect(flagsOf(order)).toEqual({
          [SELLER_A]: { order: true, withSeller: true },
          [SELLER_B]: { order: true, withSeller: true },
        });
        // A repeated delivery changes nothing.
        expect(await pay(order)).toEqual(ok('already-confirmed'));
        expect(flagsOf(order)[SELLER_A]).toEqual({ order: true, withSeller: true });
      });

      it('marks a returning buyer not first, yet first with a seller it never bought from', async () => {
        cart.lines = [line(OFFER_1, SELLER_A, 1000n, 1)];
        const first = await started();
        expect(await pay(first)).toEqual(ok('confirmed'));
        // OFFER_1 added again after the first order cleared it: a new purchase, not a repeat.
        const again = { addedAt: Temporal.Instant.from('2100-01-01T00:00:00Z') };
        cart.lines = [line(OFFER_1, SELLER_A, 1000n, 1, again), line(OFFER_2, SELLER_B, 250n, 1)];
        const second = await started();
        expect(await pay(second)).toEqual(ok('confirmed'));

        expect(flagsOf(first)).toEqual({ [SELLER_A]: { order: true, withSeller: true } });
        expect(flagsOf(second)).toEqual({
          [SELLER_A]: { order: false, withSeller: false },
          [SELLER_B]: { order: false, withSeller: true },
        });
      });

      it('claims nothing for an order that is never paid', async () => {
        const voided = await started();
        inventory.commitFails = {
          code: 'inventory.insufficient',
          details: { lines: [{ offerId: OFFER_1, variantId: VARIANT, reason: 'out' }] },
        };
        expect(await pay(voided)).toEqual(ok('voided'));
        expect(orders.firstOrderClaims.size).toBe(0);
        expect(orders.firstWithSellerClaims.size).toBe(0);
        expect(Object.values(flagsOf(voided))).toEqual([null, null]);

        inventory.commitFails = null;
        const paid = await started();
        expect(await pay(paid)).toEqual(ok('confirmed'));
        expect(flagsOf(paid)[SELLER_A]).toEqual({ order: true, withSeller: true });
      });
    });

    it('asks for a retry, not a throw, when the outbox refuses the event', async () => {
      const order = await started();
      deps = {
        ...deps,
        outbox: { append: () => Promise.reject(new OutboxWriteRefusedError('payload-invalid')) },
      };

      expect(await confirm(order.id)).toEqual(err({ code: 'ordering.try-again' }));
    });

    it('writes no event for a repeat, a voided payment or a retry', async () => {
      const order = await started();
      await confirm(order.id);
      await confirm(order.id);
      await confirm(order.id, undefined, 'pi_test_2');
      expect(written.filter((e) => e.type === 'ordering.order-paid.v1')).toHaveLength(1);
      expect(written).toHaveLength(1 + order.sellerOrders.length);
    });

    it('captures only after the commit succeeded', async () => {
      const order = await started();
      inventory.commitFails = {
        code: 'inventory.insufficient',
        details: { lines: [{ offerId: OFFER_1, variantId: VARIANT, reason: 'out' }] },
      };
      const confirmed = await confirm(order.id);

      expect(confirmed).toEqual(ok('voided'));
      expect(gateway.captured).toEqual([]);
      expect(gateway.voided).toEqual([['pi_test_1', 'void-pi_test_1']]);
      expect(inventory.calls).toContain('release:cancelled');
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'stock-unavailable',
        paymentState: 'voided',
      });
      expect(cart.cleared).toEqual([]);
    });

    it('voids a payment whose amount differs from the order total', async () => {
      const order = await started();
      const confirmed = await confirm(order.id, order.total.amount - 1n);

      expect(confirmed).toEqual(ok('voided'));
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).not.toContain('commit');
      expect(orders.rows.get(order.id)?.status).toBe('cancelled');
    });

    it('voids a payment for an order that was cancelled meanwhile', async () => {
      const order = await started();
      await new CancelPayment(gate, deps).execute(system, { orderId: order.id, cause: 'expired' });
      const confirmed = await confirm(order.id);

      expect(confirmed).toEqual(ok('voided'));
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).not.toContain('commit');
      // The order's own card payment, linked at checkout: its hold is released at Stripe.
      expect(gateway.voided).toContainEqual(['pi_test_1', 'void-pi_test_1']);
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'cancelled',
        stripePaymentIntentId: 'pi_test_1',
      });
    });

    it('is idempotent: a repeated event changes nothing, a second payment is voided', async () => {
      const order = await started();
      await confirm(order.id);
      const repeat = await confirm(order.id);
      const second = await confirm(order.id, undefined, 'pi_test_2');

      expect(repeat).toEqual(ok('already-confirmed'));
      expect(second).toEqual(ok('voided'));
      expect(gateway.captured).toHaveLength(1);
      expect(gateway.voided).toEqual([['pi_test_2', 'void-pi_test_2']]);
      expect(inventory.calls.filter((c) => c === 'commit')).toHaveLength(1);
      expect(orders.rows.get(order.id)?.status).toBe('confirmed');
    });

    it('asks for a retry when the provider is down, and the retry finishes the job', async () => {
      const order = await started();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      const first = await confirm(order.id);
      expect(first).toEqual(err({ code: 'ordering.try-again' }));
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'pending-payment',
        paymentState: 'authorised',
      });

      gateway.captureFails = null;
      const retry = await confirm(order.id);
      expect(retry).toEqual(ok('confirmed'));
      expect(gateway.captured).toHaveLength(1);
    });

    it('gives the stock back when the capture is refused for good', async () => {
      const order = await started();
      gateway.captureFails = { code: 'payment.provider-rejected' };
      const confirmed = await confirm(order.id);

      expect(confirmed).toEqual(ok('voided'));
      expect(inventory.calls.filter((c) => c.startsWith('cancel-line:'))).toHaveLength(3);
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'payment-failed',
      });
    });

    it('retries a commit lock timeout and then asks for a retry', async () => {
      const order = await started();
      inventory.commitFails = { code: 'conflict.retry' };
      inventory.commitFailuresLeft = 10;
      expect(await confirm(order.id)).toEqual(err({ code: 'ordering.try-again' }));
      expect(inventory.calls.filter((c) => c === 'commit')).toHaveLength(3);
      expect(gateway.captured).toEqual([]);
      expect(orders.rows.get(order.id)?.status).toBe('pending-payment');
    });

    it('leaves an order with an authorised payment alone when a newer checkout supersedes it', async () => {
      const first = await start();
      if (!first.ok) throw new Error('checkout failed');
      const row = orders.rows.get(first.value.orderId)!;
      orders.rows.set(row.id, {
        ...row,
        paymentState: 'authorised',
        stripePaymentIntentId: 'pi_test_1',
      });

      await start();

      expect(orders.rows.get(first.value.orderId)).toMatchObject({
        status: 'pending-payment',
        paymentState: 'authorised',
      });
      expect(gateway.voided).toEqual([]);
    });

    it('does not cancel when the hold was committed meanwhile, and asks for a retry', async () => {
      const order = await started();
      inventory.releaseCommitted = true;
      const result = await new CancelPayment(gate, deps).execute(system, {
        orderId: order.id,
        cause: 'expired',
      });
      expect(result).toEqual(err({ code: 'ordering.try-again' }));
      expect(orders.rows.get(order.id)?.status).toBe('pending-payment');
    });

    it('answers an unknown order and a malformed id without touching anything', async () => {
      expect(await confirm(id<'Order'>(0xdead), 100n)).toEqual(
        err({ code: 'ordering.order-not-found' }),
      );
      expect(
        await new ConfirmPayment(gate, deps).execute(system, {
          captured: false,
          attempt: 1,
          orderId: 'nope',
          paymentIntentId: 'pi_test_1',
          amount: money(1n, currency),
        }),
      ).toEqual(err({ code: 'validation.failed' }));
      expect(gateway.captured).toEqual([]);
    });

    it('is for the system actor only', async () => {
      const order = await started();
      const denied = await new ConfirmPayment(gate, deps).execute(customer, {
        captured: false,
        attempt: 1,
        orderId: order.id,
        paymentIntentId: 'pi_test_1',
        amount: order.total,
        card: { methodType: 'card', brand: 'visa' },
      });
      expect(denied.ok).toBe(false);
      expect(gateway.captured).toEqual([]);
    });
  });

  describe('an order against another account (marketing 3.2)', () => {
    const REFERRER = id<'Account'>(0xc1);
    /** A confirmed order of the other account, its address sealed under that account's key. */
    const theirs = async (n: number, change: Partial<ShipTo>, order: OrderState) => {
      const opened = await shipToCipher.open(market, order.accountId, order.shipToSealed!);
      if (!opened.ok) throw new Error('not opened');
      const sealed = await shipToCipher.seal(market, REFERRER, { ...opened.value, ...change });
      if (!sealed.ok) throw new Error('not sealed');
      orders.rows.set(id<'Order'>(n), {
        ...order,
        id: id<'Order'>(n),
        accountId: REFERRER,
        status: 'confirmed',
        stripePaymentIntentId: `pi_other_${n}`,
        shipToSealed: sealed.value,
      });
    };
    const contact = (orderId: string, otherAccountId: string = REFERRER) =>
      new CompareOrderContact(gate, deps).execute(system, { orderId, otherAccountId });

    it('answers only same, different or unknown, and compares no order that has no address left', async () => {
      const order = await placed();
      const unknown = ok({ address: 'unknown', phone: 'unknown' });
      expect(await contact(order.id)).toEqual(unknown);
      await theirs(0xe1, { line1: '901 Faraway Lane' }, order);
      expect(await contact(order.id)).toEqual(ok({ address: 'different', phone: 'same' }));
      await theirs(0xe2, { phone: '+61499999999' }, order);
      expect(await contact(order.id)).toEqual(ok({ address: 'same', phone: 'same' }));
      shipToCipher.destroyed.add(REFERRER);
      expect(await contact(order.id)).toEqual(unknown);
      shipToCipher.destroyed.clear();
      orders.rows.set(order.id, { ...order, shipToSealed: null });
      expect(await contact(order.id)).toEqual(unknown);
    });

    it('names the payments of both sides for the card comparison', async () => {
      const order = await placed();
      await theirs(0xe1, {}, order);
      expect(
        await new ComparablePaymentsQuery(gate, deps).execute(system, {
          orderId: order.id,
          otherAccountId: REFERRER,
        }),
      ).toEqual(ok({ order: order.stripePaymentIntentId, otherAccount: [`pi_other_${0xe1}`] }));
    });

    it("refuses an unknown order, a bad id, the order's own account and every caller but the system", async () => {
      const order = await placed();
      expect(await contact(id<'Order'>(0xfff))).toEqual(err({ code: 'ordering.order-not-found' }));
      for (const [one, other] of [
        ['nope', REFERRER],
        [order.id, 'nope'],
        [order.id, order.accountId],
      ] as const) {
        expect(await contact(one, other)).toEqual(err({ code: 'validation.failed' }));
      }
      for (const type of [CompareOrderContact, ComparablePaymentsQuery]) {
        expect(
          await new type(gate, deps).execute(customer, {
            orderId: order.id,
            otherAccountId: REFERRER,
          }),
        ).toEqual(err({ code: 'access.denied' }));
      }
    });
  });

  describe('order-payment-ref', () => {
    it("answers the order's own PaymentIntent: the one linked at checkout, the confirmed one after, none when unlinked", async () => {
      const unlinked = await placed();
      orders.rows.set(unlinked.id, { ...unlinked, stripePaymentIntentId: null });
      const ref = new OrderPaymentRefQuery(gate, deps);
      expect(await ref.execute(system, { orderId: unlinked.id })).toEqual(
        ok({ orderId: unlinked.id, paymentIntentId: null, withoutCard: false, confirmed: false }),
      );
      orders.rows.set(unlinked.id, {
        ...unlinked,
        stripePaymentIntentId: null,
        credit: unlinked.total.amount,
      });
      expect(await ref.execute(system, { orderId: unlinked.id })).toEqual(
        ok({ orderId: unlinked.id, paymentIntentId: null, withoutCard: true, confirmed: false }),
      );
      orders.rows.clear();

      const order = await placed();
      expect(await ref.execute(system, { orderId: order.id })).toEqual(
        ok({
          orderId: order.id,
          paymentIntentId: 'pi_test_2',
          withoutCard: false,
          confirmed: false,
        }),
      );
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      expect(await ref.execute(system, { orderId: order.id })).toEqual(
        ok({
          orderId: order.id,
          paymentIntentId: 'pi_test_2',
          withoutCard: false,
          confirmed: true,
        }),
      );
    });

    it('refuses an unknown order, a bad id and every caller but the system', async () => {
      const ref = new OrderPaymentRefQuery(gate, deps);
      expect(
        await ref.execute(system, { orderId: '01990000-0000-7000-8000-00000000ffff' }),
      ).toEqual(err({ code: 'ordering.order-not-found' }));
      expect(await ref.execute(system, { orderId: 'nope' })).toEqual(
        err({ code: 'validation.failed' }),
      );
      expect(OrderPaymentRefQuery.access).toEqual({
        name: 'ordering.order-payment-ref',
        rule: { kind: 'system' },
      });
      for (const context of [customer, anonymous]) {
        expect(
          await ref.execute(context, { orderId: '01990000-0000-7000-8000-00000000ffff' }),
        ).toEqual(err({ code: 'access.denied' }));
      }
    });
  });

  describe('cancel-payment', () => {
    it('cancels a pending order and releases its hold; a settled order is left alone', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      const cancel = new CancelPayment(gate, deps);

      expect(
        await cancel.execute(system, { orderId: result.value.orderId, cause: 'expired' }),
      ).toEqual(ok('cancelled'));
      expect(inventory.calls).toContain('release:cancelled');
      expect(orders.rows.get(result.value.orderId)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'expired',
      });
      expect(
        await cancel.execute(system, { orderId: result.value.orderId, cause: 'expired' }),
      ).toEqual(ok('ignored'));
    });

    it('voids an authorisation still on the card before it cancels', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(result.value.orderId); // authorised, capture pending

      const cancelled = await new CancelPayment(gate, deps).execute(system, {
        orderId: result.value.orderId,
        cause: 'payment-failed',
      });

      expect(cancelled).toEqual(ok('cancelled'));
      expect(gateway.voided).toEqual([['pi_test_1', 'void-pi_test_1']]);
      expect(orders.rows.get(result.value.orderId)).toMatchObject({
        status: 'cancelled',
        paymentState: 'voided',
      });
    });
  });

  describe('money given back in Stripe before the event runs again (accounting 1.5)', () => {
    /** An order whose capture passed at Stripe and never reached us, with its stock committed. */
    const halfPaid = async () => {
      const order = await placed();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(order.id)).toEqual(err({ code: 'ordering.try-again' }));
      gateway.captureFails = { code: 'payment.provider-rejected' };
      gateway.voidFails = { code: 'payment.provider-rejected' };
      inventory.releaseCommitted = true;
      return order;
    };
    /** The event as the worker reports it once Stripe says that the money was taken. */
    const paidEvent = (order: OrderState) =>
      new ConfirmPayment(gate, deps).execute(system, {
        captured: true,
        attempt: 1,
        orderId: order.id,
        paymentIntentId: 'pi_test_1',
        amount: money(order.total.amount, currency),
        card: { methodType: 'card', brand: 'visa' },
      });
    const rowOf = (order: OrderState) => orders.rows.get(order.id)!;
    const types = () => written.map((event) => event.type);

    it('still confirms the order while the money is here, without a second capture', async () => {
      const order = await halfPaid();
      gateway.intentStates.set('pi_test_1', 'taken');
      expect(await paidEvent(order)).toEqual(ok('confirmed'));
      expect(rowOf(order)).toMatchObject({ status: 'confirmed', paymentState: 'captured' });
      expect(gateway.captured).toEqual([]);
    });

    it('ends the order unpaid and frees its stock when all of it went back', async () => {
      const order = await halfPaid();
      gateway.intentStates.set('pi_test_1', 'returned');
      expect(await paidEvent(order)).toEqual(ok('voided'));
      expect(rowOf(order)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'payment-failed',
        paymentState: 'voided',
      });
      expect(inventory.calls.filter((call) => call.startsWith('cancel-line:'))).toHaveLength(
        order.lines.length,
      );
      expect(types()).toContain('ordering.order-cancelled.v1');
      expect(types()).not.toContain('ordering.order-paid.v1');
      expect(gateway.captured).toEqual([]);
      // Run once more: the order is over, nothing happens twice.
      const calls = inventory.calls.length;
      expect((await paidEvent(order)).ok).toBe(true);
      expect(rowOf(order).status).toBe('cancelled');
      expect(inventory.calls).toHaveLength(calls);
      expect(types().filter((type) => type === 'ordering.order-cancelled.v1')).toHaveLength(1);
    });

    it.each(['part-returned', 'money-moving', 'unpaid'] as const)(
      'neither confirms nor cancels while Stripe says %s',
      async (state) => {
        const order = await halfPaid();
        gateway.intentStates.set('pi_test_1', state);
        expect(await paidEvent(order)).toEqual(err({ code: 'ordering.try-again' }));
        expect(rowOf(order).status).toBe('pending-payment');
        expect(types()).toEqual([]);
      },
    );

    it('does not confirm when the money goes back while the confirmation runs', async () => {
      const order = await halfPaid();
      gateway.intentStates.set('pi_test_1', 'taken');
      const commit = inventory.commitReservation.bind(inventory);
      inventory.commitReservation = (context, request) => {
        gateway.intentStates.set('pi_test_1', 'returned');
        return commit(context, request);
      };
      expect(await paidEvent(order)).toEqual(err({ code: 'ordering.try-again' }));
      expect(rowOf(order).status).toBe('pending-payment');
      expect(await paidEvent(order)).toEqual(ok('voided'));
      expect(types()).not.toContain('ordering.order-paid.v1');
    });

    it.each(['held', 'taken'] as const)(
      'lets go of %s money when the same cart was paid by another order long ago',
      async (state) => {
        const order = await halfPaid();
        const day = (days: number) => order.createdAt.add({ hours: 24 * days });
        // The other tab's order, then many later purchases of other things.
        const paid = (n: number, lines: OrderState['lines']): OrderState => ({
          ...order,
          id: id<'Order'>(0xb000 + n),
          stripePaymentIntentId: `pi_other_${n}`,
          status: 'confirmed',
          paymentState: 'captured',
          createdAt: day(n),
          confirmedAt: day(n + 1),
          lines,
        });
        const other = order.lines.map((line) => ({ ...line, offerId: id<'Offer'>(0xbeef) }));
        for (let n = 0; n <= 25; n += 1) {
          const row = paid(n, n === 0 ? order.lines : other);
          orders.rows.set(row.id, row);
        }
        gateway.captureFails = null;
        if (state === 'held') {
          gateway.voidFails = null;
          expect(await confirm(order.id, order.total.amount, 'pi_test_1')).toEqual(ok('voided'));
          expect(rowOf(order)).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' });
        } else {
          // Already taken: it waits until a person gives the money back.
          gateway.intentStates.set('pi_test_1', 'taken');
          expect(await paidEvent(order)).toEqual(err({ code: 'ordering.try-again' }));
          expect(rowOf(order).status).toBe('pending-payment');
        }
        expect(gateway.captured).toEqual([]);
      },
    );

    it('waits when Stripe cannot say where the money stands', async () => {
      const order = await halfPaid();
      gateway.intentReadFails = { code: 'payment.provider-unavailable' };
      expect(await paidEvent(order)).toEqual(err({ code: 'ordering.try-again' }));
      expect(rowOf(order).status).toBe('pending-payment');
    });
  });

  describe('two payments of one cart confirmed at the same moment', () => {
    /** A second pending order of the same cart, as a second tab makes it. */
    const twins = async () => {
      const first = await placed();
      const second: OrderState = {
        ...first,
        id: id<'Order'>(0x7001),
        reference: fakeReference(7001),
        stripePaymentIntentId: 'pi_test_2',
        // Placed before the first is paid: the clock of these tests stands still.
        createdAt: first.createdAt.subtract({ seconds: 1 }),
      };
      orders.rows.set(second.id, second);
      return [first, second] as const;
    };
    const statusOf = (order: OrderState) => orders.rows.get(order.id)!.status;

    it('takes the money of one only, and lets the other go when it is tried again', async () => {
      const [first, second] = await twins();
      const amount = first.total.amount;
      // The second event is run while the first is half way: nothing of it is taken yet.
      const commit = inventory.commitReservation.bind(inventory);
      const during: unknown[] = [];
      inventory.commitReservation = (async (context, request) => {
        if (during.length === 0) during.push(await confirm(second.id, amount, 'pi_test_2'));
        return commit(context, request);
      }) as typeof inventory.commitReservation;
      expect(await confirm(first.id, amount, 'pi_test_1')).toEqual(ok('confirmed'));
      expect(during).toEqual([err({ code: 'ordering.try-again' })]);
      expect(gateway.captured).toEqual([['pi_test_1', `capture-${first.id}`]]);
      expect(gateway.voided).toEqual([]);

      expect(await confirm(second.id, amount, 'pi_test_2')).toEqual(ok('voided'));
      expect(orders.rows.get(second.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'superseded',
      });
      expect(gateway.captured).toHaveLength(1);
      expect(gateway.voided.map(([intent]) => intent)).toEqual(['pi_test_2']);
    });

    it('waits while the first is half paid, and goes on when that one ends', async () => {
      const [first, second] = await twins();
      const amount = first.total.amount;
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(first.id, amount, 'pi_test_1')).toEqual(
        err({ code: 'ordering.try-again' }),
      );
      gateway.captureFails = null;
      expect(await confirm(second.id, amount, 'pi_test_2')).toEqual(
        err({ code: 'ordering.try-again' }),
      );
      expect(gateway.captured).toEqual([]);
      expect(statusOf(second)).toBe('pending-payment');

      // The first one's money went back: it ends, and the second pays for the cart.
      gateway.intentStates.set('pi_test_1', 'returned');
      inventory.releaseCommitted = true;
      const back = await new ConfirmPayment(gate, deps).execute(system, {
        captured: true,
        attempt: 2,
        orderId: first.id,
        paymentIntentId: 'pi_test_1',
        amount: money(amount, currency),
        card: { methodType: 'card', brand: 'visa' },
      });
      expect(back).toEqual(ok('voided'));
      expect(await confirm(second.id, amount, 'pi_test_2')).toEqual(ok('confirmed'));
      expect(gateway.captured.map(([intent]) => intent)).toEqual(['pi_test_2']);
    });

    it('takes no money when the cart cannot be claimed', async () => {
      const order = await placed();
      orders.claimPayment = () => Promise.reject(new Error('down'));
      expect(await confirm(order.id, order.total.amount)).toEqual(
        err({ code: 'ordering.try-again' }),
      );
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).not.toContain('commit');
    });
  });

  describe('a card order whose payment nobody settled', () => {
    let ownClock: FixedClock;
    beforeEach(() => {
      ownClock = new FixedClock(T0);
      deps = { ...deps, clock: ownClock };
    });
    const later = (duration: Temporal.DurationLike) =>
      ownClock.advance(Temporal.Duration.from(duration));
    const stuck = () => written.filter((e) => e.type === 'ordering.order-payment-stuck.v1');
    const claim = async () => {
      const claimed = await new ClaimUnconfirmedPayments(gate, deps).execute(system, {});
      if (!claimed.ok) throw new Error('refused');
      return claimed.value;
    };

    it('is finished by the worker, also without store credit', async () => {
      const order = await placed();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(order.id, order.total.amount);
      gateway.captureFails = null;
      later({ minutes: 10 });
      expect(await new FinishCreditOrders(gate, deps).execute(system, {})).toEqual(
        ok({ confirmed: 1, voided: 0, waiting: 0 }),
      );
      expect(orders.rows.get(order.id)!.status).toBe('confirmed');
      expect(gateway.captured).toHaveLength(1);
    });

    it('is ended by the worker once its lost dispute took the money back', async () => {
      const order = await placed();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(order.id, order.total.amount);
      gateway.captureFails = { code: 'payment.provider-rejected' };
      gateway.voidFails = { code: 'payment.provider-rejected' };
      inventory.releaseCommitted = true;
      const run = () => new FinishCreditOrders(gate, deps).execute(system, {});
      gateway.intentStates.set('pi_test_1', 'part-returned');
      later({ minutes: 10 });
      expect(await run()).toEqual(ok({ confirmed: 0, voided: 0, waiting: 1 }));
      gateway.intentStates.set('pi_test_1', 'returned');
      later({ hours: 6 });
      expect(await run()).toEqual(ok({ confirmed: 0, voided: 1, waiting: 0 }));
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'payment-failed',
        paymentState: 'voided',
      });
    });

    it('is handed out once per turn while no event came, and the admins hear of it once', async () => {
      const order = { ...(await placed()), stripePaymentIntentId: 'pi_lost' };
      orders.rows.set(order.id, order);
      await orders.schedulePaymentFinish(market, order.id, T0.add({ minutes: 10 }));
      expect(await claim()).toEqual([]);
      later({ minutes: 10 });
      const mine = [{ orderId: order.id, paymentIntentId: 'pi_lost' }];
      for (let run = 0; run < CONFIRM_ALERT_ATTEMPTS; run += 1) {
        expect(await claim()).toEqual(mine);
        expect(await claim()).toEqual([]);
        later({ hours: 6 });
      }
      expect(stuck()).toEqual([]);
      expect(await claim()).toEqual(mine);
      expect(stuck().map((e) => e.payload)).toEqual([{ orderId: order.id }]);
      later({ hours: 6 });
      expect(await claim()).toEqual(mine);
      expect(stuck()).toHaveLength(1);
    });

    it('goes on with the next order when one fails, and that one has had its try', async () => {
      const first = { ...(await placed()), stripePaymentIntentId: 'pi_a' };
      const second = { ...first, id: id<'Order'>(0x7002), stripePaymentIntentId: 'pi_b' };
      orders.rows.set(first.id, first);
      orders.rows.set(second.id, second);
      await orders.queueForgottenPayments(market, ownClock.now().add({ hours: 1 }), T0);
      later({ minutes: 11 });
      const claimTry = orders.claimPaymentFinish.bind(orders);
      orders.claimPaymentFinish = (m, waiting, next, state) =>
        waiting.orderId === first.id
          ? Promise.reject(new Error('refused'))
          : claimTry(m, waiting, next, state);
      orders.queueForgottenPayments = () => Promise.reject(new Error('locked'));
      expect(await claim()).toEqual([{ orderId: second.id, paymentIntentId: 'pi_b' }]);
      orders.claimPaymentFinish = claimTry;
      // An order nobody can read is handed out: payments and the admins' notice go on.
      orders.findById = () => Promise.reject(new Error('unreadable'));
      expect(await claim()).toEqual([{ orderId: first.id, paymentIntentId: 'pi_a' }]);
      expect(await claim()).toEqual([]);
    });

    it('is queued when an earlier version stored it without a time to look at it', async () => {
      const order = { ...(await placed()), stripePaymentIntentId: 'pi_old' };
      orders.rows.set(order.id, order);
      orders.creditFinish.clear();
      later({ minutes: 10 });
      expect(await claim()).toEqual([]);
      later({ minutes: 1 });
      expect(await claim()).toEqual([{ orderId: order.id, paymentIntentId: 'pi_old' }]);
    });

    it('is not handed out any more once its money is held', async () => {
      const order = await placed();
      await orders.schedulePaymentFinish(market, order.id, T0);
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(order.id, order.total.amount);
      later({ hours: 1 });
      expect(await claim()).toEqual([]);
    });
  });

  describe('an order paid partly with store credit (marketing 3.1b)', () => {
    let wallet: FakeOrderWallet;
    let ownClock: FixedClock;
    beforeEach(() => {
      wallet = new FakeOrderWallet();
      // Not the shared clock: these tests move hours ahead.
      ownClock = new FixedClock(T0);
      deps = { ...deps, wallet, clock: ownClock };
    });
    const CREDIT = 1000n;
    /** Checkout writes no credit yet: the test sets it, with its hold, on a pending order. */
    const withCredit = async () => {
      const order = { ...(await placed()), credit: CREDIT };
      orders.rows.set(order.id, order);
      wallet.holds.set(order.id, { amount: money(CREDIT, currency), status: 'held' });
      return order;
    };
    const cardDue = (order: OrderState) => order.total.amount - CREDIT;
    const rowOf = (order: OrderState) => orders.rows.get(order.id)!;
    const holdOf = (order: OrderState) => wallet.holds.get(order.id)?.status;
    const later = (duration: Temporal.DurationLike) =>
      ownClock.advance(Temporal.Duration.from(duration));
    const finish = async () => {
      const done = await new FinishCreditOrders(gate, deps).execute(system, {});
      if (!done.ok) throw new Error('refused');
      return done.value;
    };
    const settleCancelled = (order: OrderState, context = system) =>
      new SettleCancelledCredit(gate, deps).execute(context, { orderId: order.id });
    const cancelledEvents = () =>
      written.filter((event) => event.type === 'ordering.order-cancelled.v1');
    const alerts = () => written.filter((e) => e.type === 'ordering.order-payment-stuck.v1');

    it('takes the credit after the stock and before the card, then confirms', async () => {
      const order = await withCredit();
      let atCapture: string | undefined;
      const capture = gateway.capture.bind(gateway);
      gateway.capture = (intent, key) => {
        atCapture = `${inventory.calls.at(-1)}, ${holdOf(order)}`;
        return capture(intent, key);
      };

      expect(await confirm(order.id, cardDue(order))).toEqual(ok('confirmed'));
      expect(atCapture).toBe('commit, captured');
      expect(wallet.steps).toEqual([`system:ordering:${order.id}:credit-capture`]);
      expect(rowOf(order)).toMatchObject({ status: 'confirmed', paymentState: 'captured' });
      // A repeat of Stripe's event changes nothing.
      expect(await confirm(order.id, cardDue(order))).toEqual(ok('already-confirmed'));
      expect(wallet.steps).toHaveLength(1);
      later({ hours: 1 });
      expect(await finish()).toEqual({ confirmed: 0, voided: 0, waiting: 0 });
    });

    it('voids a card that holds the whole total instead of its own part', async () => {
      const order = await withCredit();
      expect(await confirm(order.id, order.total.amount)).toEqual(ok('voided'));
      expect(gateway.captured).toEqual([]);
      expect(holdOf(order)).toBe('held');
      expect(cancelledEvents()).toHaveLength(1);
      expect(await settleCancelled(order)).toEqual(ok('released'));
      expect(await settleCancelled(order)).toEqual(ok('released'));
    });

    it.each([
      'wallet.hold-expired',
      'wallet.hold-not-held',
      'wallet.not-found',
      'wallet.frozen',
      'wallet.disabled',
      'wallet.account-not-active',
    ] as const)(
      'releases the card and gives the stock back when the wallet says %s',
      async (code) => {
        const order = await withCredit();
        wallet.refuses = { code };
        expect(await confirm(order.id, cardDue(order))).toEqual(ok('voided'));
        expect(gateway.captured).toEqual([]);
        expect(gateway.voided).toHaveLength(1);
        expect(inventory.calls.filter((c) => c.startsWith('cancel-line:'))).toHaveLength(
          order.lines.length,
        );
        expect(rowOf(order)).toMatchObject({
          status: 'cancelled',
          cancelReason: 'payment-failed',
          paymentState: 'voided',
        });
        expect(cancelledEvents()).toHaveLength(1);
      },
    );

    it('cancels nothing when the card could not be released', async () => {
      const order = await withCredit();
      wallet.refuses = { code: 'wallet.hold-expired' };
      gateway.voidFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(order.id, cardDue(order))).toEqual(err({ code: 'ordering.try-again' }));
      expect(rowOf(order).status).toBe('pending-payment');
      // Stripe refuses a second cancel: the hold on the card is gone already.
      gateway.voidFails = { code: 'payment.provider-rejected' };
      gateway.intentStates.set('pi_test_1', 'cancelled');
      expect(await confirm(order.id, cardDue(order))).toEqual(ok('voided'));
    });

    it.each([
      ['does not answer', () => (wallet.down = true)],
      ['says it is unavailable', () => (wallet.refuses = { code: 'wallet.unavailable' })],
      ['finds a fault of ours', () => (wallet.refuses = { code: 'idempotency.key-reused' })],
    ])('decides nothing while the wallet %s, and the worker finishes it', async (_, fail) => {
      const order = await withCredit();
      fail();
      expect(await confirm(order.id, cardDue(order))).toEqual(err({ code: 'ordering.try-again' }));
      expect(rowOf(order)).toMatchObject({ status: 'pending-payment', paymentState: 'authorised' });
      expect(gateway.captured).toEqual([]);
      expect(gateway.voided).toEqual([]);

      wallet.down = false;
      wallet.refuses = null;
      later({ minutes: 9 });
      expect(await finish()).toEqual({ confirmed: 0, voided: 0, waiting: 0 });
      later({ minutes: 1 });
      expect(await finish()).toEqual({ confirmed: 1, voided: 0, waiting: 0 });
      expect(rowOf(order).status).toBe('confirmed');
    });

    it('never confirms on a hold of another amount', async () => {
      const order = await withCredit();
      wallet.holds.set(order.id, { amount: money(CREDIT - 1n, currency), status: 'held' });
      expect(await confirm(order.id, cardDue(order))).toEqual(err({ code: 'ordering.try-again' }));
      expect(gateway.captured).toEqual([]);
    });

    it('finishes an order whose credit was taken before a crash, with the same keys', async () => {
      const order = await withCredit();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(order.id, cardDue(order));
      expect(holdOf(order)).toBe('captured');
      gateway.captureFails = null;
      later({ minutes: 10 });
      expect(await finish()).toEqual({ confirmed: 1, voided: 0, waiting: 0 });
      expect(gateway.captured).toEqual([['pi_test_1', `capture-${order.id}`]]);
      expect(new Set(wallet.steps).size).toBe(1);
    });

    it('gives taken credit back when the card refuses after it', async () => {
      const order = await withCredit();
      gateway.captureFails = { code: 'payment.provider-rejected' };
      gateway.intentStates.set('pi_test_1', 'cancelled');
      expect(await confirm(order.id, cardDue(order))).toEqual(ok('voided'));
      expect(rowOf(order)).toMatchObject({ status: 'cancelled', cancelReason: 'payment-failed' });
      expect(inventory.calls.filter((c) => c.startsWith('cancel-line:'))).toHaveLength(
        order.lines.length,
      );
      expect(cancelledEvents()).toHaveLength(1);
      expect(await settleCancelled(order)).toEqual(ok('returned'));
      expect(wallet.returns.map((r) => r.request)).toEqual([
        {
          customerAccountId: ACCOUNT,
          orderId: order.id,
          amount: money(CREDIT, currency),
          reasonCode: 'order-cancelled',
          idempotencyKey: `ordering:${order.id}:credit-return`,
        },
      ]);
    });

    it('believes a refused capture only when Stripe says where the money stands', async () => {
      const order = await withCredit();
      gateway.captureFails = { code: 'payment.provider-rejected' };
      // The charge is on its way: Stripe refuses to void it.
      gateway.voidFails = { code: 'payment.provider-rejected' };
      gateway.intentStates.set('pi_test_1', 'money-moving');
      expect(await confirm(order.id, cardDue(order))).toEqual(err({ code: 'ordering.try-again' }));
      gateway.intentReadFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(order.id, cardDue(order))).toEqual(err({ code: 'ordering.try-again' }));
      expect(rowOf(order).status).toBe('pending-payment');
      // Taken more than a day ago, before a crash: Stripe forgot the key and refuses a second capture.
      gateway.intentReadFails = null;
      gateway.intentStates.set('pi_test_1', 'taken');
      later({ hours: 30 });
      expect(await finish()).toEqual({ confirmed: 1, voided: 0, waiting: 0 });
      expect(inventory.calls.some((c) => c.startsWith('cancel-line:'))).toBe(false);
    });

    it('never confirms an order in the nightly finish whose card money went back in Stripe', async () => {
      const order = await withCredit();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(order.id, cardDue(order));
      gateway.captureFails = { code: 'payment.provider-rejected' };
      gateway.voidFails = { code: 'payment.provider-rejected' };
      inventory.releaseCommitted = true;
      // A part of it: it waits for a person.
      gateway.intentStates.set('pi_test_1', 'part-returned');
      later({ hours: 30 });
      expect(await finish()).toEqual({ confirmed: 0, voided: 0, waiting: 1 });
      expect(rowOf(order).status).toBe('pending-payment');
      // All of it: the order ends and its credit goes back.
      gateway.intentStates.set('pi_test_1', 'returned');
      later({ hours: 30 });
      expect(await finish()).toEqual({ confirmed: 0, voided: 1, waiting: 0 });
      expect(rowOf(order)).toMatchObject({ status: 'cancelled', paymentState: 'voided' });
      expect(inventory.calls.some((call) => call.startsWith('cancel-line:'))).toBe(true);
      expect(await settleCancelled(order)).toEqual(ok('returned'));
    });

    it('undoes a repeat of the same cart also after its stock was committed', async () => {
      const order = await withCredit();
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      await confirm(order.id, cardDue(order));
      gateway.captureFails = null;
      // Another tab paid the same cart meanwhile.
      const twinId = id<'Order'>(0x9999);
      orders.rows.set(twinId, {
        ...order,
        id: twinId,
        status: 'confirmed',
        paymentState: 'captured',
        confirmedAt: T0.add({ minutes: 1 }),
        stripePaymentIntentId: 'pi_twin',
      });
      inventory.releaseCommitted = true;
      later({ minutes: 10 });
      expect(await finish()).toEqual({ confirmed: 0, voided: 1, waiting: 0 });
      expect(rowOf(order)).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' });
      expect(gateway.captured).toEqual([]);
      expect(await settleCancelled(order)).toEqual(ok('returned'));
    });

    it('tells the admins once after ten runs, then goes on less and less often', async () => {
      const order = await withCredit();
      wallet.down = true;
      await confirm(order.id, cardDue(order));
      later({ minutes: 10 });
      for (let run = 1; run <= 10; run += 1) {
        expect(await finish()).toEqual({ confirmed: 0, voided: 0, waiting: 1 });
        expect(await finish()).toEqual({ confirmed: 0, voided: 0, waiting: 0 });
        later({ minutes: 5 });
      }
      expect(alerts()).toEqual([]);
      await finish();
      expect(alerts().map((e) => e.payload)).toEqual([{ orderId: order.id }]);
      for (let run = 0; run < 5; run += 1) {
        later({ hours: 6 });
        expect((await finish()).waiting).toBe(1);
      }
      expect(alerts()).toHaveLength(1);
      expect(rowOf(order).status).toBe('pending-payment');
      expect([0, 9, 10, 11, 12, 16, 17, 500].map((n) => finishWait(n).total('minutes'))).toEqual([
        5, 5, 5, 10, 20, 320, 360, 360,
      ]);
      wallet.down = false;
      later({ hours: 6 });
      expect((await finish()).confirmed).toBe(1);
    });

    it('goes on with the next order when one fails', async () => {
      const first = await withCredit();
      wallet.down = true;
      await confirm(first.id, cardDue(first));
      wallet.down = false;
      later({ minutes: 10 });
      const claim = orders.claimPaymentFinish.bind(orders);
      orders.claimPaymentFinish = () => Promise.reject(new Error('refused'));
      expect(await finish()).toEqual({ confirmed: 0, voided: 0, waiting: 1 });
      orders.claimPaymentFinish = claim;
      expect((await finish()).confirmed).toBe(1);
    });

    it('settles the credit of a cancelled order only, and asks again on a refusal', async () => {
      const order = await withCredit();
      // Pending or paid: not this subscriber's.
      expect(await settleCancelled(order)).toEqual(ok('nothing'));
      expect(wallet.steps).toEqual([]);
      await new CancelPayment(gate, deps).execute(system, { orderId: order.id, cause: 'expired' });
      wallet.down = true;
      expect(await settleCancelled(order)).toEqual(err({ code: 'wallet.unavailable' }));
      wallet.down = false;
      expect(await settleCancelled(order)).toEqual(ok('released'));

      // The hold ended by itself, or was never placed.
      wallet.holds.set(order.id, { amount: money(CREDIT, currency), status: 'expired' });
      wallet.returnCredit = () => Promise.resolve(err({ code: 'wallet.hold-not-captured' }));
      expect(await settleCancelled(order)).toEqual(ok('nothing'));
      wallet.holds.delete(order.id);
      expect(await settleCancelled(order)).toEqual(ok('nothing'));
    });

    it('is the system only, and never asks the wallet for an order without credit', async () => {
      const order = await placed();
      await confirm(order.id);
      expect(wallet.steps).toEqual([]);
      // The worker looks at it like at any order, not for its credit.
      expect(orders.creditFinish.size).toBe(1);
      expect((await settleCancelled(order, customer)).ok).toBe(false);
      expect((await new FinishCreditOrders(gate, deps).execute(customer, {})).ok).toBe(false);
    });
  });

  describe('order reads', () => {
    it('shows a customer only their own orders, newest first, with a cursor', async () => {
      const ids: string[] = [];
      for (let n = 0; n < 3; n += 1) {
        clock.advance(Temporal.Duration.from({ seconds: 60 }));
        const result = await start();
        if (result.ok) ids.push(result.value.orderId);
      }
      const list = new ListOrders(gate, deps);

      const first = await list.execute(customer, { limit: 2 });
      expect(first.ok && first.value.orders.map((o) => o.orderId)).toEqual([ids[2], ids[1]]);
      const cursor = first.ok ? first.value.nextCursor : null;
      expect(cursor).not.toBeNull();
      const second = await list.execute(customer, { limit: 2, cursor });
      expect(second.ok && second.value.orders.map((o) => o.orderId)).toEqual([ids[0]]);
      expect(second.ok && second.value.nextCursor).toBeNull();

      const other = await list.execute(customerOf(OTHER), {});
      expect(other.ok && other.value.orders).toEqual([]);
      expect(await list.execute(customer, { limit: 0, cursor: 'x' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('answers the own order statuses for the assistant, never another buyer, with no money or address', async () => {
      const ids: string[] = [];
      for (let n = 0; n < 2; n += 1) {
        clock.advance(Temporal.Duration.from({ seconds: 60 }));
        const result = await start();
        if (result.ok) ids.push(result.value.orderId);
      }
      expect(await confirm(ids[1]!)).toEqual(ok('confirmed'));
      const statuses = new OwnOrderStatuses(gate, deps);
      const mine = await statuses.execute(customer, { reference: null });
      expect(mine.ok).toBe(true);
      if (!mine.ok) return;
      expect(mine.value.map((order) => order.orderId)).toEqual([ids[1], ids[0]]);
      expect(mine.value[0]).toMatchObject({ status: 'confirmed' });
      expect(mine.value[0]!.parts.length).toBeGreaterThan(0);
      const keys = JSON.stringify(mine.value);
      for (const secret of ['total', 'amount', 'shipTo', 'pickupCodes', 'trackingLinks', 'lines']) {
        expect(keys).not.toContain(`"${secret}"`);
      }
      // One of the own orders by its reference; a reference of another buyer answers empty.
      const reference = mine.value[1]!.reference;
      const one = await statuses.execute(customer, { reference: reference.toLowerCase() });
      expect(one.ok && one.value.map((order) => order.orderId)).toEqual([ids[0]]);
      const other = await statuses.execute(customerOf(OTHER), { reference });
      expect(other).toEqual(ok([]));
      expect(await statuses.execute(customerOf(OTHER), { reference: null })).toEqual(ok([]));
      expect(await statuses.execute(customer, { reference: 'drop table' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('counts only the own paid orders per Orders tab, over more than a page', async () => {
      const unpaid = await start();
      if (!unpaid.ok) throw new Error('checkout failed');
      const paid = await start();
      if (!paid.ok) throw new Error('checkout failed');
      expect(await confirm(paid.value.orderId)).toEqual(ok('confirmed'));
      const count = new CountOwnOrders(gate, deps);

      // The unpaid order is not an order the buyer placed; the paid one is still in progress.
      expect(await count.execute(customer, {})).toEqual(
        ok({ all: 1, inProgress: 1, delivered: 0, cancelled: 0 }),
      );

      const row = orders.rows.get(paid.value.orderId)!;
      orders.rows.set(row.id, {
        ...row,
        sellerOrders: row.sellerOrders.map((s) => ({ ...s, fulfilment: 'delivered' as const })),
      });
      expect(await count.execute(customer, {})).toEqual(
        ok({ all: 1, inProgress: 0, delivered: 1, cancelled: 0 }),
      );

      orders.rows.set(row.id, {
        ...row,
        sellerOrders: row.sellerOrders.map((s) => ({ ...s, cancelledAt: clock.now() })),
      });
      expect(await count.execute(customer, {})).toEqual(
        ok({ all: 1, inProgress: 0, delivered: 0, cancelled: 1 }),
      );
      expect(await count.execute(customerOf(OTHER), {})).toEqual(
        ok({ all: 0, inProgress: 0, delivered: 0, cancelled: 0 }),
      );
    });

    it("answers another customer's order exactly as an unknown one", async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      const view = new ViewOrder(gate, deps);

      const own = await view.execute(customer, { orderId: result.value.orderId });
      expect(own.ok && own.value.sellerOrders).toHaveLength(2);
      const foreign = await view.execute(customerOf(OTHER), { orderId: result.value.orderId });
      const unknown = await view.execute(customer, { orderId: id<'Order'>(0xbeef) });
      expect(foreign).toEqual(err({ code: 'ordering.order-not-found' }));
      expect(unknown).toEqual(foreign);
    });

    it('lets an admin read any order and filter by status', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      const admin = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'order-0004-abcd',
      );
      const view = await new AdminViewOrder(gate, deps).execute(admin, {
        orderId: result.value.orderId,
      });
      const pending = await adminListOrders(gate, deps).execute(admin, {
        status: 'pending-payment',
      });
      const confirmed = await adminListOrders(gate, deps).execute(admin, {
        status: 'confirmed',
      });
      const bad = await adminListOrders(gate, deps).execute(admin, { status: 'shipped' });

      expect(view.ok && view.value.accountId).toBe(ACCOUNT);
      expect(pending.ok && pending.value.orders).toHaveLength(1);
      expect(confirmed.ok && confirmed.value.orders).toEqual([]);
      expect(bad).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    const adminContext = () =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'order-0005-abcd',
      );

    describe('export', () => {
      it('writes the orders of the filter as a CSV with no customer data', async () => {
        const result = await start();
        if (!result.ok) throw new Error('checkout failed');
        labels.stores.set(SELLER_A, '=Corner Butcher');
        labels.customers.set(ACCOUNT, { displayName: 'Jane Doe', email: 'jane@example.com' });
        const exported = await new AdminExportOrders(gate, deps).execute(adminContext(), {
          status: 'pending-payment',
        });
        if (!exported.ok) throw new Error('export failed');
        const text = await textOf(exported.value.chunks);
        const lines = text
          .replace('\uFEFF', '')
          .split('\r\n')
          .filter((line) => line !== '');

        expect(exported.value.contentType).toBe('text/csv; charset=utf-8');
        expect(exported.value.filename).toMatch(/^orders-\d{4}-\d{2}-\d{2}\.csv$/);
        expect(text.startsWith('\uFEFFOrder,Placed,Status,Payment,')).toBe(true);
        expect(lines).toHaveLength(2);
        // The Order column is the reference the list shows, not the internal id (BUG-F05).
        const reference = formatOrderReference(orders.rows.get(result.value.orderId)!.reference);
        expect(lines[1]!.startsWith(`${reference},`)).toBe(true);
        expect(lines[1]).not.toContain(result.value.orderId);
        expect(lines[1]).toContain("'=Corner Butcher");
        expect(text).not.toContain('jane@example.com');
        expect(text).not.toContain('Jane Doe');
      });

      it('writes only the header when no order matches', async () => {
        await start();
        const exported = await new AdminExportOrders(gate, deps).execute(adminContext(), {
          status: 'confirmed',
        });
        if (!exported.ok) throw new Error('export failed');
        const text = await textOf(exported.value.chunks);
        expect(text.split('\r\n').filter((line) => line !== '')).toHaveLength(1);
      });

      it('refuses a key, a value or a format the list does not know', async () => {
        const run = (input: unknown) =>
          new AdminExportOrders(gate, deps).execute(adminContext(), input);
        expect(await run({ status: 'shipped' })).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
        expect(await run({ page: 2 })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'page', code: 'unknown' }] }),
        );
        expect(await run({ format: 'pdf' })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'format', code: 'value' }] }),
        );
        expect(await run('status')).toMatchObject({ ok: false });
      });

      it('is for an admin only', async () => {
        expect(await new AdminExportOrders(gate, deps).execute(customer, {})).toEqual(
          err({ code: 'access.denied' }),
        );
      });
    });

    it('gives the buyer of a disputed order only with all three keys, and never a phone', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      labels.customers.set(ACCOUNT, { displayName: 'Jane Doe', email: 'jane@example.com' });
      const { orderId } = result.value;
      const keys = [
        'ordering.order.view',
        'commission-payouts.dispute.evidence',
        'identity.customer-account.view',
      ];
      const ask = (held: readonly string[], context = adminContext()) =>
        new DisputedOrderBuyerQuery(
          createUseCaseGate(markets, {
            check: (_context, { rule }) =>
              Promise.resolve(
                rule.kind === 'permissions' && rule.allOf.every((key) => held.includes(key))
                  ? { allowed: true }
                  : { allowed: false, denial: { code: 'access.denied' } },
              ),
          }),
          deps,
        ).execute(context, { orderId });

      // Exactly these fields: a new one in the address book does not reach the pack by itself.
      expect(await ask(keys)).toEqual(
        ok({
          accountId: ACCOUNT,
          displayName: 'Jane Doe',
          email: 'jane@example.com',
          address: {
            recipient: 'Aisha Rahman',
            line1: '12 Example Street',
            line2: null,
            suburb: 'Sunnybank',
            region: 'QLD',
            postcode: '4109',
            countryCode: 'AU',
          },
        }),
      );
      for (const missing of keys) {
        expect(await ask(keys.filter((key) => key !== missing))).toEqual(
          err({ code: 'access.denied' }),
        );
      }
      expect(await ask(keys, customer)).toEqual(err({ code: 'access.denied' }));

      // After the erasure nothing of the buyer is left, and the order still answers.
      labels.customers.delete(ACCOUNT);
      shipToCipher.destroyed.add(ACCOUNT);
      expect(await ask(keys)).toEqual(
        ok({ accountId: ACCOUNT, displayName: null, email: null, address: null }),
      );
    });

    it('names the products, stores and customer, with one batched call per lookup', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      labels.label({ offerId: OFFER_1, variantId: VARIANT }, 'Lamb mince', '500 g');
      labels.stores.set(SELLER_A, 'Corner Butcher');
      labels.customers.set(ACCOUNT, { displayName: null, email: 'jane@example.com' });

      const list = await adminListOrders(gate, deps).execute(adminContext(), {});
      const view = await new AdminViewOrder(gate, deps).execute(adminContext(), {
        orderId: result.value.orderId,
      });

      if (!list.ok || !view.ok) throw new Error('read failed');
      // The page adds the order's refunds and the refund switch to what the list shows: the
      // Market's own switch (on in AU since 30 Nov 2026, off in the ZZ fixture).
      const { refunds, refundsEnabled, ...listed } = view.value;
      expect({ refunds, refundsEnabled }).toEqual({
        refunds: [],
        refundsEnabled: deps.policy.refundsEnabled(market),
      });
      expect(refundsEnabled).toBe(code === 'AU');
      // The list row is the order plus the row actions the caller may run on it.
      const { actions, parts, nextDeadline, ...row } = list.value.orders[0]!;
      expect(row).toEqual(listed);
      expect(actions).toEqual(['open', 'copy-number', 'add-note']);
      // And its parts (Sellers column): an order nobody paid has no stage and no open deadline.
      expect(parts.map((part) => [part.sellerId, part.storeName, part.stage])).toEqual([
        [SELLER_A, 'Corner Butcher', null],
        [SELLER_B, null, null],
      ]);
      expect(nextDeadline).toBeNull();
      expect(view.value.customer).toEqual({ displayName: null, email: 'jane@example.com' });
      const a = view.value.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
      const b = view.value.sellerOrders.find((s) => s.sellerId === SELLER_B)!;
      expect(a.storeName).toBe('Corner Butcher');
      expect(b.storeName).toBeNull();
      expect(a.lines.find((l) => l.offerId === OFFER_1)).toMatchObject({
        productName: 'Lamb mince',
        variantLabel: '500 g',
      });
      expect(a.lines.find((l) => l.offerId === OFFER_3)).toMatchObject({
        productName: null,
        variantLabel: null,
      });
      // Distinct keys: three units, two sellers, one customer; per read, never per order.
      expect(labels.calls.slice(0, 3)).toEqual([
        { lookup: 'units', count: 3 },
        { lookup: 'stores', count: 2 },
        { lookup: 'customers', count: 1 },
      ]);
    });

    it("names the products and stores of the customer's own orders, never the customer", async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      labels.label({ offerId: OFFER_1, variantId: VARIANT }, 'Lamb mince', '500 g');
      labels.stores.set(SELLER_A, 'Corner Butcher');

      const list = await new ListOrders(gate, deps).execute(customer, {});
      const view = await new ViewOrder(gate, deps).execute(customer, {
        orderId: result.value.orderId,
      });

      if (!list.ok || !view.ok) throw new Error('read failed');
      const a = view.value.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
      expect(a.storeName).toBe('Corner Butcher');
      expect(a.lines.find((l) => l.offerId === OFFER_1)).toMatchObject({
        productName: 'Lamb mince',
        variantLabel: '500 g',
      });
      expect(list.value.orders[0]?.sellerOrders).toEqual(view.value.sellerOrders);
      expect(labels.calls.some((c) => c.lookup === 'customers')).toBe(false);
    });

    it("still shows the customer's order, with null names, when the lookups fail", async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      labels.fail.add('units').add('stores');

      const view = await new ViewOrder(gate, deps).execute(customer, {
        orderId: result.value.orderId,
      });

      if (!view.ok) throw new Error('read failed');
      for (const seller of view.value.sellerOrders) {
        expect(seller.storeName).toBeNull();
        for (const line of seller.lines) {
          expect(line).toMatchObject({ productName: null, variantLabel: null });
        }
      }
    });

    it('still answers, with null names, when every lookup fails', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      labels.fail.add('units').add('stores').add('customers');

      const view = await new AdminViewOrder(gate, deps).execute(adminContext(), {
        orderId: result.value.orderId,
      });

      if (!view.ok) throw new Error('read failed');
      expect(view.value.customer).toBeNull();
      for (const seller of view.value.sellerOrders) {
        expect(seller.storeName).toBeNull();
        for (const line of seller.lines) {
          expect(line).toMatchObject({ productName: null, variantLabel: null });
        }
      }
    });

    it('finds an order by its id or a seller order id, and refuses a malformed reference', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      const sellerOrderId = orders.rows.get(result.value.orderId)!.sellerOrders[0]!.id;
      const find = (q: unknown) => adminListOrders(gate, deps).execute(adminContext(), { q });

      const byOrder = await find(result.value.orderId.toUpperCase());
      const bySellerOrder = await find(` ${sellerOrderId} `);
      const none = await find(id<'Order'>(0x999));
      const bad = await find('MP-7K3D');
      // The order's reference as people type it, and one seller's part of it.
      const reference = orders.rows.get(result.value.orderId)!.reference;
      const byReference = await find(
        `mp-${reference.slice(0, 4)} ${reference.slice(4)}`.toLowerCase(),
      );
      const byPart = await find(`MP-${reference.slice(0, 4)}-${reference.slice(4)}-2`);
      const noPart = await find(`MP-${reference.slice(0, 4)}-${reference.slice(4)}-3`);
      const otherCode = await find('MP-ZZZZ-ZZZZ');
      for (const hit of [byReference, byPart]) {
        expect(hit.ok && hit.value.orders.map((o) => [o.orderId, o.reference])).toEqual([
          [result.value.orderId, `MP-${reference.slice(0, 4)}-${reference.slice(4)}`],
        ]);
      }
      expect(noPart.ok && noPart.value.orders).toEqual([]);
      expect(otherCode.ok && otherCode.value.orders).toEqual([]);

      expect(byOrder.ok && byOrder.value.orders.map((o) => o.orderId)).toEqual([
        result.value.orderId,
      ]);
      expect(bySellerOrder.ok && bySellerOrder.value.orders).toHaveLength(1);
      expect(none.ok && none.value.orders).toEqual([]);
      expect(none.ok && none.value.counts).toEqual({
        pendingPayment: 1,
        confirmed: 0,
        cancelled: 0,
      });
      expect(bad).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'q', code: 'format' }] },
      });
      // A customer's own list takes no filter.
      expect(
        await new ListOrders(gate, deps).execute(customer, { q: result.value.orderId }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('looks nothing up for an empty page', async () => {
      const list = await adminListOrders(gate, deps).execute(adminContext(), {});

      expect(list).toEqual({
        ok: true,
        value: {
          orders: [],
          nextCursor: null,
          counts: { pendingPayment: 0, confirmed: 0, cancelled: 0 },
          stages: NO_ORDER_STAGE_COUNTS,
          searchCapped: false,
          searchScope: null,
          paging: null,
        },
      });
      expect(labels.calls).toEqual([]);
    });

    describe('search by customer name or store name', () => {
      const search = (input: Record<string, unknown>) =>
        adminListOrders(gate, deps).execute(adminContext(), input);

      it('finds an order by its customer or one of its stores, and by both filters together', async () => {
        const result = await start();
        if (!result.ok) throw new Error('checkout failed');
        labels.stores.set(SELLER_A, 'Corner Butcher');
        labels.customers.set(ACCOUNT, { displayName: 'Jane Citizen', email: 'jane@example.com' });
        labels.customers.set(OTHER, { displayName: 'Omar Other', email: 'omar@example.com' });

        const byStore = await search({ search: ' butcher ' });
        const byCustomer = await search({ search: 'CITIZEN', page: 1 });
        const stranger = await search({ search: 'omar' });
        const combined = await search({ search: 'butcher', paymentState: 'captured' });
        const none = await search({ search: 'nobody' });

        expect(byStore.ok && byStore.value.orders.map((o) => o.orderId)).toEqual([
          result.value.orderId,
        ]);
        expect(byCustomer.ok && byCustomer.value.paging?.total).toBe(1);
        expect(stranger.ok && stranger.value.orders).toEqual([]);
        expect(combined.ok && combined.value.orders).toEqual([]);
        expect(none.ok && none.value.orders).toEqual([]);
        // Whatever the search, the counts stay the Market's.
        expect(none.ok && none.value.counts.pendingPayment).toBe(1);
        expect(byStore.ok && byStore.value.searchCapped).toBe(false);
      });

      it('says what it searched: stores only when the admin may not see customer names', async () => {
        const result = await start();
        if (!result.ok) throw new Error('checkout failed');
        labels.stores.set(SELLER_A, 'Corner Butcher');
        labels.customers.set(ACCOUNT, { displayName: 'Butcher Fan', email: 'f@example.com' });

        const both = await search({ search: 'butcher' });
        labels.customerSearchDenied = true;
        const storesOnly = await search({ search: 'butcher' });
        const customerOnlyText = await search({ search: 'fan' });

        expect(both.ok && both.value.searchScope).toBe('customers-and-stores');
        expect(storesOnly.ok && storesOnly.value.searchScope).toBe('stores');
        expect(storesOnly.ok && storesOnly.value.orders).toHaveLength(1);
        // Without the key a customer's name finds nothing.
        expect(customerOnlyText.ok && customerOnlyText.value.orders).toEqual([]);
        const none = await search({});
        expect(none.ok && none.value.searchScope).toBeNull();
      });

      it('passes on that the owners capped their matches', async () => {
        labels.stores.set(SELLER_A, 'Corner Butcher');
        labels.searchCapped = true;
        const capped = await search({ search: 'butcher' });
        expect(capped.ok && capped.value.searchCapped).toBe(true);
      });

      it('refuses a text that is too short or too long, echoing nothing', async () => {
        const bad = {
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'search', code: 'length' }] },
        };
        expect(await search({ search: ' a ' })).toEqual(bad);
        expect(await search({ search: 'x'.repeat(81) })).toEqual(bad);
        expect(await search({ search: 7 })).toEqual(bad);
        // A customer's own list takes no search.
        expect(
          await new ListOrders(gate, deps).execute(customer, { search: 'butcher' }),
        ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      });

      it('fails closed when an owner cannot answer: never the unfiltered list', async () => {
        await start();
        labels.fail.add('stores');
        expect(await search({ search: 'butcher' })).toEqual({
          ok: false,
          error: { code: 'ordering.search-unavailable' },
        });
      });
    });

    describe('page mode', () => {
      const list = (input: Record<string, unknown>) =>
        adminListOrders(gate, deps).execute(adminContext(), input);
      const refused = (fields: { path: string; code: string }[]) => ({
        ok: false,
        error: { code: 'validation.failed', fields },
      });

      it('answers an offset page with the total of the filter and no cursor', async () => {
        const result = await start();
        if (!result.ok) throw new Error('checkout failed');

        const first = await list({ page: 1, pageSize: 10, sort: 'total', direction: 'asc' });
        const beyond = await list({ page: 2, pageSize: 10 });
        const filtered = await list({ page: 1, paymentState: 'captured' });

        expect(first.ok && first.value.orders.map((o) => o.orderId)).toEqual([
          result.value.orderId,
        ]);
        expect(first.ok && first.value.paging).toEqual({
          mode: 'pages',
          total: 1,
          page: 1,
          pageSize: 10,
          hasNext: false,
        });
        expect(first.ok && first.value.nextCursor).toBeNull();
        expect(beyond.ok && beyond.value.orders).toEqual([]);
        expect(beyond.ok && beyond.value.paging).toEqual({
          mode: 'pages',
          total: 1,
          page: 2,
          pageSize: 10,
          hasNext: false,
        });
        expect(filtered.ok && filtered.value.paging?.total).toBe(0);
        // The counts per status stay the Market's, whatever the filter.
        expect(filtered.ok && filtered.value.counts.pendingPayment).toBe(1);
      });

      it('answers Previous and Next without a total and says whether a next page exists', async () => {
        const first = await start();
        const second = await start();
        if (!first.ok || !second.ok) throw new Error('checkout failed');

        const page1 = await list({ page: 1, pageSize: 1, paging: 'prev-next' });
        const page2 = await list({ page: 2, pageSize: 1, paging: 'prev-next' });
        const page3 = await list({ page: 3, pageSize: 1, paging: 'prev-next' });

        expect(page1.ok && page1.value.orders).toHaveLength(1);
        expect(page1.ok && page1.value.paging).toEqual({
          mode: 'prev-next',
          total: null,
          page: 1,
          pageSize: 1,
          hasNext: true,
        });
        expect(page2.ok && page2.value.orders).toHaveLength(1);
        expect(page2.ok && page2.value.paging?.hasNext).toBe(false);
        expect(page3.ok && page3.value.orders).toEqual([]);
        const ids = [page1, page2].map((p) => (p.ok ? p.value.orders[0]!.orderId : null));
        expect(new Set(ids).size).toBe(2);
      });

      it('refuses a paging mode it does not know, or one given without page', async () => {
        expect(await list({ page: 1, paging: 'infinite' })).toEqual(
          refused([{ path: 'paging', code: 'value' }]),
        );
        expect(
          await adminListOrders(gate, deps).execute(adminContext(), { paging: 'pages' }),
        ).toEqual(refused([{ path: 'paging', code: 'needs-page' }]));
      });

      it('stops page numbers at row 1,000,000 and names the refusal', async () => {
        expect(await list({ page: 40_000, pageSize: 25 })).toMatchObject({ ok: true });
        expect(await list({ page: 40_001, pageSize: 25 })).toEqual(
          refused([{ path: 'page', code: 'too-deep' }]),
        );
        expect(await list({ page: 10_000, pageSize: 100 })).toMatchObject({ ok: true });
        expect(await list({ page: 10_001, pageSize: 100 })).toEqual(
          refused([{ path: 'page', code: 'too-deep' }]),
        );
      });

      it('refuses what does not fit, field by field', async () => {
        expect(await list({ page: 0 })).toEqual(refused([{ path: 'page', code: 'range' }]));
        expect(await list({ page: 1, pageSize: 101 })).toEqual(
          refused([{ path: 'pageSize', code: 'range' }]),
        );
        expect(await list({ page: 1, sort: 'name', direction: 'up' })).toEqual(
          refused([
            { path: 'sort', code: 'value' },
            { path: 'direction', code: 'value' },
          ]),
        );
        expect(await list({ sort: 'total' })).toEqual(
          refused([{ path: 'sort', code: 'needs-page' }]),
        );
        // A page number and a cursor (or a limit) are two ways to say where to start.
        expect(
          await list({ page: 2, cursor: encodeCursor(T0, id<'Order'>(1)), limit: 10 }),
        ).toEqual(
          refused([
            { path: 'cursor', code: 'with-page' },
            { path: 'limit', code: 'with-page' },
          ]),
        );
        expect(
          await list({
            paymentState: 'paid',
            fulfilment: 'lost',
            sellerId: 'x',
            from: 'yesterday',
          }),
        ).toEqual(
          refused([
            { path: 'paymentState', code: 'value' },
            { path: 'fulfilment', code: 'value' },
            { path: 'sellerId', code: 'format' },
            { path: 'from', code: 'format' },
          ]),
        );
        expect(await list({ from: '2026-11-02T00:00:00Z', to: '2026-11-01T00:00:00Z' })).toEqual(
          refused([{ path: 'to', code: 'range' }]),
        );
        // The customer page's Orders tab: one customer account, by id.
        expect(await list({ accountId: 'x' })).toEqual(
          refused([{ path: 'accountId', code: 'format' }]),
        );
      });

      it('takes the new filters in cursor mode too, and none on a customer list', async () => {
        const result = await start();
        if (!result.ok) throw new Error('checkout failed');

        const dated = await list({ from: '2000-01-01T00:00:00Z', to: '2100-01-01T00:00:00Z' });
        const none = await list({ fulfilment: 'delivered' });

        expect(dated.ok && dated.value.orders).toHaveLength(1);
        expect(dated.ok && dated.value.paging).toBeNull();
        expect(none.ok && none.value.orders).toEqual([]);
        expect(
          await new ListOrders(gate, deps).execute(customer, { paymentState: 'captured' }),
        ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      });
    });
  });
  describe('delivery quote', () => {
    it('refuses the whole cart when a courier cannot carry a seller order, naming only the sellers', async () => {
      shipping.quotedTotals.delete(SELLER_B);
      const result = await start();

      expect(result).toEqual(
        err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: [SELLER_B] }),
      );
      // Nothing is reserved, stored or sent to Stripe.
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('refuses a quote in another currency and a quote that cannot be read', async () => {
      shipping.quotedTotals.set(SELLER_A, money(500n, currency === 'AUD' ? 'JPY' : 'AUD'));
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));

      shipping.down = true;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(orders.rows.size).toBe(0);
    });

    it('freezes the price in the order: a later change does not touch it', async () => {
      const first = await start();
      if (!first.ok) throw new Error('checkout failed');
      shipping.quotedTotals.set(SELLER_A, money(9_900n, currency));

      const stored = orders.rows.get(first.value.orderId)!;
      expect(stored.sellerOrders[0]).toMatchObject({ shipping: 500n, total: 2599n });
    });

    it('binds the charged quote to the seller order: fleet, price, margin and expiry, tax inclusive', async () => {
      shipping.quotedTotals.set(SELLER_A, money(1_250n, currency));
      shipping.margins.set(SELLER_A, 250n);
      const first = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: {
          [SELLER_A]: { method: 'same_day', quoteId: '11111111-1111-4111-8111-111111111111' },
        },
      });
      if (!first.ok) throw new Error('checkout failed');

      const stored = orders.rows.get(first.value.orderId)!.sellerOrders[0]!;
      expect(stored).toMatchObject({
        shipping: 1_250n,
        shippingTaxInclusive: true,
        deliveryQuote: { fleet: 'fake_test', quoteAmount: 1_000n, marginAmount: 250n },
      });
      expect(stored.deliveryQuote!.expiresAt.toString()).toBe('2026-01-01T00:10:00Z');
      // The client named a quote id, never a price; only the saved address's place goes out.
      expect(shipping.chargeRequests[0]).toMatchObject({
        sellerId: SELLER_A,
        method: 'same_day',
        quoteId: '11111111-1111-4111-8111-111111111111',
        dropoff: { postcode: '4109', locality: 'Sunnybank', region: 'QLD' },
      });
    });

    it('stores no quote for a pickup and charges nothing for it', async () => {
      const first = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: { [SELLER_A]: { method: 'pickup' } },
      });
      if (!first.ok) throw new Error('checkout failed');

      expect(orders.rows.get(first.value.orderId)!.sellerOrders[0]).toMatchObject({
        shipping: 0n,
        deliveryQuote: null,
      });
    });

    it('stops with the new price when the quote the buyer saw has moved, and charges nothing', async () => {
      shipping.moved.set(SELLER_A, money(777n, currency));
      const result = await start();

      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'ordering.delivery-quote-changed',
          quotes: [{ sellerId: SELLER_A, total: money(777n, currency) }],
        },
      });
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('refuses a quote id shipping does not know, naming the field', async () => {
      const unknown = '22222222-2222-4222-8222-222222222222';
      shipping.unknownQuoteIds.add(unknown);
      const result = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: { [SELLER_A]: { method: 'instant', quoteId: unknown } },
      });

      expect(result).toEqual(
        err({
          code: 'validation.failed',
          fields: [{ path: `deliveryMethods.${SELLER_A}.quoteId`, code: 'unknown' }],
        }),
      );
    });

    it('refuses a quote id that is not an id, or sent for a pickup', async () => {
      const bad = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: { [SELLER_A]: { method: 'instant', quoteId: 'not-an-id' } },
      });
      expect(bad).toEqual(
        err({
          code: 'validation.failed',
          fields: [{ path: `deliveryMethods.${SELLER_A}.quoteId`, code: 'format' }],
        }),
      );
      const pickup = await start(customer, {
        addressId: ADDRESS,
        deliveryMethods: {
          [SELLER_A]: { method: 'pickup', quoteId: '11111111-1111-4111-8111-111111111111' },
        },
      });
      expect(pickup).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('confirms against the total with delivery, and voids a payment of the goods only', async () => {
      const order = await placed();
      expect(order.total.amount).toBe(2000n + 750n + 99n + 500n);
      // The card is charged the whole total, delivery included.
      expect(gateway.cardPayments[0]!.amount).toBe(order.total.amount);

      const short = await confirm(order.id, 2000n + 750n + 99n);
      expect(short).toEqual(ok('voided'));
      expect(gateway.captured).toEqual([]);
    });
  });

  describe('delivery options for the checkout page (delivery-quotes)', () => {
    const options = (
      context: CallContext = customer,
      input: { readonly addressId: unknown } = { addressId: ADDRESS },
    ) => new DeliveryQuotes(gate, deps).execute(context, input);

    it('is the signed-in customer only', () => {
      expect(DeliveryQuotes.access.rule).toEqual({ kind: 'own-resources' });
    });

    it('gives every seller its methods and prices, GST inside the total and shown apart', async () => {
      shipping.quotedTotals.set(SELLER_A, money(1_100n, currency));
      const result = await options();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.map((seller) => seller.sellerId)).toEqual([SELLER_A, SELLER_B]);
      const first = result.value[0]!;
      expect(first.pickupPostcode).toBe('4000');
      const instant = first.prices.instant;
      // The fake tax is a flat 10% inclusive: 1100 holds 100 of tax.
      expect(instant).toMatchObject({
        state: 'quoted',
        price: { total: money(1_100n, currency), tax: money(100n, currency), taxRateBps: 1000 },
      });
      // The quote id and expiry are shipping's; only the saved address's place went out.
      expect(shipping.quoteRequests[0]!.dropoff).toEqual({
        postcode: '4109',
        locality: 'Sunnybank',
        region: 'QLD',
      });
      expect(shipping.quoteRequests[0]!.sellers).toMatchObject([
        {
          sellerId: SELLER_A,
          itemCount: 3,
          declaredValueMinor: 2099,
          goods: [{ quantity: 2 }, { quantity: 1 }],
        },
        {
          sellerId: SELLER_B,
          itemCount: 3,
          declaredValueMinor: 750,
          goods: [{ quantity: 3 }],
        },
      ]);
      // One tax call for every quoted price (3 methods x 2 sellers), taxed as inclusive.
      expect(tax.calls).toHaveLength(1);
      expect(tax.calls[0]).toHaveLength(6);
      // Mondapac books the fleet, so its delivery keeps the rate even for an unregistered seller.
      expect(
        tax.calls[0]!.every(
          (line) =>
            line.taxInclusive && line.categoryCode === null && line.supplier.kind === 'platform',
        ),
      ).toBe(true);
    });

    it('says no fleet for a seller no courier can carry, and has no price to tax for it', async () => {
      shipping.quotedTotals.delete(SELLER_B);
      const result = await options();
      expect(result.ok && result.value[1]!.prices).toEqual({
        instant: { state: 'no-fleet' },
        same_day: { state: 'no-fleet' },
        scheduled: { state: 'no-fleet' },
      });
      expect(tax.calls[0]).toHaveLength(3);
    });

    it('does not ask anyone for an address that is not the buyer own, or a basket that is not ready', async () => {
      customers.addresses.set(id<'CustomerAddress'>(0xae), {
        accountId: OTHER,
        address: TEST_DELIVERY_ADDRESS,
      });
      expect(await options(customer, { addressId: id<'CustomerAddress'>(0xae) })).toEqual(
        err({ code: 'ordering.address-not-found' }),
      );
      expect(await options(customer, { addressId: 'nope' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      cart.lines = [];
      expect((await options()).ok).toBe(false);
      expect(shipping.quoteRequests).toEqual([]);
    });

    it('fails whole when shipping or the tax module cannot answer', async () => {
      shipping.down = true;
      expect(await options()).toEqual(err({ code: 'ordering.check-unavailable' }));
      shipping.down = false;
      tax.dropLast = true;
      expect(await options()).toEqual(err({ code: 'ordering.check-unavailable' }));
      tax.dropLast = false;
      tax.failure = { code: 'tax.unavailable' } as never;
      expect(await options()).toEqual(err({ code: 'ordering.check-unavailable' }));
    });

    it('keeps no one else out: an anonymous caller is denied', async () => {
      const result = await options(anonymous);
      expect(result.ok).toBe(false);
    });

    describe('while acceptance is Manual (owner decisions of 30 Nov 2026)', () => {
      class AcceptanceOn extends ConfigOrderingPolicy {
        override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
          const rules = await super.acceptanceRules(c);
          return rules === null ? null : { ...rules, enabled: true };
        }
      }
      const turnOn = () => {
        deps = {
          ...deps,
          policy: new AcceptanceOn(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
        };
      };
      const verdicts = (seller: { availability: { methods: readonly unknown[] } }) =>
        seller.availability.methods.map((entry) => {
          const { method, available, reason } = entry as Record<string, unknown>;
          return { method, available, reason };
        });

      it('offers every choice, with no window limit, while acceptance is Automatic', async () => {
        const result = await options();
        expect(result.ok && result.value.map((s) => s.earliestWindowStart)).toEqual([null, null]);
        expect(result.ok && result.value[0]!.prices.instant?.state).toBe('quoted');
      });

      it('closes instant and same day outside the seller hours, and limits the windows', async () => {
        turnOn();
        // T0 is 20:00 on a Wednesday in Brisbane (both sellers' zone): closed until Thursday 09:00.
        const result = await options();
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const first = result.value[0]!;
        expect(verdicts(first).filter((v) => v.method !== 'pickup')).toEqual([
          { method: 'instant', available: false, reason: 'outside-business-hours' },
          { method: 'same_day', available: false, reason: 'outside-business-hours' },
          { method: 'scheduled', available: true, reason: null },
        ]);
        expect(first.prices.instant).toBeUndefined();
        expect(first.prices.same_day).toBeUndefined();
        expect(first.prices.scheduled?.state).toBe('quoted');
        // Two business hours from Thursday 09:00 in Brisbane (UTC+10).
        expect(first.earliestWindowStart).toBe('2026-10-15T01:00:00Z');
      });

      it('keeps them open inside the hours, the window limit counted from now', async () => {
        turnOn();
        atWork(deps.sellerZones);
        const result = await options();
        expect(result.ok && result.value[0]!.prices.instant?.state).toBe('quoted');
        expect(result.ok && result.value[0]!.earliestWindowStart).toBe(
          deps.clock.now().add({ hours: 2 }).toString(),
        );
      });

      it('answers nothing it cannot work out: an unreadable zone or settings', async () => {
        turnOn();
        (deps.sellerZones as FakeSellerZones).down = true;
        expect(await options()).toEqual(err({ code: 'ordering.check-unavailable' }));
        class Unreadable extends ConfigOrderingPolicy {
          override acceptanceRules(): Promise<AcceptanceRules | null> {
            return Promise.resolve(null);
          }
        }
        deps = {
          ...deps,
          policy: new Unreadable(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
        };
        expect(await options()).toEqual(err({ code: 'ordering.check-unavailable' }));
      });

      it('refuses at checkout what the options did not offer', async () => {
        turnOn();
        const night = await start(customer, {
          addressId: ADDRESS,
          deliveryMethods: { [SELLER_A]: { method: 'instant' }, [SELLER_B]: { method: 'pickup' } },
        });
        expect(night).toEqual(
          err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: [SELLER_A] }),
        );
        // Thursday 09:00 to 11:00 in Brisbane opens before the seller could answer.
        const early = await start(customer, {
          addressId: ADDRESS,
          deliveryMethods: {
            [SELLER_A]: {
              method: 'scheduled',
              windowStart: '2026-10-14T23:00:00Z',
              windowEnd: '2026-10-15T01:00:00Z',
            },
            [SELLER_B]: { method: 'pickup' },
          },
        });
        expect(early).toEqual(
          err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: [SELLER_A] }),
        );
        expect(inventory.calls).toEqual([]);
        const inTime = await start(customer, {
          addressId: ADDRESS,
          deliveryMethods: {
            [SELLER_A]: {
              method: 'scheduled',
              windowStart: '2026-10-15T01:00:00Z',
              windowEnd: '2026-10-15T03:00:00Z',
            },
            [SELLER_B]: { method: 'pickup' },
          },
        });
        expect(inTime.ok).toBe(true);
      });
    });
  });

  describe("the stores' own hours (ADR-0064, seller panel upgrade PR 1.2)", () => {
    class StoreHoursOn extends ConfigOrderingPolicy {
      constructor(private readonly changes: Partial<AcceptanceRules>) {
        super(
          markets,
          new FixedServiceAreaReader(testAreas),
          testAcceptance,
          testPickupDays(markets),
          testPaymentWindow,
        );
      }
      override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
        const rules = await super.acceptanceRules(c);
        return rules === null ? null : { ...rules, ...this.changes };
      }
    }
    const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
    /** A store open every day from 09:00 to 17:00 on its own clock; T0 is 10:00 UTC, a Wednesday. */
    const store = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
      zone: 'UTC',
      weekOf: 'store',
      week: EVERY_DAY.map((startDay) => ({ startDay, startMinute: 540, lengthMinutes: 480 })),
      specialDays: [],
      closedDays: null,
      shortStatus: null,
      version: 1,
      ...over,
    });
    /** A store without hours of its own: the Market's week, as sellers answers it. */
    const onMarketWeek = (over: Partial<StoreSchedule> = {}) =>
      store({
        weekOf: 'market',
        week: weekOfBusinessHours(TEST_ACCEPTANCE_RULES.businessHours)!,
        version: 0,
        ...over,
      });
    const schedules = () => (deps.storeSchedules as FakeStoreSchedules).schedules;
    // A clock of its own: other tests move the shared one.
    beforeEach(() => {
      deps = { ...deps, clock: new FixedClock(T0) };
    });
    /** Turns the switch and sets both stores; the seller's step (Manual) is on unless said. */
    const use = (
      a: StoreSchedule | 'no-approved-seller' | 'unreadable',
      b: StoreSchedule | 'no-approved-seller' | 'unreadable' = store(),
      rules: Partial<AcceptanceRules> = {},
    ) => {
      schedules().set(SELLER_A, a);
      schedules().set(SELLER_B, b);
      deps = {
        ...deps,
        policy: new StoreHoursOn({ enabled: true, storeHoursEnabled: true, ...rules }),
      };
    };
    const paused = (from: Temporal.Instant, until: Temporal.Instant): Partial<StoreSchedule> => ({
      shortStatus: { kind: 'paused', startsAt: from, until },
    });
    const closedToday = (days = 1): Partial<StoreSchedule> => ({
      closedDays: {
        firstDate: Temporal.PlainDate.from('2026-10-14'),
        lastDate: Temporal.PlainDate.from('2026-10-14').add({ days: days - 1 }),
        startsAt: T0,
        message: null,
      },
    });
    const pickup = { method: 'pickup' };
    const windowAt = (start: string, end: string) => ({
      method: 'scheduled',
      windowStart: start,
      windowEnd: end,
    });
    const TOMORROW = windowAt('2026-10-15T12:00:00Z', '2026-10-15T14:00:00Z');
    const order = (a: unknown, b: unknown = pickup) =>
      start(customer, { addressId: ADDRESS, deliveryMethods: { [SELLER_A]: a, [SELLER_B]: b } });
    const refusal = (...sellerIds: Id<'Seller'>[]) =>
      err({ code: 'ordering.delivery-method-unavailable', methodSellerIds: sellerIds });
    const taken = async (a: unknown, b: unknown = pickup) => {
      const result = await order(a, b);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return orders.rows.get(result.value.orderId)!;
    };
    const options = async () => {
      const result = await new DeliveryQuotes(gate, deps).execute(customer, { addressId: ADDRESS });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const openMethods = (seller: Awaited<ReturnType<typeof options>>[number]) =>
      seller.availability.methods.filter((m) => m.available).map((m) => m.method);

    /** The buyer's options and four orders, with whatever the current settings are. */
    const everyAnswer = async () => {
      // A shipping of its own, so that the quote ids start again and both runs can be compared.
      const fresh = new FakeShipping();
      for (const [sellerId, total] of shipping.quotedTotals)
        fresh.quotedTotals.set(sellerId, total);
      fresh.pickupApproved = shipping.pickupApproved;
      deps = { ...deps, shipping: fresh };
      const quotes = (await options()).map(({ scheduledOpenTimes, collectFrom, ...rest }) => ({
        ...rest,
        news: [scheduledOpenTimes, collectFrom],
      }));
      const answers: unknown[] = [];
      for (const choice of [
        { method: 'instant' },
        { method: 'same_day' },
        pickup,
        TOMORROW,
        // Sunday, when the Market's week is closed; then a night.
        windowAt('2026-10-18T10:00:00Z', '2026-10-18T12:00:00Z'),
        windowAt('2026-10-15T22:00:00Z', '2026-10-16T00:00:00Z'),
        // Before the acceptance time has passed.
        windowAt('2026-10-14T11:00:00Z', '2026-10-14T13:00:00Z'),
      ]) {
        orders.rows.clear();
        const result = await order(choice);
        answers.push(
          result.ok
            ? orders.rows
                .get(result.value.orderId)!
                .sellerOrders.map((s) => [s.deliveryMethod, s.readyPrepMinutes])
            : result.error,
        );
      }
      orders.rows.clear();
      return { quotes, answers };
    };

    it('never reads a schedule while the switch is off, not even of a closed store', async () => {
      use(store(closedToday()), 'unreadable', { storeHoursEnabled: false });
      atWork(deps.sellerZones);
      expect((await options()).map((s) => [s.scheduledOpenTimes, s.collectFrom])).toEqual([
        [null, null],
        [null, null],
      ]);
      expect((await order({ method: 'instant' })).ok).toBe(true);
      expect((deps.storeSchedules as FakeStoreSchedules).calls).toEqual([]);
    });

    describe.each([
      ['Manual', true],
      ['Automatic', false],
    ] as const)('a seller without hours, acceptance %s (ADR-0069)', (_name, enabled) => {
      it.each([
        ['in the open time', '2026-10-14T10:00:00Z', true],
        ['at the closing', '2026-10-14T18:00:00Z', false],
        ['in the night', '2026-10-14T02:00:00Z', false],
        ['on Saturday evening', '2026-10-17T20:00:00Z', false],
      ])(
        "gets the answers of a store whose own week is the Market's %s",
        async (_when, at, open) => {
          const now = new FixedClock(Temporal.Instant.from(at));
          deps = { ...deps, clock: now };
          const own = onMarketWeek({ weekOf: 'store', version: 1 });
          use(own, own, { enabled });
          const expected = await everyAnswer();
          use(onMarketWeek(), onMarketWeek(), { enabled });
          expect(await everyAnswer()).toEqual(expected);
          const seller = (await options())[0]!;
          expect(openMethods(seller).includes('instant')).toBe(open);
          expect(seller.scheduledOpenTimes!.length).toBeGreaterThan(1);
          expect(seller.collectFrom).not.toBeNull();
        },
      );

      it('sells no window on the closed Sunday, or partly or whole after the closing', async () => {
        use(onMarketWeek(), onMarketWeek(), { enabled });
        expect(await order(windowAt('2026-10-18T10:00:00Z', '2026-10-18T12:00:00Z'))).toEqual(
          refusal(SELLER_A),
        );
        expect(await order(windowAt('2026-10-15T22:00:00Z', '2026-10-16T00:00:00Z'))).toEqual(
          refusal(SELLER_A),
        );
        expect(await order(windowAt('2026-10-15T17:00:00Z', '2026-10-15T19:00:00Z'))).toEqual(
          refusal(SELLER_A),
        );
        expect((await order(TOMORROW)).ok).toBe(true);
      });
    });

    describe('each status, method by method', () => {
      const until = T0.add({ hours: 3 });
      // Tomorrow 12:00 to 14:00 lies in the open time; the pause ends today at 13:00.
      it.each([
        ['open', store(), { fast: true, pickup: true, scheduled: true }],
        [
          'busy',
          store({ shortStatus: { kind: 'busy', startsAt: T0, until, extraMinutes: 30 } }),
          { fast: true, pickup: true, scheduled: true },
        ],
        ['paused', store(paused(T0, until)), { fast: false, pickup: true, scheduled: true }],
        [
          'closed for two days',
          store(closedToday(2)),
          { fast: false, pickup: true, scheduled: false },
        ],
        [
          'closed for three weeks',
          store(closedToday(21)),
          { fast: false, pickup: false, scheduled: false },
        ],
        [
          'on the Market week, paused',
          onMarketWeek(paused(T0, until)),
          { fast: false, pickup: true, scheduled: true },
        ],
        [
          'on the Market week, closed for two days',
          onMarketWeek(closedToday(2)),
          { fast: false, pickup: true, scheduled: false },
        ],
      ] as const)('%s', async (_name, schedule, expected) => {
        for (const enabled of [true, false]) {
          use(schedule, store(), { enabled });
          const seller = (await options())[0]!;
          expect(openMethods(seller)).toEqual([
            ...(expected.pickup ? ['pickup'] : []),
            ...(expected.fast ? ['instant', 'same_day'] : []),
            'scheduled',
          ]);
          for (const [choice, open] of [
            [{ method: 'instant' }, expected.fast],
            [{ method: 'same_day' }, expected.fast],
            [pickup, expected.pickup],
            [TOMORROW, expected.scheduled],
          ] as const) {
            orders.rows.clear();
            const result = await order(choice);
            if (open) expect(result.ok).toBe(true);
            else expect(result).toEqual(refusal(SELLER_A));
          }
          orders.rows.clear();
        }
      });

      it('says why a closed method is missing, and gives it no price', async () => {
        use(store(closedToday(21)));
        const seller = (await options())[0]!;
        expect(seller.availability.methods.slice(0, 3)).toEqual(
          ['pickup', 'instant', 'same_day'].map((method) => ({
            method,
            available: false,
            reason: 'outside-business-hours',
          })),
        );
        expect(seller.prices.instant).toBeUndefined();
        expect(seller.collectFrom).toBeNull();
      });
    });

    it('offers the windows of the open time, and refuses one that ends after the closing', async () => {
      use(store());
      const seller = (await options())[0]!;
      expect(seller.earliestWindowStart).toBe('2026-10-14T12:00:00Z');
      expect(seller.scheduledOpenTimes!.slice(0, 2)).toEqual([
        { start: '2026-10-14T10:00:00Z', end: '2026-10-14T17:00:00Z' },
        { start: '2026-10-15T09:00:00Z', end: '2026-10-15T17:00:00Z' },
      ]);
      expect((await order(windowAt('2026-10-15T15:00:00Z', '2026-10-15T17:00:00Z'))).ok).toBe(true);
      orders.rows.clear();
      expect(await order(windowAt('2026-10-15T16:00:00Z', '2026-10-15T18:00:00Z'))).toEqual(
        refusal(SELLER_A),
      );
      expect(await order(windowAt('2026-10-14T11:00:00Z', '2026-10-14T13:00:00Z'))).toEqual(
        refusal(SELLER_A),
      );
    });

    it('tells from when a pickup can be collected', async () => {
      const prep = deps.deliveryMethods;
      deps = {
        ...deps,
        deliveryMethods: {
          allows: (...input) => prep.allows(...input),
          readyPrepMinutes: () => Promise.resolve(60),
        },
      };
      use(store(), store(paused(T0, T0.add({ hours: 3 }))));
      expect((await options()).map((s) => s.collectFrom)).toEqual([
        '2026-10-14T11:00:00Z',
        '2026-10-14T14:00:00Z',
      ]);
      // The pause ends after the closing, and tomorrow is a day off: the day after it is.
      use(
        store({
          ...paused(T0, T0.add({ hours: 9 })),
          specialDays: [
            { date: Temporal.PlainDate.from('2026-10-15'), periods: [], label: 'Day off' },
          ],
        }),
      );
      const seller = (await options())[0]!;
      expect(seller.collectFrom).toBe('2026-10-16T10:00:00Z');
      expect(openMethods(seller)).toEqual(['pickup', 'scheduled']);
      expect(await order({ method: 'instant' })).toEqual(refusal(SELLER_A));
      expect(await order(TOMORROW)).toEqual(refusal(SELLER_A));
      expect((await order(pickup)).ok).toBe(true);
    });

    it('freezes longer preparation while the store is busy, for that store only', async () => {
      const prep = deps.deliveryMethods;
      deps = {
        ...deps,
        deliveryMethods: {
          allows: (...input) => prep.allows(...input),
          readyPrepMinutes: () => Promise.resolve(60),
        },
      };
      use(
        store({
          shortStatus: {
            kind: 'busy',
            startsAt: T0,
            until: T0.add({ hours: 1 }),
            extraMinutes: 45,
          },
        }),
      );
      expect(
        (await taken({ method: 'instant' })).sellerOrders.map((s) => s.readyPrepMinutes),
      ).toEqual([105, 60]);
      orders.rows.clear();
      expect((await taken(TOMORROW)).sellerOrders[0]!.readyPrepMinutes).toBe(60);
    });

    it('judges two stores of one cart by their own zones', async () => {
      // 10:00 UTC is 20:00 in Brisbane: the first store has closed, the second is open.
      use(store({ zone: 'Australia/Brisbane' }), store());
      const quotes = await options();
      expect(quotes.map(openMethods)).toEqual([
        ['pickup', 'scheduled'],
        ['pickup', 'instant', 'same_day', 'scheduled'],
      ]);
      expect(await order({ method: 'instant' }, { method: 'instant' })).toEqual(refusal(SELLER_A));
      expect(inventory.calls).toEqual([]);
      expect((await order(pickup, { method: 'instant' })).ok).toBe(true);
    });

    it('reads all the stores of the cart in one call', async () => {
      use(store());
      await options();
      await order(pickup);
      expect((deps.storeSchedules as FakeStoreSchedules).calls).toEqual([
        [SELLER_A, SELLER_B],
        [SELLER_A, SELLER_B],
      ]);
    });

    it.each(['pause', 'closing'])(
      'keeps an order placed at the last moment before a %s, paid after it began',
      async (kind) => {
        const begins = T0.add({ milliseconds: 1 });
        use(
          kind === 'pause'
            ? store(paused(begins, T0.add({ hours: 5 })))
            : store({ closedDays: { ...closedToday(3).closedDays!, startsAt: begins } }),
        );
        const placedOrder = await taken({ method: 'instant' });

        deps = { ...deps, clock: new FixedClock(T0.add({ minutes: 5 })) };
        const confirmed = await confirm(placedOrder.id, placedOrder.total.amount);

        expect(confirmed.ok).toBe(true);
        const paid = orders.rows.get(placedOrder.id)!;
        expect(paid.status).toBe('confirmed');
        expect(paid.sellerOrders).toHaveLength(2);
        // Payment refuses no order for its store's hours; a new order at that moment is refused.
        orders.rows.clear();
        expect(await order({ method: 'instant' })).toEqual(refusal(SELLER_A));
      },
    );

    it('refuses the checkout when a schedule cannot be read, without a guess', async () => {
      const unavailable = err({ code: 'ordering.check-unavailable' });
      use('unreadable');
      expect(await order(pickup)).toEqual(unavailable);
      const quotes = () => new DeliveryQuotes(gate, deps).execute(customer, { addressId: ADDRESS });
      expect(await quotes()).toEqual(unavailable);
      use(store());
      (deps.storeSchedules as FakeStoreSchedules).down = true;
      expect(await order(pickup)).toEqual(unavailable);
      expect(await quotes()).toEqual(unavailable);
      expect(orders.rows.size).toBe(0);
      expect(inventory.calls).toEqual([]);
    });

    it('takes no new order for a store without an approved file', async () => {
      use('no-approved-seller');
      const seller = (await options())[0]!;
      expect(openMethods(seller)).toEqual(['scheduled']);
      expect(seller.scheduledOpenTimes).toEqual([]);
      for (const choice of [{ method: 'instant' }, pickup, TOMORROW]) {
        expect(await order(choice)).toEqual(refusal(SELLER_A));
      }
    });
  });

  describe('seller-health-counts', () => {
    const sellerCtx = (sellerId: Id<'Seller'>, n: number) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: id<'Account'>(n),
          sessionId: id<'Session'>(n + 0x100),
          sellerId,
        }),
        `health-seller-${n}`,
      );
    const counts = (input: unknown, context: CallContext = system) =>
      new SellerHealthCountsQuery(gate, deps).execute(context, input as never);
    const windowOf = (hoursBefore: number, hoursAfter: number) => ({
      from: T0.subtract({ hours: hoursBefore }).toString(),
      to: T0.add({ hours: hoursAfter }).toString(),
    });

    it('counts paid, ready and late-ready per seller and per window', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      const idOf = (sellerId: Id<'Seller'>) =>
        orders.rows.get(order.id)!.sellerOrders.find((s) => s.sellerId === sellerId)!.id;
      // Seller A is ready at once; seller B is ready two hours later, past any prep promise.
      const a = await new SellerMarkOrderReady(gate, deps).execute(sellerCtx(SELLER_A, 0x71), {
        sellerOrderId: idOf(SELLER_A),
      });
      expect(a.ok).toBe(true);
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      const b = await new SellerMarkOrderReady(gate, deps).execute(sellerCtx(SELLER_B, 0x72), {
        sellerOrderId: idOf(SELLER_B),
      });
      expect(b.ok).toBe(true);

      const wide = {
        from: T0.subtract({ hours: 1 }).toString(),
        to: T0.add({ hours: 5 }).toString(),
      };
      const narrow = {
        from: T0.subtract({ hours: 1 }).toString(),
        to: T0.add({ hours: 1 }).toString(),
      };
      const resultA = await counts({ sellerId: SELLER_A, windows: [wide, narrow] });
      const resultB = await counts({ sellerId: SELLER_B, windows: [wide, narrow] });

      expect(resultA.ok && resultA.value.map((w) => w.paid)).toEqual([1, 1]);
      expect(resultA.ok && resultA.value.map((w) => w.lateReady)).toEqual([0, 0]);
      // Seller B was ready only in the wide window.
      expect(resultA).toEqual(
        ok([
          { paid: 1, ready: 1, lateReady: 0, accepted: 0, lateAccept: 0 },
          { paid: 1, ready: 1, lateReady: 0, accepted: 0, lateAccept: 0 },
        ]),
      );
      // Seller B was ready two hours late, and only inside the wide window.
      expect(resultB).toEqual(
        ok([
          { paid: 1, ready: 1, lateReady: 1, accepted: 0, lateAccept: 0 },
          { paid: 1, ready: 0, lateReady: 0, accepted: 0, lateAccept: 0 },
        ]),
      );
    });

    it('judges late-ready from the acceptance, not the payment (seller accept flow)', async () => {
      class AcceptanceOn extends ConfigOrderingPolicy {
        override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
          const rules = await super.acceptanceRules(c);
          return rules === null ? null : { ...rules, enabled: true };
        }
      }
      deps = {
        ...deps,
        policy: new AcceptanceOn(
          markets,
          new FixedServiceAreaReader(testAreas),
          testAcceptance,
          testPickupDays(markets),
          testPaymentWindow,
        ),
      };
      atWork(deps.sellerZones);
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      const idOf = (sellerId: Id<'Seller'>) =>
        orders.rows.get(order.id)!.sellerOrders.find((s) => s.sellerId === sellerId)!.id;
      const sellerA = sellerCtx(SELLER_A, 0x71);
      const sellerB = sellerCtx(SELLER_B, 0x72);
      try {
        // Both accept 50 minutes after payment (60 minutes to get ready); A is ready 40 minutes
        // later, 90 after payment: on time from its acceptance. B is ready 70 minutes later: late.
        clock.advance(Temporal.Duration.from({ minutes: 50 }));
        for (const [context, sellerId] of [
          [sellerA, SELLER_A],
          [sellerB, SELLER_B],
        ] as const) {
          const accepted = await new SellerAcceptOrder(gate, deps).execute(context, {
            sellerOrderId: idOf(sellerId),
          });
          expect(accepted.ok).toBe(true);
        }
        clock.advance(Temporal.Duration.from({ minutes: 40 }));
        const a = await new SellerMarkOrderReady(gate, deps).execute(sellerA, {
          sellerOrderId: idOf(SELLER_A),
        });
        expect(a.ok).toBe(true);
        clock.advance(Temporal.Duration.from({ minutes: 30 }));
        const b = await new SellerMarkOrderReady(gate, deps).execute(sellerB, {
          sellerOrderId: idOf(SELLER_B),
        });
        expect(b.ok).toBe(true);

        const wide = [windowOf(1, 5)];
        expect(await counts({ sellerId: SELLER_A, windows: wide })).toEqual(
          ok([{ paid: 1, ready: 1, lateReady: 0, accepted: 1, lateAccept: 1 }]),
        );
        expect(await counts({ sellerId: SELLER_B, windows: wide })).toEqual(
          ok([{ paid: 1, ready: 1, lateReady: 1, accepted: 1, lateAccept: 1 }]),
        );
      } finally {
        clock.set(T0);
      }
    });

    it('counts nothing for a seller without orders and for a window before the order', async () => {
      const order = await placed();
      await confirm(order.id);
      const other = await counts({ sellerId: id<'Seller'>(0x99), windows: [windowOf(1, 5)] });
      const before = await counts({
        sellerId: SELLER_A,
        windows: [
          { from: T0.subtract({ hours: 10 }).toString(), to: T0.subtract({ hours: 5 }).toString() },
        ],
      });
      expect(other.ok && other.value[0]).toMatchObject({ paid: 0, ready: 0, lateReady: 0 });
      expect(before.ok && before.value[0]).toMatchObject({ paid: 0, ready: 0, lateReady: 0 });
    });

    it('is for the system only and refuses bad windows', async () => {
      expect((await counts({ sellerId: SELLER_A, windows: [windowOf(1, 1)] }, anonymous)).ok).toBe(
        false,
      );
      for (const windows of [
        [],
        'x',
        [{ from: 'nope', to: T0.toString() }],
        [{ from: T0.toString(), to: T0.toString() }],
        Array.from({ length: 9 }, () => windowOf(1, 1)),
      ]) {
        expect(await counts({ sellerId: SELLER_A, windows })).toEqual(
          err({ code: 'validation.failed' }),
        );
      }
      expect(await counts({ sellerId: 'not-an-id', windows: [windowOf(1, 1)] })).toEqual(
        err({ code: 'validation.failed' }),
      );
    });
  });

  describe('seller fulfilment', () => {
    const sellerOf = (sellerId: Id<'Seller'>, n = 0x71) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: id<'Account'>(n),
          sessionId: id<'Session'>(n + 0x100),
          sellerId,
        }),
        `order-seller-${n}`,
      );
    const sellerA = sellerOf(SELLER_A);
    const sellerB = sellerOf(SELLER_B, 0x72);
    const list = (context: CallContext, input = {}) =>
      sellerListOrders(gate, deps).execute(context, input);
    const ready = (context: CallContext, sellerOrderId: string) =>
      new SellerMarkOrderReady(gate, deps).execute(context, { sellerOrderId });
    /** The tracking reference the carrier gives a seller order in these tests. */
    const trackingOf = (sellerOrderId: string) => `DRIVE-${sellerOrderId.slice(-6)}`;
    let progressN = 0x40;
    /**
     * The carrier picks the parcel up: the platform records the shipment from the carrier's
     * progress (the seller never ships). Answers the seller's view of the seller order.
     */
    const ship = async (context: CallContext, sellerOrderId: string) => {
      const order = [...orders.rows.values()].find((o) =>
        o.sellerOrders.some((s) => s.id === sellerOrderId),
      );
      if (order !== undefined) {
        shipping.carrierShipments.set(sellerOrderId, {
          sellerOrderId: sellerOrderId as Id<'SellerOrder'>,
          carrierName: 'Mondapac Drive',
          trackingRef: trackingOf(sellerOrderId),
          trackingUrl: null,
          progress: 'picked-up',
        });
        progressN += 1;
        await new RecordCarrierProgress(gate, deps).execute(system, {
          delivery: {
            eventId: id<'event'>(0xf00 + progressN),
            subscriber: 'ordering.record-carrier-progress',
            attempt: 1,
          },
          orderId: order.id,
          sellerOrderId,
        });
      }
      return new SellerViewOrder(gate, deps).execute(context, { sellerOrderId });
    };
    const deliver = (context: CallContext, sellerOrderId: string) =>
      new SellerDeliverOrder(gate, deps).execute(context, { sellerOrderId });
    const sellerOrderIdOf = (orderId: string, sellerId: Id<'Seller'>) =>
      orders.rows.get(orderId)!.sellerOrders.find((s) => s.sellerId === sellerId)!.id;

    /** A paid order of both sellers. */
    const paid = async () => {
      const order = await placed();
      const confirmed = await confirm(order.id);
      expect(confirmed).toEqual(ok('confirmed'));
      return order;
    };

    it('finds a seller order by its own id or its order id, exactly, and refuses other text', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);

      const byOwnId = await list(sellerA, { q: sellerOrderId.toUpperCase() });
      const byOrderId = await list(sellerA, { q: order.id });
      const unknown = await list(sellerA, { q: '01990000-0000-7000-8000-0000000000ff' });
      const text = await list(sellerA, { q: 'rice' });

      expect(byOwnId.ok && byOwnId.value.sellerOrders.map((o) => o.sellerOrderId)).toEqual([
        sellerOrderId,
      ]);
      expect(byOrderId.ok && byOrderId.value.sellerOrders).toHaveLength(1);
      expect(unknown.ok && unknown.value.sellerOrders).toEqual([]);
      expect(text).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'q', code: 'format' }] },
      });
    });

    it('names the row actions from the order state and the caller’s keys', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);

      const waiting = await list(sellerA, {});
      await ship(sellerA, sellerOrderId);
      const shipped = await list(sellerA, {});

      expect(waiting.ok && waiting.value.sellerOrders[0]!.actions).toEqual([
        'open',
        'packing-slip',
        'copy-number',
        'ready',
        'report-unavailable',
      ]);
      expect(shipped.ok && shipped.value.sellerOrders[0]!.actions).toEqual([
        'open',
        'packing-slip',
        'copy-number',
        'mark-delivered',
      ]);
    });

    it('never lets another seller find an order through q', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);

      const byOther = await list(sellerB, { q: sellerOrderId, page: 1 });
      const byOtherOrder = await list(sellerB, { q: order.id });

      expect(byOther.ok && [byOther.value.sellerOrders, byOther.value.paging?.total]).toEqual([
        [],
        0,
      ]);
      // The order id finds only seller B's own part of the order, never seller A's.
      expect(
        byOtherOrder.ok && byOtherOrder.value.sellerOrders.map((o) => o.sellerOrderId),
      ).toEqual([sellerOrderIdOf(order.id, SELLER_B)]);
    });

    it('answers Previous and Next without a total', async () => {
      const order = await paid();
      await ship(sellerA, sellerOrderIdOf(order.id, SELLER_A));

      const first = await list(sellerA, { page: 1, pageSize: 1, paging: 'prev-next' });
      const bad = await list(sellerA, { page: 1, paging: 'infinite' });
      const stray = await list(sellerA, { paging: 'pages' });

      expect(first.ok && first.value.paging).toEqual({
        mode: 'prev-next',
        total: null,
        page: 1,
        pageSize: 1,
        hasNext: false,
      });
      expect(bad.ok).toBe(false);
      expect(stray.ok).toBe(false);
    });

    it('filters by fulfilment step and refuses an unknown one', async () => {
      const order = await paid();
      await ship(sellerA, sellerOrderIdOf(order.id, SELLER_A));

      const shipped = await list(sellerA, { status: 'shipped' });
      const toShip = await list(sellerA, { status: 'to-ship' });
      const bad = await list(sellerA, { status: 'cancelled' });

      expect(shipped.ok && shipped.value.sellerOrders.map((s) => s.fulfilment)).toEqual([
        'shipped',
      ]);
      expect(toShip.ok && toShip.value.sellerOrders).toEqual([]);
      // The counts are the shop's whole set, whatever the filter.
      expect(toShip.ok && toShip.value.counts).toEqual({
        toShip: 0,
        awaitingAcceptance: 0,
        preparing: 0,
        ready: 0,
        cancelled: 0,
        shipped: 1,
        delivered: 0,
      });
      expect(bad).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'status', code: 'value' }] },
      });
    });

    describe('export', () => {
      const exportOf = (context: CallContext, input: unknown = {}) =>
        new SellerExportOrders(gate, deps).execute(context, input);

      it("writes the seller's own paid orders and no buyer data", async () => {
        const order = await paid();
        const mine = sellerOrderIdOf(order.id, SELLER_A);
        const theirs = sellerOrderIdOf(order.id, SELLER_B);

        const exported = await exportOf(sellerA, { status: 'to-ship' });
        if (!exported.ok) throw new Error('export failed');
        const text = await textOf(exported.value.chunks);

        expect(exported.value.filename).toMatch(/^seller-orders-\d{4}-\d{2}-\d{2}\.csv$/);
        expect(text.startsWith('\uFEFFSeller order,Order,Paid at,Fulfilment,')).toBe(true);
        // References as the seller sees them in the list, not internal ids (BUG-F05).
        const state = orders.rows.get(order.id)!;
        const reference = formatOrderReference(state.reference);
        const position = (sellerId: Id<'Seller'>) =>
          state.sellerOrders.find((s) => s.sellerId === sellerId)!.position;
        expect(text).toContain(`${reference}-${position(SELLER_A)},${reference},`);
        expect(text).not.toContain(`${reference}-${position(SELLER_B)}`);
        expect(text).not.toContain(mine);
        expect(text).not.toContain(theirs);
        expect(text.split('\r\n').filter((line) => line !== '')).toHaveLength(2);
        expect(text).not.toMatch(/@|shipTo|recipient/i);
      });

      it('follows the fulfilment step filter and refuses an unknown key', async () => {
        const order = await paid();
        await ship(sellerA, sellerOrderIdOf(order.id, SELLER_A));

        const shipped = await exportOf(sellerA, { status: 'shipped' });
        const toShip = await exportOf(sellerA, { status: 'to-ship' });
        if (!shipped.ok || !toShip.ok) throw new Error('export failed');
        expect((await textOf(shipped.value.chunks)).split('\r\n').filter(Boolean)).toHaveLength(2);
        expect((await textOf(toShip.value.chunks)).split('\r\n').filter(Boolean)).toHaveLength(1);
        expect(await exportOf(sellerA, { sellerId: SELLER_B })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'unknown' }] }),
        );
      });

      it('writes the chosen columns after the fixed ones, as CSV or XLSX', async () => {
        await paid();
        const csv = await exportOf(sellerA, { columns: 'total,carrier' });
        if (!csv.ok) throw new Error('export failed');
        const head = (await textOf(csv.value.chunks)).replace('\uFEFF', '').split('\r\n')[0];
        expect(head).toBe('Seller order,Order,Paid at,Fulfilment,Total,Carrier');

        const sheet = await exportOf(sellerA, { format: 'xlsx' });
        if (!sheet.ok) throw new Error('export failed');
        expect(sheet.value.filename).toMatch(/\.xlsx$/);
        expect(sheet.value.contentType).toContain('spreadsheetml');
        expect(await exportOf(sellerA, { columns: 'buyer' })).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'columns', code: 'value' }] }),
        );
      });

      it('exports exactly the selected seller orders and refuses one that is not the seller’s', async () => {
        const first = await paid();
        const mine = sellerOrderIdOf(first.id, SELLER_A);
        const theirs = sellerOrderIdOf(first.id, SELLER_B);
        const picked = await exportOf(sellerA, { ids: mine });
        if (!picked.ok) throw new Error('export failed');
        const text = await textOf(picked.value.chunks);
        const reference = formatOrderReference(orders.rows.get(first.id)!.reference);
        const position = orders.rows
          .get(first.id)!
          .sellerOrders.find((s) => s.id === mine)!.position;
        expect(text).toContain(`\r\n${reference}-${position},${reference},`);
        expect(text.split('\r\n').filter(Boolean)).toHaveLength(2);
        expect(await exportOf(sellerA, { ids: `${mine},${theirs}` })).toEqual(
          err({ code: 'ordering.seller-order-not-found' }),
        );
      });

      it('is for a seller only', async () => {
        expect(await exportOf(customer)).toMatchObject({
          ok: false,
          error: { code: 'access.denied' },
        });
      });
    });

    describe('page mode', () => {
      const refused = (fields: { path: string; code: string }[]) => ({
        ok: false,
        error: { code: 'validation.failed', fields },
      });

      it('answers an offset page with the total of the filter and no cursor', async () => {
        const order = await paid();
        await ship(sellerA, sellerOrderIdOf(order.id, SELLER_A));

        const first = await list(sellerA, {
          page: 1,
          pageSize: 10,
          sort: 'total',
          direction: 'asc',
        });
        const shipped = await list(sellerA, { page: 1, status: 'shipped' });
        const toShip = await list(sellerA, { page: 1, status: 'to-ship' });
        const beyond = await list(sellerA, { page: 2, pageSize: 10 });

        expect(first.ok && first.value.paging).toEqual({
          mode: 'pages',
          total: 1,
          page: 1,
          pageSize: 10,
          hasNext: false,
        });
        expect(first.ok && first.value.nextCursor).toBeNull();
        expect(shipped.ok && shipped.value.sellerOrders).toHaveLength(1);
        expect(toShip.ok && toShip.value.paging?.total).toBe(0);
        expect(beyond.ok && beyond.value.sellerOrders).toEqual([]);
        expect(beyond.ok && beyond.value.paging).toEqual({
          mode: 'pages',
          total: 1,
          page: 2,
          pageSize: 10,
          hasNext: false,
        });
      });

      it('keeps the cursor page free of paging and refuses stray or deep params', async () => {
        await paid();

        const cursorMode = await list(sellerA, {});
        expect(cursorMode.ok && cursorMode.value.paging).toBeNull();
        expect(await list(sellerA, { sort: 'total' })).toEqual(
          refused([{ path: 'sort', code: 'needs-page' }]),
        );
        expect(await list(sellerA, { page: 40_000, pageSize: 25 })).toMatchObject({ ok: true });
        expect(await list(sellerA, { page: 40_001, pageSize: 25 })).toEqual(
          refused([{ path: 'page', code: 'too-deep' }]),
        );
        expect(await list(sellerA, { page: 0 })).toEqual(
          refused([{ path: 'page', code: 'range' }]),
        );
        expect(await list(sellerA, { page: 1, sort: 'created' })).toEqual(
          refused([{ path: 'sort', code: 'value' }]),
        );
        expect(await list(sellerA, { page: 1, pageSize: 101 })).toEqual(
          refused([{ path: 'pageSize', code: 'range' }]),
        );
        expect(await list(sellerA, { page: 1, direction: 'up' })).toEqual(
          refused([{ path: 'direction', code: 'value' }]),
        );
        // A page number and a cursor (or a limit) are two ways to say where to start.
        expect(
          await list(sellerA, {
            page: 2,
            cursor: encodeSellerCursor(T0, id<'SellerOrder'>(1)),
            limit: 10,
          }),
        ).toEqual(
          refused([
            { path: 'cursor', code: 'with-page' },
            { path: 'limit', code: 'with-page' },
          ]),
        );
        expect(await list(sellerA, { page: 1, cursor: 'nope' })).toEqual(
          refused([{ path: 'cursor', code: 'format' }]),
        );
      });

      it('counts only the shop itself, and takes the day range in cursor mode too', async () => {
        await paid();

        const mine = await list(sellerA, { page: 1 });
        const other = await list(sellerB, { page: 1 });
        const cursorModeIn = await list(sellerA, { from: '2000-01-01T00:00:00Z' });
        const cursorModeOut = await list(sellerA, { from: '2999-01-01T00:00:00Z' });

        expect(mine.ok && mine.value.paging?.total).toBe(1);
        expect(other.ok && other.value.paging?.total).toBe(1);
        expect(mine.ok && other.ok && mine.value.sellerOrders[0]!.sellerOrderId).not.toBe(
          other.ok && other.value.sellerOrders[0]!.sellerOrderId,
        );
        expect(cursorModeIn.ok && cursorModeIn.value.sellerOrders).toHaveLength(1);
        expect(cursorModeIn.ok && cursorModeIn.value.paging).toBeNull();
        expect(cursorModeOut.ok && cursorModeOut.value.sellerOrders).toEqual([]);
      });

      it('filters by payment time and refuses a backwards or malformed range', async () => {
        await paid();
        const far = '2999-01-01T00:00:00Z';

        const before = await list(sellerA, { page: 1, to: '2000-01-01T00:00:00Z' });
        const after = await list(sellerA, { page: 1, from: far });
        const inside = await list(sellerA, {
          page: 1,
          from: '2000-01-01T00:00:00Z',
          to: far,
        });

        expect(before.ok && before.value.paging?.total).toBe(0);
        expect(after.ok && after.value.paging?.total).toBe(0);
        expect(inside.ok && inside.value.paging?.total).toBe(1);
        expect(await list(sellerA, { from: far, to: '2000-01-01T00:00:00Z' })).toEqual(
          refused([{ path: 'to', code: 'range' }]),
        );
        expect(await list(sellerA, { from: 'yesterday' })).toEqual(
          refused([{ path: 'from', code: 'format' }]),
        );
      });
    });

    it('names the lines of the list, the detail and each step, with one call per page', async () => {
      const order = await paid();
      labels.label({ offerId: OFFER_1, variantId: VARIANT }, 'Lamb mince', '500 g');
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);

      const page = await list(sellerA);
      const view = await new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId });
      const shipped = await ship(sellerA, sellerOrderId);
      const delivered = await deliver(sellerA, sellerOrderId);

      for (const answer of [
        page.ok ? page.value.sellerOrders[0] : undefined,
        view.ok ? view.value : undefined,
        shipped.ok ? shipped.value : undefined,
        delivered.ok ? delivered.value : undefined,
      ]) {
        expect(answer?.lines.find((l) => l.offerId === OFFER_1)).toMatchObject({
          productName: 'Lamb mince',
          variantLabel: '500 g',
        });
        expect(answer?.lines.find((l) => l.offerId === OFFER_3)).toMatchObject({
          productName: null,
          variantLabel: null,
        });
      }
      // Two distinct units of seller A, asked once per answer; never a store or a customer's
      // name. One order's page also asks customers for the shop's code of its one customer.
      const units = { lookup: 'units', count: 2 };
      const customer = { lookup: 'seller-customers', count: 1 };
      expect(labels.calls).toEqual([units, units, customer, units, customer, units, customer]);
    });

    it('never gives the seller the delivery address: code and first name only (2026-11-17)', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      labels.sellerCustomers.set(`${SELLER_A}:${order.accountId}`, {
        code: 'K7QM-2XTR',
        firstName: 'Sara',
      });
      // Another shop's code for the same customer never reaches seller A.
      labels.sellerCustomers.set(`${SELLER_B}:${order.accountId}`, {
        code: 'ZZZZ-9999',
        firstName: 'Sara',
      });

      const page = await list(sellerA);
      const view = await new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId });
      const shipped = await ship(sellerA, sellerOrderId);
      const delivered = await deliver(sellerA, sellerOrderId);

      for (const answer of [view, shipped, delivered]) {
        expect(answer.ok && 'shipTo' in answer.value).toBe(false);
        expect(answer.ok && answer.value.customer).toEqual({
          code: 'K7QM-2XTR',
          firstName: 'Sara',
        });
        const text = JSON.stringify(answer.ok && answer.value, (_k, v: unknown) =>
          typeof v === 'bigint' ? v.toString() : v,
        );
        for (const secret of [TEST_DELIVERY_ADDRESS.line1, TEST_DELIVERY_ADDRESS.phone, 'ZZZZ']) {
          expect(text).not.toContain(secret);
        }
      }
      // The list carries no address, and the seller's answer never names the customer's account.
      expect(page.ok && 'shipTo' in page.value.sellerOrders[0]!).toBe(false);
      expect(view.ok && 'accountId' in view.value).toBe(false);
    });

    it('stops showing the seller the address 30 days after delivery, not the buyer (2026-11-14)', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      const view = () => new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId });
      // Whether the view opened the sealed details (for the customer's note): the retention rule.
      const shipTo = async () => {
        const before = shipToCipher.opened;
        const answer = await view();
        if (!answer.ok) throw new Error('seller view failed');
        expect('shipTo' in answer.value).toBe(false);
        return shipToCipher.opened > before;
      };
      const admin = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'order-retain-abcd',
      );
      try {
        // Before delivery: paid long ago, then shipped but not delivered.
        clock.advance(Temporal.Duration.from({ hours: 24 * 400 }));
        expect(await shipTo()).toBe(true);
        const shipped = await ship(sellerA, sellerOrderId);
        expect(shipped.ok && shipped.value.deliveredAt).toBeNull();
        expect(shipped.ok && 'shipTo' in shipped.value).toBe(false);
        // Shipped 59 days ago, not delivered: still inside the 60-day limit.
        clock.advance(Temporal.Duration.from({ hours: 24 * 59 }));
        expect(await shipTo()).toBe(true);

        const delivered = await deliver(sellerA, sellerOrderId);
        expect(delivered.ok && delivered.value.deliveredAt).toEqual(clock.now());
        expect(delivered.ok && 'shipTo' in delivered.value).toBe(false);

        // 29 days 23 hours after delivery: still shown.
        clock.advance(Temporal.Duration.from({ hours: 30 * 24 - 1 }));
        expect(await shipTo()).toBe(true);
        // Exactly 30 days after delivery: withheld, and the address is not even opened.
        clock.advance(Temporal.Duration.from({ hours: 1 }));
        const openedBefore = shipToCipher.opened;
        expect(await shipTo()).toBe(false);
        expect(shipToCipher.opened).toBe(openedBefore);
        const later = await view();
        expect(later.ok && later.value.fulfilment).toBe('delivered');

        // The buyer's own view still has it; the admin view (which never carried it) still answers.
        const own = await new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
        expect(own.ok && own.value.shipTo).toEqual(TEST_DELIVERY_ADDRESS);
        const any = await new AdminViewOrder(gate, deps).execute(admin, { orderId: order.id });
        expect(any.ok && any.value.sellerOrders.find((s) => s.sellerId === SELLER_A)).toMatchObject(
          { fulfilment: 'delivered' },
        );
      } finally {
        clock.set(T0);
      }
    });

    it('withholds the address 60 days after a shipment that was never delivered (2026-11-15)', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      // Whether the view opened the sealed details (for the customer's note): the retention rule.
      const shipTo = async () => {
        const before = shipToCipher.opened;
        const answer = await new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId });
        if (!answer.ok) throw new Error('seller view failed');
        expect('shipTo' in answer.value).toBe(false);
        return shipToCipher.opened > before;
      };
      try {
        clock.advance(Temporal.Duration.from({ hours: 5 }));
        const shipped = await ship(sellerA, sellerOrderId);
        const shippedAt = clock.now();
        expect(shipped.ok && shipped.value.shippedAt).toEqual(shippedAt);
        expect(shipped.ok && shipped.value.deliveredAt).toBeNull();

        clock.set(shippedAt.add({ hours: 60 * 24 - 1 }));
        expect(await shipTo()).toBe(true);
        clock.set(shippedAt.add({ hours: 60 * 24 }));
        expect(await shipTo()).toBe(false);
        // The buyer still sees it.
        const own = await new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
        expect(own.ok && own.value.shipTo).toEqual(TEST_DELIVERY_ADDRESS);
      } finally {
        clock.set(T0);
      }
    });

    it('withholds the address, unopened, when the refunds cannot be read (fail closed)', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      let refundsRead = false;
      const inner = deps.unitOfWork;
      deps = {
        ...deps,
        refunds: Object.assign(Object.create(NO_REFUNDS) as RefundRepository, {
          listOfSellerOrder: () => {
            refundsRead = true;
            return Promise.resolve([]);
          },
        }),
        // The unit that reads the refunds answers a failure; every other unit runs as usual.
        unitOfWork: Object.assign(Object.create(inner) as typeof inner, {
          run: async (...args: Parameters<typeof inner.run>) => {
            refundsRead = false;
            const result = await inner.run(...args);
            return refundsRead ? err({ code: 'unit.failed' }) : result;
          },
        }),
      };
      const openedBefore = shipToCipher.opened;

      const view = await new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId });

      expect(view.ok && view.value.buyerNote).toBeNull();
      expect(view.ok && view.value.refunds).toEqual([]);
      expect(shipToCipher.opened).toBe(openedBefore);
    });

    it('withholds the address at once when every unit is refunded, not for a partial refund', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      const lines = orders.rows
        .get(order.id)!
        .lines.filter((l) => l.sellerOrderId === sellerOrderId);
      expect(lines.length).toBeGreaterThan(0);
      let listed: Refund[] = [];
      deps = {
        ...deps,
        refunds: Object.assign(Object.create(NO_REFUNDS) as RefundRepository, {
          listOfSellerOrder: () => Promise.resolve(listed),
        }),
      };
      const refundOf = (
        n: number,
        state: Refund['state'],
        units: readonly { line: (typeof lines)[number]; quantity: number }[],
      ): Refund => ({
        id: id<'Refund'>(0x7700 + n),
        orderId: order.id,
        sellerOrderId,
        sellerId: SELLER_A,
        currency,
        gross: 100n,
        credit: 0n,
        tax: 0n,
        shipping: null,
        reason: 'damaged',
        lossBearer: 'seller',
        lossReasonCode: null,
        actor: { population: 'admin', accountId: id<'Account'>(0xad) },
        state,
        stripeIdempotencyKey: `r-${n}`,
        stripeRefundId: null,
        cardSettledAt: null,
        attempts: 0,
        requestedAt: T0,
        settledAt: null,
        lines: units.map(({ line, quantity }) => ({
          orderLineId: line.id,
          quantity,
          lineQuantity: line.quantity,
          unitsBefore: 0,
          gross: 100n,
          tax: 0n,
          taxRateBps: 0,
          taxInclusive: true,
        })),
      });
      // Whether the view opened the sealed details (for the customer's note): the retention rule.
      const shipTo = async () => {
        const before = shipToCipher.opened;
        const answer = await new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId });
        if (!answer.ok) throw new Error('seller view failed');
        expect('shipTo' in answer.value).toBe(false);
        return shipToCipher.opened > before;
      };

      // One unit of the first line only: still something to send.
      listed = [refundOf(1, 'succeeded', [{ line: lines[0]!, quantity: 1 }])];
      expect(await shipTo()).toBe(true);
      // Every unit, but by a refund that failed: nothing went back.
      const all = lines.map((line) => ({ line, quantity: line.quantity }));
      listed = [refundOf(2, 'failed', all)];
      expect(await shipTo()).toBe(true);
      // Every unit by refunds not failed (one still pending): withheld at once, not opened.
      listed = [refundOf(3, 'pending', all)];
      const openedBefore = shipToCipher.opened;
      expect(await shipTo()).toBe(false);
      expect(shipToCipher.opened).toBe(openedBefore);
      // The buyer still sees it.
      const own = await new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
      expect(own.ok && own.value.shipTo).toEqual(TEST_DELIVERY_ADDRESS);
    });

    it('still marks ready, with null names, when the name lookup fails', async () => {
      const order = await paid();
      labels.fail.add('units');

      const done = await ready(sellerA, sellerOrderIdOf(order.id, SELLER_A));

      expect(done.ok && done.value.readyAt).toEqual(T0);
      expect(done.ok && done.value.lines.every((l) => l.productName === null)).toBe(true);
    });

    it('shows a seller only its own paid orders, and nothing before payment', async () => {
      const order = await placed();
      const before = await list(sellerA);
      expect(before.ok && before.value.sellerOrders).toEqual([]);

      await confirm(order.id);
      const a = await list(sellerA);
      const b = await list(sellerB);

      expect(a.ok && a.value.sellerOrders).toHaveLength(1);
      expect(a.ok && a.value.sellerOrders[0]).toMatchObject({
        orderId: order.id,
        sellerId: SELLER_A,
        fulfilment: 'to-ship',
        shipping: money(500n, currency),
        total: money(2599n, currency),
      });
      expect(a.ok && a.value.sellerOrders[0]!.lines).toHaveLength(2);
      expect(b.ok && b.value.sellerOrders[0]).toMatchObject({
        sellerId: SELLER_B,
        shipping: money(0n, currency),
      });
    });

    it('pages by payment time with an opaque cursor and refuses a malformed one', async () => {
      await paid();
      const page = await list(sellerA, { limit: 1 });
      expect(page.ok && page.value.nextCursor).toBeNull();

      expect(await list(sellerA, { cursor: 'nope' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'cursor', code: 'format' }] },
      });
      expect(await list(sellerA, { limit: 0 })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('writes one seller-order-ready event with ids only, and none for a refusal', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      written.length = 0;

      expect(await ready(sellerB, sellerOrderId)).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );
      expect(await ready(sellerA, 'not-an-id')).toMatchObject({ ok: false });
      expect(written).toEqual([]);

      const first = await ready(sellerA, sellerOrderId);
      expect(first.ok && first.value).toMatchObject({ readyAt: T0, fulfilment: 'to-ship' });
      // A repeat is idempotent: the same state, no second event.
      const again = await ready(sellerA, sellerOrderId);
      expect(again.ok && again.value.readyAt).toEqual(T0);
      expect(written).toHaveLength(1);
      expect(written[0]).toMatchObject({ type: 'ordering.seller-order-ready.v1' });
      expect(written[0]!.payload).toEqual({
        orderId: order.id,
        sellerOrderId,
        sellerId: SELLER_A,
      });
      expect(JSON.stringify(written[0]!.payload)).not.toMatch(/@|Street|Aisha/);
      // The other seller's part is untouched.
      expect(orders.rows.get(order.id)!.sellerOrders.map((s) => s.readyAt)).toEqual([T0, null]);
    });

    it('refuses ready once the order has shipped, and keeps the seller out of the method', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      await ship(sellerA, sellerOrderId);
      written.length = 0;

      expect(await ready(sellerA, sellerOrderId)).toEqual(
        err({ code: 'ordering.fulfilment-conflict' }),
      );
      expect(written).toEqual([]);
      // The request carries nothing but the id: a method or provider from the seller is ignored.
      expect(
        await new SellerMarkOrderReady(gate, deps).execute(sellerB, {
          sellerOrderId: sellerOrderIdOf(order.id, SELLER_B),
          deliveryMethod: 'pickup',
          carrier: 'Own courier',
        } as never),
      ).toMatchObject({ ok: true, value: { deliveryMethod: 'instant' } });
    });

    it('rolls ready back as a conflict when the outbox refuses the event', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      deps = {
        ...deps,
        outbox: { append: () => Promise.reject(new OutboxWriteRefusedError('payload-invalid')) },
      };
      // The unit rolls back with the refusal (the real unit commits nothing on err).
      const before = new Map(orders.rows);
      deps = {
        ...deps,
        unitOfWork: {
          run: async (market, work, options) => {
            const result = await new FakeUnitOfWork().run(market, work, options);
            if (!result.ok) {
              orders.rows.clear();
              for (const [key, row] of before) orders.rows.set(key, row);
            }
            return result;
          },
        } as OrderingDependencies['unitOfWork'],
      };
      expect(await ready(sellerA, sellerOrderId)).toEqual(
        err({ code: 'ordering.fulfilment-conflict' }),
      );
      const stored = orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === sellerOrderId)!;
      expect(stored.readyAt).toBeNull();
    });

    describe('shipment-notice', () => {
      const notice = (context: CallContext, input: unknown) =>
        new ShipmentNoticeQuery(gate, deps).execute(context, input as never);
      const other = code === 'AU' ? 'ZZ' : 'AU';

      it('is for the system actor only and reads nothing for anyone else', async () => {
        const order = await paid();
        const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, sellerOrderId);
        let reads = 0;
        const findById = orders.findById.bind(orders);
        orders.findById = (...args) => {
          reads += 1;
          return findById(...args);
        };
        for (const context of [sellerA, customer, anonymous]) {
          expect(await notice(context, { orderId: order.id, sellerOrderId })).toEqual(
            err({ code: 'access.denied' }),
          );
        }
        expect(reads).toBe(0);
      });

      it('answers the carrier and tracking number, and exactly that', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const b = sellerOrderIdOf(order.id, SELLER_B);
        await ship(sellerA, a);
        await ship(sellerB, b);

        expect(await notice(system, { orderId: order.id, sellerOrderId: a })).toEqual(
          ok({
            orderId: order.id,
            reference: formatOrderReference(order.reference),
            accountId: order.accountId,
            sellerOrderId: a,
            carrier: 'Mondapac Drive',
            trackingRef: trackingOf(a),
            trackingUrl: null,
          }),
        );
        expect(await notice(system, { orderId: order.id, sellerOrderId: b })).toEqual(
          ok({
            orderId: order.id,
            reference: formatOrderReference(order.reference),
            accountId: order.accountId,
            sellerOrderId: b,
            carrier: 'Mondapac Drive',
            trackingRef: trackingOf(b),
            trackingUrl: null,
          }),
        );
      });

      it('adds the fleet tracking link to the notice only when it is https, and survives shipping being down', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const b = sellerOrderIdOf(order.id, SELLER_B);
        await ship(sellerA, a);
        await ship(sellerB, b);
        const shipmentA = shipping.carrierShipments.get(a)!;
        shipping.carrierShipments.set(a, {
          ...shipmentA,
          trackingUrl: 'https://track.example.com/d/1',
        });
        shipping.carrierShipments.set(b, {
          ...shipping.carrierShipments.get(b)!,
          trackingUrl: 'http://track.example.com/d/2',
        });

        const withLink = await notice(system, { orderId: order.id, sellerOrderId: a });
        const insecure = await notice(system, { orderId: order.id, sellerOrderId: b });
        shipping.carrierDown = true;
        const down = await notice(system, { orderId: order.id, sellerOrderId: a });

        expect(withLink.ok && withLink.value.trackingUrl).toBe('https://track.example.com/d/1');
        expect(insecure.ok && insecure.value.trackingUrl).toBeNull();
        expect(down.ok && down.value.trackingUrl).toBeNull();
        expect(down.ok && down.value.trackingRef).toBe(trackingOf(a));
      });

      it("shows the buyer the tracking link of a shipped part, to the buyer's own order only", async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, a);
        shipping.trackingLinks.set(a, 'https://track.example.com/d/1');
        shipping.trackingLinks.set(
          sellerOrderIdOf(order.id, SELLER_B),
          'https://track.example.com/d/unshipped',
        );
        const view = (context: CallContext) =>
          new ViewOrder(gate, deps).execute(context, { orderId: order.id });

        const own = await view(customer);
        expect(own.ok && own.value.trackingLinks).toEqual([
          { sellerOrderId: a, sellerId: SELLER_A, url: 'https://track.example.com/d/1' },
        ]);
        // Shipping is asked about this order too, so it can check ownership itself.
        expect(shipping.trackingOrderIds).toEqual([order.id]);
        // Another customer's read of this order is not found, and asks shipping for nothing.
        const asked: string[][] = [];
        const original = shipping.carrierTrackingLinks.bind(shipping);
        shipping.carrierTrackingLinks = (c, orderId, ids) => {
          asked.push([...ids]);
          return original(c, orderId, ids);
        };
        const stranger = await view(customerOf(id<'Account'>(0x999)));
        expect(stranger.ok).toBe(false);
        expect(asked).toEqual([]);
      });

      it('shows a late delivery to its buyer and its seller, before and after the pickup', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const delay = {
          dueAt: T0.add({ hours: 1 }),
          estimatedArrivalAt: T0.add({ minutes: 85 }),
          lateMinutes: 25,
          zone: 'Pacific/Chatham',
        };
        shipping.delays.set(a, delay);
        const buyer = () => new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
        const seller = () => new SellerViewOrder(gate, deps).execute(sellerA, { sellerOrderId: a });

        await ship(sellerA, a);
        const own = await buyer();
        expect(own.ok && own.value.deliveryDelays).toEqual([
          { sellerOrderId: a, sellerId: SELLER_A, ...delay },
        ]);
        const shown = await seller();
        expect(shown.ok && shown.value.deliveryDelay).toEqual(delay);
        expect(shipping.delayReads.at(-1)).toEqual({
          population: 'seller',
          orderId: order.id,
          ids: [a],
        });

        // The page works without the courier's word.
        shipping.delaysDown = true;
        const [buyerDown, sellerDown] = [await buyer(), await seller()];
        expect(buyerDown.ok && buyerDown.value.deliveryDelays).toEqual([]);
        expect(sellerDown.ok && sellerDown.value.deliveryDelay).toBeNull();
      });

      it('shows no link when shipping is down or answers a link that is not https', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, a);
        const view = () => new ViewOrder(gate, deps).execute(customer, { orderId: order.id });

        shipping.trackingDown = true;
        const down = await view();
        shipping.trackingDown = false;
        shipping.trackingLinks.set(a, 'javascript:alert(1)');
        const unsafe = await view();

        expect(down.ok && down.value.trackingLinks).toEqual([]);
        expect(unsafe.ok && unsafe.value.trackingLinks).toEqual([]);
      });

      it('answers not-found for an unknown, foreign, unshipped or unpaid seller order', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const notFound = err({ code: 'ordering.order-not-found' });

        // Still to-ship.
        expect(await notice(system, { orderId: order.id, sellerOrderId: a })).toEqual(notFound);
        await ship(sellerA, a);
        // Unknown seller order id.
        expect(
          await notice(system, { orderId: order.id, sellerOrderId: id<'SellerOrder'>(0xdead) }),
        ).toEqual(notFound);
        // A seller order of another order.
        const second = await placed();
        expect(await notice(system, { orderId: second.id, sellerOrderId: a })).toEqual(notFound);
        // An order that is not confirmed.
        expect(
          await notice(system, {
            orderId: second.id,
            sellerOrderId: sellerOrderIdOf(second.id, SELLER_A),
          }),
        ).toEqual(notFound);
      });

      it('answers not-found for an order of the other Market', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, a);
        const otherSystem = testCallContext(
          testMarketContext(other, 'default'),
          'system',
          'order-0009-abcd',
        );
        // The store is keyed by Market: an order of this Market is invisible from the other.
        const own = orders.findById.bind(orders);
        orders.findById = (m, orderId) =>
          m.marketId === market.marketId ? own(m, orderId) : Promise.resolve(null);

        expect(await notice(otherSystem, { orderId: order.id, sellerOrderId: a })).toEqual(
          err({ code: 'ordering.order-not-found' }),
        );
      });

      it('refuses an invalid order id', async () => {
        for (const orderId of ['nope', 42, undefined]) {
          expect(await notice(system, { orderId, sellerOrderId: id<'SellerOrder'>(1) })).toEqual(
            err({ code: 'validation.failed' }),
          );
        }
      });
    });

    it('is shipped by the carrier once, then delivered once, in that order', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);

      const early = await deliver(sellerA, sellerOrderId);
      expect(early).toEqual(err({ code: 'ordering.fulfilment-conflict' }));

      const shipped = await ship(sellerA, sellerOrderId);
      expect(shipped.ok && shipped.value).toMatchObject({
        fulfilment: 'shipped',
        carrier: 'Mondapac Drive',
        trackingRef: trackingOf(sellerOrderId),
        shippedAt: T0,
        deliveredAt: null,
      });

      const delivered = await deliver(sellerA, sellerOrderId);
      expect(delivered.ok && delivered.value).toMatchObject({
        fulfilment: 'delivered',
        deliveredAt: T0,
      });
      expect(await deliver(sellerA, sellerOrderId)).toEqual(
        err({ code: 'ordering.fulfilment-conflict' }),
      );
      // The customer sees the same on the order, without any change to the other seller's part.
      const customerView = await new ViewOrder(gate, deps).execute(customer, {
        orderId: order.id,
      });
      expect(customerView.ok && customerView.value.sellerOrders.map((s) => s.fulfilment)).toEqual([
        'delivered',
        'to-ship',
      ]);
    });

    it("answers another shop's order exactly as an unknown id, and an unpaid one too", async () => {
      const unpaid = await placed();
      const unpaidId = sellerOrderIdOf(unpaid.id, SELLER_A);
      expect(await ready(sellerA, unpaidId)).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );

      await confirm(unpaid.id);
      expect(await ready(sellerB, unpaidId)).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );
      expect(await deliver(sellerB, unpaidId)).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );
      const view = new SellerViewOrder(gate, deps);
      expect(await view.execute(sellerB, { sellerOrderId: unpaidId })).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );
      expect(await view.execute(sellerB, { sellerOrderId: 'not-an-id' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      // Nothing changed for the owner.
      expect(orders.rows.get(unpaid.id)!.sellerOrders[0]!.fulfilment).toBe('to-ship');
    });

    it('refuses a customer, an anonymous caller and the system on the seller routes', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      for (const context of [customer, anonymous, system]) {
        expect((await list(context)).ok).toBe(false);
        expect((await ready(context, sellerOrderId)).ok).toBe(false);
        expect((await deliver(context, sellerOrderId)).ok).toBe(false);
      }
      expect(orders.rows.get(order.id)!.sellerOrders[0]!.fulfilment).toBe('to-ship');
    });

    it('tells inventory about a shipment through the worker, once, and retries a refusal', async () => {
      const order = await paid();
      const sellerOrderId = sellerOrderIdOf(order.id, SELLER_A);
      const record = () => new RecordShipments(gate, deps).execute(system, {});

      // Nothing shipped, nothing to record.
      expect(await record()).toEqual(ok({ recorded: 0, released: 0, failed: [] }));
      expect(inventory.shipped).toEqual([]);

      await ship(sellerA, sellerOrderId);
      inventory.shipmentFails = { code: 'conflict.retry' };
      const failed = await record();
      expect(failed).toEqual(
        ok({ recorded: 0, released: 0, failed: [{ sellerOrderId, code: 'conflict.retry' }] }),
      );

      inventory.shipmentFails = null;
      const done = await record();
      expect(done).toEqual(ok({ recorded: 1, released: 0, failed: [] }));
      const lineIds = orders.rows
        .get(order.id)!
        .lines.filter((l) => l.sellerOrderId === sellerOrderId)
        .map((l) => l.id);
      expect(inventory.shipped).toEqual(lineIds);

      // The seller order is marked, so the next run finds nothing.
      expect(await record()).toEqual(ok({ recorded: 0, released: 0, failed: [] }));
      expect(inventory.shipped).toEqual(lineIds);
      // Only the system actor may run it.
      expect(await new RecordShipments(gate, deps).execute(customer, {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    describe('the real-time carrier (SHP-02/03)', () => {
      /** Refund targets by seller order id; a seller order not listed has no refund. */
      const refundTargets = new Map<string, unknown>();
      beforeEach(() => {
        refundTargets.clear();
        deps = {
          ...deps,
          refunds: {
            findTarget: (_m: unknown, so: string) => Promise.resolve(refundTargets.get(so) ?? null),
            listOfSellerOrder: () => Promise.resolve([]),
          } as never,
        };
      });
      const delivery = (n: number, subscriber: string) => ({
        eventId: id<'event'>(0xe00 + n),
        subscriber,
        attempt: 1,
      });
      /**
       * The `seller-order-accepted` deliveries of every part of the order (one process: written at
       * payment too, while the Market accepts automatically), answered as one: the first refusal,
       * else `handled` when any part was handed over, `already-handled` when all were taken
       * before, else `not-applicable`.
       */
      const book = async (orderId: string, n = 1) => {
        const parts = orders.rows.get(orderId)?.sellerOrders ?? [];
        const answers = [];
        for (const [index, part] of parts.entries()) {
          const answer = await new BookAcceptedCarrierDelivery(gate, deps).execute(system, {
            delivery: delivery(n * 10 + index, 'ordering.book-accepted-carrier-delivery'),
            orderId,
            sellerOrderId: part.id,
          });
          if (!answer.ok) return answer;
          answers.push(answer.value.code);
        }
        if (answers.includes('ordering.carrier.handled')) {
          return ok({ code: 'ordering.carrier.handled' as const });
        }
        if (answers.length > 0 && answers.every((c) => c === 'ordering.carrier.already-handled')) {
          return ok({ code: 'ordering.carrier.already-handled' as const });
        }
        return ok({ code: 'ordering.carrier.not-applicable' as const });
      };
      const WINDOW_START = T0.add({ hours: 24 });
      const WINDOW_END = T0.add({ hours: 26 });
      const window = { windowStart: WINDOW_START.toString(), windowEnd: WINDOW_END.toString() };
      const methodsOf = (a: object, b: object = a) => ({ [SELLER_A]: a, [SELLER_B]: b });
      /** A paid order of both sellers, each with the given method (scheduled by default). */
      const paidWith = async (deliveryMethods: unknown) => {
        const result = await start(customer, { addressId: ADDRESS, deliveryMethods });
        if (!result.ok) throw new Error(`checkout failed: ${result.error.code}`);
        const order = orders.rows.get(result.value.orderId)!;
        const confirmed = await new ConfirmPayment(gate, deps).execute(system, {
          captured: false,
          attempt: 1,
          orderId: order.id,
          paymentIntentId: order.stripePaymentIntentId!,
          amount: order.total,
          card: { methodType: 'card', brand: 'visa' },
        });
        expect(confirmed).toEqual(ok('confirmed'));
        return order;
      };
      const paidScheduled = () => paidWith(methodsOf({ method: 'scheduled', ...window }));
      const progress = (orderId: string, sellerOrderId: string, n: number) =>
        new RecordCarrierProgress(gate, deps).execute(system, {
          delivery: delivery(n, 'ordering.record-carrier-progress'),
          orderId,
          sellerOrderId,
        });

      it('books each scheduled seller order accepted at payment, with the opened address and the window, once', async () => {
        const order = await paidScheduled();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        shipping.carrierBookings.set(a, ok('booked'));

        expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.handled' }));
        expect(shipping.carrierRequests.map((r) => r.sellerOrderId).sort()).toEqual(
          order.sellerOrders.map((s) => s.id).sort(),
        );
        expect(shipping.carrierRequests[0]).toMatchObject({
          orderId: order.id,
          service: {
            method: 'scheduled',
            window: { start: WINDOW_START.toString(), end: WINDOW_END.toString() },
          },
          dropoff: {
            contactName: 'Aisha Rahman',
            contactPhone: '0412345678',
            addressLines: ['12 Example Street', '', 'Sunnybank', 'QLD'],
            postcode: '4109',
            notes: 'Leave at the door',
          },
        });
        // The booking is noted on the seller order once (Shipments: Courier booked), for the part
        // shipping answered `booked` for.
        expect([...orders.courierBooked.keys()]).toEqual([a]);
        // The same delivery again changes nothing.
        expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.already-handled' }));
      });

      it('retries only a temporary carrier fault, and refuses a malformed order id', async () => {
        const order = await paidScheduled();
        shipping.carrierBookings.set(
          sellerOrderIdOf(order.id, SELLER_A),
          err({ code: 'shipping.carrier-unavailable' }),
        );
        expect(await book(order.id)).toEqual(err({ code: 'ordering.try-again' }));
        shipping.carrierBookings.set(
          sellerOrderIdOf(order.id, SELLER_A),
          err({ code: 'validation.failed', fields: [] }),
        );
        expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
        expect(
          await new BookAcceptedCarrierDelivery(gate, deps).execute(system, {
            delivery: delivery(2, 'ordering.book-accepted-carrier-delivery'),
            orderId: 'not-an-id',
            sellerOrderId: sellerOrderIdOf(order.id, SELLER_A),
          }),
        ).toEqual(err({ code: 'validation.failed' }));
      });

      it('books each part in its own delivery, so a slow booking of one never defers the other', async () => {
        // Before one process the payment's delivery booked every part in turn and deferred the next
        // one past the handler budget; now each accepted part has its own delivery and budget.
        const order = await paidScheduled();
        for (const part of order.sellerOrders) shipping.carrierBookings.set(part.id, ok('booked'));
        const book6s = shipping.bookCarrierDelivery.bind(shipping);
        shipping.bookCarrierDelivery = (context, request) => {
          clock.advance(Temporal.Duration.from({ seconds: 6 }));
          return book6s(context, request);
        };

        try {
          expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(shipping.carrierRequests.map((r) => r.sellerOrderId).sort()).toEqual(
            order.sellerOrders.map((s) => s.id).sort(),
          );
        } finally {
          clock.set(T0);
        }
      });

      it('hands no seller order refunded in full to the carrier (Hassan H1)', async () => {
        const order = await paidScheduled();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const line = id<'OrderLine'>(0x0e2);
        refundTargets.set(a, {
          lines: [{ id: line, quantity: 1 }],
          refundedUnits: new Map([[line, 1]]),
          succeededUnits: new Map(),
        });

        shipping.carrierBookings.set(a, ok('booked'));

        // Nothing else was booked, so the delivery is taken as not applicable.
        expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
        const asked = shipping.carrierRequests.map((r) => r.sellerOrderId);
        expect(asked).not.toContain(a);
        expect(asked).toHaveLength(order.sellerOrders.length - 1);
      });

      it('books nothing at payment for instant, same-day and pickup orders', async () => {
        const order = await paidWith(methodsOf({ method: 'instant' }, { method: 'pickup' }));
        expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
        expect(shipping.carrierRequests).toEqual([]);
        const same = await paidWith(methodsOf({ method: 'same_day' }));
        expect(await book(same.id, 2)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
        expect(shipping.carrierRequests).toEqual([]);
      });

      describe('when the seller says ready', () => {
        const sellerOf = (sellerId: Id<'Seller'>) =>
          testCallContext(
            market,
            testAuthenticatedActor(market, {
              population: 'seller',
              accountId: id<'Account'>(0x75),
              sessionId: id<'Session'>(0x175),
              sellerId,
            }),
            'order-seller-ready',
          );
        const bookedShipment = (sellerOrderId: Id<'SellerOrder'>) => ({
          sellerOrderId,
          carrierName: 'Mondapac Drive',
          trackingRef: 'ref-1',
          trackingUrl: null,
          progress: 'booked' as const,
        });
        const readyAndBook = async (order: OrderState, sellerId: Id<'Seller'>, n = 1) => {
          const sellerOrderId = sellerOrderIdOf(order.id, sellerId);
          const said = await new SellerMarkOrderReady(gate, deps).execute(sellerOf(sellerId), {
            sellerOrderId,
          });
          expect(said.ok).toBe(true);
          return {
            sellerOrderId,
            answer: await new BookReadyCarrierDelivery(gate, deps).execute(system, {
              delivery: delivery(n, 'ordering.book-ready-carrier-delivery'),
              orderId: order.id,
              sellerOrderId,
            }),
          };
        };

        it('books an instant order then, with no window, and not before', async () => {
          const order = await paidWith(methodsOf({ method: 'instant' }));
          expect(shipping.carrierRequests).toEqual([]);
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('booked'));

          const { answer } = await readyAndBook(order, SELLER_A);

          expect(answer).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(shipping.carrierRequests).toHaveLength(1);
          expect(shipping.carrierRequests[0]).toMatchObject({
            sellerOrderId: a,
            service: { method: 'instant', window: null },
          });
          // Only that seller order: the other seller has not said ready.
          expect(
            orders.rows.get(order.id)!.sellerOrders.find((s) => s.sellerId === SELLER_B)!.readyAt,
          ).toBeNull();
        });

        it('books a same-day order then', async () => {
          const order = await paidWith(methodsOf({ method: 'same_day' }));
          shipping.carrierBookings.set(sellerOrderIdOf(order.id, SELLER_B), ok('booked'));
          const { answer } = await readyAndBook(order, SELLER_B);
          expect(answer).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(shipping.carrierRequests[0]).toMatchObject({
            service: { method: 'same_day', window: null },
          });
        });

        it('tells the courier of an instant order at once that it is ready, with what is known', async () => {
          const order = await paidWith(methodsOf({ method: 'instant' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('booked'));
          (deps.identity as FakeCreditGuard).language = 'fa';
          await readyAndBook(order, SELLER_A);

          expect(shipping.carrierRequests[0]).toMatchObject({
            ready: true,
            dropoff: { language: 'fa' },
          });
          expect(shipping.readySignals).toEqual([]);

          // Shipping reports the booking: the courier is told, and asked again when out of reach.
          shipping.carrierShipments.set(a, bookedShipment(a));
          shipping.readyAnswer = err({ code: 'shipping.carrier-unavailable' });
          expect(await progress(order.id, a, 20)).toEqual(err({ code: 'ordering.try-again' }));
          shipping.readyAnswer = ok('signalled');
          expect((await progress(order.id, a, 20)).ok).toBe(true);
          expect(shipping.readySignals).toEqual([a, a]);
        });

        it.each([
          ['a free delivery', 1000n, 1000n, 0n, true, 0],
          ['a discount, tax included', 1250n, 250n, 91n, true, 1000],
          ['a discount, tax on top', 1250n, 250n, 50n, false, 1050],
          ['an order older than its tax record', 900n, 0n, null, null, 900],
        ] as const)(
          'says what the buyer paid: %s',
          async (_name, price, off, tax, inclusive, paid) => {
            const order = await paidWith(methodsOf({ method: 'instant' }));
            const part = {
              ...order.sellerOrders[0]!,
              shipping: price,
              shippingDiscount: off,
              shippingTax: tax,
              shippingTaxInclusive: inclusive,
            };
            const shipTo = { recipientFirstName: 'A', recipientLastName: 'B' } as never;
            expect(carrierRequestOf(order, part, 'instant', shipTo).buyerPaidMinor).toBe(paid);
          },
        );

        it('asks the price of the real goods and books the parcel that was priced', async () => {
          const frozen = { weightGrams: 900, temperature: 'frozen' as const };
          const goods = deps.goods as FakeOrderGoods;
          for (const line of cart.lines) goods.byOffer.set(line.offerId, frozen);
          shipping.parcel = {
            weightGrams: 1800,
            heaviestItemGrams: 900,
            volumeLitres: 3,
            temperature: 'frozen',
            classes: [],
            itemCount: 3,
            declaredValueMinor: 2099,
          };
          const order = await paidWith(methodsOf({ method: 'instant' }));
          expect(shipping.chargeRequests.length).toBeGreaterThan(0);
          for (const request of shipping.chargeRequests) {
            expect(request.goods[0]).toMatchObject(frozen);
          }
          await readyAndBook(order, SELLER_A);
          expect(shipping.carrierRequests[0]!.parcel).toMatchObject(shipping.parcel);
          // The buyer's own order number, never an id of ours.
          expect(shipping.carrierRequests[0]!.displayReference).toMatch(
            /^MP-[0-9A-Z]{4}-[0-9A-Z]{4}-1$/,
          );
        });

        it('prices nothing while the goods cannot be read', async () => {
          (deps.goods as FakeOrderGoods).fail = true;
          const result = await start(customer, {
            addressId: ADDRESS,
            deliveryMethods: methodsOf({ method: 'instant' }),
          });
          expect(result).toEqual(err({ code: 'ordering.check-unavailable' }));
          expect(shipping.chargeRequests).toEqual([]);

          // A pickup needs no courier, so it does not wait for them.
          const pickup = await start(customer, {
            addressId: ADDRESS,
            deliveryMethods: methodsOf({ method: 'pickup' }),
          });
          expect(pickup.ok).toBe(true);
        });

        it('tells the courier of a scheduled order once it is ready, whichever came first', async () => {
          const order = await paidScheduled();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('booked'));
          (deps.identity as FakeCreditGuard).languageDown = true;
          await book(order.id);
          expect(shipping.carrierRequests.every((r) => r.ready === false)).toBe(true);
          expect(shipping.carrierRequests.every((r) => r.dropoff.language === null)).toBe(true);
          expect(shipping.readySignals).toEqual([]);

          // Drive is out of reach: the event comes again, and the booking is not repeated.
          shipping.readyAnswer = err({ code: 'shipping.carrier-unavailable' });
          expect((await readyAndBook(order, SELLER_A)).answer).toEqual(
            err({ code: 'ordering.try-again' }),
          );
          shipping.readyAnswer = ok('signalled');
          const again = await new BookReadyCarrierDelivery(gate, deps).execute(system, {
            delivery: delivery(1, 'ordering.book-ready-carrier-delivery'),
            orderId: order.id,
            sellerOrderId: a,
          });
          expect(again).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          expect(shipping.readySignals).toEqual([a, a]);

          // Ready before shipping stored the booking, or a rebook of a ready order: the event of
          // the booking sends the signal. A refund on its way does not hurry a courier.
          shipping.readySignals.length = 0;
          shipping.carrierShipments.set(a, bookedShipment(a));
          expect((await progress(order.id, a, 30)).ok).toBe(true);
          expect(shipping.readySignals).toEqual([a]);
          const line = id<'OrderLine'>(0x0e3);
          refundTargets.set(a, {
            lines: [{ id: line, quantity: 1 }],
            refundedUnits: new Map([[line, 1]]),
            succeededUnits: new Map(),
          });
          expect((await progress(order.id, a, 31)).ok).toBe(true);
          expect(shipping.readySignals).toEqual([a]);
        });

        it('books a pickup never and a scheduled order not again', async () => {
          const pickup = await paidWith(methodsOf({ method: 'pickup' }));
          const picked = await readyAndBook(pickup, SELLER_A);
          expect(picked.answer).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          // A pickup becomes ready for pickup: ready, never a carrier, no attention state.
          expect(
            orders.rows.get(pickup.id)!.sellerOrders.find((s) => s.sellerId === SELLER_A),
          ).toMatchObject({ readyAt: T0, deliveryAttention: null });

          const scheduled = await paidScheduled();
          const done = await readyAndBook(scheduled, SELLER_A, 2);
          expect(done.answer).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          expect(shipping.carrierRequests).toEqual([]);
        });

        it('is taken once per event and retries only a temporary carrier fault', async () => {
          const order = await paidWith(methodsOf({ method: 'instant' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, err({ code: 'shipping.carrier-unavailable' }));
          const first = await readyAndBook(order, SELLER_A);
          expect(first.answer).toEqual(err({ code: 'ordering.try-again' }));

          shipping.carrierBookings.set(a, ok('booked'));
          const retried = await new BookReadyCarrierDelivery(gate, deps).execute(system, {
            delivery: delivery(1, 'ordering.book-ready-carrier-delivery'),
            orderId: order.id,
            sellerOrderId: a,
          });
          expect(retried).toEqual(ok({ code: 'ordering.carrier.handled' }));
          const repeat = await new BookReadyCarrierDelivery(gate, deps).execute(system, {
            delivery: delivery(1, 'ordering.book-ready-carrier-delivery'),
            orderId: order.id,
            sellerOrderId: a,
          });
          expect(repeat).toEqual(ok({ code: 'ordering.carrier.already-handled' }));
          expect(
            await new BookReadyCarrierDelivery(gate, deps).execute(customer, {
              delivery: delivery(7, 'ordering.book-ready-carrier-delivery'),
              orderId: order.id,
              sellerOrderId: a,
            }),
          ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
        });

        it('records "needs platform attention" when no carrier can serve, and never asks the seller', async () => {
          const order = await paidWith(methodsOf({ method: 'instant' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          // The fake answers `no-carrier` for a seller order it has no booking for.
          const { answer } = await readyAndBook(order, SELLER_A);

          expect(answer).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          const stored = orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!;
          expect(stored).toMatchObject({
            fulfilment: 'to-ship',
            readyAt: T0,
            deliveryAttention: 'no-carrier',
            carrier: null,
          });
          // A refusal by the carrier is the same state.
          const refused = await paidWith(methodsOf({ method: 'same_day' }));
          shipping.carrierBookings.set(sellerOrderIdOf(refused.id, SELLER_B), ok('refused'));
          await readyAndBook(refused, SELLER_B, 3);
          expect(
            orders.rows.get(refused.id)!.sellerOrders.find((s) => s.sellerId === SELLER_B)!
              .deliveryAttention,
          ).toBe('no-carrier');
        });

        it('records carrier-unknown when a fleet that cannot dedupe went quiet, and never books again', async () => {
          const order = await paidWith(methodsOf({ method: 'instant' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('unknown'));
          const { answer } = await readyAndBook(order, SELLER_A);

          expect(answer).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          expect(orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)).toMatchObject({
            fulfilment: 'to-ship',
            deliveryAttention: 'carrier-unknown',
          });
          // The delivery is taken: it is not retried (a retry would only ask the same question).
          expect(shipping.carrierRequests).toHaveLength(1);
        });

        it('lets an admin mark a carrier-unknown flag as checked, with a reason, audited (phase 6)', async () => {
          const order = await paidWith(methodsOf({ method: 'instant' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('unknown'));
          await readyAndBook(order, SELLER_A);
          const audit = new OrderingAuditWriter();
          const adminContext = testCallContext(
            market,
            testAuthenticatedActor(market, {
              population: 'admin',
              accountId: id<'Account'>(0xad),
              sessionId: id<'Session'>(0x63),
              sellerId: null,
            }),
            'delivery-check-abcd',
          );
          const check = (context: CallContext, reason: unknown = 'handled-outside') =>
            new AdminMarkDeliveryChecked(gate, { ...deps, audit }).execute(context, {
              orderId: order.id,
              sellerOrderId: a,
              reason,
            });

          expect(await check(customer)).toMatchObject({ ok: false });
          expect(await check(adminContext, 'because')).toMatchObject({
            ok: false,
            error: { code: 'validation.failed' },
          });
          expect(await check(adminContext)).toEqual(
            ok({ sellerOrderId: a, reason: 'handled-outside' }),
          );
          expect(
            orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!.deliveryAttention,
          ).toBeNull();
          // Books and cancels nothing.
          expect(shipping.carrierRequests).toHaveLength(1);
          expect(audit.rows).toHaveLength(1);
          expect(audit.rows[0]).toMatchObject({
            action: 'ordering.delivery-flag.checked',
            targetId: a,
            before: { attention: 'carrier-unknown' },
            after: { orderId: order.id, reason: 'handled-outside' },
          });
          // A second check finds no flag.
          expect(await check(adminContext)).toEqual(err({ code: 'ordering.fulfilment-conflict' }));
          // A flag an admin cannot check (no courier found) stays.
          const other = await paidWith(methodsOf({ method: 'instant' }));
          await readyAndBook(other, SELLER_A, 5);
          const b = sellerOrderIdOf(other.id, SELLER_A);
          const refused = await new AdminMarkDeliveryChecked(gate, { ...deps, audit }).execute(
            adminContext,
            { orderId: other.id, sellerOrderId: b, reason: 'false-alarm' },
          );
          expect(refused).toEqual(err({ code: 'ordering.fulfilment-conflict' }));
        });

        it('turns carrier-unknown into no-carrier when the courier holds nothing, so it can be rebooked', async () => {
          const audit = new OrderingAuditWriter();
          const adminContext = testCallContext(
            market,
            testAuthenticatedActor(market, {
              population: 'admin',
              accountId: id<'Account'>(0xad),
              sessionId: id<'Session'>(0x65),
              sellerId: null,
            }),
            'delivery-check-not-booked',
          );
          const order = await paidWith(methodsOf({ method: 'instant' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('unknown'));
          await readyAndBook(order, SELLER_A);
          const partOf = () => orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!;
          const attempt = { fleet: 'zoom2u', askedAt: '2026-12-30T01:00:00Z' };
          const check = () =>
            new AdminMarkDeliveryChecked(gate, { ...deps, audit }).execute(adminContext, {
              orderId: order.id,
              sellerOrderId: a,
              reason: 'not-booked',
              attempt,
            });

          // Shipping out of reach, or a delivery that moves after all: the flag stays.
          shipping.clearAttemptAnswer = err({ code: 'shipping.carrier-unavailable' });
          expect(await check()).toEqual(err({ code: 'ordering.carrier-unavailable' }));
          shipping.clearAttemptAnswer = err({ code: 'shipping.rebook-not-allowed' });
          expect(await check()).toEqual(err({ code: 'ordering.carrier-delivery-active' }));
          // Another courier is the one to ask: it is named, and nothing changes.
          const openTry = { fleet: 'uber_direct', askedAt: '2026-12-30T02:00:00Z' };
          shipping.clearAttemptAnswer = err({ code: 'shipping.carrier-attempt-open', openTry });
          expect(await check()).toEqual(err({ code: 'ordering.carrier-try-open', openTry }));
          expect(partOf().deliveryAttention).toBe('carrier-unknown');
          expect(audit.rows).toEqual([]);

          shipping.clearAttemptAnswer = ok('cleared');
          shipping.clearedAttempts.length = 0;
          expect(await check()).toEqual(ok({ sellerOrderId: a, reason: 'not-booked' }));
          expect(shipping.clearedAttempts).toEqual([[a, attempt]]);
          expect(partOf().deliveryAttention).toBe('no-carrier');
          expect(audit.rows[0]).toMatchObject({
            before: { attention: 'carrier-unknown' },
            after: { orderId: order.id, reason: 'not-booked' },
          });
          // Not for a part without the flag, and nothing more is asked of shipping.
          expect(await check()).toEqual(err({ code: 'ordering.fulfilment-conflict' }));

          // A cancel nobody confirmed is another question.
          const current = orders.rows.get(order.id)!;
          const flagAs = (deliveryAttention: 'cancel-unknown' | 'carrier-unknown', over = {}) =>
            orders.rows.set(order.id, {
              ...current,
              sellerOrders: current.sellerOrders.map((s) =>
                s.id === a ? { ...s, ...over, deliveryAttention } : s,
              ),
            });
          flagAs('cancel-unknown');
          expect(await check()).toMatchObject({ error: { code: 'validation.failed' } });
          expect(shipping.clearedAttempts).toEqual([[a, attempt]]);

          // A cancelled part needs no courier: the flag only goes away.
          flagAs('carrier-unknown', { cancelledAt: T0 });
          expect((await check()).ok).toBe(true);
          expect(partOf().deliveryAttention).toBeNull();
        });

        describe('rebook another courier (Fulfilment phase 6)', () => {
          const adminContext = testCallContext(
            market,
            testAuthenticatedActor(market, {
              population: 'admin',
              accountId: id<'Account'>(0xad),
              sessionId: id<'Session'>(0x64),
              sellerId: null,
            }),
            'delivery-rebook-abcd',
          );
          const flagOf = (orderId: string, sellerOrderId: string) =>
            orders.rows.get(orderId)!.sellerOrders.find((s) => s.id === sellerOrderId)!;
          const flag = (orderId: string, sellerOrderId: string, attention: string | null) => {
            const current = orders.rows.get(orderId)!;
            orders.rows.set(orderId, {
              ...current,
              sellerOrders: current.sellerOrders.map((s) =>
                s.id === sellerOrderId
                  ? { ...s, deliveryAttention: attention as typeof s.deliveryAttention }
                  : s,
              ),
            });
          };
          let stepUp: FakeStepUp;
          let audit: OrderingAuditWriter;
          beforeEach(() => {
            stepUp = new FakeStepUp();
            audit = new OrderingAuditWriter();
          });
          const rebook = (orderId: string, sellerOrderId: string, context = adminContext) =>
            new AdminRebookDelivery(gate, { ...deps, audit, stepUp }).execute(context, {
              orderId,
              sellerOrderId,
            });
          const flagged = async (attention: string) => {
            const order = await paidWith(methodsOf({ method: 'instant' }));
            const a = sellerOrderIdOf(order.id, SELLER_A);
            await readyAndBook(order, SELLER_A);
            flag(order.id, a, attention);
            shipping.carrierRequests.length = 0;
            return { order, a };
          };

          it('books another courier, clears the flag, records the booking, audits with the proof', async () => {
            const { order, a } = await flagged('carrier-cancelled');
            shipping.rebookAnswers.set(a, ok('booked'));

            const done = await rebook(order.id, a);

            expect(done).toEqual(ok({ sellerOrderId: a, outcome: 'booked' }));
            expect(flagOf(order.id, a).deliveryAttention).toBeNull();
            expect(orders.courierBooked.has(a)).toBe(true);
            expect(shipping.rebookRequests).toHaveLength(1);
            expect(shipping.carrierRequests).toHaveLength(0);
            expect(stepUp.spent).toEqual(['ordering.delivery.rebook']);
            expect(audit.rows).toHaveLength(1);
            expect(audit.rows[0]).toMatchObject({
              action: 'ordering.delivery.rebooked',
              targetId: a,
              before: { attention: 'carrier-cancelled' },
              after: { orderId: order.id, outcome: 'booked' },
            });
          });

          it('keeps the flag when no other fleet can take it, and flags carrier-unknown when the fleet is silent', async () => {
            const { order, a } = await flagged('carrier-exception');
            shipping.rebookAnswers.set(a, ok('no-carrier'));
            expect(await rebook(order.id, a)).toEqual(
              ok({ sellerOrderId: a, outcome: 'no-carrier' }),
            );
            expect(flagOf(order.id, a).deliveryAttention).toBe('carrier-exception');

            shipping.rebookAnswers.set(a, ok('unknown'));
            expect(await rebook(order.id, a)).toEqual(ok({ sellerOrderId: a, outcome: 'unknown' }));
            expect(flagOf(order.id, a).deliveryAttention).toBe('carrier-unknown');
          });

          it('needs a fresh two-step code and books nothing without it', async () => {
            const { order, a } = await flagged('no-carrier');
            stepUp.proofs = 0;
            const refused = await rebook(order.id, a);
            expect(refused).toEqual(
              err({ code: 'second-factor.required', actionKey: 'ordering.delivery.rebook' }),
            );
            expect(shipping.rebookRequests).toHaveLength(0);
            expect(audit.rows).toEqual([]);
          });

          it('is for an admin session only, and only for a flag that can be rebooked', async () => {
            const { order, a } = await flagged('carrier-unknown');
            expect(await rebook(order.id, a, customer)).toEqual(err({ code: 'access.denied' }));
            expect(await rebook(order.id, a)).toEqual(
              err({ code: 'ordering.fulfilment-conflict' }),
            );
            flag(order.id, a, null);
            expect(await rebook(order.id, a)).toEqual(
              err({ code: 'ordering.fulfilment-conflict' }),
            );
            expect(stepUp.spent).toEqual([]);
            expect(shipping.rebookRequests).toHaveLength(0);
          });

          it('answers carrier-unavailable and conflict from shipping, changing nothing', async () => {
            const { order, a } = await flagged('carrier-cancelled');
            shipping.rebookAnswers.set(a, err({ code: 'shipping.carrier-unavailable' }));
            expect(await rebook(order.id, a)).toEqual(
              err({ code: 'ordering.carrier-unavailable' }),
            );
            shipping.rebookAnswers.set(a, err({ code: 'shipping.rebook-not-allowed' }));
            expect(await rebook(order.id, a)).toEqual(
              err({ code: 'ordering.fulfilment-conflict' }),
            );
            expect(flagOf(order.id, a).deliveryAttention).toBe('carrier-cancelled');
            expect(audit.rows).toEqual([]);
          });
        });

        it('records the attention state for a scheduled order no carrier can serve at payment', async () => {
          const order = await paidScheduled();
          expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          expect(orders.rows.get(order.id)!.sellerOrders.map((s) => s.deliveryAttention)).toEqual([
            'no-carrier',
            'no-carrier',
          ]);
        });
      });

      describe('when the seller accepts (seller accept flow, phase 1)', () => {
        class AcceptanceOn extends ConfigOrderingPolicy {
          override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
            const rules = await super.acceptanceRules(c);
            return rules === null ? null : { ...rules, enabled: true };
          }
        }
        const turnOn = () => {
          deps = {
            ...deps,
            policy: new AcceptanceOn(
              markets,
              new FixedServiceAreaReader(testAreas),
              testAcceptance,
              testPickupDays(markets),
              testPaymentWindow,
            ),
          };
          atWork(deps.sellerZones);
        };
        const accept = (context: CallContext, sellerOrderId: string) =>
          new SellerAcceptOrder(gate, deps).execute(context, { sellerOrderId });
        const bookAccepted = (orderId: unknown, sellerOrderId: unknown, n = 1) =>
          new BookAcceptedCarrierDelivery(gate, deps).execute(system, {
            delivery: delivery(n, 'ordering.book-accepted-carrier-delivery'),
            orderId: orderId as string,
            sellerOrderId: sellerOrderId as string,
          });
        const cancelPart = (orderId: string, sellerOrderId: string) => {
          const current = orders.rows.get(orderId)!;
          orders.rows.set(orderId, {
            ...current,
            sellerOrders: current.sellerOrders.map((s) =>
              s.id === sellerOrderId ? { ...s, cancelledAt: T0, cancelKind: 'customer' } : s,
            ),
          });
        };

        it('books nothing at payment while the order waits, then only the accepted part, once', async () => {
          turnOn();
          const order = await paidScheduled();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          const b = sellerOrderIdOf(order.id, SELLER_B);
          shipping.carrierBookings.set(a, ok('booked'));
          shipping.carrierBookings.set(b, ok('booked'));

          // Paid but not accepted: the payment's booking leaves both parts alone.
          expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          expect(shipping.carrierRequests).toEqual([]);

          expect((await accept(sellerA, a)).ok).toBe(true);
          expect(await bookAccepted(order.id, a)).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(shipping.carrierRequests).toHaveLength(1);
          expect(shipping.carrierRequests[0]).toMatchObject({
            orderId: order.id,
            sellerOrderId: a,
            sellerId: SELLER_A,
            service: {
              method: 'scheduled',
              window: { start: WINDOW_START.toString(), end: WINDOW_END.toString() },
            },
            dropoff: { contactName: 'Aisha Rahman', postcode: '4109' },
          });
          // The same delivery again is taken once (shipping keeps one booking per seller order).
          shipping.carrierBookings.set(a, ok('already-booked'));
          expect(await bookAccepted(order.id, a)).toEqual(
            ok({ code: 'ordering.carrier.already-handled' }),
          );
          // An event for the part not accepted yet (never written today) books nothing: the
          // other seller still waits for its own answer.
          expect(await bookAccepted(order.id, b, 2)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierRequests.map((r) => r.sellerOrderId)).not.toContain(b);
        });

        it('books the parts accepted at payment while the Market keeps the step off', async () => {
          const order = await paidScheduled();
          expect(orders.rows.get(order.id)!.sellerOrders.every((s) => s.acceptedAt !== null)).toBe(
            true,
          );
          shipping.carrierBookings.set(sellerOrderIdOf(order.id, SELLER_A), ok('booked'));

          expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(shipping.carrierRequests).toHaveLength(order.sellerOrders.length);
        });

        it('never books a part cancelled before its seller accepted it, nor one cancelled after', async () => {
          turnOn();
          const order = await paidScheduled();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          const b = sellerOrderIdOf(order.id, SELLER_B);
          shipping.carrierBookings.set(a, ok('booked'));
          shipping.carrierBookings.set(b, ok('booked'));

          // Rejected or cancelled by the buyer first: it can no longer be accepted.
          cancelPart(order.id, b);
          expect(await accept(sellerB, b)).toEqual(err({ code: 'ordering.seller-order-refunded' }));
          expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));

          // Accepted, then cancelled before the event was handled: still never handed over.
          expect((await accept(sellerA, a)).ok).toBe(true);
          cancelPart(order.id, a);
          expect(await bookAccepted(order.id, a)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierRequests).toEqual([]);
        });

        it('hands no accepted part refunded in full to the carrier (Hassan H1)', async () => {
          turnOn();
          const order = await paidScheduled();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          const line = id<'OrderLine'>(0x0e3);
          expect((await accept(sellerA, a)).ok).toBe(true);
          // Refunded in full after the acceptance, before its event was handled.
          refundTargets.set(a, {
            lines: [{ id: line, quantity: 1 }],
            refundedUnits: new Map([[line, 1]]),
            succeededUnits: new Map(),
          });
          expect(await bookAccepted(order.id, a)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierRequests).toEqual([]);
        });

        it('leaves instant, same-day and pickup parts to the ready step or to no carrier', async () => {
          turnOn();
          const order = await paidWith(methodsOf({ method: 'instant' }, { method: 'pickup' }));
          const a = sellerOrderIdOf(order.id, SELLER_A);
          const b = sellerOrderIdOf(order.id, SELLER_B);
          shipping.carrierBookings.set(a, ok('booked'));
          expect((await accept(sellerA, a)).ok).toBe(true);
          expect((await accept(sellerB, b)).ok).toBe(true);
          expect(await bookAccepted(order.id, a)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(await bookAccepted(order.id, b, 2)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          const same = await paidWith(methodsOf({ method: 'same_day' }));
          const c = sellerOrderIdOf(same.id, SELLER_A);
          expect((await accept(sellerA, c)).ok).toBe(true);
          expect(await bookAccepted(same.id, c, 3)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierRequests).toEqual([]);
        });

        it('still books a part accepted after the window opened, for an admin to follow up', async () => {
          turnOn();
          const order = await paidScheduled();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          shipping.carrierBookings.set(a, ok('booked'));
          clock.set(WINDOW_START.add({ minutes: 5 }));
          try {
            expect((await accept(sellerA, a)).ok).toBe(true);
            expect(await bookAccepted(order.id, a)).toEqual(
              ok({ code: 'ordering.carrier.handled' }),
            );
            expect(shipping.carrierRequests.map((r) => r.sellerOrderId)).toEqual([a]);
          } finally {
            clock.set(T0);
          }
        });

        it('retries only a temporary carrier fault, refuses malformed ids and any actor but the system', async () => {
          turnOn();
          const order = await paidScheduled();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          expect((await accept(sellerA, a)).ok).toBe(true);
          shipping.carrierBookings.set(a, err({ code: 'shipping.carrier-unavailable' }));
          expect(await bookAccepted(order.id, a)).toEqual(err({ code: 'ordering.try-again' }));
          shipping.carrierBookings.set(a, ok('booked'));
          expect(await bookAccepted(order.id, a)).toEqual(ok({ code: 'ordering.carrier.handled' }));

          expect(await bookAccepted('not-an-id', a, 2)).toEqual(err({ code: 'validation.failed' }));
          expect(await bookAccepted(order.id, 'not-an-id', 3)).toEqual(
            err({ code: 'validation.failed' }),
          );
          expect(
            await new BookAcceptedCarrierDelivery(gate, deps).execute(sellerA, {
              delivery: delivery(4, 'ordering.book-accepted-carrier-delivery'),
              orderId: order.id,
              sellerOrderId: a,
            }),
          ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
        });
      });

      describe('after a refund (Hassan M2)', () => {
        const LINE = id<'OrderLine'>(0x0e1);
        /**
         * A refund target of one line of two units: `refunded` of them in refunds not failed,
         * `succeeded` of those confirmed by the payment provider.
         */
        const withRefunded = (
          orderId: string,
          sellerOrderId: string,
          refunded: number,
          succeeded = refunded,
        ) => {
          deps = {
            ...deps,
            refunds: {
              findTarget: (_m: unknown, so: string, o: string) =>
                Promise.resolve(
                  so === sellerOrderId && o === orderId
                    ? ({
                        lines: [{ id: LINE, quantity: 2 }],
                        refundedUnits: new Map([[LINE, refunded]]),
                        succeededUnits: new Map([[LINE, succeeded]]),
                      } as never)
                    : null,
                ),
            } as never,
          };
        };
        const cancel = (orderId: string, sellerOrderId: string, n = 1) =>
          new CancelCarrierAfterRefund(gate, deps).execute(system, {
            delivery: delivery(n, 'ordering.cancel-carrier-after-refund'),
            orderId,
            sellerOrderId,
          });
        const ORDER_ID = id<'Order'>(0x0a1);
        const SO = id<'SellerOrder'>(0x0a2);

        it('cancels the delivery once every unit is refunded, and not after a partial refund', async () => {
          withRefunded(ORDER_ID, SO, 1);
          expect(await cancel(ORDER_ID, SO, 1)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierCancels).toEqual([]);

          // A refund still pending at the provider does not count (Hassan M1).
          withRefunded(ORDER_ID, SO, 2, 1);
          expect(await cancel(ORDER_ID, SO, 3)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierCancels).toEqual([]);

          withRefunded(ORDER_ID, SO, 2);
          shipping.cancelAnswer = ok('cancelled');
          expect(await cancel(ORDER_ID, SO, 2)).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(shipping.carrierCancels).toEqual([SO]);
          expect(await cancel(ORDER_ID, SO, 2)).toEqual(
            ok({ code: 'ordering.carrier.already-handled' }),
          );
        });

        it('records cancel-unknown when a fleet that cannot dedupe refused the cancel', async () => {
          const order = await paid();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          withRefunded(order.id, a, 2);
          shipping.cancelAnswer = ok('unknown');
          expect(await cancel(order.id, a, 1)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(shipping.carrierCancels).toEqual([a]);
          expect(
            orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!.deliveryAttention,
          ).toBe('cancel-unknown');
        });

        it('takes a delivery the carrier can no longer cancel, and retries while shipping is down', async () => {
          withRefunded(ORDER_ID, SO, 2);
          shipping.cancelAnswer = err({ code: 'shipping.carrier-unavailable' });
          expect(await cancel(ORDER_ID, SO, 1)).toEqual(err({ code: 'ordering.try-again' }));
          shipping.cancelAnswer = ok('not-cancellable');
          expect(await cancel(ORDER_ID, SO, 1)).toEqual(
            ok({ code: 'ordering.carrier.not-applicable' }),
          );
          expect(await cancel(ORDER_ID, id<'SellerOrder'>(0x0a9), 2)).toEqual(
            err({ code: 'validation.failed' }),
          );
          expect(await cancel('nope', SO, 3)).toEqual(err({ code: 'validation.failed' }));
        });
      });

      it('books nothing for an order that is not paid', async () => {
        const order = await placed();
        expect(await book(order.id)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
        expect(shipping.carrierRequests).toEqual([]);
      });

      it('records the pickup as the shipment and the delivery after it', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const trackingRef = '01990000-0000-7000-8000-00000000d001';
        shipping.carrierShipments.set(a, {
          sellerOrderId: a,
          carrierName: 'Mondapac Drive',
          trackingRef,
          trackingUrl: null,
          progress: 'booked',
        });
        expect(await progress(order.id, a, 1)).toEqual(
          ok({ code: 'ordering.carrier.not-applicable' }),
        );
        expect(orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!.fulfilment).toBe(
          'to-ship',
        );

        shipping.carrierShipments.set(a, {
          ...shipping.carrierShipments.get(a)!,
          progress: 'picked-up',
        });
        expect(await progress(order.id, a, 2)).toEqual(ok({ code: 'ordering.carrier.handled' }));
        const shipped = orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!;
        expect(shipped).toMatchObject({
          fulfilment: 'shipped',
          carrier: 'Mondapac Drive',
          trackingRef,
        });
        expect(written.filter((e) => e.type === 'ordering.order-shipped.v1')).toHaveLength(1);
        // A repeated delivery of the same event changes nothing.
        expect(await progress(order.id, a, 2)).toEqual(
          ok({ code: 'ordering.carrier.already-handled' }),
        );

        shipping.carrierShipments.set(a, {
          ...shipping.carrierShipments.get(a)!,
          progress: 'delivered',
        });
        expect(await progress(order.id, a, 3)).toEqual(ok({ code: 'ordering.carrier.handled' }));
        expect(orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!.fulfilment).toBe(
          'delivered',
        );
        expect(written.filter((e) => e.type === 'ordering.order-shipped.v1')).toHaveLength(1);
      });

      it('ships and delivers at once when the pickup was never reported', async () => {
        const order = await paid();
        const b = sellerOrderIdOf(order.id, SELLER_B);
        shipping.carrierShipments.set(b, {
          sellerOrderId: b,
          carrierName: 'Mondapac Drive',
          trackingRef: '01990000-0000-7000-8000-00000000d002',
          trackingUrl: null,
          progress: 'delivered',
        });
        expect(await progress(order.id, b, 1)).toEqual(ok({ code: 'ordering.carrier.handled' }));
        expect(orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === b)!.fulfilment).toBe(
          'delivered',
        );
        expect(written.filter((e) => e.type === 'ordering.order-shipped.v1')).toHaveLength(1);
      });

      describe('a fallback fleet over the cap', () => {
        it('marks the seller order once, whatever the delivery repeats', async () => {
          const order = await paid();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          const record = (n: number) =>
            new RecordFallbackOverCap(gate, deps).execute(system, {
              delivery: delivery(n, 'ordering.record-fallback-over-cap'),
              orderId: order.id,
              sellerOrderId: a,
            });
          expect(await record(1)).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(orders.fallbackOverCap.has(a)).toBe(true);
          expect(orders.fallbackOverCap.size).toBe(1);
          // The same event again, and another event for the same seller order: nothing changes.
          expect(await record(1)).toEqual(ok({ code: 'ordering.carrier.already-handled' }));
          expect(await record(2)).toEqual(ok({ code: 'ordering.carrier.not-applicable' }));
          // Not a courier problem: the attention and the fulfilment are untouched.
          const part = orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!;
          expect(part.deliveryAttention).toBeNull();
          expect(part.fulfilment).toBe('to-ship');
        });
      });

      describe('a carrier problem', () => {
        const attentionOf = (orderId: Id<'Order'>, sellerOrderId: Id<'SellerOrder'>) =>
          orders.rows.get(orderId)!.sellerOrders.find((s) => s.id === sellerOrderId)!
            .deliveryAttention;
        const setProgress = (
          sellerOrderId: Id<'SellerOrder'>,
          value: 'booked' | 'picked-up' | 'delivered' | 'exception' | 'cancelled',
        ) =>
          shipping.carrierShipments.set(sellerOrderId, {
            sellerOrderId,
            carrierName: 'Mondapac Drive',
            trackingRef: '01990000-0000-7000-8000-00000000d101',
            trackingUrl: null,
            progress: value,
          });

        it('flags a failed or returned delivery, once, and a later delivery clears it', async () => {
          const order = await paid();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          setProgress(a, 'picked-up');
          await progress(order.id, a, 1);
          setProgress(a, 'exception');
          expect(await progress(order.id, a, 2)).toEqual(ok({ code: 'ordering.carrier.handled' }));
          expect(attentionOf(order.id, a)).toBe('carrier-exception');
          // The fulfilment is untouched: the parcel is still with the carrier.
          expect(orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!.fulfilment).toBe(
            'shipped',
          );
          // A repeated delivery of the event, and a second exception event, change nothing.
          expect(await progress(order.id, a, 2)).toEqual(
            ok({ code: 'ordering.carrier.already-handled' }),
          );
          await progress(order.id, a, 3);
          expect(attentionOf(order.id, a)).toBe('carrier-exception');

          setProgress(a, 'delivered');
          await progress(order.id, a, 4);
          expect(attentionOf(order.id, a)).toBeNull();
        });

        it('flags a booking the fleet cancelled, and keeps an older admin follow-up reason', async () => {
          const order = await paid();
          const a = sellerOrderIdOf(order.id, SELLER_A);
          const b = sellerOrderIdOf(order.id, SELLER_B);
          setProgress(a, 'cancelled');
          await progress(order.id, a, 1);
          expect(attentionOf(order.id, a)).toBe('carrier-cancelled');

          // An unconfirmed booking or cancel stays what it is: an admin must check with the fleet.
          orders.rows.set(order.id, {
            ...orders.rows.get(order.id)!,
            sellerOrders: orders.rows
              .get(order.id)!
              .sellerOrders.map((s) =>
                s.id === b ? { ...s, deliveryAttention: 'cancel-unknown' as const } : s,
              ),
          });
          setProgress(b, 'exception');
          await progress(order.id, b, 2);
          expect(attentionOf(order.id, b)).toBe('cancel-unknown');
        });
      });

      it('retries while shipping is down and drops an event without a booking', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        shipping.carrierDown = true;
        expect(await progress(order.id, a, 1)).toEqual(err({ code: 'ordering.try-again' }));
        shipping.carrierDown = false;
        expect(await progress(order.id, a, 1)).toEqual(err({ code: 'validation.failed' }));
        expect(await progress(order.id, 'nope', 2)).toEqual(err({ code: 'validation.failed' }));
      });
    });

    describe('the payout eligibility anchor (package 6b)', () => {
      const anchorDelivery = (n: number) => ({
        eventId: id<'event'>(0xd00 + n),
        subscriber: 'ordering.record-delivery-anchor',
        attempt: 1,
      });
      const delivered = () =>
        written.filter((e) => e.type === 'ordering.seller-order-delivered.v1');
      /** The handler gets the source the event carries, as the subscription passes it. */
      const anchor = (orderId: unknown, sellerOrderId: unknown, n = 1, context = system) =>
        new RecordDeliveryAnchor(gate, deps).execute(context, {
          delivery: anchorDelivery(n),
          orderId: orderId as string,
          sellerOrderId: sellerOrderId as string,
          source:
            (
              delivered().find((e) => e.aggregateId === sellerOrderId)?.payload as
                { source: string } | undefined
            )?.source ?? 'seller-click',
        });

      it('publishes the delivered event once, in the unit of the seller click (version 3, ids only)', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, a);
        written.length = 0;

        expect((await deliver(sellerA, a)).ok).toBe(true);

        expect(delivered()).toEqual([
          expect.objectContaining({
            type: 'ordering.seller-order-delivered.v1',
            aggregateType: 'seller-order',
            aggregateId: a,
            aggregateVersion: 4,
            payload: {
              orderId: order.id,
              sellerOrderId: a,
              sellerId: SELLER_A,
              source: 'seller-click',
            },
          }),
        ]);
        // A second click is a conflict and writes no second event.
        expect((await deliver(sellerA, a)).ok).toBe(false);
        expect(delivered()).toHaveLength(1);
      });

      it('anchors a seller click as seller-click when the carrier never reported a delivery', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        // The carrier picked it up (so it is shipped); the seller then clicks "delivered".
        await ship(sellerA, a);
        await deliver(sellerA, a);
        const row = orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === a)!;

        expect(await anchor(order.id, a)).toEqual(
          ok({ code: 'ordering.delivery-anchor.recorded' }),
        );
        expect(commission.delivered).toEqual([
          {
            orderId: order.id,
            sellerOrderId: a,
            sellerId: SELLER_A,
            orderedAt: order.createdAt,
            deliveredAt: row.deliveredAt,
            source: 'seller-click',
          },
        ]);
        // The same delivery again changes nothing and never reaches commission-payouts twice.
        expect(await anchor(order.id, a)).toEqual(
          ok({ code: 'ordering.delivery-anchor.already-handled' }),
        );
        expect(commission.delivered).toHaveLength(1);
      });

      it('anchors a carrier-confirmed delivery as carrier, and the delivery event is written with it', async () => {
        const order = await paid();
        const b = sellerOrderIdOf(order.id, SELLER_B);
        shipping.carrierShipments.set(b, {
          sellerOrderId: b,
          carrierName: 'Mondapac Drive',
          trackingRef: '01990000-0000-7000-8000-00000000d003',
          trackingUrl: null,
          progress: 'delivered',
        });
        written.length = 0;
        expect(
          await new RecordCarrierProgress(gate, deps).execute(system, {
            delivery: {
              eventId: id<'event'>(0xc01),
              subscriber: 'ordering.record-carrier-progress',
              attempt: 1,
            },
            orderId: order.id,
            sellerOrderId: b,
          }),
        ).toEqual(ok({ code: 'ordering.carrier.handled' }));
        expect(delivered()).toHaveLength(1);
        expect(delivered()[0]).toMatchObject({ aggregateId: b, aggregateVersion: 4 });

        expect(await anchor(order.id, b)).toEqual(
          ok({ code: 'ordering.delivery-anchor.recorded' }),
        );
        expect(commission.delivered).toEqual([
          expect.objectContaining({ sellerOrderId: b, sellerId: SELLER_B, source: 'carrier' }),
        ]);
      });

      it('keeps a seller click as seller-click even when the carrier reports the delivery afterwards', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, a);
        await deliver(sellerA, a);
        // The carrier reports "delivered" only after the click, before the handler runs: live
        // shipment state now says delivered, the event says who confirmed it at the time.
        shipping.carrierShipments.set(a, {
          sellerOrderId: a,
          carrierName: 'Mondapac Drive',
          trackingRef: '01990000-0000-7000-8000-00000000d004',
          trackingUrl: null,
          progress: 'delivered',
        });
        expect(delivered()[0]!.payload).toMatchObject({ source: 'seller-click' });

        expect(await anchor(order.id, a)).toEqual(
          ok({ code: 'ordering.delivery-anchor.recorded' }),
        );
        expect(commission.delivered).toEqual([expect.objectContaining({ source: 'seller-click' })]);
      });

      it('retries while commission-payouts refuses, and anchors nothing meanwhile', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        await ship(sellerA, a);
        await deliver(sellerA, a);

        commission.deliveredFails = { code: 'commission-payouts.terms-unavailable' };
        expect(await anchor(order.id, a)).toEqual(err({ code: 'ordering.try-again' }));
        expect(commission.delivered).toEqual([]);

        // Once commission-payouts accepts, the same event is handled (the mark was never written).
        commission.deliveredFails = null;
        expect(await anchor(order.id, a)).toEqual(
          ok({ code: 'ordering.delivery-anchor.recorded' }),
        );
      });

      it('answers try-again for a seller order that is not delivered, and refuses bad ids and other actors', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        expect(await anchor(order.id, a)).toEqual(err({ code: 'ordering.try-again' }));
        expect(await anchor(order.id, 'nope', 2)).toEqual(err({ code: 'validation.failed' }));
        expect(await anchor('nope', a, 3)).toEqual(err({ code: 'validation.failed' }));
        expect(await anchor(order.id, id<'SellerOrder'>(0x999), 4)).toEqual(
          err({ code: 'validation.failed' }),
        );
        expect(await anchor(order.id, a, 5, sellerA)).toMatchObject({
          ok: false,
          error: { code: 'access.denied' },
        });
        expect(commission.delivered).toEqual([]);
      });
    });

    describe("the seller's acceptance (seller accept flow, phase 1)", () => {
      const accept = (context: CallContext, sellerOrderId: string) =>
        new SellerAcceptOrder(gate, deps).execute(context, { sellerOrderId });
      const fastMinutes = code === 'AU' ? 30 : 20;
      class AcceptanceOn extends ConfigOrderingPolicy {
        override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
          const rules = await super.acceptanceRules(c);
          return rules === null ? null : { ...rules, enabled: true };
        }
      }
      const stored = (orderId: string, sellerOrderId: string) =>
        orders.rows.get(orderId)!.sellerOrders.find((s) => s.id === sellerOrderId)!;
      const turnOn = () => {
        deps = {
          ...deps,
          policy: new AcceptanceOn(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
        };
        atWork(deps.sellerZones);
      };

      it('is accepted at payment while the Market keeps the step off (the default)', async () => {
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);

        expect(stored(order.id, a)).toMatchObject({ acceptedAt: T0, acceptBy: null });
        const listed = await list(sellerA, {});
        expect(listed.ok && listed.value.sellerOrders[0]!.stage).toBe('preparing');
        expect(listed.ok && listed.value.sellerOrders[0]!.actions).not.toContain('accept');
      });

      it('waits for the seller with a clock deadline fixed at payment, and refuses ready until then', async () => {
        turnOn();
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);

        expect(stored(order.id, a)).toMatchObject({
          acceptedAt: null,
          acceptBy: T0.add({ minutes: fastMinutes }),
          // The test target of the fast clock (10 minutes), inside the deadline.
          acceptTargetAt: T0.add({ minutes: 10 }),
        });
        const listed = await list(sellerA, {});
        expect(listed.ok && listed.value.sellerOrders[0]).toMatchObject({
          stage: 'awaiting-acceptance',
          acceptedAt: null,
          acceptBy: T0.add({ minutes: fastMinutes }),
          actions: ['open', 'packing-slip', 'copy-number', 'accept', 'reject'],
        });
        written.length = 0;
        expect(await ready(sellerA, a)).toEqual(
          err({ code: 'ordering.seller-order-not-accepted' }),
        );
        expect(stored(order.id, a).readyAt).toBeNull();
        expect(written).toEqual([]);
      });

      it('gives the parts of an order nobody paid no stage, before and after it is cancelled (BUG-F07)', async () => {
        turnOn();
        const admin = testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'admin',
            accountId: id<'Account'>(0xad),
            sessionId: id<'Session'>(0x62),
            sellerId: null,
          }),
          'order-0007-abcd',
        );
        const stagesOf = async (orderId: string) => {
          const view = await new AdminViewOrder(gate, deps).execute(admin, { orderId });
          return view.ok ? view.value.sellerOrders.map((s) => s.stage) : view;
        };
        const unpaid = await placed();
        expect(await stagesOf(unpaid.id)).toEqual([null, null]);
        Object.assign(orders.rows.get(unpaid.id)!, { status: 'cancelled', cancelledAt: T0 });
        expect(await stagesOf(unpaid.id)).toEqual([null, null]);

        // Once paid, every part has its stage: it waits for its seller.
        const order = await paid();
        expect(await stagesOf(order.id)).toEqual(['awaiting-acceptance', 'awaiting-acceptance']);
      });

      it('lists only the orders waiting for an answer under awaiting-acceptance, and counts them', async () => {
        turnOn();
        const first = await paid();
        await paid();
        const a = sellerOrderIdOf(first.id, SELLER_A);
        await accept(sellerA, a);

        const waiting = await list(sellerA, { status: 'awaiting-acceptance' });
        const toShip = await list(sellerA, { status: 'to-ship' });
        expect(waiting.ok && waiting.value.sellerOrders.map((s) => s.stage)).toEqual([
          'awaiting-acceptance',
        ]);
        expect(waiting.ok && waiting.value.sellerOrders[0]!.sellerOrderId).not.toBe(a);
        // The to-ship step still holds both; the counts do not depend on the filter.
        expect(toShip.ok && toShip.value.sellerOrders).toHaveLength(2);
        expect(waiting.ok && waiting.value.counts).toMatchObject({
          toShip: 2,
          awaitingAcceptance: 1,
        });
        const paged = await list(sellerA, { page: 1, status: 'awaiting-acceptance' });
        expect(paged.ok && paged.value.paging?.total).toBe(1);
      });

      it('lists each order under one stage tab (answer, preparing, ready, closed) and counts them', async () => {
        turnOn();
        await paid(); // waits for an answer
        const preparing = await paid();
        const readyOne = await paid();
        const closed = await paid();
        const p = sellerOrderIdOf(preparing.id, SELLER_A);
        const r = sellerOrderIdOf(readyOne.id, SELLER_A);
        await accept(sellerA, p);
        await accept(sellerA, r);
        expect((await ready(sellerA, r)).ok).toBe(true);
        Object.assign(stored(closed.id, sellerOrderIdOf(closed.id, SELLER_A)), {
          cancelledAt: T0,
          cancelKind: 'seller-rejected',
        });

        const stageOf = async (status: string) => {
          const listed = await list(sellerA, { status });
          return listed.ok ? listed.value.sellerOrders.map((s) => s.stage) : null;
        };
        expect(await stageOf('awaiting-acceptance')).toEqual(['awaiting-acceptance']);
        expect(await stageOf('preparing')).toEqual(['preparing']);
        expect(await stageOf('ready')).toEqual(['ready']);
        expect(await stageOf('closed')).toEqual(['rejected']);
        const all = await list(sellerA, { status: 'ready' });
        expect(all.ok && all.value.counts).toMatchObject({
          toShip: 3,
          awaitingAcceptance: 1,
          preparing: 1,
          ready: 1,
          cancelled: 1,
        });
        const paged = await list(sellerA, { page: 1, status: 'closed' });
        expect(paged.ok && paged.value.paging?.total).toBe(1);
      });

      it('takes a rejected order out of the awaiting-acceptance list and its count', async () => {
        turnOn();
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        // A rejection, an expiry or a cancel all end with cancelled_at set.
        Object.assign(stored(order.id, a), { cancelledAt: T0 });

        const waiting = await list(sellerA, { status: 'awaiting-acceptance' });
        expect(waiting.ok && waiting.value.sellerOrders).toEqual([]);
        expect(waiting.ok && waiting.value.counts.awaitingAcceptance).toBe(0);
      });

      it('accepts once, writes one event with ids only, and answers a repeat with the same state', async () => {
        turnOn();
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        written.length = 0;

        expect(await accept(sellerB, a)).toEqual(err({ code: 'ordering.seller-order-not-found' }));
        expect(await accept(sellerA, 'not-an-id')).toMatchObject({ ok: false });
        expect(written).toEqual([]);

        const first = await accept(sellerA, a);
        expect(first.ok && first.value).toMatchObject({ acceptedAt: T0, stage: 'preparing' });
        const again = await accept(sellerA, a);
        expect(again.ok && again.value.acceptedAt).toEqual(T0);
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({
          type: 'ordering.seller-order-accepted.v1',
          aggregateId: a,
          aggregateVersion: 1,
        });
        expect(written[0]!.payload).toEqual({
          orderId: order.id,
          sellerOrderId: a,
          sellerId: SELLER_A,
        });
        // The other seller's part of the order still waits for its own answer.
        const b = sellerOrderIdOf(order.id, SELLER_B);
        expect(stored(order.id, b).acceptedAt).toBeNull();

        // Accepted, the order can be made ready: a later version than the acceptance.
        const done = await ready(sellerA, a);
        expect(done.ok && done.value.readyAt).toEqual(T0);
        expect(written[1]).toMatchObject({
          type: 'ordering.seller-order-ready.v1',
          aggregateVersion: 2,
        });
      });

      it('refuses to accept a cancelled seller order and writes nothing', async () => {
        turnOn();
        const order = await paid();
        const a = sellerOrderIdOf(order.id, SELLER_A);
        const current = orders.rows.get(order.id)!;
        orders.rows.set(order.id, {
          ...current,
          sellerOrders: current.sellerOrders.map((s) =>
            s.id === a ? { ...s, cancelledAt: T0 } : s,
          ),
        });
        written.length = 0;

        expect(await accept(sellerA, a)).toEqual(err({ code: 'ordering.seller-order-refunded' }));
        expect(stored(order.id, a).acceptedAt).toBeNull();
        expect(written).toEqual([]);
      });

      it('counts business time in the seller zone for pickup, and retries before money moves when the zone cannot be read', async () => {
        turnOn();
        const zones = deps.sellerZones as FakeSellerZones;
        zones.zones.set(SELLER_A, code === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo');
        const started = await start(customer, {
          addressId: ADDRESS,
          deliveryMethods: { [SELLER_A]: { method: 'pickup' } },
        });
        if (!started.ok) throw new Error('checkout failed');
        const orderId = started.value.orderId;

        zones.down = true;
        expect(await confirm(orderId)).toEqual(err({ code: 'ordering.try-again' }));
        expect(gateway.captured).toEqual([]);
        expect(inventory.committed).toEqual([]);
        expect(orders.rows.get(orderId)!.status).toBe('pending-payment');

        zones.down = false;
        expect(await confirm(orderId)).toEqual(ok('confirmed'));
        const a = sellerOrderIdOf(orderId, SELLER_A);
        const b = sellerOrderIdOf(orderId, SELLER_B);
        const rules = (await deps.policy.acceptanceRules(system))!;
        expect(stored(orderId, a).acceptBy).toEqual(
          addBusinessMinutes(
            T0,
            rules.businessMinutes,
            rules.businessHours,
            zones.zones.get(SELLER_A)!,
          ),
        );
        // Seller B kept its clock-time method.
        expect(stored(orderId, b).acceptBy).toEqual(T0.add({ minutes: fastMinutes }));
      });
    });
  });

  describe('commission and the seller ledger', () => {
    it("freezes each seller's rate on its lines at placement; a later change does not touch them", async () => {
      commission.rates.set(SELLER_A, 1000);
      const order = await placed();
      const rateOf = (sellerId: Id<'Seller'>) => {
        const sellerOrder = order.sellerOrders.find((s) => s.sellerId === sellerId)!;
        return order.lines
          .filter((l) => l.sellerOrderId === sellerOrder.id)
          .map((l) => l.commissionRateBps);
      };
      expect(rateOf(SELLER_A)).toEqual([1000, 1000]);
      expect(rateOf(SELLER_B)).toEqual([1500]);
      expect(order.sellerOrders.map((s) => s.ledgerState)).toEqual(['pending', 'pending']);

      commission.rates.set(SELLER_A, 2500);
      commission.marketRateBps = 500;
      expect(
        orders.rows
          .get(order.id)!
          .lines.map((l) => l.commissionRateBps)
          .sort(),
      ).toEqual([1000, 1000, 1500]);
    });

    it("freezes the exclusive seller and its lower rate on that seller's lines only (customers phase 4b)", async () => {
      const since = T0.subtract({ hours: 24 * 10 });
      customers.exclusive.set(ACCOUNT, { sellerId: SELLER_A, since });
      commission.exclusiveRates.set(SELLER_A, 750);
      const order = await placed();
      expect(customers.exclusiveReads).toBe(1);
      expect(commission.exclusiveAsked.at(-1)).toEqual({ sellerId: SELLER_A, since });
      const linesOf = (sellerId: Id<'Seller'>) => {
        const sellerOrder = order.sellerOrders.find((s) => s.sellerId === sellerId)!;
        return order.lines
          .filter((l) => l.sellerOrderId === sellerOrder.id)
          .map((l) => [
            l.commissionRateBps,
            l.commissionRateReason,
            l.exclusiveSeller,
            l.commissionStandardRateBps,
          ]);
      };
      // The lowered lines also keep the rate they would have carried (for the seller's savings).
      expect(linesOf(SELLER_A)).toEqual([
        [750, 'exclusive', true, 1500],
        [750, 'exclusive', true, 1500],
      ]);
      expect(linesOf(SELLER_B)).toEqual([[1500, 'standard', false, null]]);
    });

    it("freezes the difference of a product's category on its line only (ADR-0077)", async () => {
      commission.categoryDifferences.set(OFFER_3, -300);
      const order = await placed();
      const ofOffer = (offerId: Id<'Offer'>) => {
        const { commissionRateBps, commissionCategoryDifferenceBps } = order.lines.find(
          (l) => l.offerId === offerId,
        )!;
        return [commissionRateBps, commissionCategoryDifferenceBps];
      };
      expect(ofOffer(OFFER_3)).toEqual([1200, -300]);
      expect(ofOffer(OFFER_1)).toEqual([1500, null]);
    });

    it('marks the exclusive seller even when no lower rate applies', async () => {
      customers.exclusive.set(ACCOUNT, { sellerId: SELLER_B, since: T0 });
      const order = await placed();
      expect(order.lines.map((l) => [l.commissionRateReason, l.exclusiveSeller]).sort()).toEqual([
        ['standard', false],
        ['standard', false],
        ['standard', true],
      ]);
    });

    it('places the order at the standard rate when the exclusive seller cannot be read', async () => {
      commission.exclusiveRates.set(SELLER_A, 750);
      customers.exclusive.set(ACCOUNT, { sellerId: SELLER_A, since: T0 });
      customers.exclusiveFailure = { code: 'customers.unavailable' };
      const failed = await placed();
      expect(failed.lines.every((l) => l.commissionRateReason === 'standard')).toBe(true);
      expect(failed.lines.some((l) => l.exclusiveSeller)).toBe(false);
      expect(commission.exclusiveAsked.at(-1)).toBeNull();
      customers.exclusiveFailure = null;
      customers.exclusiveThrows = true;
      const thrown = await placed();
      expect(thrown.lines.every((l) => l.commissionRateReason === 'standard')).toBe(true);
      expect(commission.exclusiveAsked.at(-1)).toBeNull();
    });

    it('opens no order when the rates cannot be read (fail closed)', async () => {
      commission.down = true;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(orders.rows.size).toBe(0);
      expect(inventory.reserved).toEqual([]);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('opens no order, and gives the goods back, when the general rate ends during checkout', async () => {
      // The rate read just before its end; the reservation then passes it.
      const end = clock.now();
      commission.validUntil = end;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(orders.rows.size).toBe(0);
      expect(inventory.calls).toEqual(['reserve', 'release-own']);
      expect(gateway.cardPayments).toEqual([]);
      commission.validUntil = end.add({ milliseconds: 1 });
      expect((await start()).ok).toBe(true);
    });

    it('sends each paid seller order to the ledger through the worker, once, and retries a refusal', async () => {
      const record = () => new RecordLedger(gate, deps).execute(system, {});
      tax.commission = { rateBps: 1000, method: 'on-top' };
      const order = await placed();
      // The ledger gets what the order froze, never what applies when it posts.
      tax.commission = null;
      // Seller B's part was placed without a delivery quote, so its fee is its own.
      const at = orders.rows.get(order.id)!;
      orders.rows.set(order.id, {
        ...at,
        sellerOrders: at.sellerOrders.map((s) =>
          s.sellerId === SELLER_A ? s : { ...s, shipping: 700n, deliveryQuote: null },
        ),
      });

      // Not paid yet: nothing goes to the ledger.
      expect(await record()).toEqual(ok({ recorded: 0, failed: [], stuck: [] }));
      expect(await confirm(order.id)).toEqual(ok('confirmed'));

      commission.recordFails = { code: 'commission-payouts.rate-unavailable' };
      expect(await record()).toMatchObject({ ok: true, value: { recorded: 0 } });
      commission.recordFails = null;
      expect(await record()).toEqual(ok({ recorded: 2, failed: [], stuck: [] }));

      const stored = orders.rows.get(order.id)!;
      // One event per mark, published after the ledger's own.
      const marks = () => written.filter((e) => e.type === 'ordering.ledger-marked.v1');
      expect(marks().map((e) => e.payload)).toMatchObject(
        stored.sellerOrders.map((s) => ({
          orderId: order.id,
          sellerOrderId: s.id,
          refundId: null,
        })),
      );
      expect(stored.sellerOrders.map((s) => s.ledgerState)).toEqual(['recorded', 'recorded']);
      const sellerA = stored.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
      const sent = commission.recorded.find((r) => r.sellerOrderId === sellerA.id)!;
      expect(sent).toMatchObject({
        orderId: order.id,
        sellerId: SELLER_A,
        currency,
        // The platform's carrier delivers (a frozen quote): the fee is not the seller's.
        shipping: 0n,
        commissionTax: { rateBps: 1000, method: 'on-top' },
      });
      expect(sellerA).toMatchObject({ shipping: 500n });
      expect(sellerA.deliveryQuote).not.toBeNull();
      expect(commission.recorded.find((r) => r.sellerId !== SELLER_A)?.shipping).toBe(700n);
      expect(sent.paidAt.equals(stored.confirmedAt!)).toBe(true);
      expect(
        sent.lines.map((l) => [l.lineAmount, l.taxInclusive, l.taxRateBps, l.commissionRateBps]),
      ).toEqual(
        stored.lines
          .filter((l) => l.sellerOrderId === sellerA.id)
          .map((l) => [l.lineAmount, l.taxInclusive, l.taxRateBps, 1500]),
      );
      // The line's own frozen tax rate goes to the ledger (never the flat provisional one).
      expect(sent.lines.every((l) => typeof l.taxRateBps === 'number')).toBe(true);

      // Marked, so the next run finds nothing; only the system actor may run it.
      expect(await record()).toEqual(ok({ recorded: 0, failed: [], stuck: [] }));
      expect(commission.recorded).toHaveLength(2);
      expect(marks()).toHaveLength(2);
      expect(await new RecordLedger(gate, deps).execute(customer, {})).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
    });

    it('refuses a seller order whose lines carry no frozen rate', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      const stored = orders.rows.get(order.id)!;
      orders.rows.set(order.id, {
        ...stored,
        lines: stored.lines.map((l) => ({ ...l, commissionRateBps: null })),
      });
      const result = await new RecordLedger(gate, deps).execute(system, {});
      expect(result).toMatchObject({ ok: true, value: { recorded: 0 } });
      expect(result.ok && result.value.failed.map((f) => f.code)).toEqual([
        'ordering.rate-not-frozen',
        'ordering.rate-not-frozen',
      ]);
      expect(commission.recorded).toEqual([]);
      // Each refusal is counted, so the queue takes other seller orders first.
      expect([...orders.ledgerFailures.values()]).toEqual([1, 1]);
    });

    it('reports a seller order as stuck once, when its refusals reach 5', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      commission.recordFails = { code: 'commission-payouts.rate-unavailable' };
      const run = () => new RecordLedger(gate, deps).execute(system, {});
      const stuckPerRun: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        const result = await run();
        stuckPerRun.push(result.ok ? result.value.stuck.length : -1);
        if (i === 4 && result.ok) {
          expect(result.value.stuck.map((entry) => [entry.attempts, entry.code])).toEqual([
            [5, 'commission-payouts.rate-unavailable'],
            [5, 'commission-payouts.rate-unavailable'],
          ]);
        }
      }
      expect(stuckPerRun).toEqual([0, 0, 0, 0, 2, 0]);
    });
  });

  describe('discounts (promotions package T2)', () => {
    // A postcode in a ServiceArea of the Market under test: its code is the promotions zone.
    const postcode = code === 'AU' ? '4109' : '1000001';
    const zone = code === 'AU' ? 'greater-brisbane' : 'zz-central';
    const lineKey = (l: { offerId: string }) => l.offerId;
    const emptyQuote = (): QuoteRequest => ({
      lines: [],
      shipping: [],
      code: null,
      isFirstOrder: false,
      customerAccountId: null,
      testMode: false,
      orderCommission: money(0n, currency),
    });
    const startWith = (extra: Record<string, unknown>) =>
      new PayByCard(gate, deps).execute(customer, {
        addressId: ADDRESS,
        confirmationToken: 'ctoken_test_1',
        ...extra,
      });
    /** Seller A's 2 × 1000 line: the seller funds 100 of a discount. */
    const sellerFundedOnOffer1 = () => {
      promotions.lineDiscount = (l) =>
        l.productId === (OFFER_1 as string) ? { sellerShare: 100n, platformShare: 0n } : null;
    };

    beforeEach(() => {
      customers.addresses.set(ADDRESS, {
        accountId: ACCOUNT,
        address: { ...TEST_DELIVERY_ADDRESS, postcode },
      });
    });

    it('asks promotions as the customer, with the products, the zone, no test mode and the commission', async () => {
      const order = await placed();

      expect(promotions.quotes).toHaveLength(1);
      const { context, request } = promotions.quotes[0]!;
      expect(context).toBe(customer);
      expect(request.testMode).toBe(false);
      expect(request.customerAccountId).toBe(ACCOUNT);
      expect(request.isFirstOrder).toBe(true);
      expect(request.code).toBeNull();
      expect(request.lines.map((l) => [l.sellerId, l.productId, l.unitPrice, l.quantity])).toEqual(
        order.lines.map((l) => [
          order.sellerOrders.find((s) => s.id === l.sellerOrderId)!.sellerId,
          l.offerId,
          l.unitPrice,
          l.quantity,
        ]),
      );
      // Only seller A's delivery costs something; it carries the address's ServiceArea code.
      expect(request.shipping.map((c) => [c.sellerId, c.zoneCode, c.amount])).toEqual([
        [SELLER_A, zone, money(500n, currency)],
      ]);
      // The commission as the ledger posts it: each line's own tax rate (from the strategy in
      // force, not the Market's provisional rate) out of each inclusive line.
      const halfUp = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);
      const commissionOf = (amount: bigint) =>
        halfUp(halfUp(amount * 10_000n, 10_000n + BigInt(tax.rateBps)) * 1500n, 10_000n);
      expect(request.orderCommission).toEqual(
        money(commissionOf(2000n) + commissionOf(750n) + commissionOf(99n), currency),
      );
      // Nothing was discounted, so nothing is redeemed.
      expect(promotions.redeems).toEqual([]);
    });

    it('caps by each line’s own rate: a GST-free line keeps its whole amount as base', async () => {
      const free = code === 'AU' ? 'gst_free' : 'zz_zero';
      taxCategories.byOffer.set(OFFER_1, free);
      tax.categoryRatesBps.set(free, 0);
      await placed();
      const { request } = promotions.quotes[0]!;
      const halfUp = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);
      const taxed = (amount: bigint) =>
        halfUp(halfUp(amount * 10_000n, 10_000n + BigInt(tax.rateBps)) * 1500n, 10_000n);
      // Offer 1 (2000) at rate 0: 15 % of 2000 = 300, not 15 % of 2000 / 1.1.
      expect(request.orderCommission).toEqual(
        money(halfUp(2000n * 1500n, 10_000n) + taxed(750n) + taxed(99n), currency),
      );
    });

    it('opens no order when the rates change between the cap and the tax (fail closed)', async () => {
      tax.rateAfterFirstCall = tax.rateBps + 500;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(tax.calls).toHaveLength(2);
      expect(orders.rows.size).toBe(0);
      expect(inventory.reserved).toEqual([]);
    });

    it('opens no order when only the second tax answer fails (fail closed)', async () => {
      tax.failAfterCalls = 1;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(tax.calls).toHaveLength(2);
      expect(orders.rows.size).toBe(0);
    });

    it('freezes the discount on the line, taxes and charges the net amount, then redeems it', async () => {
      sellerFundedOnOffer1();
      const started = await start();
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      const order = orders.rows.get(started.value.orderId)!;

      const discounted = order.lines.find((l) => lineKey(l) === OFFER_1)!;
      expect([
        discounted.lineAmount,
        discounted.discountAmount,
        discounted.discountSellerShare,
        discounted.discountPlatformShare,
      ]).toEqual([2000n, 100n, 100n, 0n]);
      expect(
        order.lines.filter((l) => l !== discounted).every((l) => l.discountAmount === 0n),
      ).toBe(true);
      // The seller paid all of the discount, so the tax is that of what is left: 1900 holding 10% is 173.
      expect(discounted.taxAmount).toBe(173n);
      // The first call only asks each line's rate (for the commission cap); the second taxes it.
      expect(tax.calls.at(-1)![0]!.amount).toBe(1900n);
      const sellerA = order.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
      expect([sellerA.subtotal, sellerA.discount, sellerA.shipping, sellerA.total]).toEqual([
        2099n,
        100n,
        500n,
        2499n,
      ]);
      expect(started.value.total).toEqual(money(2000n + 750n + 99n + 500n - 100n, currency));
      // The card is charged A's goods net of the discount, A's delivery and B's goods.
      expect(gateway.cardPayments[0]!.amount).toBe(1999n + 500n + 750n);

      // Redeemed once, after the order was stored, as the customer, with what the order holds.
      expect(promotions.redeems).toHaveLength(1);
      const redeemed = promotions.redeems[0]!;
      expect(redeemed.context).toBe(customer);
      expect(redeemed.request).toMatchObject({ orderId: order.id, customerAccountId: ACCOUNT });
      expect(redeemed.request.request).toBe(promotions.quotes[0]!.request);
      expect(redeemed.request.expected.lines.map((l) => l.discount)).toEqual([100n]);
    });

    describe('the tax of a discount the platform pays (ADR-0073, addendum)', () => {
      // The adviser's example: an item of 33.00 with 8.00 off, paid by the platform. Seller B's goods
      // earn the commission that such a discount is capped by.
      const itemOf = (taxInclusive: boolean, sellerShare: bigint, platformShare: bigint) => {
        cart.lines = [
          line(OFFER_1, SELLER_A, 3300n, 1, { taxInclusive }),
          line(OFFER_2, SELLER_B, 30_000n, 1, { taxInclusive }),
        ];
        promotions.lineDiscount = (l) =>
          l.productId === (OFFER_1 as string) ? { sellerShare, platformShare } : null;
      };
      const goodsLine = async () => {
        const order = await placed();
        const part = order.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
        return { order, part, only: order.lines.find((l) => l.offerId === OFFER_1)! };
      };

      it('leaves the tax of the goods as it was without the discount', async () => {
        itemOf(true, 0n, 800n);
        const { order, only, part } = await goodsLine();
        expect(tax.calls.at(-1)![0]!.amount).toBe(3300n);
        expect(only.taxAmount).toBe(300n);
        // The buyer still pays the price less the whole discount, and the delivery.
        expect([part.subtotal, part.discount, part.total]).toEqual([3300n, 800n, 2500n + 500n]);
        expect(gateway.cardPayments[0]!.amount).toBe(order.total.amount);
        // The summary shown before paying says the same tax as the order holds.
        const summary = await new CheckoutSummaryOf(gate, deps).execute(customer, {
          addressId: ADDRESS,
        });
        // Seller B's 300.00 holds 27.27.
        expect(summary.ok && summary.value.tax.amount).toBe(300n + 2727n + part.shippingTax!);
      });

      it('adds the same tax on top where prices exclude it', async () => {
        itemOf(false, 0n, 800n);
        tax.rateBps = 1500;
        const { only, part } = await goodsLine();
        expect(only.taxAmount).toBe(495n);
        expect(part.total).toBe(2500n + 495n + 500n);
      });

      it("takes only the seller's part of a shared discount off the taxed amount", async () => {
        itemOf(true, 550n, 250n);
        expect((await goodsLine()).only.taxAmount).toBe(250n);
        orders.rows.clear();
        // Paid by the seller alone: taxed on what the buyer pays, as before.
        itemOf(true, 800n, 0n);
        expect((await goodsLine()).only.taxAmount).toBe(227n);
      });

      const rule = () => deps.platformDiscountTax as FakePlatformDiscountTax;

      it("follows the Market's rule in force, and freezes it on the order", async () => {
        itemOf(true, 0n, 800n);
        const before = await goodsLine();
        expect([before.only.taxAmount, before.order.platformDiscountTax]).toEqual([
          300n,
          'does-not-reduce',
        ]);
        // The rule changes: only the next order follows it.
        rule().rule = 'reduces';
        const placedBefore = orders.rows.get(before.order.id)!;
        expect(placedBefore.lines.find((l) => l.offerId === OFFER_1)!.taxAmount).toBe(300n);
        expect(placedBefore.platformDiscountTax).toBe('does-not-reduce');
        const after = await goodsLine();
        expect([after.only.taxAmount, after.order.platformDiscountTax]).toEqual([227n, 'reduces']);
        // The buyer pays the same either way: the price holds the tax.
        expect(after.part.total).toBe(before.part.total);
        // On top of the price, the lower tax is what the buyer pays less.
        orders.rows.clear();
        itemOf(false, 0n, 800n);
        tax.rateBps = 1500;
        const onTop = await goodsLine();
        expect([onTop.only.taxAmount, onTop.part.total]).toEqual([375n, 2500n + 375n + 500n]);
      });

      it('places no order when the rule cannot be read, and asks only when it matters', async () => {
        rule().fail = true;
        itemOf(true, 0n, 800n);
        expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
        expect(orders.rows.size).toBe(0);
        expect(inventory.reserved).toEqual([]);
        // A discount the seller pays needs no rule, and leaves none on the order.
        rule().calls = 0;
        itemOf(true, 800n, 0n);
        const { order } = await goodsLine();
        expect(rule().calls).toBe(0);
        expect(order.platformDiscountTax).toBeUndefined();
      });

      it('taxes goods at 0 at 0, and a code paid by the platform like any other discount', async () => {
        itemOf(true, 0n, 800n);
        promotions.codes.add('POINTS-8');
        const started = await startWith({ code: 'POINTS-8' });
        if (!started.ok) throw new Error('not started');
        const taxed = orders.rows.get(started.value.orderId)!;
        expect(taxed.lines.find((l) => l.offerId === OFFER_1)!.taxAmount).toBe(300n);
        orders.rows.clear();
        const free = code === 'AU' ? 'gst_free' : 'zz_zero';
        taxCategories.byOffer.set(OFFER_1, free);
        tax.categoryRatesBps.set(free, 0);
        expect((await goodsLine()).only.taxAmount).toBe(0n);
      });

      it('still taxes a delivery on what the buyer pays for it', async () => {
        itemOf(true, 0n, 0n);
        promotions.shippingDiscount = () => 280n;
        const { part } = await goodsLine();
        expect([part.shippingDiscount, part.shippingTax]).toEqual([280n, 20n]);
      });

      it('places no order whose tax would be above what the buyer pays for the goods', async () => {
        itemOf(true, 0n, 3001n);
        expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
        expect(orders.rows.size).toBe(0);
        expect(inventory.reserved).toEqual([]);
        // At the tax itself the order can still be refunded.
        itemOf(true, 0n, 3000n);
        expect((await goodsLine()).only.taxAmount).toBe(300n);
      });
    });

    it('pays the seller the line less its own share of the discount, never the platform share', async () => {
      promotions.lineDiscount = (l) =>
        l.productId === (OFFER_1 as string) ? { sellerShare: 100n, platformShare: 50n } : null;
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      expect(await new RecordLedger(gate, deps).execute(system, {})).toMatchObject({
        ok: true,
        value: { recorded: 2 },
      });
      const sellerA = order.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
      const sent = commission.recorded.find((r) => r.sellerOrderId === sellerA.id)!;
      expect(sent.lines.map((l) => l.lineAmount).sort()).toEqual([1900n, 99n].sort());
    });

    it('quotes again with the commission left after the seller share when the platform funds part', async () => {
      promotions.lineDiscount = (l) =>
        l.productId === (OFFER_1 as string) ? { sellerShare: 1000n, platformShare: 10n } : null;
      const order = await placed();

      expect(promotions.quotes).toHaveLength(2);
      const [first, second] = promotions.quotes.map((q) => q.request.orderCommission.amount);
      expect(second).toBeLessThan(first!);
      // The order holds the second quote, and the redemption repeats it.
      expect(promotions.redeems[0]!.request.request).toBe(promotions.quotes[1]!.request);
      expect(order.lines.find((l) => lineKey(l) === OFFER_1)!.discountAmount).toBe(1010n);
    });

    it('keeps the last quote its order can pay for when a gift comes and goes with the commission', async () => {
      // Given whole or not at all: with the first commission the platform's gift fits and the seller's
      // discount applies too; with the commission that is left it does not, and the seller's goes too.
      let first: bigint | null = null;
      const calculate = promotions.calculate.bind(promotions);
      promotions.calculate = (request) => {
        first ??= request.orderCommission.amount;
        const fits = request.orderCommission.amount >= first;
        promotions.lineDiscount = (l) =>
          l.productId === (OFFER_1 as string)
            ? fits
              ? { sellerShare: 1000n, platformShare: 10n }
              : { sellerShare: 0n, platformShare: 5n }
            : null;
        return calculate(request);
      };
      const order = await placed();

      expect(promotions.quotes).toHaveLength(3);
      // The second quote: its own order earns more commission than it was given.
      expect(order.lines.find((l) => lineKey(l) === OFFER_1)!.discountAmount).toBe(5n);
      expect(promotions.redeems[0]!.request.request).toBe(promotions.quotes[1]!.request);
    });

    describe('commission rewards (marketing 3.6)', () => {
      const amountOf = (sellerId: Id<'Seller'>, remainingMinor: bigint) =>
        commission.rewards.set(sellerId, [
          {
            id: id<'CommissionReward'>(0x91),
            kind: 'AMOUNT',
            rateBps: null,
            remainingMinor,
            endsAt: T0.add({ hours: 24 }),
          },
        ]);
      const cardOrder = () => gateway.cardPayments[0]!;

      it('quotes the discounts with the commission left after the rewards, and holds what it counted', async () => {
        await placed();
        const full = promotions.quotes[0]!.request.orderCommission.amount;
        expect(commissionRewards.held).toEqual([]);
        orders.rows.clear();
        amountOf(SELLER_A, 40n);
        const order = await placed();

        expect(promotions.quotes.at(-1)!.request.orderCommission.amount).toBe(full - 40n);
        expect(commissionRewards.held).toHaveLength(1);
        const [held] = commissionRewards.held;
        expect(held!.orderId).toBe(order.id);
        const lines = held!.sellerOrders.flatMap((one) => one.lines);
        expect(lines.map((line) => line.orderLineId).sort()).toEqual(
          order.lines.map((line) => line.id).sort(),
        );
        expect(lines.reduce((sum, line) => sum + line.quotedReward, 0n)).toBe(40n);
        const sellerB = held!.sellerOrders.find((one) => one.sellerId === SELLER_B)!;
        expect(sellerB.lines.every((line) => line.quotedReward === 0n)).toBe(true);
      });

      it('holds what the quote the order kept counted with, after the seller share of its discounts', async () => {
        promotions.lineDiscount = (l) =>
          l.productId === (OFFER_1 as string) ? { sellerShare: 1000n, platformShare: 10n } : null;
        amountOf(SELLER_A, 1_000_000n);
        const order = await placed();
        // Seller A pays no commission, so only seller B's is left to fund a discount.
        const last = promotions.quotes.at(-1)!.request.orderCommission.amount;
        const halfUp = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);
        const commissionOf = (amount: bigint) =>
          halfUp(halfUp(amount * 10_000n, 10_000n + BigInt(tax.rateBps)) * 1500n, 10_000n);
        expect(last).toBe(commissionOf(750n));
        const held = commissionRewards.held[0]!.sellerOrders.flatMap((one) => one.lines).find(
          (line) => line.orderLineId === order.lines.find((l) => lineKey(l) === OFFER_1)!.id,
        )!;
        expect([held.lineAmount, held.quotedReward]).toEqual([1000n, commissionOf(1000n)]);
      });

      it('holds what the returned quote counted when the shares go back and forth', async () => {
        let first: bigint | null = null;
        const calculate = promotions.calculate.bind(promotions);
        promotions.calculate = (request) => {
          first ??= request.orderCommission.amount;
          const fits = request.orderCommission.amount >= first;
          promotions.lineDiscount = (l) =>
            l.productId === (OFFER_1 as string)
              ? fits
                ? { sellerShare: 1000n, platformShare: 10n }
                : { sellerShare: 0n, platformShare: 5n }
              : null;
          return calculate(request);
        };
        // More than the commission of the smaller line: only the full line can carry it.
        amountOf(SELLER_A, 200n);
        const order = await placed();
        expect(order.lines.find((l) => lineKey(l) === OFFER_1)!.discountAmount).toBe(5n);
        const quoted = commissionRewards.held[0]!.sellerOrders.flatMap((one) => one.lines);
        expect(quoted.reduce((sum, line) => sum + line.quotedReward, 0n)).toBe(200n);
      });

      it.each(['refused', 'down'] as const)(
        'goes on to the card when the hold is %s',
        async (mode) => {
          amountOf(SELLER_A, 40n);
          commissionRewards.mode = mode;
          const started = await start();
          expect(started.ok).toBe(true);
          expect(cardOrder().amount).toBe(3349n);
        },
      );

      it('never tells the buyer: the answer and the total are the same with a reward', async () => {
        amountOf(SELLER_A, 40n);
        const started = await start();
        if (!started.ok) throw new Error('not started');
        expect(started.value.total).toEqual(money(3349n, currency));
        const summary = await new CheckoutSummaryOf(gate, deps).execute(customer, {
          addressId: ADDRESS,
        });
        expect(summary.ok).toBe(true);
        const told = JSON.stringify([started, summary], (_key, value: unknown) =>
          typeof value === 'bigint' ? value.toString() : value,
        );
        expect(told).toContain('3349');
        expect(told).not.toMatch(/reward|commission/iu);
      });
    });

    it('takes the discount off the delivery price and charges no zero-priced delivery', async () => {
      promotions.shippingDiscount = () => 500n;
      const order = await placed();

      const sellerA = order.sellerOrders.find((s) => s.sellerId === SELLER_A)!;
      expect([
        sellerA.shipping,
        sellerA.shippingDiscount,
        sellerA.shippingTax,
        sellerA.total,
      ]).toEqual([500n, 500n, 0n, 2099n]);
      expect(sellerA.freeDeliveryReason).toBe('threshold');
      // A's delivery is free: the card is charged the goods only.
      expect(gateway.cardPayments[0]!.amount).toBe(2099n + 750n);
    });

    it('freezes why each delivery was discounted, and nothing for one that was not', async () => {
      promotions.shippingReason = () => 'both';
      const undiscounted = await placed();
      expect(undiscounted.sellerOrders.map((s) => s.freeDeliveryReason)).toEqual([null, null]);

      promotions.shippingDiscount = (charge) => (charge.sellerId === SELLER_A ? 200n : 0n);
      const order = await placed();
      const reasonOf = (sellerId: string) =>
        order.sellerOrders.find((s) => s.sellerId === sellerId)!.freeDeliveryReason;
      expect([reasonOf(SELLER_A), reasonOf(SELLER_B)]).toEqual(['both', null]);
    });

    it('asks with the first-order flag off once the customer has a paid order', async () => {
      const first = await placed();
      expect(await confirm(first.id)).toEqual(ok('confirmed'));
      await placed();
      expect(promotions.quotes.map((q) => q.request.isFirstOrder)).toEqual([true, false]);
    });

    it('passes the typed code; refuses one that gives nothing or is malformed, taking nothing', async () => {
      promotions.codes.add('WELCOME10');
      sellerFundedOnOffer1();
      expect((await startWith({ code: ' WELCOME10 ' })).ok).toBe(true);
      expect(promotions.quotes[0]!.request.code).toBe('WELCOME10');

      inventory.calls.length = 0;
      expect(await startWith({ code: 'NOPE' })).toEqual(
        err({
          code: 'ordering.discount-code-not-applied',
          reason: 'not-usable',
          remaining: null,
        }),
      );
      expect(await startWith({ code: 42 })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] }),
      );
      expect(await startWith({ code: 'x'.repeat(65) })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'code', code: 'format' }] }),
      );
      expect(inventory.calls).toEqual([]);
      // An empty code is no code.
      expect((await startWith({ code: '' })).ok).toBe(true);
    });

    it('fails closed, taking nothing, when promotions cannot answer', async () => {
      promotions.quoteFailure = { code: 'promotions.unavailable' };
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('cancels the order and shows the new total when the discounts no longer hold', async () => {
      sellerFundedOnOffer1();
      promotions.redeemAnswers.push(
        err({ code: 'promotions.quote-changed', quote: promotions.calculate(emptyQuote()) }),
      );
      // The discount is gone by the time the order is priced again.
      const quoteOnce = promotions.lineDiscount;
      let asked = 0;
      promotions.lineDiscount = (l) => (asked++ < 3 ? quoteOnce(l) : null);

      const answer = await start();

      expect(answer).toEqual(
        err({ code: 'ordering.price-changed', total: money(2000n + 750n + 99n + 500n, currency) }),
      );
      const [order] = [...orders.rows.values()];
      expect(order).toMatchObject({ status: 'cancelled', cancelReason: 'discount-changed' });
      expect(inventory.calls).toEqual(['reserve', 'release-own']);
      expect(gateway.cardPayments).toEqual([]);
      // The cancellation is announced, so promotions releases whatever it held.
      expect(written.map((e) => [e.type, e.aggregateId])).toEqual([
        ['ordering.order-cancelled.v1', order!.id],
      ]);
    });

    it('counts checkouts with a code per account and throttles the eleventh in a window', async () => {
      for (let n = 0; n < 10; n += 1) {
        expect(await startWith({ code: `GUESS${n}` })).toEqual(
          err({
            code: 'ordering.discount-code-not-applied',
            reason: 'not-usable',
            remaining: null,
          }),
        );
      }
      promotions.codes.add('REAL');
      // Even a code that applies is refused once the window is spent: the limit tells nothing.
      expect(await startWith({ code: 'REAL' })).toEqual(
        err({ code: 'request.throttled', retryAfterSeconds: 120 }),
      );
      expect(promotions.quotes).toHaveLength(10);
      // A checkout without a code is not counted.
      expect((await start()).ok).toBe(true);
    });

    it('says why a code gives nothing, with what is still to add', async () => {
      promotions.refusals.set('SPEND50', { reason: 'minimum-spend', remaining: 1250n });

      expect(await startWith({ code: 'SPEND50' })).toEqual(
        err({
          code: 'ordering.discount-code-not-applied',
          reason: 'minimum-spend',
          remaining: money(1250n, currency),
        }),
      );
      expect(inventory.calls).toEqual([]);
    });

    it('never counts a code that works, or a public one with a clear reason', async () => {
      promotions.codes.add('REAL');
      sellerFundedOnOffer1();
      promotions.refusals.set('SPEND50', { reason: 'minimum-spend', remaining: 1n });
      for (let n = 0; n < 12; n += 1) {
        const refused = await startWith({ code: 'SPEND50' });
        expect(refused).toMatchObject({ error: { reason: 'minimum-spend' } });
      }

      expect((await startWith({ code: 'REAL' })).ok).toBe(true);
    });

    it('counts a wrong code per account and per client address', async () => {
      await startWith({ code: 'NOPE', clientOrigin: '203.0.113.9' });

      expect([...codeAttempts.counts]).toEqual([
        [`discount-code:${code}:${ACCOUNT}`, 1],
        [`discount-code-origin:${code}:203.0.113.9`, 1],
      ]);
    });

    it('charges no line for a seller part discounted to nothing', async () => {
      promotions.lineDiscount = (l) =>
        l.productId === (OFFER_2 as string)
          ? { sellerShare: l.unitPrice.amount * BigInt(l.quantity), platformShare: 0n }
          : null;

      expect((await start()).ok).toBe(true);
      // B's part costs nothing: the card is charged A's goods and delivery only.
      expect(gateway.cardPayments[0]!.amount).toBe(2099n + 500n);
      const [order] = [...orders.rows.values()];
      expect(order!.sellerOrders.find((so) => so.sellerId === SELLER_B)!.total).toBe(0n);
      expect(promotions.redeems).toHaveLength(1);
    });

    it('refuses an order the discounts make free before anything is reserved or redeemed', async () => {
      promotions.lineDiscount = (l) => ({
        sellerShare: l.unitPrice.amount * BigInt(l.quantity),
        platformShare: 0n,
      });
      promotions.shippingDiscount = (charge) => charge.amount.amount;

      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(inventory.calls).toEqual([]);
      expect(promotions.redeems).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('tries a redemption that met a lock again, and gives up after three', async () => {
      sellerFundedOnOffer1();
      promotions.redeemAnswers.push(err({ code: 'conflict.retry' }));
      expect((await start()).ok).toBe(true);
      expect(promotions.redeems).toHaveLength(2);

      promotions.redeems.length = 0;
      promotions.redeemAnswers.push(
        err({ code: 'conflict.retry' }),
        err({ code: 'conflict.retry' }),
        err({ code: 'conflict.retry' }),
      );
      expect(await start()).toEqual(err({ code: 'conflict.retry' }));
      expect(promotions.redeems).toHaveLength(3);
      expect([...orders.rows.values()].filter((o) => o.status === 'cancelled')).toHaveLength(1);
    });
  });

  describe('settle-stale-redemptions (promotions package T2)', () => {
    const sweep = () => new SettleStaleRedemptions(gate, deps).execute(system, {});

    it('is system only', async () => {
      expect((await new SettleStaleRedemptions(gate, deps).execute(customer, {})).ok).toBe(false);
      expect(promotions.staleRequests).toEqual([]);
    });

    it('asks for redemptions older than the longest payment window plus an hour, 50 at a time', async () => {
      // A shorter limit in force changes nothing: an older order still waits for its own payBy.
      deps.policy.paymentWindowMinutes = () => Promise.resolve(10);
      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 0 }),
      );
      expect(promotions.staleRequests).toEqual([
        { before: T0.subtract({ minutes: 60 }).subtract({ hours: 1 }), limit: 50 },
      ]);
    });

    it('lets an order keep the limit it was placed with when an admin shortens it', async () => {
      deps.policy.paymentWindowMinutes = () => Promise.resolve(60);
      const order = await placed();
      deps.policy.paymentWindowMinutes = () => Promise.resolve(10);
      clock.set(T0.add({ minutes: 119 }));
      await sweep();
      expect(orders.rows.get(order.id)?.status).toBe('pending-payment');
      clock.set(T0.add({ minutes: 121 }));
      await sweep();
      expect(orders.rows.get(order.id)?.status).toBe('cancelled');
    });

    it('confirms a paid order, releases a cancelled or unknown one', async () => {
      const paid = await placed();
      await confirm(paid.id);
      const cancelled = await placed();
      await new CancelPayment(gate, deps).execute(system, {
        orderId: cancelled.id,
        cause: 'payment-failed',
      });
      const unknown = '01JUNKNOWN0RDER0000000000' as Id<'Order'>;
      promotions.stale.push(paid.id, cancelled.id, unknown);

      expect(await sweep()).toEqual(
        ok({ confirmed: 1, released: 2, expired: 0, waiting: 0, failed: 0 }),
      );
      // promotions lists them in order id order.
      expect(promotions.settlements).toHaveLength(3);
      expect(promotions.settlements).toEqual(
        expect.arrayContaining([
          { orderId: paid.id, outcome: 'paid' },
          { orderId: cancelled.id, outcome: 'cancelled' },
          { orderId: unknown, outcome: 'cancelled' },
        ]),
      );
    });

    it('settles the commission rewards the same way, and counts what it could not read', async () => {
      const paid = await placed();
      await confirm(paid.id);
      const waiting = await placed();
      const unknown = '01JUNKNOWN0RDER0000000000' as Id<'Order'>;
      commissionRewards.stale.push(paid.id, waiting.id, unknown);
      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 1, expired: 0, waiting: 1, failed: 0 }),
      );
      expect(commissionRewards.settled).toHaveLength(2);
      expect(commissionRewards.settled).toEqual(
        expect.arrayContaining([
          { orderId: paid.id, outcome: 'confirmed' },
          { orderId: unknown, outcome: 'cancelled' },
        ]),
      );
      commissionRewards.staleRefused = true;
      expect(await sweep()).toMatchObject({ ok: true, value: { failed: 1 } });
    });

    it('cancels a pending order whose payment window ended over an hour ago', async () => {
      const order = await placed();
      promotions.stale.push(order.id);

      clock.advance(Temporal.Duration.from({ minutes: 30 + 59 }));
      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 0, expired: 0, waiting: 1, failed: 0 }),
      );
      expect(orders.rows.get(order.id)?.status).toBe('pending-payment');

      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 1, expired: 1, waiting: 0, failed: 0 }),
      );
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'expired',
      });
      expect(inventory.calls).toContain('release:cancelled');
      // The cancellation is announced (promotions releases the redemptions on that event), and
      // the second pass releases them at once too: both are idempotent.
      expect(written.map((e) => [e.type, e.aggregateId])).toContainEqual([
        'ordering.order-cancelled.v1',
        order.id,
      ]);
      expect(promotions.settlements).toEqual([{ orderId: order.id, outcome: 'cancelled' }]);
    });

    it('cancels an expired unpaid order that holds no redemption (a checkout that never got a payment)', async () => {
      // The card payment's link never reached the order (a crash between the two writes).
      const placedOrder = await placed();
      const order = { ...placedOrder, stripePaymentIntentId: null };
      orders.rows.set(order.id, order);
      clock.advance(Temporal.Duration.from({ minutes: 30 + 61 }));

      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
      );
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'expired',
        paymentState: 'none',
      });
      expect(gateway.voided).toEqual([]);
    });

    it('never cancels or voids a pending order with a payment held on the card', async () => {
      const order = await placed();
      orders.rows.set(order.id, {
        ...order,
        paymentState: 'authorised',
        stripePaymentIntentId: 'pi_held_1',
      });
      promotions.stale.push(order.id);
      clock.advance(Temporal.Duration.from({ hours: 5 }));

      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 0, expired: 0, waiting: 1, failed: 0 }),
      );
      expect(orders.rows.get(order.id)).toMatchObject({
        status: 'pending-payment',
        paymentState: 'authorised',
      });
      expect(gateway.voided).toEqual([]);
      expect(promotions.settlements).toEqual([]);
      expect(written.map((e) => e.type)).not.toContain('ordering.order-cancelled.v1');
    });

    describe('a card PaymentIntent left unfinished (BUG-045, ADR-0055)', () => {
      // A card order whose bank step (3DS) was never finished: the PaymentIntent is linked, no
      // payment event reached the order, and its payment window passed over an hour ago.
      const unfinished = async (intentId: string) => {
        const order = await placed();
        orders.rows.set(order.id, { ...order, stripePaymentIntentId: intentId });
        clock.advance(Temporal.Duration.from({ minutes: 30 + 61 }));
        return order;
      };

      it('cancels the intent at Stripe before it expires the order', async () => {
        const order = await unfinished('pi_3ds_1');

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
        );
        expect(gateway.intentReads).toEqual(['pi_3ds_1']);
        // A key of its own: a repeat gets Stripe's first answer, and a refusal is never replayed
        // to a later real void, which uses `void-<id>`.
        expect(gateway.voided).toEqual([['pi_3ds_1', 'sweep-cancel-pi_3ds_1']]);
        expect(orders.rows.get(order.id)).toMatchObject({
          status: 'cancelled',
          cancelReason: 'expired',
          paymentState: 'none',
        });
        expect(inventory.calls).toContain('release:cancelled');
      });

      it('expires the order without a second cancel when Stripe already cancelled the intent', async () => {
        const order = await unfinished('pi_3ds_2');
        gateway.intentStates.set('pi_3ds_2', 'cancelled');

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
        );
        expect(gateway.voided).toEqual([]);
        expect(orders.rows.get(order.id)?.status).toBe('cancelled');
      });

      it('never cancels an intent that holds, takes or took the money, and never expires its order', async () => {
        const order = await unfinished('pi_paid_1');
        gateway.intentStates.set('pi_paid_1', 'money-moving');

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 1, failed: 0 }),
        );
        expect(gateway.voided).toEqual([]);
        expect(orders.rows.get(order.id)).toMatchObject({
          status: 'pending-payment',
          paymentState: 'none',
        });
        expect(inventory.calls).not.toContain('release:cancelled');
        expect(written.map((e) => e.type)).not.toContain('ordering.order-cancelled.v1');

        // Its payment event confirms it later, as for any paid order.
        await confirm(order.id, order.total.amount, 'pi_paid_1');
        expect(orders.rows.get(order.id)?.status).toBe('confirmed');
      });

      it('keeps the order pending when Stripe cannot be read, and tries again on the next run', async () => {
        const order = await unfinished('pi_3ds_3');
        gateway.intentReadFails = { code: 'payment.provider-unavailable' };

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 1 }),
        );
        expect(gateway.voided).toEqual([]);
        expect(orders.rows.get(order.id)?.status).toBe('pending-payment');

        gateway.intentReadFails = null;
        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
        );
        expect(orders.rows.get(order.id)?.status).toBe('cancelled');
      });

      it('keeps the order pending when the cancel cannot reach Stripe', async () => {
        const order = await unfinished('pi_3ds_4');
        gateway.voidFails = { code: 'payment.provider-unavailable' };

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 1 }),
        );
        expect(orders.rows.get(order.id)?.status).toBe('pending-payment');
        expect(inventory.calls).not.toContain('release:cancelled');
      });

      it('leaves the order waiting when Stripe refuses the cancel (the intent moved on meanwhile)', async () => {
        const order = await unfinished('pi_3ds_5');
        gateway.voidFails = { code: 'payment.provider-rejected' };

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 1, failed: 0 }),
        );
        expect(orders.rows.get(order.id)?.status).toBe('pending-payment');

        // The next run reads it again: here Stripe cancelled it meanwhile, so the order expires.
        gateway.voidFails = null;
        gateway.intentStates.set('pi_3ds_5', 'cancelled');
        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
        );
        expect(gateway.intentReads).toEqual(['pi_3ds_5', 'pi_3ds_5']);
        expect(orders.rows.get(order.id)?.status).toBe('cancelled');
      });

      it('stops the intent before it releases the stock', async () => {
        await unfinished('pi_3ds_7');
        const steps: string[] = [];
        const voidAuthorisation = gateway.voidAuthorisation.bind(gateway);
        gateway.voidAuthorisation = (id, key) => {
          steps.push('cancel-intent');
          return voidAuthorisation(id, key);
        };
        const releaseReservation = inventory.releaseReservation.bind(inventory);
        inventory.releaseReservation = (c, request) => {
          steps.push('release-stock');
          return releaseReservation(c, request);
        };

        await sweep();
        expect(steps).toEqual(['cancel-intent', 'release-stock']);
      });

      it('retries an order whose intent was stopped but whose stock could not be released yet', async () => {
        const order = await unfinished('pi_3ds_8');
        inventory.releaseCommitted = true;

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 1 }),
        );
        expect(orders.rows.get(order.id)?.status).toBe('pending-payment');

        // The next run reads the intent as cancelled and expires the order with no second cancel.
        inventory.releaseCommitted = false;
        gateway.intentStates.set('pi_3ds_8', 'cancelled');
        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
        );
        expect(gateway.voided).toHaveLength(1);
        expect(orders.rows.get(order.id)?.status).toBe('cancelled');
      });

      it('reads nothing from Stripe for an order with no PaymentIntent', async () => {
        const linked = await placed();
        const plain = { ...linked, stripePaymentIntentId: null };
        orders.rows.set(plain.id, plain);
        clock.advance(Temporal.Duration.from({ minutes: 30 + 61 }));

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 1, waiting: 0, failed: 0 }),
        );
        expect(gateway.intentReads).toEqual([]);
        expect(orders.rows.get(plain.id)?.status).toBe('cancelled');
      });

      it('reads nothing from Stripe for an order with a payment held', async () => {
        const held = await placed();
        orders.rows.set(held.id, {
          ...held,
          paymentState: 'authorised',
          stripePaymentIntentId: 'pi_held_2',
        });
        clock.advance(Temporal.Duration.from({ minutes: 30 + 61 }));

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 0 }),
        );
        expect(gateway.intentReads).toEqual([]);
        expect(gateway.voided).toEqual([]);
        expect(orders.rows.get(held.id)?.status).toBe('pending-payment');
      });

      it('is idempotent: a second run finds the order settled and calls Stripe no more', async () => {
        await unfinished('pi_3ds_6');
        await sweep();
        const reads = gateway.intentReads.length;

        expect(await sweep()).toEqual(
          ok({ confirmed: 0, released: 0, expired: 0, waiting: 0, failed: 0 }),
        );
        expect(gateway.intentReads).toHaveLength(reads);
        expect(gateway.voided).toHaveLength(1);
      });
    });

    it('pages past orders it cannot settle yet, so they never block the ones after them', async () => {
      const waiting = await placed();
      orders.rows.set(waiting.id, { ...waiting, paymentState: 'authorised' });
      // 54 unknown orders after the waiting one: two pages of 50.
      const unknown = Array.from(
        { length: 54 },
        (_, n) => `ffffffff-ffff-7fff-bfff-${String(n).padStart(12, '0')}` as Id<'Order'>,
      );
      promotions.stale.push(waiting.id, ...unknown);

      expect(await sweep()).toEqual(
        ok({ confirmed: 0, released: 54, expired: 0, waiting: 1, failed: 0 }),
      );
      expect(promotions.staleRequests.map((r) => r.after ?? null)).toEqual([
        null,
        [waiting.id, ...unknown].sort()[49],
      ]);
    });
  });

  describe('tax on the order', () => {
    // A category code the Market under test knows (the real tax module checks it).
    const category = code === 'AU' ? 'taxable' : 'zz_standard';
    const reduced = code === 'AU' ? 'gst_free' : 'zz_reduced';
    const taxOf = (order: {
      lines: readonly { offerId: string; taxRateBps: number | null; taxAmount: bigint | null }[];
    }) => Object.fromEntries(order.lines.map((l) => [l.offerId, [l.taxRateBps, l.taxAmount]]));

    it('freezes the tax of each line from the strategy in force; an inclusive price is not raised', async () => {
      tax.strategyId = id<'TaxStrategy'>(0x7a);
      const order = await placed();

      // Prices include tax here: the tax is inside each line (half-up), the charge is unchanged.
      expect(taxOf(order)).toEqual({
        [OFFER_1]: [1000, 182n],
        [OFFER_2]: [1000, 68n],
        [OFFER_3]: [1000, 9n],
      });
      expect(order.taxStrategyId).toBe(tax.strategyId);
      expect(order.total.amount).toBe(2000n + 750n + 99n + 500n);
      expect(gateway.cardPayments[0]!.amount).toBe(2099n + 500n + 750n);
      // Two calls as the customer for the same lines and suppliers: before the discounts (the rates
      // the commission cap needs), then after them. Nothing is discounted here.
      expect(tax.calls).toHaveLength(2);
      expect(tax.calls[0]).toEqual(tax.calls[1]);
      const productCalls = tax.calls[1]!.slice(0, order.lines.length);
      expect(productCalls.every((l) => l.categoryCode === category && l.taxInclusive)).toBe(true);
      // The delivery fee of each seller follows, with no category (the strategy's default rate)
      // and the price basis of that seller's goods: 500 inclusive at 10% holds 45 (half-up).
      expect(
        tax.calls[1]!.slice(order.lines.length).map((l) => [l.amount, l.categoryCode]),
      ).toEqual([
        [500n, null],
        [0n, null],
      ]);
      expect(order.sellerOrders.map((s) => [s.shippingTaxRateBps, s.shippingTax])).toEqual([
        [1000, 45n],
        [1000, 0n],
      ]);
      expect(order.sellerOrders.every((s) => s.shippingTaxInclusive === true)).toBe(true);

      // A later strategy change does not touch the placed order.
      tax.rateBps = 2500;
      tax.strategyId = null;
      expect(taxOf(orders.rows.get(order.id)!)[OFFER_1]).toEqual([1000, 182n]);
      expect(orders.rows.get(order.id)!.taxStrategyId).toBe(id<'TaxStrategy'>(0x7a));
    });

    describe("the seller's registration", () => {
      const period = (n: number) => id<'TaxRegistrationPeriod'>(0xe0 + n);
      const YES = { registered: true, periodId: period(1) };
      const NO = { registered: false, periodId: period(2) };
      const frozen = (order: Awaited<ReturnType<typeof placed>>) =>
        order.sellerOrders.map((s) => [s.sellerId, s.sellerRegistered, s.registrationPeriodId]);

      it('takes no tax from an unregistered seller, keeps the tax of the delivery, and freezes why', async () => {
        tax.registered.set(SELLER_A, NO);
        tax.registered.set(SELLER_B, YES);
        const order = await placed();

        expect(taxOf(order)).toEqual({
          [OFFER_1]: [0, 0n],
          [OFFER_2]: [1000, 68n],
          [OFFER_3]: [0, 0n],
        });
        expect(frozen(order)).toEqual([
          [SELLER_A, false, NO.periodId],
          [SELLER_B, true, YES.periodId],
        ]);
        // The delivery is Mondapac's supply: 500 inclusive at 10% holds 45, whoever sells.
        expect(order.sellerOrders.map((s) => [s.shippingTaxRateBps, s.shippingTax])).toEqual([
          [1000, 45n],
          [1000, 0n],
        ]);
        // The goods name their seller, the deliveries the platform, in both calls.
        for (const call of tax.calls) {
          expect(
            call.map((l) => (l.supplier.kind === 'seller' ? l.supplier.sellerId : 'platform')),
          ).toEqual([SELLER_A, SELLER_A, SELLER_B, 'platform', 'platform']);
        }
        // The commission cap is worked out on the whole price of goods without tax.
        const halfUp = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);
        expect(promotions.quotes[0]!.request.orderCommission).toEqual(
          money(
            halfUp(2000n * 1500n, 10_000n) +
              halfUp(99n * 1500n, 10_000n) +
              halfUp(halfUp(750n * 10_000n, 11_000n) * 1500n, 10_000n),
            currency,
          ),
        );

        // A later change of the registration does not touch the placed order.
        tax.registered.set(SELLER_A, YES);
        expect(frozen(orders.rows.get(order.id)!)[0]).toEqual([SELLER_A, false, NO.periodId]);
      });

      it('charges an unregistered seller nothing on top of a price that excludes tax', async () => {
        cart.lines = cart.lines.map((l) => ({ ...l, taxInclusive: false }));
        tax.registered.set(SELLER_A, NO);
        tax.registered.set(SELLER_B, YES);
        const order = await placed();
        expect(order.sellerOrders.map((s) => s.total)).toEqual([2099n + 500n, 750n + 75n]);
      });

      it('freezes unknown, not "no", for a seller without a period, and taxes it as before', async () => {
        const order = await placed();
        expect(frozen(order)).toEqual([
          [SELLER_A, null, null],
          [SELLER_B, null, null],
        ]);
        expect(taxOf(order)[OFFER_1]).toEqual([1000, 182n]);
      });

      it.each<[string, () => void]>([
        ['a seller registers', () => tax.registered.set(SELLER_A, YES)],
        // The same answer under another period: the order would freeze the wrong one.
        [
          'a new period says the same',
          () => tax.registered.set(SELLER_A, { registered: false, periodId: period(3) }),
        ],
        ['a period disappears', () => tax.registered.delete(SELLER_A)],
        ['the rate of the delivery moves', () => (tax.deliveryRateBps = 700)],
        ['another strategy with the same rates starts', () => (tax.strategyId = id(0x7c))],
        ['Mondapac registers', () => (tax.own = { registered: true, periodId: id(0x7d) })],
        [
          'the commission starts to have a tax',
          () => (tax.commission = { rateBps: 1000, method: 'on-top' }),
        ],
      ])('opens no order when %s between the two tax calls', async (_what, change) => {
        tax.registered.set(SELLER_A, NO);
        tax.afterFirstCall = change;
        expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
        expect(tax.calls).toHaveLength(2);
        expect(orders.rows.size).toBe(0);
        expect(inventory.reserved).toEqual([]);
        expect(gateway.cardPayments).toEqual([]);
      });

      it.each([[true], [false], [null]])(
        "freezes Mondapac's own registration (%s) on the order, and the delivery keeps its rate",
        async (registered) => {
          const own: typeof tax.own =
            registered === null
              ? { registered, periodId: null }
              : { registered, periodId: id(0x7e) };
          tax.own = own;
          const order = await placed();
          expect([order.platformRegistered, order.platformRegistrationPeriodId]).toEqual([
            registered,
            own.periodId,
          ]);
          expect(order.sellerOrders.map((s) => s.shippingTaxRateBps)).toEqual([1000, 1000]);

          // A later change does not touch the placed order.
          tax.own = { registered: registered !== true, periodId: id(0x7f) };
          expect(orders.rows.get(order.id)!.platformRegistered).toBe(registered);
        },
      );

      it.each<[string, () => void]>([
        ['its rate moves', () => (tax.commission = { rateBps: 1100, method: 'on-top' })],
        ['its method changes', () => (tax.commission = { rateBps: 1000, method: 'included' })],
        ['it ends', () => (tax.commission = null)],
      ])(
        'opens no order when a commission has a tax and %s between the calls',
        async (_w, change) => {
          tax.commission = { rateBps: 1000, method: 'on-top' };
          tax.afterFirstCall = change;
          expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
          expect(orders.rows.size).toBe(0);
        },
      );

      it.each([
        [null],
        [{ rateBps: 1000, method: 'on-top' as const }],
        [{ rateBps: 700, method: 'included' as const }],
      ])('freezes the tax on the commission (%j) on the order', async (terms) => {
        tax.commission = terms;
        const order = await placed();
        expect(order.commissionTax ?? null).toEqual(terms);
        // What applies later does not touch the placed order, one without a tax included.
        tax.commission = { rateBps: 2000, method: 'on-top' };
        expect(orders.rows.get(order.id)!.commissionTax ?? null).toEqual(terms);
      });

      it('opens no order when the registration cannot be read', async () => {
        tax.failure = { code: 'tax.seller-registration-unavailable' };
        expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
        expect(orders.rows.size).toBe(0);
        expect(gateway.cardPayments).toEqual([]);
      });
    });

    it('reads the category of each product from the catalog and freezes it on the line', async () => {
      taxCategories.byOffer.set(OFFER_2, reduced);
      const order = await placed();

      expect(Object.fromEntries(order.lines.map((l) => [l.offerId, l.taxCategoryCode]))).toEqual({
        [OFFER_1]: category,
        [OFFER_2]: reduced,
        [OFFER_3]: category,
      });
      // The tax module is asked with each line's own category, in line order.
      expect(tax.calls[0]!.slice(0, order.lines.length).map((l) => l.categoryCode)).toEqual(
        order.lines.map((l) => l.taxCategoryCode),
      );
      // One catalog lookup for the whole cart, for the offers bought.
      expect(taxCategories.calls).toHaveLength(1);
      expect([...taxCategories.calls[0]!].sort()).toEqual([OFFER_1, OFFER_2, OFFER_3].sort());
    });

    it('keeps the frozen category when the product changes its category later', async () => {
      const order = await placed();
      taxCategories.byOffer.set(OFFER_1, reduced);
      expect(
        orders.rows.get(order.id)!.lines.find((l) => l.offerId === OFFER_1)!.taxCategoryCode,
      ).toBe(category);
    });

    it('opens no order when the category cannot be read or is unknown (fail closed)', async () => {
      taxCategories.fail = true;
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      taxCategories.fail = false;
      taxCategories.unknown.add(OFFER_2);
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      // No tax answer was asked for, nothing was reserved or opened.
      expect(tax.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
      expect(inventory.reserved).toEqual([]);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('charges the tax on top of a price that excludes it, as its own line per package', async () => {
      cart.lines = cart.lines.map((l) => ({ ...l, taxInclusive: false }));
      const order = await placed();

      expect(taxOf(order)).toEqual({
        [OFFER_1]: [1000, 200n],
        [OFFER_2]: [1000, 75n],
        [OFFER_3]: [1000, 10n],
      });
      // The 500 delivery price is always tax-inclusive: 45 of it is the 10% tax, nothing on top.
      expect(
        order.sellerOrders.map((s) => [s.subtotal, s.shipping, s.shippingTax, s.total]),
      ).toEqual([
        [2099n, 500n, 45n, 2099n + 500n + 210n],
        [750n, 0n, 0n, 750n + 75n],
      ]);
      expect(order.sellerOrders.every((s) => s.shippingTaxInclusive)).toBe(true);
      expect(order.total.amount).toBe(2809n + 825n);
      // The card is charged the goods, the delivery and the tax added on top, of both sellers.
      expect(gateway.cardPayments[0]!.amount).toBe(2099n + 500n + 210n + 750n + 75n);
      expect(gateway.cardPayments[0]!.amount).toBe(order.total.amount);
      // The payment of the full total confirms the order.
      expect((await confirm(order.id)).ok).toBe(true);
    });

    it('keeps the delivery price tax-inclusive even when a line of the seller excludes tax', async () => {
      cart.lines = cart.lines.map((l, i) => ({ ...l, taxInclusive: i !== 0 }));
      const order = await placed();
      const firstLine = order.lines.find((l) => l.offerId === cart.lines[0]!.offerId)!;
      const first = order.sellerOrders.find((s) => s.id === firstLine.sellerOrderId)!;
      expect(first.shippingTaxInclusive).toBe(true);
      expect(first.shippingTax).toBe(45n);
    });

    it('opens no order when the tax answer misses a delivery line (fail closed)', async () => {
      tax.dropLast = true;
      expect((await start()).ok).toBe(false);
      expect(orders.rows.size).toBe(0);
    });

    it('opens no order when the tax cannot be worked out (fail closed)', async () => {
      tax.failure = { code: 'tax.unavailable' };
      expect(await start()).toEqual(err({ code: 'ordering.check-unavailable' }));
      tax.failure = { code: 'access.denied' };
      expect(await start()).toEqual(err({ code: 'access.denied' }));
      expect(orders.rows.size).toBe(0);
      expect(inventory.reserved).toEqual([]);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('shows the admin the tax of each line, each seller and the order, and the strategy', async () => {
      tax.strategyId = id<'TaxStrategy'>(0x7b);
      const order = await placed();
      const admin = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'order-0006-abcd',
      );
      const view = await new AdminViewOrder(gate, deps).execute(admin, { orderId: order.id });
      if (!view.ok) throw new Error('view failed');

      // The goods' tax plus the 45 inside the 500 delivery fee.
      expect(view.value.tax).toEqual(money(182n + 68n + 9n + 45n, currency));
      expect(view.value.taxStrategyId).toBe(tax.strategyId);
      expect(view.value.sellerOrders.map((s) => s.tax)).toEqual([
        money(182n + 9n + 45n, currency),
        money(68n, currency),
      ]);
      expect(view.value.sellerOrders.map((s) => s.shippingTax)).toEqual([
        money(45n, currency),
        money(0n, currency),
      ]);
      expect(view.value.sellerOrders[0]!.lines.map((l) => [l.taxRateBps, l.tax])).toEqual([
        [1000, money(182n, currency)],
        [1000, money(9n, currency)],
      ]);
      expect(view.value.sellerOrders[0]!.lines.map((l) => l.taxCategoryCode)).toEqual([
        category,
        category,
      ]);
    });

    it('shows an unknown tax, never zero, for an order placed before tax was recorded', async () => {
      const order = await placed();
      orders.rows.set(order.id, {
        ...order,
        taxStrategyId: null,
        platformRegistered: null,
        platformRegistrationPeriodId: null,
        lines: order.lines.map((l) => ({
          ...l,
          taxRateBps: null,
          taxAmount: null,
          taxCategoryCode: null,
        })),
      });
      const view = await new ViewOrder(gate, deps).execute(customer, { orderId: order.id });
      if (!view.ok) throw new Error('view failed');
      expect(view.value.tax).toBeNull();
      expect(view.value.sellerOrders.map((s) => s.tax)).toEqual([null, null]);
      expect(view.value.sellerOrders[0]!.lines[0]!.tax).toBeNull();
      expect(view.value.sellerOrders[0]!.lines[0]!.taxCategoryCode).toBeNull();
    });
  });

  describe('my-delivered-seller-orders (eligibility for reviews)', () => {
    const delivered = (context: CallContext, input: object) =>
      new MyDeliveredSellerOrders(gate, deps).execute(context, {
        deliveredSince: T0.subtract({ hours: 1000 }),
        ...input,
      });
    const sellerOrderOf = (orderId: string, sellerId: Id<'Seller'>) =>
      orders.rows.get(orderId)!.sellerOrders.find((s) => s.sellerId === sellerId)!;
    /** Marks one seller order of a paid order delivered at `at`, as the carrier flow would. */
    const deliverAt = (orderId: string, sellerId: Id<'Seller'>, at: Temporal.Instant) => {
      const order = orders.rows.get(orderId)!;
      orders.rows.set(orderId, {
        ...order,
        sellerOrders: order.sellerOrders.map((s) =>
          s.sellerId === sellerId
            ? { ...s, fulfilment: 'delivered' as const, shippedAt: at, deliveredAt: at }
            : s,
        ),
      });
    };

    it('lists only delivered seller orders of the signed-in customer, with their offers', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      expect(await delivered(customer, {})).toEqual(ok([]));

      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      const answer = await delivered(customer, {});

      expect(answer).toEqual(
        ok([
          {
            sellerOrderId: sellerOrderOf(order.id, SELLER_A).id,
            sellerId: SELLER_A,
            deliveredAt: T0.add({ hours: 5 }),
            offerIds: [OFFER_1, OFFER_3],
            pickup: false,
            refundedOfferIds: [],
          },
        ]),
      );
    });

    it('never lists an order that was cancelled or is still waiting for payment', async () => {
      const order = await placed();
      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      expect(await delivered(customer, {})).toEqual(ok([]));
      orders.rows.set(order.id, { ...orders.rows.get(order.id)!, status: 'cancelled' });
      expect(await delivered(customer, {})).toEqual(ok([]));
      orders.rows.set(order.id, { ...orders.rows.get(order.id)!, status: 'confirmed' });
      const answer = await delivered(customer, {});
      expect(answer.ok && answer.value).toHaveLength(1);
    });

    it('applies the since instant, and narrows to one seller order of the customer', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      deliverAt(order.id, SELLER_B, T0.add({ hours: 9 }));
      const a = sellerOrderOf(order.id, SELLER_A).id;
      const b = sellerOrderOf(order.id, SELLER_B).id;

      const since = await delivered(customer, { deliveredSince: T0.add({ hours: 6 }) });
      const one = await delivered(customer, { sellerOrderId: a });
      const both = await delivered(customer, {});

      expect(since.ok && since.value.map((row) => row.sellerOrderId)).toEqual([b]);
      expect(one.ok && one.value.map((row) => row.sellerOrderId)).toEqual([a]);
      expect(both.ok && both.value.map((row) => row.sellerOrderId)).toEqual([b, a]);
    });

    it("answers nothing for another customer's order, byte-identical to an unknown one", async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      const a = sellerOrderOf(order.id, SELLER_A).id;

      expect(await delivered(customerOf(OTHER), {})).toEqual(ok([]));
      expect(await delivered(customerOf(OTHER), { sellerOrderId: a })).toEqual(ok([]));
      expect(await delivered(customer, { sellerOrderId: id<'SellerOrder'>(0xdead) })).toEqual(
        ok([]),
      );
    });

    it('refuses a bad request and every caller that is not a customer', async () => {
      expect(await delivered(customer, { sellerOrderId: 'nope' })).toEqual(
        err({ code: 'validation.failed' }),
      );
      expect(await delivered(customer, { deliveredSince: 'yesterday' })).toEqual(
        err({ code: 'validation.failed' }),
      );
      expect((await delivered(anonymous, {})).ok).toBe(false);
      expect((await delivered(system, {})).ok).toBe(false);
    });
  });

  describe('delivered-seller-order-facts (cashback on delivery, customers phase 4c)', () => {
    const facts = (input: object, context: CallContext = system) =>
      new DeliveredSellerOrderFactsQuery(gate, deps).execute(context, input as never);
    const sellerOrderOf = (orderId: string, sellerId: Id<'Seller'>) =>
      orders.rows.get(orderId)!.sellerOrders.find((s) => s.sellerId === sellerId)!;
    const deliverAt = (orderId: string, sellerId: Id<'Seller'>, at: Temporal.Instant) => {
      const order = orders.rows.get(orderId)!;
      orders.rows.set(orderId, {
        ...order,
        sellerOrders: order.sellerOrders.map((s) =>
          s.sellerId === sellerId
            ? { ...s, fulfilment: 'delivered' as const, shippedAt: at, deliveredAt: at }
            : s,
        ),
      });
    };

    it("answers a delivered seller order's goods without tax or shipping, and who placed it", async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      const sellerOrder = sellerOrderOf(order.id, SELLER_A);
      const stored = orders.rows.get(order.id)!;
      const goods = stored.lines
        .filter((line) => line.sellerOrderId === sellerOrder.id)
        .reduce(
          (sum, line) => sum + line.lineAmount - (line.taxInclusive ? line.taxAmount! : 0n),
          0n,
        );
      expect(goods).toBeGreaterThan(0n);
      expect(await facts({ orderId: order.id, sellerOrderId: sellerOrder.id })).toEqual(
        ok({
          orderId: order.id,
          sellerOrderId: sellerOrder.id,
          sellerId: SELLER_A,
          customerAccountId: ACCOUNT,
          currency,
          goods,
          refundedGoods: 0n,
          succeededRefundedGoods: 0n,
          paidGoods: paidGoodsOf(
            stored.lines.filter((line) => line.sellerOrderId === sellerOrder.id),
          ),
          paidGoodsRefunds: [],
          exclusiveSeller: false,
          placedAt: stored.createdAt,
          deliveredAt: T0.add({ hours: 5 }),
        }),
      );
    });

    it('nets what refunds that did not fail gave back, and reads the exclusive flag frozen at checkout', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      const sellerOrder = sellerOrderOf(order.id, SELLER_A);
      const stored = orders.rows.get(order.id)!;
      orders.rows.set(order.id, {
        ...stored,
        lines: stored.lines.map((line) =>
          line.sellerOrderId === sellerOrder.id ? { ...line, exclusiveSeller: true } : line,
        ),
      });
      const refund = (
        state: string,
        gross: bigint,
        tax: bigint,
        shipping: [bigint, bigint] | null,
      ) =>
        ({
          state,
          gross,
          tax,
          shipping: shipping === null ? null : { gross: shipping[0], tax: shipping[1] },
        }) as never;
      const asked: unknown[] = [];
      deps = {
        ...deps,
        refunds: Object.assign(Object.create(NO_REFUNDS) as RefundRepository, {
          listOfSellerOrder: (_m: unknown, id: unknown, seller: unknown) => {
            asked.push([id, seller]);
            return Promise.resolve([
              refund('succeeded', 1100n, 100n, null),
              refund('pending', 750n, 50n, [550n, 50n]),
              refund('failed', 9999n, 0n, null),
            ]);
          },
        }),
      };
      const answer = await facts({ orderId: order.id, sellerOrderId: sellerOrder.id });
      // 1000 from the first, 700 - 500 = 200 from the second; the failed one counts nothing.
      expect(answer.ok && answer.value.refundedGoods).toBe(1200n);
      // Only the first succeeded: a clawback counts 1000 (Hassan L-9).
      expect(answer.ok && answer.value.succeededRefundedGoods).toBe(1000n);
      // The buyer club reads what succeeded, tax included and without shipping.
      expect(answer.ok && answer.value.paidGoodsRefunds.map((r) => r.amount)).toEqual([1100n]);
      expect(answer.ok && answer.value.exclusiveSeller).toBe(true);
      expect(asked).toEqual([[sellerOrder.id, SELLER_A]]);
    });

    it('is unavailable before delivery, for an unconfirmed order, or with a line missing its tax', async () => {
      const order = await placed();
      const a = sellerOrderOf(order.id, SELLER_A).id;
      const unavailable = err({ code: 'ordering.facts-unavailable' });
      deliverAt(order.id, SELLER_A, T0.add({ hours: 5 }));
      expect(await facts({ orderId: order.id, sellerOrderId: a })).toEqual(unavailable);
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      const b = sellerOrderOf(order.id, SELLER_B).id;
      expect(await facts({ orderId: order.id, sellerOrderId: b })).toEqual(unavailable);
      const stored = orders.rows.get(order.id)!;
      orders.rows.set(order.id, {
        ...stored,
        lines: stored.lines.map((line) =>
          line.sellerOrderId === a ? { ...line, taxInclusive: true, taxAmount: null } : line,
        ),
      });
      expect(await facts({ orderId: order.id, sellerOrderId: a })).toEqual(unavailable);
    });

    it('answers not found for an unknown order or a seller order of another order', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      const notFound = err({ code: 'ordering.order-not-found' });
      expect(
        await facts({
          orderId: id<'Order'>(0xdead),
          sellerOrderId: sellerOrderOf(order.id, SELLER_A).id,
        }),
      ).toEqual(notFound);
      expect(await facts({ orderId: order.id, sellerOrderId: id<'SellerOrder'>(0xdead) })).toEqual(
        notFound,
      );
    });

    it('refuses a malformed id and every caller but the system', async () => {
      const order = await placed();
      const a = sellerOrderOf(order.id, SELLER_A).id;
      expect(await facts({ orderId: 'nope', sellerOrderId: a })).toEqual(
        err({ code: 'validation.failed' }),
      );
      expect(await facts({ orderId: order.id })).toEqual(err({ code: 'validation.failed' }));
      for (const context of [customer, anonymous]) {
        expect((await facts({ orderId: order.id, sellerOrderId: a }, context)).ok).toBe(false);
      }
    });
  });

  describe('delivered-paid-goods (buyer club order counting, memberships PR 1.1)', () => {
    const page = (input: object = {}, context: CallContext = system) =>
      new DeliveredPaidGoodsQuery(gate, deps).execute(context, {
        from: T0,
        to: T0.add({ hours: 24 }),
        after: null,
        limit: 10,
        ...input,
      });

    it('pages the delivered seller orders of confirmed orders by delivery time', async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      const stored = orders.rows.get(order.id)!;
      const [first, second] = stored.sellerOrders;
      const deliver = (hours: Record<string, number>) =>
        orders.rows.set(order.id, {
          ...stored,
          sellerOrders: stored.sellerOrders.map((s) => {
            const at = hours[s.id] === undefined ? null : T0.add({ hours: hours[s.id] });
            return at === null
              ? s
              : { ...s, fulfilment: 'delivered' as const, shippedAt: at, deliveredAt: at };
          }),
        });
      deliver({ [first!.id]: 6 });
      expect(await page()).toMatchObject({
        ok: true,
        value: { items: [{ sellerOrderId: first!.id, customerAccountId: ACCOUNT }], next: null },
      });
      // Both delivered, the second one earlier: oldest first, one per page, then an empty end.
      deliver({ [first!.id]: 6, [second!.id]: 5 });
      const seen: string[] = [];
      let after: unknown = null;
      for (let i = 0; i < 3; i += 1) {
        const read = await page({ after, limit: 1 });
        if (!read.ok) throw new Error(read.error.code);
        seen.push(...read.value.items.map((item) => item.sellerOrderId));
        after = read.value.next;
        if (after === null) break;
      }
      expect(seen).toEqual([second!.id, first!.id]);
      // `to` is not included.
      expect(await page({ to: T0.add({ hours: 5 }) })).toEqual(ok({ items: [], next: null }));
    });

    it('refuses a bad page and every caller but the system', async () => {
      for (const bad of [
        { limit: 0 },
        { limit: 201 },
        { from: 'yesterday' },
        { after: { deliveredAt: T0, sellerOrderId: 'nope' } },
      ]) {
        expect(await page(bad)).toEqual(err({ code: 'validation.failed' }));
      }
      expect((await page({}, customer)).ok).toBe(false);
    });
  });

  describe('seller-order-customer-names', () => {
    const sellerOf = (sellerId: Id<'Seller'>, n: number) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: id<'Account'>(n),
          sessionId: id<'Session'>(n + 0x100),
          sellerId,
        }),
        `order-names-${n}`,
      );
    const names = (context: CallContext, sellerOrderIds: readonly string[]) =>
      new SellerOrderCustomerNames(gate, deps).execute(context, { sellerOrderIds });
    const ofSeller = (orderId: string, sellerId: Id<'Seller'>) =>
      orders.rows.get(orderId)!.sellerOrders.find((s) => s.sellerId === sellerId)!.id;

    it("answers the first name of the buyer of the shop's own paid seller orders only, in one lookup", async () => {
      const order = await placed();
      expect(await confirm(order.id)).toEqual(ok('confirmed'));
      labels.shortNames.set(ACCOUNT, 'Maryam');
      const mine = ofSeller(order.id, SELLER_A);
      const theirs = ofSeller(order.id, SELLER_B);

      const answer = await names(sellerOf(SELLER_A, 0x81), [mine, theirs, mine, 'nope']);

      expect(answer).toEqual(ok([{ sellerOrderId: mine, customerShortName: 'Maryam' }]));
      expect(labels.calls.filter((c) => c.lookup === 'short-names')).toEqual([
        { lookup: 'short-names', count: 1 },
      ]);
    });

    it('leaves out an unpaid seller order and asks identity nothing', async () => {
      const order = await placed();
      labels.shortNames.set(ACCOUNT, 'Maryam');

      const answer = await names(sellerOf(SELLER_A, 0x82), [ofSeller(order.id, SELLER_A)]);

      expect(answer).toEqual(ok([]));
      expect(labels.calls.some((c) => c.lookup === 'short-names')).toBe(false);
    });

    it('answers no names when the lookup fails or the member may not see them', async () => {
      const order = await placed();
      await confirm(order.id);
      const mine = ofSeller(order.id, SELLER_A);
      // A member without identity.customer-short-name.view: identity answers nothing.
      expect(await names(sellerOf(SELLER_A, 0x83), [mine])).toEqual(ok([]));
      labels.fail.add('short-names');
      labels.shortNames.set(ACCOUNT, 'Maryam');
      expect(await names(sellerOf(SELLER_A, 0x83), [mine])).toEqual(ok([]));
    });

    it('refuses a customer, the system, an acting-as session and more than 100 ids', async () => {
      expect(await names(customer, [])).toEqual({ ok: false, error: { code: 'access.denied' } });
      const seller = sellerOf(SELLER_A, 0x85);
      const actingAs = {
        ...seller,
        actor: {
          ...seller.actor,
          actingAs: { accountId: id<'Account'>(0x86), sellerId: SELLER_A },
        },
      } as unknown as CallContext;
      expect(await names(actingAs, [])).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await names(system, [])).toMatchObject({ ok: false });
      const many = Array.from({ length: 101 }, (_, n) => id<'SellerOrder'>(0x900 + n));
      expect(await names(sellerOf(SELLER_A, 0x84), many)).toEqual({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });
  });
  describe('open obligations (account deletion)', () => {
    const systemContext = testCallContext(market, 'system', 'open-obligations-sys');

    it('counts an order waiting for payment or not yet delivered, never another account', async () => {
      const result = await start();
      if (!result.ok) throw new Error('checkout failed');
      const own = new OwnOpenObligationsQuery(gate, deps);
      const ofAccount = new OpenObligationsOfQuery(gate, deps);
      const order = orders.rows.get(result.value.orderId)!;
      const counts = (openOrders: number) => ({
        ok: true,
        value: { openOrders, pendingRefunds: 0 },
      });

      expect(await own.execute(customer, {})).toEqual(counts(1));
      expect(await ofAccount.execute(systemContext, { accountId: ACCOUNT })).toEqual(counts(1));
      expect(await own.execute(customerOf(OTHER), {})).toEqual(counts(0));

      const confirmed = { ...order, status: 'confirmed' as const };
      orders.rows.set(order.id, {
        ...confirmed,
        sellerOrders: confirmed.sellerOrders.map((s) => ({ ...s, fulfilment: 'shipped' as const })),
      });
      expect(await own.execute(customer, {})).toEqual(counts(1));
      orders.rows.set(order.id, {
        ...confirmed,
        sellerOrders: confirmed.sellerOrders.map((s) => ({
          ...s,
          fulfilment: 'delivered' as const,
        })),
      });
      expect(await own.execute(customer, {})).toEqual(counts(0));
      orders.rows.set(order.id, { ...order, status: 'cancelled' as const });
      expect(await own.execute(customer, {})).toEqual(counts(0));
    });

    it('is refused to the wrong actor: the own read to non-customers, the account read to anyone but the system', async () => {
      const own = new OwnOpenObligationsQuery(gate, deps);
      const ofAccount = new OpenObligationsOfQuery(gate, deps);
      expect(await own.execute(systemContext, {})).toMatchObject({ ok: false });
      expect(await ofAccount.execute(customer, { accountId: ACCOUNT })).toMatchObject({
        ok: false,
      });
    });
  });

  describe('the admin read of open obligations (customers package 5c)', () => {
    const adminActor = () =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'obligations-admin',
      );

    it('answers the counts to a platform admin and to nobody else', async () => {
      const systemContext = testCallContext(market, 'system', 'admin-obligations-sys');
      const read = new AdminOpenObligationsOfQuery(gate, deps);
      expect(await read.execute(adminActor(), { accountId: ACCOUNT })).toEqual({
        ok: true,
        value: { openOrders: 0, pendingRefunds: 0 },
      });
      for (const context of [
        customer,
        systemContext,
        {
          ...adminActor(),
          actor: { ...adminActor().actor, actingAs: { adminAccountId: ACCOUNT } },
        } as never,
      ]) {
        expect(await read.execute(context, { accountId: ACCOUNT })).toMatchObject({ ok: false });
      }
    });
  });

  describe('the refunds of one customer (customers package B3)', () => {
    const adminActor = () =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'customer-refunds-admin',
      );

    it('declares the order view key', () => {
      expect(AdminCustomerRefunds.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['ordering.order.view'],
      });
    });

    it('answers an admin, refuses a customer and a bad id', async () => {
      const read = new AdminCustomerRefunds(gate, deps);
      expect(await read.execute(adminActor(), { accountId: ACCOUNT })).toEqual({
        ok: true,
        value: { refunds: [] },
      });
      expect(await read.execute(customer, { accountId: ACCOUNT })).toMatchObject({ ok: false });
      expect(await read.execute(adminActor(), { accountId: 'nope' })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'accountId', code: 'format' }] },
      });
    });
  });

  describe('the account behind an order number (customers phase 2b search)', () => {
    const adminActor = () =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'order-account-admin',
      );

    it('declares the order view key', () => {
      expect(AdminOrderAccountOf.access).toEqual({
        name: 'ordering.admin-order-account-of',
        rule: { kind: 'permissions', allOf: ['ordering.order.view'] },
      });
    });

    it('answers the placing account to an admin, in the Market only, and refuses anyone else', async () => {
      const order = await placed();
      const read = new AdminOrderAccountOf(gate, deps);
      expect(await read.execute(adminActor(), { orderId: order.id })).toEqual({
        ok: true,
        value: { accountId: ACCOUNT, paid: false },
      });
      for (const orderId of [id<'Order'>(0xdead), 'nope', 42]) {
        expect(await read.execute(adminActor(), { orderId })).toEqual({
          ok: false,
          error: { code: 'ordering.order-not-found' },
        });
      }
      const elsewhere = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      const foreignAdmin = testCallContext(
        elsewhere,
        testAuthenticatedActor(elsewhere, {
          population: 'admin',
          accountId: id<'Account'>(0xae),
          sessionId: id<'Session'>(0x63),
          sellerId: null,
        }),
        'order-account-foreign',
      );
      expect(await read.execute(foreignAdmin, { orderId: order.id })).toMatchObject({
        ok: false,
      });
      expect(await read.execute(customer, { orderId: order.id })).toMatchObject({ ok: false });
    });
  });

  describe('order documents', () => {
    const adminContext = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'order-doc-admin',
    );
    const sellerA = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0x71),
        sessionId: id<'Session'>(0x171),
        sellerId: SELLER_A,
      }),
      'order-doc-seller-a',
    );
    const sellerB = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0x72),
        sessionId: id<'Session'>(0x172),
        sellerId: SELLER_B,
      }),
      'order-doc-seller-b',
    );
    const own = (context: CallContext, orderId: unknown) =>
      new ViewOrderDocument(gate, deps).execute(context, { orderId });
    const any = (orderId: unknown) =>
      new AdminViewOrderDocument(gate, deps).execute(adminContext, { orderId });
    const ofSeller = (context: CallContext, sellerOrderId: unknown) =>
      new SellerViewOrderDocument(gate, deps).execute(context, { sellerOrderId });
    const sellerOrderOf = (orderId: string, sellerId: Id<'Seller'>) =>
      orders.rows.get(orderId)!.sellerOrders.find((s) => s.sellerId === sellerId)!.id;

    it('gives the customer an order confirmation of their own paid order, from the frozen values', async () => {
      const order = await placed();
      expect(await own(customer, order.id)).toEqual(
        err({ code: 'ordering.document-not-available' }),
      );
      await confirm(order.id);
      const document = await own(customer, order.id);
      if (!document.ok) throw new Error(document.error.code);
      const stored = orders.rows.get(order.id)!;
      expect(document.value).toMatchObject({
        kind: 'order-confirmation',
        documentNumber: null,
        orderId: order.id,
        sellerOrderId: null,
        paidAt: stored.confirmedAt,
        total: money(stored.total.amount, currency),
      });
      expect(document.value.parts.map((p) => p.sellerId).sort()).toEqual(
        [SELLER_A, SELLER_B].sort(),
      );
      expect(document.value.total.currency).toBe(currency);
      // Ids, money and instants only: no address, name or email.
      const text = JSON.stringify(document.value, (_k, v: unknown) =>
        typeof v === 'bigint' ? v.toString() : v,
      );
      expect(text).not.toContain(TEST_DELIVERY_ADDRESS.line1);
      expect(text).not.toContain(TEST_DELIVERY_ADDRESS.recipientLastName);
      expect(document.value).not.toHaveProperty('shipTo');
    });

    it('says what store credit and the card paid, and never on the seller document', async () => {
      const order = await placed();
      await confirm(order.id);
      const total = orders.rows.get(order.id)!.total.amount;
      const paymentOf = async () => {
        const [document, admin] = [await own(customer, order.id), await any(order.id)];
        if (!document.ok || !admin.ok) throw new Error('no document');
        expect(admin.value.payment).toEqual(document.value.payment);
        // Credit is a way to pay: the total and the tax are those of the order.
        expect(document.value.total.amount).toBe(total);
        return document.value.payment;
      };
      const m = (amount: bigint) => money(amount, currency);
      expect(await paymentOf()).toEqual({ storeCredit: m(0n), card: m(total) });
      for (const credit of [1n, total]) {
        orders.rows.set(order.id, { ...orders.rows.get(order.id)!, credit });
        expect(await paymentOf()).toEqual({ storeCredit: m(credit), card: m(total - credit) });
      }
      const seller = await ofSeller(sellerA, sellerOrderOf(order.id, SELLER_A));
      expect(seller).toMatchObject({ ok: true, value: { payment: null } });
    });

    it("answers another customer's order, an unknown one and a bad id as the order page does", async () => {
      const order = await placed();
      await confirm(order.id);
      const foreign = await own(customerOf(OTHER), order.id);
      expect(foreign).toEqual(err({ code: 'ordering.order-not-found' }));
      expect(await own(customer, id<'Order'>(0xbeef))).toEqual(foreign);
      expect(await own(customer, 'not-an-id')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect((await own(anonymous, order.id)).ok).toBe(false);
    });

    it("gives an admin any paid order's document and a seller only its own part", async () => {
      const order = await placed();
      const sellerOrderA = sellerOrderOf(order.id, SELLER_A);
      expect(await any(order.id)).toEqual(err({ code: 'ordering.document-not-available' }));
      expect(await ofSeller(sellerA, sellerOrderA)).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );
      await confirm(order.id);

      const admin = await any(order.id);
      expect(admin.ok && admin.value.parts).toHaveLength(2);
      const mine = await ofSeller(sellerA, sellerOrderA);
      if (!mine.ok) throw new Error(mine.error.code);
      const part = orders.rows.get(order.id)!.sellerOrders.find((s) => s.id === sellerOrderA)!;
      expect(mine.value).toMatchObject({
        kind: 'order-confirmation',
        documentNumber: null,
        orderId: order.id,
        sellerOrderId: sellerOrderA,
        total: money(part.total, currency),
      });
      expect(mine.value.parts.map((p) => p.sellerId)).toEqual([SELLER_A]);
      expect(mine.value).not.toHaveProperty('shipTo');
      expect(await ofSeller(sellerB, sellerOrderA)).toEqual(
        err({ code: 'ordering.seller-order-not-found' }),
      );
      expect((await ofSeller(customer, sellerOrderA)).ok).toBe(false);
    });

    describe('bulk packing slips', () => {
      const bulk = (context: CallContext, sellerOrderIds: unknown) =>
        new SellerViewOrderDocuments(gate, deps).execute(context, { sellerOrderIds });

      it('gives the own paid parts, hides foreign, unpaid and unknown ids alike, drops repeats', async () => {
        const paid = await placed();
        await confirm(paid.id);
        const unpaid = await placed();
        const mineA = sellerOrderOf(paid.id, SELLER_A);
        const mineB = sellerOrderOf(paid.id, SELLER_B);
        const unpaidA = sellerOrderOf(unpaid.id, SELLER_A);
        const unknown = id<'SellerOrder'>(0xdead);
        const result = await bulk(sellerA, [mineA, mineB, unpaidA, unknown, mineA]);
        if (!result.ok) throw new Error(result.error.code);
        expect(result.value.documents.map((d) => d.sellerOrderId)).toEqual([mineA]);
        expect(result.value.documents[0]!.parts.map((p) => p.sellerId)).toEqual([SELLER_A]);
        expect(result.value.unavailable).toEqual([mineB, unpaidA, unknown]);
      });

      it('refuses an empty list, more than the cap, a bad id and a non-array', async () => {
        const failed = { ok: false, error: { code: 'validation.failed' } };
        expect(await bulk(sellerA, [])).toMatchObject(failed);
        expect(await bulk(sellerA, undefined)).toMatchObject(failed);
        expect(await bulk(sellerA, 'x')).toMatchObject(failed);
        expect(await bulk(sellerA, ['not-an-id'])).toMatchObject(failed);
        const many = Array.from({ length: MAX_BULK_DOCUMENTS + 1 }, (_, i) =>
          id<'SellerOrder'>(0x1000 + i),
        );
        expect(await bulk(sellerA, many)).toMatchObject(failed);
      });

      it('refuses a customer, and stays an order confirmation while invoices are on', async () => {
        const order = await placed();
        await confirm(order.id);
        const mine = sellerOrderOf(order.id, SELLER_A);
        expect((await bulk(customer, [mine])).ok).toBe(false);
        class InvoicesOn extends ConfigOrderingPolicy {
          override invoicesEnabled(): boolean {
            return true;
          }
        }
        deps = {
          ...deps,
          policy: new InvoicesOn(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
        };
        expect(await bulk(sellerA, [mine])).toMatchObject({
          ok: true,
          value: { documents: [{ kind: 'order-confirmation', documentNumber: null }] },
        });
      });
    });

    it('stays an order confirmation without a number while invoices are on: they are documents of their own', async () => {
      const order = await placed();
      await confirm(order.id);
      class InvoicesOn extends ConfigOrderingPolicy {
        override invoicesEnabled(): boolean {
          return true;
        }
      }
      deps = {
        ...deps,
        policy: new InvoicesOn(
          markets,
          new FixedServiceAreaReader(testAreas),
          testAcceptance,
          testPickupDays(markets),
          testPaymentWindow,
        ),
      };
      const confirmation = {
        ok: true,
        value: { kind: 'order-confirmation', documentNumber: null },
      };
      expect(await own(customer, order.id)).toMatchObject(confirmation);
      expect(await any(order.id)).toMatchObject(confirmation);
      expect(await ofSeller(sellerA, sellerOrderOf(order.id, SELLER_A))).toMatchObject(
        confirmation,
      );
    });
  });
});
