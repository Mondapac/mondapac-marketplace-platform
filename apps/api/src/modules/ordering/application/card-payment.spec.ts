import {
  FakeOrderProducts,
  FakePromotions,
} from '../../../../test/support/ordering-promotions-fakes';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, PendingEvent } from '@mondapac/shared-kernel';
import type { CouponOffer } from '../../promotions';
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
  MemoryOrders,
  MemoryPickupCodes,
  NO_AUDIT,
  NO_REFUNDS,
  TEST_DELIVERY_ADDRESS,
  FakeReferences,
  FakeOrderSources,
} from '../../../../test/support/ordering-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CheckoutLine } from '../../cart';
import { CARD_PAYMENT_IN_FLIGHT, PAYMENT_ATTEMPTS_PER_WINDOW } from '../domain/card-payment';
import { CART_SUMMARIES_PER_WINDOW, SUMMARIES_PER_WINDOW } from './checkout-summary-flow';
import { testOrderingPolicy } from '../../../../test/support/ordering-policy';
import type { OrderingDependencies } from './checkout-flow';
import type { StoreCreditRules } from './ports/ordering-policy';
import { payByCard } from './card-payment-flow';
import { CancelPayment } from './use-cases/cancel-payment.use-case';
import { ConfirmPayment } from './use-cases/confirm-payment.use-case';
import { CheckoutSummaryOf } from './use-cases/checkout-summary.use-case';
import { ConfirmCreditOrder } from './use-cases/confirm-credit-order.use-case';
import { FinishCreditOrders } from './use-cases/finish-credit-orders.use-case';
import { PayByCard } from './use-cases/pay-by-card.use-case';

/** When the fixture cart lines came into the cart: before any order of a test. */
const CART_ADDED_AT = Temporal.Instant.from('2020-01-01T00:00:00Z');

// Paying by card on the MondaPac page, in memory on both Market fixtures (AU in AUD, ZZ in JPY):
// the server prices the whole order, the card brand comes from Stripe, nothing is reserved when
// the total moved or the card is refused, every failure after the hold releases it, and the
// webhook path (the hold event of its PaymentIntent) settles the order.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xa1);
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const OFFER_1 = id<'Offer'>(0x01);
const OFFER_2 = id<'Offer'>(0x02);
const OFFER_3 = id<'Offer'>(0x03);
const VARIANT = id<'Variant'>(0x10);
const ADDRESS = id<'CustomerAddress'>(0xad);
const TOKEN = 'ctoken_1TestToken';

describe.each([['AU'], ['ZZ']] as const)('card payment in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const customer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: ACCOUNT,
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'order-0001-abcd',
  );
  const system = testCallContext(market, 'system', 'order-0002-abcd');

  let orders: MemoryOrders;
  let gateway: FakeGateway;
  let inventory: FakeInventory;
  let attempts: FakeAttemptLimits;
  let promotions: FakePromotions;
  let orderSources: FakeOrderSources;
  let cart: FakeCart;
  let deps: OrderingDependencies;
  // 2 x 10.00 + 3 x 2.50 + 0.99 + A's 5.00 delivery (B delivers free).
  const TOTAL = 2000n + 750n + 99n + 500n;

  beforeEach(() => {
    clock.set(T0);
    orders = new MemoryOrders();
    gateway = new FakeGateway();
    inventory = new FakeInventory();
    attempts = new FakeAttemptLimits();
    promotions = new FakePromotions();
    orderSources = new FakeOrderSources();
    cart = new FakeCart();
    const shipping = new FakeShipping();
    const customers = new FakeCustomers();
    customers.addresses.set(ADDRESS, { accountId: ACCOUNT, address: TEST_DELIVERY_ADDRESS });
    shipping.quotedTotals.set(SELLER_A, money(500n, currency));
    shipping.quotedTotals.set(SELLER_B, money(0n, currency));
    shipping.pickupApproved = new Set([SELLER_A, SELLER_B]);
    const line = (
      offerId: Id<'Offer'>,
      sellerId: Id<'Seller'>,
      unit: bigint,
      quantity: number,
    ): CheckoutLine => ({
      offerId,
      variantId: VARIANT,
      quantity,
      state: 'buyable',
      sellerId,
      unitPrice: money(unit, currency),
      taxInclusive: true,
      addedAt: CART_ADDED_AT,
    });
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
      shipTo: new FakeShipToCipher(),
      inventory,
      shipping,
      commission: new FakeCommission(),
      commissionRewards: new FakeCommissionRewards(),
      tax: new FakeTax(),
      taxCategories: new FakeTaxCategories(code === 'AU' ? 'taxable' : 'zz_standard'),
      platformDiscountTax: new FakePlatformDiscountTax(),
      products: new FakeOrderProducts(),
      orderSources,
      promotions,
      outbox: { append: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
      labels: new FakeLabels(),
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new MemoryPickupCodes(),
      pickupVault: new FakePickupVault(),
      sellerZones: new FakeSellerZones(),
      storeSchedules: new FakeStoreSchedules(),
      references: new FakeReferences(),
      attempts,
    };
  });

  const pay = (input: Record<string, unknown> = {}, context: CallContext = customer) =>
    new PayByCard(gate, deps).execute(context, {
      addressId: ADDRESS,
      confirmationToken: TOKEN,
      ...input,
    });
  const onlyOrder = () => [...orders.rows.values()][0]!;

  it('authorises the card for the total the server computed and links the PaymentIntent', async () => {
    const paid = await pay();

    expect(paid.ok).toBe(true);
    if (!paid.ok) return;
    expect(paid.value).toMatchObject({ status: 'authorised', clientSecret: null });
    expect(paid.value.total).toEqual(money(TOTAL, currency));
    const order = orders.rows.get(paid.value.orderId)!;
    expect(order).toMatchObject({
      status: 'pending-payment',
      paymentState: 'none',
      stripePaymentIntentId: 'pi_card_1',
    });
    // The request to Stripe carries the order's own amount and key, never anything from the client.
    expect(gateway.cardPayments).toEqual([
      expect.objectContaining({
        orderId: order.id,
        marketId: code,
        currency,
        amount: TOTAL,
        confirmationToken: TOKEN,
        idempotencyKey: `checkout-${order.id}`,
      }),
    ]);
    expect(gateway.cardPayments[0]!.returnUrl).toContain(order.id);
    expect(gateway.tokenReads).toEqual([TOKEN]);
    expect(inventory.calls).toEqual(['reserve']);
    expect(gateway.captured).toEqual([]);
  });

  it('hands the browser the client secret when the bank asks for 3DS, and nothing else of the card', async () => {
    gateway.cardStatus = 'requires-action';

    const paid = await pay();

    expect(paid.ok).toBe(true);
    if (!paid.ok) return;
    expect(paid.value).toMatchObject({
      status: 'requires-action',
      clientSecret: 'pi_card_1_secret_test',
    });
    expect(onlyOrder()).toMatchObject({
      status: 'pending-payment',
      stripePaymentIntentId: 'pi_card_1',
    });
    expect(gateway.captured).toEqual([]);
  });

  it('keeps a payment a webhook confirmed between the PaymentIntent and the link', async () => {
    // The signed event lands after Stripe answered but before the order is linked: the first save
    // is stale. The order is read again, already holds this PaymentIntent, and nothing is undone.
    const realSave = orders.save.bind(orders);
    let raced = false;
    orders.save = (m, order) => {
      if (!raced && order.stripePaymentIntentId === 'pi_card_1') {
        raced = true;
        const stored = orders.rows.get(order.id)!;
        orders.rows.set(order.id, {
          ...stored,
          stripePaymentIntentId: 'pi_card_1',
          paymentState: 'authorised',
          version: stored.version + 1,
        });
      }
      return realSave(m, order);
    };

    const paid = await pay();

    expect(paid.ok).toBe(true);
    expect(raced).toBe(true);
    expect(gateway.voided).toEqual([]);
    expect(inventory.calls).toEqual(['reserve']);
    expect(onlyOrder()).toMatchObject({
      status: 'pending-payment',
      paymentState: 'authorised',
      stripePaymentIntentId: 'pi_card_1',
    });
  });

  it('tells the buyer it failed when a webhook confirmed and then cancelled the order before the link', async () => {
    const realSave = orders.save.bind(orders);
    orders.save = (m, order) => {
      const stored = orders.rows.get(order.id)!;
      orders.rows.set(order.id, {
        ...stored,
        stripePaymentIntentId: 'pi_card_1',
        status: 'cancelled',
        paymentState: 'voided',
        version: stored.version + 1,
      });
      orders.save = realSave;
      return realSave(m, order);
    };

    const paid = await pay();

    expect(paid).toEqual(err({ code: 'ordering.payment-unavailable' }));
    // The webhook already voided the payment and released the stock: nothing is undone twice.
    expect(gateway.voided).toEqual([]);
    expect(inventory.calls).toEqual(['reserve']);
    expect(onlyOrder()).toMatchObject({ status: 'cancelled' });
  });

  it('does not say authorised for an order a second checkout superseded before the link', async () => {
    // Two checkouts at once: the other one cancelled this order (superseded) before its link.
    const realSave = orders.save.bind(orders);
    orders.save = (m, order) => {
      const stored = orders.rows.get(order.id)!;
      orders.rows.set(order.id, {
        ...stored,
        status: 'cancelled',
        cancelReason: 'superseded',
        version: stored.version + 1,
      });
      orders.save = realSave;
      return realSave(m, order);
    };

    const paid = await pay();

    expect(paid).toEqual(err({ code: 'ordering.payment-unavailable' }));
    // The PaymentIntent was not linked, so nobody else stops it: it is voided here.
    expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);
    expect(inventory.calls).toEqual(['reserve', 'release-own']);
    expect(onlyOrder()).toMatchObject({ status: 'cancelled', stripePaymentIntentId: null });
  });

  it('still undoes the payment when the order cannot be linked after the retries', async () => {
    orders.save = () => Promise.resolve('stale' as const);

    const paid = await pay();

    expect(paid).toEqual(err({ code: 'conflict.retry' }));
    expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);
    expect(inventory.calls).toEqual(['reserve', 'release-own']);
  });

  describe('with store credit (marketing 3.1b)', () => {
    let wallet: FakeOrderWallet;
    let guard: FakeCreditGuard;
    const MINIMUM = 50n;
    const CONFIRM_ABOVE = 1500n;
    const amount = (minor: bigint) => ({ amount: minor.toString(), currency });
    const withCredit = (minor: bigint, input: Record<string, unknown> = {}) =>
      pay({
        expectedTotal: amount(TOTAL),
        useCredit: true,
        expectedCredit: amount(minor),
        ...input,
      });
    const summary = (input: { addressId: unknown } = { addressId: ADDRESS }) =>
      new CheckoutSummaryOf(gate, deps).execute(customer, input);
    const switchedTo = (rules: StoreCreditRules | null) => {
      const policy = testOrderingPolicy(markets);
      policy.storeCredit = () => rules;
      deps = { ...deps, wallet, policy, identity: guard };
    };
    beforeEach(() => {
      wallet = new FakeOrderWallet();
      guard = new FakeCreditGuard();
      wallet.spendable = money(1000n, currency);
      wallet.confirmAbove = money(CONFIRM_ABOVE, currency);
      switchedTo({ minimumCardMinor: MINIMUM });
    });
    const nothingHappened = () => {
      expect(orders.rows.size).toBe(0);
      expect(inventory.calls).toEqual([]);
      expect(wallet.heldRequests).toEqual([]);
      expect(gateway.cardPayments).toEqual([]);
    };

    it('holds the credit, splits it over the sellers and charges the card for the rest', async () => {
      const paid = await withCredit(1000n);
      expect(paid).toMatchObject({ ok: true, value: { total: money(TOTAL, currency) } });
      const order = onlyOrder();
      expect(order).toMatchObject({ total: money(TOTAL, currency), credit: 1000n });
      expect(order.sellerOrders.reduce((sum, seller) => sum + (seller.credit ?? 0n), 0n)).toBe(
        1000n,
      );
      expect(order.sellerOrders.every((seller) => seller.credit! < seller.total)).toBe(true);
      expect(gateway.cardPayments).toEqual([expect.objectContaining({ amount: TOTAL - 1000n })]);
      expect(wallet.heldRequests).toEqual([
        {
          orderId: order.id,
          amount: money(1000n, currency),
          expiresAt: order.paymentExpiresAt.add({ hours: 3 }),
          withoutPromo: true,
          idempotencyKey: `ordering:${order.id}:credit-hold`,
        },
      ]);
    });

    it('tells marketing where an order paid partly with credit came from', async () => {
      const paid = await withCredit(1000n, { campaignLink: 'eid-bread.1766570400' });

      expect(paid.ok).toBe(true);
      expect(orderSources.told).toEqual([
        expect.objectContaining({
          orderId: onlyOrder().id,
          campaignLink: 'eid-bread.1766570400',
        }),
      ]);
    });

    it('holds the credit only once the stock and the order are there, and before the card', async () => {
      wallet.beforeHold = () => {
        expect(inventory.calls).toEqual(['reserve']);
        expect(orders.rows.size).toBe(1);
        expect(gateway.cardPayments).toEqual([]);
      };
      expect((await withCredit(1000n)).ok).toBe(true);
      expect(wallet.heldRequests).toHaveLength(1);
    });

    it.each([
      ['the rest would be under the card minimum', TOTAL - 10n],
      ['the rest would be one unit', TOTAL - 1n],
    ])('leaves the card its minimum when %s', async (_name, spendable) => {
      wallet.spendable = money(spendable, currency);
      expect(await summary()).toMatchObject({
        ok: true,
        value: { credit: { usable: money(TOTAL - MINIMUM, currency) } },
      });
      expect((await withCredit(TOTAL - MINIMUM)).ok).toBe(true);
      expect(gateway.cardPayments).toEqual([expect.objectContaining({ amount: MINIMUM })]);
    });

    it('never touches the credit when the buyer did not ask for it', async () => {
      expect((await pay({ expectedCredit: amount(1000n) })).ok).toBe(true);
      expect(onlyOrder()).not.toHaveProperty('credit');
      expect(onlyOrder().sellerOrders.some((seller) => 'credit' in seller)).toBe(false);
      expect(gateway.cardPayments).toEqual([expect.objectContaining({ amount: TOTAL })]);
      expect(wallet.heldRequests).toEqual([]);
    });

    it('refuses a credit that moved before anything is reserved, and says what can be used', async () => {
      expect(await withCredit(900n)).toEqual(
        err({
          code: 'ordering.credit-changed',
          credit: {
            available: money(1000n, currency),
            usable: money(1000n, currency),
            held: money(0n, currency),
            withoutPromo: true,
          },
        }),
      );
      wallet.spendable = null;
      expect(await withCredit(1000n)).toEqual(
        err({ code: 'ordering.credit-changed', credit: null }),
      );
      wallet.spendable = money(1000n, currency);
      switchedTo(null);
      expect(await withCredit(1000n)).toEqual(
        err({ code: 'ordering.credit-changed', credit: null }),
      );
      wallet.down = true;
      switchedTo({ minimumCardMinor: MINIMUM });
      expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.check-unavailable' }));
      nothingHappened();
    });

    describe("the buyer's confirmation (marketing 3.1e)", () => {
      const UNTIL = T0.add({ hours: 5 });

      it.each([
        [
          'the sign-in details changed lately',
          { code: 'locked', until: UNTIL } as const,
          { code: 'ordering.credit-locked', until: UNTIL } as const,
          { needsConfirmation: false, lockedUntil: UNTIL },
        ],
        [
          'the session has no confirmation',
          { code: 'confirmation-required' } as const,
          { code: 'ordering.credit-confirmation-required' } as const,
          { needsConfirmation: true, lockedUntil: null },
        ],
      ])('stops the credit when %s, and the summary says so', async (_n, answer, code, told) => {
        guard.answer = answer;
        expect(await summary()).toMatchObject({
          ok: true,
          value: { credit: { usable: money(1000n, currency), ...told } },
        });
        expect(await withCredit(1000n)).toEqual(err(code));
        nothingHappened();
        // The card alone never asks.
        const asks = guard.aboveLimit.length;
        expect((await pay()).ok).toBe(true);
        expect(guard.aboveLimit).toHaveLength(asks);
      });

      it('stops an order that credit pays in full in the same way', async () => {
        wallet.spendable = money(TOTAL, currency);
        guard.answer = { code: 'confirmation-required' };
        expect(await withCredit(TOTAL, { confirmationToken: null })).toEqual(
          err({ code: 'ordering.credit-confirmation-required' }),
        );
        nothingHappened();
      });

      it.each(['down', 'denied'] as const)(
        'refuses the credit when identity is %s, and the summary shows none',
        async (answer) => {
          guard.answer = answer;
          expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.payment-unavailable' }));
          expect(await summary()).toMatchObject({ ok: true, value: { credit: null } });
          nothingHappened();
        },
      );

      it('refuses the credit when the spending of the day cannot be read', async () => {
        orders.creditSpentSince = () => Promise.reject(new Error('connection lost'));
        expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.payment-unavailable' }));
        expect(guard.aboveLimit).toEqual([]);
        nothingHappened();
      });

      it('refuses the credit when the limit of a day cannot be read', async () => {
        wallet.confirmAbove = null;
        expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.payment-unavailable' }));
        expect(guard.aboveLimit).toEqual([]);
        nothingHappened();
      });

      it('says the amounts moved before it asks for a code', async () => {
        guard.answer = { code: 'confirmation-required' };
        expect(await withCredit(900n)).toMatchObject({
          error: { code: 'ordering.credit-changed' },
        });
      });

      it.each([
        ['this order alone, at the limit', 1500n, null, false],
        ['this order alone, over it', 1501n, null, true],
        ['with an order of 23:59 ago, at the limit', 1000n, [500n, 1439, 'confirmed'], false],
        ['with an order of 23:59 ago, over it', 1000n, [501n, 1439, 'confirmed'], true],
        ['with an order of exactly a day ago', 1000n, [501n, 1440, 'confirmed'], true],
        ['with an order of 24:01 ago', 1000n, [501n, 1441, 'confirmed'], false],
        ['with a cancelled order', 1000n, [501n, 60, 'cancelled'], false],
        ["with another account's order", 1000n, [501n, 60, 'foreign'], false],
      ] as const)('counts the credit of 24 hours: %s', async (_name, usable, earlier, above) => {
        wallet.spendable = money(usable, currency);
        if (earlier !== null) {
          const [credit, minutes, kind] = earlier;
          expect((await pay()).ok).toBe(true);
          // A new cart: the same one would be a repeat of the paid order.
          cart.lines = cart.lines.map((line) => ({ ...line, addedAt: T0 }));
          const order = onlyOrder();
          orders.rows.set(order.id, {
            ...order,
            credit,
            createdAt: T0.subtract({ minutes }),
            status: kind === 'cancelled' ? 'cancelled' : 'confirmed',
            ...(kind === 'foreign' ? { accountId: id<'Account'>(0xa2) } : {}),
          });
        }
        guard.answer = { code: 'confirmation-required' };
        await summary();
        expect(guard.aboveLimit).toEqual([above]);
      });
    });

    describe('the limit of a day, read again once the order is stored', () => {
      /** Another order of the buyer, with another cart, is paid while this one takes its stock. */
      const paidMeanwhile = (credit: bigint) => {
        const insert = orders.insert.bind(orders);
        orders.insert = async (m, order) => {
          orders.insert = insert;
          await insert(m, {
            ...order,
            id: id<'Order'>(0xb7),
            status: 'confirmed',
            paymentState: 'captured',
            credit,
            // Not the same cart: a repeat of a paid one has its own answer.
            lines: order.lines.map((line) => ({ ...line, variantId: id<'Variant'>(0xb8) })),
          });
          return insert(m, order);
        };
        return () => [...orders.rows.values()].find((order) => order.id !== id<'Order'>(0xb7))!;
      };
      /** Identity asks for a code above the limit only. */
      const asksAboveLimit = (then: Awaited<FakeCreditGuard['answer']>) => {
        const check = guard.creditSpendCheck.bind(guard);
        guard.creditSpendCheck = (context, input) => {
          guard.answer = input.aboveLimit ? then : { code: 'allowed' };
          return check(context, input);
        };
      };

      it.each([
        [
          'needs a code now',
          { code: 'confirmation-required' } as const,
          { code: 'ordering.credit-confirmation-required' } as const,
        ],
        [
          'is locked now',
          { code: 'locked', until: T0 } as const,
          { code: 'ordering.credit-locked', until: T0 } as const,
        ],
        ['cannot be checked now', 'down', { code: 'ordering.payment-unavailable' } as const],
      ] as const)('gives the order up when the credit %s', async (_name, then, refusal) => {
        const ours = paidMeanwhile(501n);
        asksAboveLimit(then);
        expect(await withCredit(1000n)).toEqual(err(refusal));
        expect(guard.aboveLimit).toEqual([false, true]);
        expect(ours()).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' });
        expect(inventory.calls).toEqual(['reserve', 'release-own']);
        expect(wallet.heldRequests).toEqual([]);
        expect(gateway.cardPayments).toEqual([]);
      });

      it('goes on at the limit, counting the stored order once', async () => {
        paidMeanwhile(500n);
        asksAboveLimit({ code: 'confirmation-required' });
        expect((await withCredit(1000n)).ok).toBe(true);
        expect(guard.aboveLimit).toEqual([false, false]);
      });

      it('goes on above the limit when the buyer confirmed a moment ago', async () => {
        paidMeanwhile(501n);
        expect((await withCredit(1000n)).ok).toBe(true);
        expect(guard.aboveLimit).toEqual([false, true]);
      });
    });

    describe('in a shop the buyer belongs to (R7)', () => {
      const lastSeller = () => cart.lines.at(-1)!.sellerId!;
      beforeEach(() => {
        // 1000 to spend: 700 of it promo credit.
        wallet.promo = 700n;
      });

      it('uses the promo credit in the shops of others', async () => {
        guard.tiedTo = [id<'Seller'>(0xfe)];
        expect(await summary()).toMatchObject({
          value: { credit: { available: money(1000n, currency) } },
        });
        expect((await withCredit(1000n)).ok).toBe(true);
        expect(wallet.heldRequests).toMatchObject([{ withoutPromo: false }]);
      });

      it('offers and holds only credit from refunds when one shop of the order is theirs', async () => {
        guard.tiedTo = [lastSeller()];
        expect(await summary()).toMatchObject({
          value: {
            credit: { available: money(300n, currency), usable: money(300n, currency) },
          },
        });
        expect(await withCredit(1000n)).toMatchObject({
          error: { code: 'ordering.credit-changed', credit: { usable: money(300n, currency) } },
        });
        nothingHappened();
        expect((await withCredit(300n)).ok).toBe(true);
        expect(wallet.heldRequests).toMatchObject([
          { amount: money(300n, currency), withoutPromo: true },
        ]);
        expect(gateway.cardPayments).toEqual([expect.objectContaining({ amount: TOTAL - 300n })]);
      });

      it('leaves nothing to use when all of it is promo credit; the card still pays', async () => {
        wallet.promo = 1000n;
        guard.tiedTo = [lastSeller()];
        expect(await withCredit(1000n)).toMatchObject({
          error: { code: 'ordering.credit-changed', credit: { usable: money(0n, currency) } },
        });
        nothingHappened();
        expect((await pay()).ok).toBe(true);
      });

      it('refuses the credit when identity cannot say, and the summary shows none', async () => {
        guard.tiedTo = 'down';
        expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.check-unavailable' }));
        expect(await summary()).toMatchObject({ ok: true, value: { credit: null } });
        nothingHappened();
        // Without promo credit there is nothing to ask.
        wallet.promo = 0n;
        expect((await withCredit(1000n)).ok).toBe(true);
      });
    });

    it('says the total moved before it speaks of the credit', async () => {
      expect(await withCredit(1n, { expectedTotal: amount(1n) })).toMatchObject({
        error: { code: 'ordering.price-changed' },
      });
    });

    it.each([
      ['useCredit is not a boolean', { useCredit: 'true' }, 'useCredit', 'type'],
      ['no total was seen', { expectedTotal: undefined }, 'expectedTotal', 'required'],
      ['the total seen is null', { expectedTotal: null }, 'expectedTotal', 'required'],
      ['no credit was seen', { expectedCredit: undefined }, 'expectedCredit', 'required'],
      [
        'a credit of nothing',
        { expectedCredit: { amount: '0', currency: 'AUD' } },
        'expectedCredit',
        'format',
      ],
      [
        'a negative credit',
        { expectedCredit: { amount: '-5', currency: 'AUD' } },
        'expectedCredit',
        'format',
      ],
    ])('refuses the request when %s', async (_name, input, path, fieldCode) => {
      expect(await withCredit(1000n, input)).toEqual(
        err({ code: 'validation.failed', fields: [{ path, code: fieldCode }] }),
      );
      nothingHappened();
    });

    it('refuses an admin acting as the customer, who may still pay by card', async () => {
      // The gate lets no context through that it did not make, so the marker is tested on the flow.
      const actingAs = {
        ...customer,
        actor: { ...customer.actor, actingAs: { adminAccountId: ACCOUNT } },
      } as unknown as CallContext;
      const payAs = (input: object) =>
        payByCard(deps, actingAs, ACCOUNT, {
          addressId: ADDRESS,
          confirmationToken: TOKEN,
          ...input,
        });
      expect(
        await payAs({
          useCredit: true,
          expectedTotal: amount(TOTAL),
          expectedCredit: amount(1000n),
        }),
      ).toEqual(err({ code: 'access.denied' }));
      nothingHappened();
      expect((await payAs({})).ok).toBe(true);
    });

    it('cancels the order and never charges the card more when the credit is gone at the hold', async () => {
      wallet.beforeHold = () => (wallet.spendable = money(200n, currency));
      expect(await withCredit(1000n)).toMatchObject({
        error: {
          code: 'ordering.credit-changed',
          credit: { available: money(200n, currency), usable: money(200n, currency) },
        },
      });
      expect(onlyOrder()).toMatchObject({ status: 'cancelled', cancelReason: 'payment-failed' });
      expect(inventory.calls).toEqual(['reserve', 'release-own']);
      expect(gateway.cardPayments).toEqual([]);
    });

    it.each([
      ['does not answer', () => (wallet.down = true)],
      ['is unavailable', () => (wallet.refuses = { code: 'wallet.unavailable' })],
    ])('charges nothing and cancels the order when the wallet %s at the hold', async (_n, fail) => {
      wallet.beforeHold = fail;
      expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.payment-unavailable' }));
      expect(onlyOrder().status).toBe('cancelled');
      expect(inventory.calls).toEqual(['reserve', 'release-own']);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('gives the credit back at once when the bank refuses the card, so the buyer can try again', async () => {
      gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: null };
      expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.card-declined' }));
      expect(wallet.steps).toEqual([`authenticated:ordering:${onlyOrder().id}:credit-release`]);
      gateway.cardFails = null;
      expect((await withCredit(1000n)).ok).toBe(true);
    });

    it('answers the declined card as such when the credit cannot be released now', async () => {
      gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: null };
      gateway.duringCardPayment = () => {
        wallet.down = true;
        return Promise.resolve();
      };
      expect(await withCredit(1000n)).toEqual(err({ code: 'ordering.card-declined' }));
      expect(onlyOrder().status).toBe('cancelled');
    });

    it('shows the credit in the summary, but not for a cart, a wallet that fails or a switch that is off', async () => {
      wallet.holds.set('another-order', { amount: money(300n, currency), status: 'held' });
      expect(await summary()).toMatchObject({
        ok: true,
        value: {
          credit: {
            available: money(1000n, currency),
            usable: money(1000n, currency),
            held: money(300n, currency),
          },
        },
      });
      const none = { ok: true, value: { credit: null, total: money(TOTAL, currency) } };
      expect(await summary({ addressId: null })).toMatchObject({
        ok: true,
        value: { credit: null },
      });
      wallet.down = true;
      expect(await summary()).toMatchObject(none);
      wallet.down = false;
      switchedTo(null);
      expect(await summary()).toMatchObject(none);
    });

    describe('that covers the whole order (marketing 3.1c)', () => {
      let written: PendingEvent[];
      beforeEach(() => {
        written = [];
        wallet.spendable = money(TOTAL * 3n, currency);
        deps = {
          ...deps,
          outbox: {
            append: (_context, events) => {
              written.push(...events);
              return Promise.resolve();
            },
          },
        };
      });
      const covered = (input: Record<string, unknown> = {}) =>
        withCredit(TOTAL, { confirmationToken: undefined, ...input });
      const confirmCovered = (attempt = 1) =>
        new ConfirmCreditOrder(gate, deps).execute(system, { orderId: onlyOrder().id, attempt });
      const finish = () => new FinishCreditOrders(gate, deps).execute(system, {});
      const stripeUntouched = () => {
        expect(gateway.cardPayments).toEqual([]);
        expect(gateway.captured).toEqual([]);
        expect(gateway.voided).toEqual([]);
      };

      it('asks for no card: the credit is held and the order waits to be confirmed', async () => {
        expect(await summary()).toMatchObject({
          ok: true,
          value: { credit: { usable: money(TOTAL, currency) } },
        });
        const paid = await covered();
        const order = onlyOrder();
        expect(paid).toMatchObject({
          ok: true,
          value: { orderId: order.id, status: 'authorised', clientSecret: null },
        });
        expect(order).toMatchObject({
          status: 'pending-payment',
          paymentState: 'authorised',
          stripePaymentIntentId: null,
          credit: TOTAL,
        });
        expect(order.sellerOrders.every((seller) => seller.credit === seller.total)).toBe(true);
        expect(wallet.holds.get(order.id)).toEqual({
          amount: money(TOTAL, currency),
          status: 'held',
        });
        // Its own event stands for Stripe's; the worker looks ten minutes later all the same.
        expect(written.map((event) => [event.type, event.payload])).toEqual([
          ['ordering.order-covered-by-credit.v1', { orderId: order.id }],
        ]);
        expect(orders.creditFinish.get(order.id)?.at).toEqual(T0.add({ minutes: 10 }));
        stripeUntouched();
      });

      it('tells marketing where the order came from, as for an order paid by card', async () => {
        expect((await covered({ campaignLink: 'eid-bread.1766570400' })).ok).toBe(true);
        expect(orderSources.told).toEqual([
          expect.objectContaining({
            orderId: onlyOrder().id,
            campaignLink: 'eid-bread.1766570400',
          }),
        ]);
      });

      it('never reads a card that is sent all the same', async () => {
        expect((await covered({ confirmationToken: TOKEN })).ok).toBe(true);
        stripeUntouched();
      });

      it('still needs a card when the credit the buyer saw is less than the total', async () => {
        expect(await withCredit(TOTAL - MINIMUM, { confirmationToken: undefined })).toEqual(
          err({
            code: 'validation.failed',
            fields: [{ path: 'confirmationToken', code: 'required' }],
          }),
        );
        nothingHappened();
      });

      it('refuses before anything is reserved when the credit no longer covers the order', async () => {
        wallet.spendable = money(TOTAL - MINIMUM, currency);
        expect(await covered()).toMatchObject({ error: { code: 'ordering.credit-changed' } });
        expect(await covered({ expectedTotal: amount(1n), expectedCredit: amount(1n) })).toEqual(
          err({ code: 'ordering.price-changed', total: money(TOTAL, currency) }),
        );
        nothingHappened();
      });

      it('takes the credit, confirms the order and clears the cart, once', async () => {
        await covered();
        expect(await confirmCovered()).toEqual(ok('confirmed'));
        const order = onlyOrder();
        expect(order).toMatchObject({
          status: 'confirmed',
          paymentState: 'captured',
          stripePaymentIntentId: null,
        });
        expect(wallet.holds.get(order.id)?.status).toBe('captured');
        expect(written.map((event) => event.type)).toContain('ordering.order-paid.v1');
        const events = written.length;
        expect(await confirmCovered(2)).toEqual(ok('already-confirmed'));
        expect(written).toHaveLength(events);
        expect(inventory.calls.filter((call) => call === 'commit')).toHaveLength(1);
        stripeUntouched();
      });

      it('stays open while the wallet does not answer, and the worker finishes it', async () => {
        await covered();
        wallet.down = true;
        expect(await confirmCovered()).toEqual(err({ code: 'ordering.try-again' }));
        expect(onlyOrder()).toMatchObject({
          status: 'pending-payment',
          paymentState: 'authorised',
        });
        // A second Pay waits for the first.
        wallet.down = false;
        expect(await covered()).toMatchObject({ error: { code: 'ordering.payment-in-progress' } });
        clock.advance(Temporal.Duration.from({ minutes: 11 }));
        expect(await finish()).toEqual(ok({ confirmed: 1, voided: 0, waiting: 0 }));
        expect(onlyOrder().status).toBe('confirmed');
        stripeUntouched();
      });

      it.each([
        [
          'the stock is gone',
          () => (inventory.commitFails = { code: 'inventory.reservation.not-found' }),
        ],
        ['the hold expired', () => (wallet.refuses = { code: 'wallet.hold-expired' })],
      ])(
        'cancels the order when %s, and its event gives the credit back',
        async (_name, breaks) => {
          await covered();
          breaks();
          expect(await confirmCovered()).toEqual(ok('voided'));
          expect(onlyOrder()).toMatchObject({ status: 'cancelled', paymentState: 'voided' });
          expect(written.at(-1)?.type).toBe('ordering.order-cancelled.v1');
          expect(await confirmCovered(2)).toEqual(ok('voided'));
          stripeUntouched();
        },
      );

      it('never confirms an order whose card still owes something without that card', async () => {
        wallet.spendable = money(TOTAL - MINIMUM, currency);
        await withCredit(TOTAL - MINIMUM);
        const order = onlyOrder();
        orders.rows.set(order.id, { ...order, paymentState: 'authorised' });
        expect(await confirmCovered()).toEqual(err({ code: 'ordering.try-again' }));
        expect(inventory.calls).toEqual(['reserve']);
      });

      it('is for the system only', async () => {
        await covered();
        expect(
          await new ConfirmCreditOrder(gate, deps).execute(customer, {
            orderId: onlyOrder().id,
            attempt: 1,
          }),
        ).toEqual(err({ code: 'access.denied' }));
      });
    });

    it('stays off in every Market until its config and its refunds are on', () => {
      expect(testOrderingPolicy(markets).storeCredit(customer.market)).toBeNull();
    });
  });

  it('accepts the total the buyer saw when it equals the server total', async () => {
    const paid = await pay({ expectedTotal: { amount: TOTAL.toString(), currency } });

    expect(paid.ok).toBe(true);
  });

  it('tells marketing where a placed order came from, and nothing of a Pay that failed', async () => {
    promotions.lineDiscount = () => ({ sellerShare: 50n, platformShare: 0n });
    expect((await pay({ expectedTotal: { amount: '1', currency } })).ok).toBe(false);
    expect(orderSources.told).toEqual([]);

    const paid = await pay({ campaignLink: 'eid-bread.1766570400' });

    if (!paid.ok) throw new Error(paid.error.code);
    expect(orderSources.told).toEqual([
      {
        orderId: paid.value.orderId,
        promotionIds: [expect.any(String) as string],
        campaignLink: 'eid-bread.1766570400',
      },
    ]);
  });

  it('refuses a total that moved before reserving or calling Stripe, and says the new total', async () => {
    const paid = await pay({ expectedTotal: { amount: '1', currency } });

    expect(paid).toEqual(err({ code: 'ordering.price-changed', total: money(TOTAL, currency) }));
    expect(inventory.calls).toEqual([]);
    expect(gateway.cardPayments).toEqual([]);
    expect(orders.rows.size).toBe(0);
  });

  describe('checkout summary (BUG-054)', () => {
    const summarise = (input: Record<string, unknown> = {}) =>
      new CheckoutSummaryOf(gate, deps).execute(customer, { addressId: ADDRESS, ...input });
    /** Seller A's 2 x 10.00 line: the seller funds 1.00 off. */
    const sellerDiscountOnOffer1 = () => {
      promotions.lineDiscount = (l) =>
        l.productId === (OFFER_1 as string) ? { sellerShare: 100n, platformShare: 0n } : null;
    };

    it("answers Pay's own total and reserves, stores and charges nothing", async () => {
      const summary = await summarise();

      expect(summary.ok).toBe(true);
      if (!summary.ok) return;
      expect(summary.value).toMatchObject({
        items: money(2000n + 750n + 99n, currency),
        itemDiscount: money(0n, currency),
        delivery: money(500n, currency),
        deliveryDiscount: money(0n, currency),
        total: money(TOTAL, currency),
      });
      expect(summary.value.tax.currency).toBe(currency);
      expect(summary.value.lines).toHaveLength(3);
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
      expect(gateway.tokenReads).toEqual([]);
      expect(gateway.cardPayments).toEqual([]);
      expect(promotions.redeems).toEqual([]);
    });

    it('shows a discount the cart does not know, and Pay takes the total it shows', async () => {
      sellerDiscountOnOffer1();

      const summary = await summarise();

      expect(summary.ok).toBe(true);
      if (!summary.ok) return;
      expect(summary.value.itemDiscount).toEqual(money(100n, currency));
      expect(summary.value.total).toEqual(money(TOTAL - 100n, currency));
      expect(summary.value.lines).toContainEqual({
        offerId: OFFER_1,
        variantId: VARIANT,
        discount: money(100n, currency),
        packDate: null,
      });
      // The cart's total without the discount is refused with the new total, as before ...
      expect(await pay({ expectedTotal: { amount: TOTAL.toString(), currency } })).toEqual(
        err({ code: 'ordering.price-changed', total: money(TOTAL - 100n, currency) }),
      );
      // ... and the summary's total is the one Pay charges: the buyer is no longer stuck.
      const paid = await pay({
        expectedTotal: { amount: summary.value.total.amount.toString(), currency },
      });
      expect(paid.ok).toBe(true);
      if (!paid.ok) return;
      expect(paid.value.total).toEqual(money(TOTAL - 100n, currency));
    });

    it('says the date on the pack of the units a near-expiry sale sells, before Pay (PR 2.4)', async () => {
      const packDate = { kind: 'USE_BY', date: '2026-12-31' } as const;
      promotions.packDate = (l) =>
        l.productId === (OFFER_1 as string) ? { units: 1, packDate } : null;

      const summary = await summarise();

      if (!summary.ok) throw new Error('no summary');
      expect(
        summary.value.lines.filter((l) => l.packDate !== null).map((l) => [l.offerId, l.packDate]),
      ).toEqual([[OFFER_1, { ...packDate, units: 1 }]]);
    });

    describe('free delivery progress', () => {
      // A postcode inside a delivery area of each Market (AU's launch area, ZZ's fixture area).
      const POSTCODE = code === 'AU' ? '4109' : '1000001';
      const zone = async () => (await deps.policy.deliveryZone(market, POSTCODE))!;
      const cartAt = (postcode: unknown) =>
        new CheckoutSummaryOf(gate, deps).execute(customer, { postcode } as unknown as {
          addressId: unknown;
        });
      const withThreshold = async (minor: bigint) => {
        promotions.freeShippingCurrency = currency;
        promotions.freeShippingThresholds.set(await zone(), minor);
      };

      it('has no card when the zone has no threshold', async () => {
        const summary = await cartAt(POSTCODE);
        expect(summary.ok && summary.value.freeDelivery).toBeNull();
      });

      it('counts the goods after their discounts against the zone threshold', async () => {
        await withThreshold(5000n);
        sellerDiscountOnOffer1();
        const summary = await cartAt(POSTCODE);
        expect(summary.ok).toBe(true);
        if (!summary.ok) return;
        // 2 x 10.00 + 7.50 + 0.99 = 28.49 less 1.00 = 27.49 of 50.00.
        expect(summary.value.freeDelivery).toEqual({
          threshold: money(5000n, currency),
          remaining: money(5000n - (2849n - 100n), currency),
          reached: false,
        });
      });

      it('is reached at the threshold, with nothing remaining', async () => {
        await withThreshold(2000n);
        const summary = await cartAt(POSTCODE);
        expect(summary.ok && summary.value.freeDelivery).toEqual({
          threshold: money(2000n, currency),
          remaining: money(0n, currency),
          reached: true,
        });
      });

      it('is hidden when every seller delivers by pickup', async () => {
        await withThreshold(5000n);
        const summary = await summarise({
          deliveryMethods: {
            [SELLER_A as string]: { method: 'pickup' },
            [SELLER_B as string]: { method: 'pickup' },
          },
        });
        expect(summary.ok && summary.value.freeDelivery).toBeNull();
      });

      describe('per seller', () => {
        const perSeller = (own: Record<string, bigint>, fallback: bigint | null) => {
          promotions.freeShippingCurrency = currency;
          promotions.freeShippingPerSeller = new Map(Object.entries(own));
          promotions.freeShippingSellerDefault = fallback;
          // The delivery address inside the Market's delivery area, so the summary has a zone.
          (deps.customers as FakeCustomers).addresses.set(ADDRESS, {
            accountId: ACCOUNT,
            address: { ...TEST_DELIVERY_ADDRESS, postcode: POSTCODE },
          });
        };
        afterEach(() => {
          promotions.freeShippingPerSeller = null;
          promotions.freeShippingSellerDefault = null;
        });

        it("measures each seller's goods after discounts against its own number", async () => {
          perSeller({ [SELLER_A as string]: 2000n }, 1000n);
          sellerDiscountOnOffer1();
          const summary = await summarise();
          expect(summary.ok).toBe(true);
          if (!summary.ok) return;
          expect(summary.value.freeDelivery).toBeNull();
          // A: 2 x 10.00 + 0.99 less 1.00 = 19.99 of its own 20.00. B: 7.50 of the default 10.00.
          expect(summary.value.sellerFreeDelivery).toEqual([
            {
              sellerId: SELLER_A,
              threshold: money(2000n, currency),
              remaining: money(1n, currency),
              reached: false,
            },
            {
              sellerId: SELLER_B,
              threshold: money(1000n, currency),
              remaining: money(250n, currency),
              reached: false,
            },
          ]);
        });

        it('leaves out a seller on pickup and a seller with no number', async () => {
          perSeller({ [SELLER_A as string]: 1500n }, null);
          const reached = await summarise();
          expect(reached.ok && reached.value.sellerFreeDelivery).toEqual([
            {
              sellerId: SELLER_A,
              threshold: money(1500n, currency),
              remaining: money(0n, currency),
              reached: true,
            },
          ]);
          perSeller({}, 1000n);
          const pickup = await summarise({
            deliveryMethods: { [SELLER_A as string]: { method: 'pickup' } },
          });
          expect(pickup.ok && pickup.value.sellerFreeDelivery?.map((s) => s.sellerId)).toEqual([
            SELLER_B,
          ]);
          perSeller({}, null);
          const none = await summarise();
          expect(none.ok && none.value.sellerFreeDelivery).toBeNull();
        });
      });

      it("finds a cart's zone from the Deliver-to postcode, and ignores a bad one", async () => {
        await withThreshold(5000n);
        const cart = cartAt;
        const found = await cart(POSTCODE);
        expect(found.ok && found.value.freeDelivery?.threshold).toEqual(money(5000n, currency));
        const bad = await cart('<script>');
        expect(bad.ok && bad.value.freeDelivery).toBeNull();
        const none = await cart(undefined);
        expect(none.ok && none.value.freeDelivery).toBeNull();
      });
    });

    describe('goods only, for the cart (no address)', () => {
      const cartSummary = () =>
        new CheckoutSummaryOf(gate, deps).execute(customer, {} as { addressId: unknown });

      it('prices the goods and their discounts without an address or a delivery', async () => {
        sellerDiscountOnOffer1();

        const summary = await cartSummary();

        expect(summary.ok).toBe(true);
        if (!summary.ok) return;
        expect(summary.value.items).toEqual(money(2000n + 750n + 99n, currency));
        expect(summary.value.itemDiscount).toEqual(money(100n, currency));
        expect(summary.value.delivery).toEqual(money(0n, currency));
        expect(summary.value.deliveryDiscount).toEqual(money(0n, currency));
        expect(summary.value.total).toEqual(money(2000n + 750n + 99n - 100n, currency));
        expect(inventory.calls).toEqual([]);
        expect(orders.rows.size).toBe(0);
        expect(promotions.redeems).toEqual([]);
      });

      it('has the discount of the checkout summary for the goods', async () => {
        sellerDiscountOnOffer1();

        const cart = await cartSummary();
        const checkout = await summarise();

        expect(cart.ok && checkout.ok).toBe(true);
        if (!cart.ok || !checkout.ok) return;
        expect(cart.value.itemDiscount).toEqual(checkout.value.itemDiscount);
        expect(cart.value.lines).toEqual(checkout.value.lines);
      });

      it("counts on its own counter, wider than the checkout's, and never Pay's", async () => {
        for (let ask = 0; ask < CART_SUMMARIES_PER_WINDOW; ask += 1) {
          expect((await cartSummary()).ok).toBe(true);
        }

        expect(await cartSummary()).toEqual(
          err({ code: 'request.throttled', retryAfterSeconds: 120 }),
        );
        // The checkout summary and Pay are not throttled by the cart's asks.
        expect((await summarise()).ok).toBe(true);
        expect((await pay()).ok).toBe(true);
      });

      it('never lets Pay skip the address', async () => {
        const paid = await pay({ addressId: undefined });

        expect(paid.ok).toBe(false);
        expect(orders.rows.size).toBe(0);
      });
    });

    it("gives checkout's own refusal before the prices", async () => {
      const summary = await summarise({ addressId: id<'CustomerAddress'>(0xae) });

      expect(summary).toEqual(err({ code: 'ordering.address-not-found' }));
      expect(inventory.calls).toEqual([]);
    });

    it("counts its asks apart from Pay's, so asking often never throttles Pay or its code", async () => {
      promotions.codes.add('SPRING10');
      promotions.lineDiscount = () => ({ sellerShare: 50n, platformShare: 0n });
      for (let ask = 0; ask < SUMMARIES_PER_WINDOW; ask += 1) {
        expect((await summarise({ code: 'SPRING10' })).ok).toBe(true);
      }

      const over = await summarise({ code: 'SPRING10' });

      expect(over).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 120 }));
      // A code that works is not counted as a try either.
      expect(attempts.counts.get(`discount-code:${market.marketId}:${ACCOUNT}`)).toBe(0);
      expect((await pay({ code: 'SPRING10' })).ok).toBe(true);
    });

    it('refuses the ask when its counter cannot be read (fail closed)', async () => {
      attempts.breaks = true;

      expect(await summarise()).toEqual(err({ code: 'access.unavailable' }));
    });

    describe("with the customer's coupons", () => {
      const coupon: CouponOffer = {
        use: 'COUPON-1',
        code: null,
        reward: { kind: 'percent', bps: 1000 },
        cap: null,
        endsAt: null,
        timeZone: 'Australia/Brisbane',
        limitedItems: false,
        outcome: { usable: true, saving: money(200n, currency) },
      };

      it('answers them, priced against the cart promotions quoted', async () => {
        promotions.coupons = [coupon];

        expect(await summarise()).toMatchObject({ ok: true, value: { coupons: [coupon] } });
        // The same cart; what the buyer is told about gifts is asked of the quote alone.
        const { giftHints, ...cart } = promotions.quotes.at(-1)!.request;
        expect(giftHints).toBe(true);
        expect(promotions.couponAsks).toEqual([cart]);
      });

      it('answers null when they cannot be read: the summary stands', async () => {
        promotions.coupons = null;
        expect(await summarise()).toMatchObject({ ok: true, value: { coupons: null } });
        promotions.couponOffers = () => Promise.reject(new Error('down'));
        expect(await summarise()).toMatchObject({ ok: true, value: { coupons: null } });
      });

      it('does not ask while promotions are off, and Pay never asks', async () => {
        promotions.coupons = [coupon];
        await pay();
        promotions.enabled = false;
        expect(await summarise()).toMatchObject({ ok: true, value: { coupons: [] } });
        expect(promotions.couponAsks).toEqual([]);
      });
    });

    describe('with a discount code', () => {
      const GOODS = 2000n + 750n + 99n;
      const refused = (reason: string, remaining: bigint | null = null) => ({
        status: 'refused',
        reason,
        remaining: remaining === null ? null : money(remaining, currency),
      });

      it('answers that it applied, with each discount on its own line', async () => {
        promotions.codes.add('SPRING10');
        sellerDiscountOnOffer1();
        promotions.shippingDiscount = () => 50n;

        const summary = await summarise({ code: 'SPRING10' });

        if (!summary.ok) throw new Error(summary.error.code);
        const { code: answer, discountCodes, discounts, deliveryDiscount } = summary.value;
        expect(answer).toEqual({ status: 'applied' });
        expect(discountCodes).toBe(true);
        // The ZZ fixture has no delivery zone here, so its delivery cannot be discounted.
        expect(deliveryDiscount).toEqual(money(code === 'AU' ? 50n : 0n, currency));
        expect(discounts).toEqual([
          { kind: 'code', sellerId: null, amount: money(100n, currency) },
          ...(code === 'AU'
            ? [{ kind: 'delivery', sellerId: null, amount: deliveryDiscount }]
            : []),
        ]);
      });

      it('prices the cart without a code that gives nothing and says why, where Pay refuses', async () => {
        promotions.refusals.set('SPEND50', { reason: 'minimum-spend', remaining: 1250n });

        for (const [code, answer] of [
          ['NOTHING10', refused('not-usable')],
          ['SPEND50', refused('minimum-spend', 1250n)],
        ] as const) {
          expect(await summarise({ code })).toMatchObject({
            ok: true,
            value: { code: answer, total: money(GOODS + 500n, currency), discounts: [] },
          });
          expect(await pay({ code })).toMatchObject({
            ok: false,
            error: { code: 'ordering.discount-code-not-applied', reason: answer.reason },
          });
        }
        expect(inventory.calls).toEqual([]);
        expect(orders.rows.size).toBe(0);
      });

      it('shares one limit on wrong codes between the cart, checkout and Pay', async () => {
        for (let n = 0; n < 4; n += 1) await summarise({ addressId: undefined, code: `CART${n}` });
        for (let n = 0; n < 3; n += 1) await summarise({ code: `CHECK${n}` });
        for (let n = 0; n < 3; n += 1) await pay({ code: `PAY${n}` });
        promotions.codes.add('REAL');

        // Over the limit nothing is said about the code, right or wrong; the prices still are.
        for (const code of ['REAL', 'WRONG']) {
          expect(await summarise({ code })).toMatchObject({
            ok: true,
            value: {
              total: money(GOODS + 500n, currency),
              code: {
                status: 'refused',
                reason: 'too-many-attempts',
                retryAfterSeconds: 120,
              },
            },
          });
          expect(promotions.quotes.at(-1)!.request.code).toBeNull();
        }
        expect(await pay({ code: 'REAL' })).toEqual(
          err({ code: 'request.throttled', retryAfterSeconds: 120 }),
        );
      });

      it('says when codes cannot work at all, so the page shows no code box', async () => {
        promotions.enabled = false;

        expect(await summarise()).toMatchObject({
          ok: true,
          value: { discountCodes: false, code: null },
        });
      });

      it('keeps working after a declined card: the same code pays the next time', async () => {
        promotions.codes.add('SPRING10');
        sellerDiscountOnOffer1();
        gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: 'pi_declined_1' };

        expect(await pay({ code: 'SPRING10' })).toEqual(err({ code: 'ordering.card-declined' }));
        gateway.cardFails = null;
        const again = await pay({ code: 'SPRING10' });

        expect(again).toMatchObject({ ok: true, value: { total: money(TOTAL - 100n, currency) } });
      });
    });
  });

  it.each([
    ['an American Express card', { livemode: false, methodType: 'card', cardBrand: 'amex' }],
    ['a card of an unknown brand', { livemode: false, methodType: 'card', cardBrand: null }],
    [
      'a method that is not a card',
      { livemode: false, methodType: 'au_becs_debit', cardBrand: null },
    ],
    ['a live-mode token', { livemode: true, methodType: 'card', cardBrand: 'visa' }],
  ])('refuses %s before anything is reserved', async (_name, facts) => {
    gateway.tokenFacts = facts;

    const paid = await pay();

    expect(paid).toEqual(err({ code: 'ordering.card-not-accepted' }));
    expect(inventory.calls).toEqual([]);
    expect(gateway.cardPayments).toEqual([]);
    expect(orders.rows.size).toBe(0);
  });

  it.each(['visa', 'mastercard'])('accepts a %s card', async (cardBrand) => {
    gateway.tokenFacts = { livemode: false, methodType: 'card', cardBrand };

    expect((await pay()).ok).toBe(true);
  });

  it.each([
    ['no token', { confirmationToken: undefined }, 'required'],
    ['a payment method id instead of a token', { confirmationToken: 'pm_1234' }, 'format'],
    ['a token with a path in it', { confirmationToken: 'ctoken_a/../b' }, 'format'],
  ])('refuses %s without calling anyone', async (_name, input, code2) => {
    const paid = await pay(input);

    expect(paid).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'confirmationToken', code: code2 }] }),
    );
    expect(gateway.tokenReads).toEqual([]);
    expect(inventory.calls).toEqual([]);
  });

  it('refuses a malformed expected total', async () => {
    const paid = await pay({ expectedTotal: { amount: '-5', currency } });

    expect(paid).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'expectedTotal', code: 'format' }] }),
    );
    expect(inventory.calls).toEqual([]);
  });

  it('says the token is invalid when Stripe does not know it, and unavailable when it cannot be read', async () => {
    gateway.tokenReadFails = { code: 'payment.provider-rejected' };
    expect(await pay()).toEqual(
      err({
        code: 'validation.failed',
        fields: [{ path: 'confirmationToken', code: 'invalid' }],
      }),
    );

    gateway.tokenReadFails = { code: 'payment.provider-unavailable' };
    expect(await pay()).toEqual(err({ code: 'ordering.payment-unavailable' }));
    expect(inventory.calls).toEqual([]);
  });

  it('cancels the order, releases the stock and stops the PaymentIntent when the bank declines', async () => {
    gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: 'pi_declined_1' };

    const paid = await pay();

    expect(paid).toEqual(err({ code: 'ordering.card-declined' }));
    expect(onlyOrder()).toMatchObject({ status: 'cancelled', cancelReason: 'provider-failed' });
    expect(inventory.calls).toEqual(['reserve', 'release-own']);
    expect(gateway.voided).toEqual([['pi_declined_1', 'void-pi_declined_1']]);
    expect(gateway.captured).toEqual([]);
  });

  it('cancels the order and releases the stock when Stripe cannot be reached', async () => {
    gateway.cardFails = { code: 'payment.provider-unavailable' };

    const paid = await pay();

    expect(paid).toEqual(err({ code: 'ordering.payment-unavailable' }));
    expect(onlyOrder()).toMatchObject({ status: 'cancelled', cancelReason: 'provider-failed' });
    expect(inventory.calls).toEqual(['reserve', 'release-own']);
  });

  it('stops the earlier unpaid card payment when a new attempt supersedes it', async () => {
    const first = await pay();
    const second = await pay();

    expect(first.ok && second.ok).toBe(true);
    const [one, two] = [...orders.rows.values()];
    expect(one).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' });
    expect(two).toMatchObject({ status: 'pending-payment', stripePaymentIntentId: 'pi_card_2' });
    expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);
  });

  /** Holds the gateway's card payment until `release` is called: the server is still paying. */
  function holdCardPayment() {
    const original = gateway.payByCard.bind(gateway);
    let release: (() => void) | null = null;
    gateway.payByCard = (request) =>
      new Promise((resolve) => {
        release = () => resolve(original(request));
      });
    return {
      started: async () => {
        for (let n = 0; n < 50 && release === null; n += 1) await new Promise(setImmediate);
        expect(release).not.toBeNull();
      },
      release: () => release!(),
    };
  }

  it('refuses a second attempt while the first card payment is still being made (BUG-041)', async () => {
    const held = holdCardPayment();
    const first = pay();
    await held.started();
    clock.advance(Temporal.Duration.from({ seconds: 20 }));

    const second = await pay();

    expect(second).toEqual(err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 40 }));
    // Nothing of the second attempt was reserved, stored or sent to Stripe.
    expect(orders.rows.size).toBe(1);
    expect(inventory.calls).toEqual(['reserve']);
    expect(gateway.tokenReads).toHaveLength(1);

    held.release();
    expect((await first).ok).toBe(true);
    expect(onlyOrder()).toMatchObject({
      status: 'pending-payment',
      stripePaymentIntentId: 'pi_card_1',
    });
    expect(gateway.voided).toEqual([]);
  });

  it('never lets two Pays sent at the same moment both reach Stripe (two tabs, a double tap)', async () => {
    const results = await Promise.all([pay(), pay()]);

    // Both passed the first check; the check after the order is stored stopped them: at most one
    // goes on, and here (each saw the other) neither did. Nothing was charged twice.
    expect(inventory.calls.filter((c) => c === 'reserve')).toHaveLength(2);
    expect(gateway.cardPayments.length).toBeLessThanOrEqual(1);
    expect(results.filter((r) => r.ok).length).toBe(gateway.cardPayments.length);
    for (const refused of results.filter((r) => !r.ok)) {
      expect(refused).toMatchObject(err({ code: 'ordering.payment-in-progress' }));
    }
    const stopped = [...orders.rows.values()].filter((o) => o.status === 'cancelled');
    expect(
      stopped.every((o) => o.cancelReason === 'superseded' && o.stripePaymentIntentId === null),
    ).toBe(true);

    // The stopped orders hold nothing: the buyer can pay at once.
    if (gateway.cardPayments.length === 0) expect((await pay()).ok).toBe(true);
  });

  it('lets the buyer pay again at once after a 3D Secure check that failed or was left', async () => {
    gateway.cardStatus = 'requires-action';
    expect((await pay()).ok).toBe(true);

    const again = await pay();

    expect(again.ok).toBe(true);
    const [one] = [...orders.rows.values()];
    expect(one).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' });
    expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);
  });

  it('refuses a new attempt while an earlier payment holds the money, until its window ends', async () => {
    expect((await pay()).ok).toBe(true);
    const held = onlyOrder();
    orders.rows.set(held.id, { ...held, paymentState: 'authorised' });
    clock.advance(Temporal.Duration.from({ minutes: 1 }));

    expect(await pay()).toEqual(
      err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 }),
    );
    expect(orders.rows.size).toBe(1);
    expect(gateway.voided).toEqual([]);

    // A stuck authorisation never blocks the buyer for ever: past its payment window it does not.
    clock.set(held.paymentExpiresAt.add(Temporal.Duration.from({ seconds: 1 })));
    expect((await pay()).ok).toBe(true);
  });

  it('never counts a voided payment, or one past the window, as still being made', async () => {
    expect((await pay()).ok).toBe(true);
    const first = onlyOrder();
    orders.rows.set(first.id, { ...first, stripePaymentIntentId: null, paymentState: 'voided' });
    expect((await pay()).ok).toBe(true);

    const [, second] = [...orders.rows.values()];
    orders.rows.set(second!.id, { ...second!, stripePaymentIntentId: null });
    clock.advance(CARD_PAYMENT_IN_FLIGHT);
    expect((await pay()).ok).toBe(true);
    expect(orders.rows.size).toBe(3);
  });

  it('allows a few attempts per window, then throttles with the time left', async () => {
    for (let n = 0; n < PAYMENT_ATTEMPTS_PER_WINDOW; n += 1) {
      gateway.tokenFacts = { livemode: false, methodType: 'card', cardBrand: 'amex' };
      expect(await pay()).toEqual(err({ code: 'ordering.card-not-accepted' }));
    }

    expect(await pay()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 120 }));
    expect(gateway.tokenReads).toHaveLength(PAYMENT_ATTEMPTS_PER_WINDOW);
  });

  describe('a linked card payment whose signed event has not arrived yet (BUG-046)', () => {
    it('refuses a new attempt while Stripe holds the first card, before anything is charged', async () => {
      expect((await pay()).ok).toBe(true);
      expect(onlyOrder()).toMatchObject({
        paymentState: 'none',
        stripePaymentIntentId: 'pi_card_1',
      });
      gateway.intentStates.set('pi_card_1', 'money-moving');

      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 }),
      );
      // The second card was never read, charged or declined; the first hold is untouched.
      expect(gateway.intentReads).toEqual(['pi_card_1']);
      expect(gateway.tokenReads).toHaveLength(1);
      expect(inventory.calls).toEqual(['reserve']);
      expect(orders.rows.size).toBe(1);
      expect(gateway.voided).toEqual([]);
      expect(onlyOrder()).toMatchObject({ status: 'pending-payment' });
    });

    it.each(['taken', 'part-returned'] as const)(
      'refuses a new attempt when Stripe says the first money is %s',
      async (state) => {
        expect((await pay()).ok).toBe(true);
        gateway.intentStates.set('pi_card_1', state);
        const refused = err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 });
        expect(await pay()).toEqual(refused);
        // Also when its payment window is over and its event still did not come.
        clock.set(onlyOrder().paymentExpiresAt.add({ minutes: 1 }));
        expect(await pay()).toEqual(refused);
        expect(gateway.tokenReads).toHaveLength(1);
        expect(onlyOrder()).toMatchObject({ status: 'pending-payment' });
      },
    );

    it('holds no second card while an older half-paid order claimed the same products', async () => {
      expect((await pay()).ok).toBe(true);
      const half = onlyOrder();
      orders.rows.set(half.id, { ...half, paymentState: 'authorised' });
      orders.claimed.add(half.id);
      // Long after its payment window, for example while the bank decides about a dispute.
      clock.set(half.paymentExpiresAt.add({ hours: 24 }));
      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 }),
      );
      expect(gateway.tokenReads).toHaveLength(1);
      expect(orders.rows.size).toBe(1);
      // Settled: the buyer can buy them again.
      orders.rows.set(half.id, { ...half, status: 'cancelled', paymentState: 'voided' });
      expect((await pay()).ok).toBe(true);
    });

    it('fails closed when Stripe cannot say where the first payment stands', async () => {
      expect((await pay()).ok).toBe(true);
      gateway.intentReadFails = { code: 'payment.provider-unavailable' };

      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 }),
      );
      expect(gateway.tokenReads).toHaveLength(1);
      expect(gateway.voided).toEqual([]);
    });

    it('still supersedes one that never reached the money, also after its window, and only such a one', async () => {
      expect((await pay()).ok).toBe(true);
      expect((await pay()).ok).toBe(true);
      // Asked before anything is reserved and again once the new order is stored (FE-20261128).
      expect(gateway.intentReads).toEqual(['pi_card_1', 'pi_card_1']);
      expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);

      const [, second] = [...orders.rows.values()];
      clock.set(second!.paymentExpiresAt.add(Temporal.Duration.from({ seconds: 1 })));
      gateway.intentStates.set('pi_card_2', 'money-moving');
      // Its event may be lost: the worker settles it, a new payment never replaces it.
      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 }),
      );
      gateway.intentStates.set('pi_card_2', 'unpaid');
      expect((await pay()).ok).toBe(true);
      expect(gateway.voided.at(-1)).toEqual(['pi_card_2', 'void-pi_card_2']);
    });
  });

  describe('over the limit while an earlier payment may hold money (BUG-046)', () => {
    /** The next attempt is one over the limit of the window. */
    const useUpAttempts = () =>
      attempts.counts.set(`${code}:${ACCOUNT}`, PAYMENT_ATTEMPTS_PER_WINDOW);

    it('never says "nothing has been charged" while the first card holds the money', async () => {
      expect((await pay()).ok).toBe(true);
      const held = onlyOrder();
      orders.rows.set(held.id, { ...held, paymentState: 'authorised' });
      useUpAttempts();

      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 120 }),
      );
      // Nothing of the refused attempt was reserved, stored, sent to Stripe or stopped.
      expect(orders.rows.size).toBe(1);
      expect(inventory.calls).toEqual(['reserve']);
      expect(gateway.tokenReads).toHaveLength(1);
      expect(gateway.voided).toEqual([]);
      expect(onlyOrder()).toMatchObject({ status: 'pending-payment', paymentState: 'authorised' });
    });

    it("says the payment is being confirmed while Stripe's event is still on its way", async () => {
      expect((await pay()).ok).toBe(true);
      expect(onlyOrder()).toMatchObject({
        paymentState: 'none',
        stripePaymentIntentId: 'pi_card_1',
      });
      useUpAttempts();

      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 120 }),
      );
      expect(gateway.voided).toEqual([]);
    });

    it('says the payment is being confirmed while the server is still paying', async () => {
      const held = holdCardPayment();
      const first = pay();
      await held.started();
      useUpAttempts();

      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 120 }),
      );

      held.release();
      expect((await first).ok).toBe(true);
    });

    it('throttles plainly when no earlier payment can hold money', async () => {
      expect((await pay()).ok).toBe(true);
      const first = onlyOrder();
      orders.rows.set(first.id, { ...first, stripePaymentIntentId: null, paymentState: 'voided' });
      useUpAttempts();
      expect(await pay()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 120 }));

      // An authorisation past its payment window holds nothing any more.
      orders.rows.set(first.id, { ...first, paymentState: 'authorised' });
      clock.set(first.paymentExpiresAt.add(Temporal.Duration.from({ seconds: 1 })));
      useUpAttempts();
      expect(await pay()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 120 }));
    });

    it('fails towards "being confirmed" when the orders cannot be read', async () => {
      useUpAttempts();
      orders.findPending = () => Promise.reject(new Error('database down'));

      expect(await pay()).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 120 }),
      );
      expect(gateway.tokenReads).toEqual([]);
    });
  });

  it('counts per account and Market, and fails closed when the counter is down', async () => {
    await pay();
    expect([...attempts.counts.keys()]).toEqual([`${code}:${ACCOUNT}`]);

    attempts.breaks = true;
    expect(await pay()).toEqual(err({ code: 'access.unavailable' }));
    expect(gateway.tokenReads).toHaveLength(1);
  });

  it('is for a signed-in customer only', async () => {
    const anonymous = testCallContext(market, 'anonymous', 'order-0003-abcd');

    const paid = await pay({}, anonymous);

    expect(paid.ok).toBe(false);
    expect(gateway.tokenReads).toEqual([]);
    expect(orders.rows.size).toBe(0);
  });

  describe('settling the payment (the webhook path)', () => {
    const confirm = (orderId: string, over: Record<string, unknown> = {}) =>
      new ConfirmPayment(gate, deps).execute(system, {
        captured: false,
        attempt: 1,
        orderId,
        paymentIntentId: 'pi_card_1',
        amount: money(TOTAL, currency),
        card: { methodType: 'card', brand: 'mastercard' },
        ...over,
      });

    it('commits the stock, captures and confirms the order', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');

      const confirmed = await confirm(paid.value.orderId);

      expect(confirmed.ok && confirmed.value).toBe('confirmed');
      expect(inventory.calls).toEqual(['reserve', 'commit']);
      expect(gateway.captured).toEqual([['pi_card_1', `capture-${paid.value.orderId}`]]);
      expect(orders.rows.get(paid.value.orderId)).toMatchObject({
        status: 'confirmed',
        paymentState: 'captured',
        stripePaymentIntentId: 'pi_card_1',
      });
      // A repeated delivery changes nothing.
      const again = await confirm(paid.value.orderId);
      expect(again.ok && again.value).toBe('already-confirmed');
      expect(gateway.captured).toHaveLength(1);
    });

    it.each([
      ['an American Express card swapped in during 3DS', { methodType: 'card', brand: 'amex' }],
      ['a method that is not a card', { methodType: 'au_becs_debit', brand: null }],
      ['a method that could not be read', { methodType: '', brand: null }],
      ['no card facts at all', null],
    ])('voids the hold and cancels the order for %s, never capturing it', async (_name, card) => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');

      const settled = await confirm(paid.value.orderId, { card });

      expect(settled.ok && settled.value).toBe('voided');
      expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).not.toContain('commit');
      expect(orders.rows.get(paid.value.orderId)).toMatchObject({ status: 'cancelled' });
    });

    it('voids a different PaymentIntent for the same order instead of taking two payments', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');

      const other = await confirm(paid.value.orderId, { paymentIntentId: 'pi_other_9' });

      expect(other.ok && other.value).toBe('voided');
      expect(gateway.voided).toEqual([['pi_other_9', 'void-pi_other_9']]);
      expect(gateway.captured).toEqual([]);
      // The order keeps the PaymentIntent it was linked to.
      expect(orders.rows.get(paid.value.orderId)).toMatchObject({
        status: 'pending-payment',
        stripePaymentIntentId: 'pi_card_1',
      });
    });

    it('voids money whose amount differs from the order total, never captures it', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');

      const short = await confirm(paid.value.orderId, { amount: money(TOTAL - 1n, currency) });

      expect(short.ok && short.value).toBe('voided');
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).not.toContain('commit');
    });

    // A PaymentIntent that already took the money (payments now sends a `succeeded` one with its
    // received amount, Hassan's review of PR 1430): Stripe refuses to void it, so a payment that
    // does not fit is tried again (and in the end marked failed for an admin), never answered
    // voided and never cancelling the order.
    it.each([
      ['an amount that differs from the order total', 'amount'],
      ['an order cancelled since', 'cancelled'],
    ] as const)(
      'never voids or cancels for a captured payment with %s: it is tried again',
      async (_name, misfit) => {
        const paid = await pay();
        if (!paid.ok) throw new Error('pay failed');
        const orderId = paid.value.orderId;
        if (misfit === 'cancelled') {
          orders.rows.set(orderId, { ...orders.rows.get(orderId)!, status: 'cancelled' });
        }
        const before = orders.rows.get(orderId);
        gateway.voidFails = { code: 'payment.provider-rejected' };

        const settled = await confirm(
          orderId,
          misfit === 'amount' ? { amount: money(TOTAL - 1n, currency) } : {},
        );

        expect(settled).toEqual(err({ code: 'ordering.try-again' }));
        expect(gateway.voided).toEqual([]);
        expect(gateway.captured).toEqual([]);
        expect(inventory.calls).not.toContain('commit');
        expect(orders.rows.get(orderId)).toEqual(before);
      },
    );

    it('cancels the order and stops the PaymentIntent when the payment failed', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');

      const cancelled = await new CancelPayment(gate, deps).execute(system, {
        orderId: paid.value.orderId,
        cause: 'payment-failed',
      });

      expect(cancelled.ok && cancelled.value).toBe('cancelled');
      expect(orders.rows.get(paid.value.orderId)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'payment-failed',
      });
      expect(gateway.voided).toEqual([['pi_card_1', 'void-pi_card_1']]);
      expect(inventory.calls).toContain('release:payment-failed');
    });
  });

  describe('Pay again on a cart a paid order was placed from (FE-20261128-checkout-idempotency-key)', () => {
    const confirm = (orderId: string) =>
      new ConfirmPayment(gate, deps).execute(system, {
        captured: false,
        attempt: 1,
        orderId,
        paymentIntentId: 'pi_card_1',
        amount: money(TOTAL, currency),
        card: { methodType: 'card', brand: 'mastercard' },
      });
    const paidFirst = async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');
      expect((await confirm(paid.value.orderId)).ok).toBe(true);
      return paid.value.orderId;
    };

    it('refuses a refresh and Pay before the cart is cleared, and charges nothing again', async () => {
      // The order is paid; the cart still holds its lines (the clear has not happened yet).
      cart.keepOrdered = true;
      const first = await paidFirst();

      expect(await pay({ confirmationToken: 'ctoken_2SecondToken' })).toEqual(
        err({ code: 'ordering.already-ordered', orderId: first }),
      );
      // Nothing was read of the second card, reserved, stored or sent to Stripe.
      expect(gateway.tokenReads).toEqual([TOKEN]);
      expect(gateway.cardPayments).toHaveLength(1);
      expect(inventory.calls).toEqual(['reserve', 'commit']);
      expect(orders.rows.size).toBe(1);
      expect(gateway.captured).toHaveLength(1);
    });

    it('refuses a cart that still holds one unit of the paid order, beside a new one', async () => {
      cart.keepOrdered = true;
      const first = await paidFirst();
      const later = Temporal.Instant.from('2100-01-01T00:00:00Z');
      cart.lines = [cart.lines[0]!, ...cart.lines.slice(1).map((l) => ({ ...l, addedAt: later }))];

      expect(await pay()).toEqual(err({ code: 'ordering.already-ordered', orderId: first }));
    });

    it('takes a new purchase of the same products once the cart was cleared and filled again', async () => {
      await paidFirst();
      // The clear happened; the buyer added the same products again (a later addedAt).
      gateway.cardPayments.length = 0;
      const again = await pay({ confirmationToken: 'ctoken_2SecondToken' });

      expect(again.ok).toBe(true);
      expect(gateway.cardPayments).toHaveLength(1);
      expect(orders.rows.size).toBe(2);
    });

    it('does not count a cancelled order: a declined card leaves the buyer free to pay again', async () => {
      gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: 'pi_declined' };
      expect(await pay()).toEqual(err({ code: 'ordering.card-declined' }));
      gateway.cardFails = null;

      expect((await pay({ confirmationToken: 'ctoken_2SecondToken' })).ok).toBe(true);
    });

    it('stops the second when the first is confirmed while the second is being stored', async () => {
      // The first payment is linked; its signed event has not arrived, Stripe says the card is
      // not held yet, so the checks before the stock hold let the second through.
      cart.keepOrdered = true;
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');
      // The signed event lands right after the second order is stored.
      const insert = orders.insert.bind(orders);
      let landed = false;
      orders.insert = async (m, order) => {
        const stored = await insert(m, order);
        if (!landed) {
          landed = true;
          expect((await confirm(paid.value.orderId)).ok).toBe(true);
        }
        return stored;
      };

      expect(await pay({ confirmationToken: 'ctoken_2SecondToken' })).toEqual(
        err({ code: 'ordering.already-ordered', orderId: paid.value.orderId }),
      );
      // The second order was stopped before its card was charged; its stock hold was released.
      expect(gateway.cardPayments).toHaveLength(1);
      expect(inventory.calls).toEqual(['reserve', 'reserve', 'commit', 'release-own']);
      const second = [...orders.rows.values()].find((o) => o.id !== paid.value.orderId)!;
      expect(second).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' });
    });

    it('stops the second when Stripe holds the first card by the time the second is stored', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');
      const insert = orders.insert.bind(orders);
      orders.insert = async (m, order) => {
        const stored = await insert(m, order);
        // The buyer finished the bank's check of the first payment in the other tab.
        gateway.intentStates.set('pi_card_1', 'money-moving');
        return stored;
      };

      expect(await pay({ confirmationToken: 'ctoken_2SecondToken' })).toEqual(
        err({ code: 'ordering.payment-in-progress', retryAfterSeconds: 30 }),
      );
      expect(gateway.cardPayments).toHaveLength(1);
      expect(gateway.voided).toEqual([]);
    });

    it('clears the cart again when the clear met a cart write of the same moment', async () => {
      cart.staleClears = 2;
      await paidFirst();

      expect(cart.cleared).toHaveLength(3);
      expect((await pay({ confirmationToken: 'ctoken_2SecondToken' })).ok).toBe(true);
    });

    it('voids, never captures, the second when the first was paid between its checks and its charge (Hassan M1)', async () => {
      const first = await pay();
      if (!first.ok) throw new Error('pay failed');
      // While the second card is being charged, the buyer finishes the bank's check of the first
      // in the other tab and its signed event confirms it.
      let landed = false;
      gateway.duringCardPayment = async () => {
        if (landed) return;
        landed = true;
        clock.set(T0.add({ seconds: 5 }));
        expect((await confirm(first.value.orderId)).ok).toBe(true);
      };
      const second = await pay({ confirmationToken: 'ctoken_2SecondToken' });
      if (!second.ok) throw new Error('pay failed');

      // The second payment's signed event: the same cart is paid already, so it is voided.
      const settled = await new ConfirmPayment(gate, deps).execute(system, {
        captured: false,
        attempt: 1,
        orderId: second.value.orderId,
        paymentIntentId: 'pi_card_2',
        amount: money(TOTAL, currency),
        card: { methodType: 'card', brand: 'mastercard' },
      });
      expect(settled).toEqual({ ok: true, value: 'voided' });
      expect(gateway.captured).toEqual([['pi_card_1', `capture-${first.value.orderId}`]]);
      expect(gateway.voided).toContainEqual(['pi_card_2', 'void-pi_card_2']);
      expect(orders.rows.get(second.value.orderId)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'superseded',
        paymentState: 'voided',
      });
    });

    it('captures a new purchase of the same products placed after the first was paid', async () => {
      const first = await paidFirst();
      const second = await pay({ confirmationToken: 'ctoken_2SecondToken' });
      if (!second.ok) throw new Error('pay failed');

      const settled = await new ConfirmPayment(gate, deps).execute(system, {
        captured: false,
        attempt: 1,
        orderId: second.value.orderId,
        paymentIntentId: 'pi_card_2',
        amount: money(TOTAL, currency),
        card: { methodType: 'card', brand: 'mastercard' },
      });
      expect(settled).toEqual({ ok: true, value: 'confirmed' });
      expect(gateway.captured.map(([pi]) => pi)).toEqual(['pi_card_1', 'pi_card_2']);
      expect(orders.rows.get(first)).toMatchObject({ status: 'confirmed' });
    });

    it('has the worker look at the payment ten minutes after its PaymentIntent is known', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');
      const at = orders.creditFinish.get(paid.value.orderId)?.at;
      expect(at?.toString()).toBe(clock.now().add({ minutes: 10 }).toString());
    });

    it('retries, never captures, when the paid orders cannot be read at confirmation', async () => {
      const paid = await pay();
      if (!paid.ok) throw new Error('pay failed');
      orders.findPaidTwin = () => Promise.reject(new Error('down'));

      expect(await confirm(paid.value.orderId)).toEqual(err({ code: 'ordering.try-again' }));
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).toEqual(['reserve']);
    });

    it('fails closed when the paid orders cannot be read', async () => {
      orders.findConfirmedSince = () => Promise.reject(new Error('down'));

      expect(await pay()).toEqual(err({ code: 'ordering.check-unavailable' }));
      expect(gateway.tokenReads).toEqual([]);
      expect(inventory.calls).toEqual([]);
    });
  });
});
