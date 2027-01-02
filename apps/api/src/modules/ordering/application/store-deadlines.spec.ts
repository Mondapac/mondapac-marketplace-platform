import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, PendingEvent } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  AllowAllDeliveryMethods,
  FakeCart,
  FakeCommission,
  FakeCommissionRewards,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeLabels,
  FakeCreditGuard,
  FakeOrderWallet,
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
} from '../../../../test/support/ordering-fakes';
import {
  testAcceptance,
  testPaymentWindow,
  testPickupDays,
  testAreas,
  TEST_ACCEPTANCE_RULES,
} from '../../../../test/support/ordering-policy';
import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
} from '../../../../test/support/ordering-promotions-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { FixedServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import { weekOfBusinessHours, type StoreSchedule } from '../../sellers';
import { collectDeadlineOf, readyDeadlineOf, type AcceptanceRules } from '../domain/acceptance';
import { ConfigOrderingPolicy } from '../infrastructure/config-ordering-policy';
import type { OrderingDependencies } from './checkout-flow';
import { cardDueOf } from '../domain/order';
import { NO_DEADLINE_ATTEMPTS } from './payment-flow';
import { CancelPayment } from './use-cases/cancel-payment.use-case';
import { CancelUnreadyOrders } from './use-cases/cancel-unready-orders.use-case';
import { ConfirmPayment } from './use-cases/confirm-payment.use-case';
import { ConfirmCreditOrder } from './use-cases/confirm-credit-order.use-case';
import { FinishCreditOrders } from './use-cases/finish-credit-orders.use-case';
import { SettleCancelledCredit } from './use-cases/settle-cancelled-credit.use-case';
import { OwnOpenOrdersBetween } from './use-cases/own-open-orders-between.use-case';
import { ExpireUnansweredOrders } from './use-cases/expire-unanswered-orders.use-case';
import { PayByCard } from './use-cases/pay-by-card.use-case';
import { SellerAcceptOrder } from './use-cases/seller-accept-order.use-case';
import { SellerMarkOrderReady } from './use-cases/seller-mark-order-ready.use-case';

// The deadlines of a paid order by the store's own hours (ADR-0064 decisions 5 to 8, seller panel
// upgrade PR 1.3): accept by at payment, the ready deadline at the acceptance, the collect deadline
// at the ready mark, each stored once. The switch off changes nothing, a store without hours keeps
// today's times, and hours that cannot be read or give no deadline never move stock or money.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const at = (text: string) => Temporal.Instant.from(text);
const later = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;
/** A Wednesday, 10:00 in UTC, the zone of both stores. */
const T0 = at('2026-10-14T10:00:00Z');
const ACCOUNT = id<'Account'>(0xa1);
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const ADDRESS = id<'CustomerAddress'>(0xad);
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

/** A store open every day from 12:00 to 20:00, so never the Market's week. */
const store = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
  zone: 'UTC',
  weekOf: 'store',
  week: EVERY_DAY.map((startDay) => ({ startDay, startMinute: 720, lengthMinutes: 480 })),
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
/** A store that never opens again: no approved seller can save it, and no walk finds a deadline. */
const neverOpen = () => store({ week: [] });
const closedFrom = (startsAt: Temporal.Instant, days: number): Partial<StoreSchedule> => {
  const firstDate = startsAt.toZonedDateTimeISO('UTC').toPlainDate();
  return {
    closedDays: { firstDate, lastDate: firstDate.add({ days: days - 1 }), startsAt, message: null },
  };
};

class Rules extends ConfigOrderingPolicy {
  unreadable = false;
  refundsOn = false;
  constructor(private readonly changes: Partial<AcceptanceRules>) {
    super(
      markets,
      new FixedServiceAreaReader(testAreas),
      testAcceptance,
      testPickupDays(markets),
      testPaymentWindow,
    );
  }
  override refundsEnabled(market: MarketContext) {
    return this.refundsOn || super.refundsEnabled(market);
  }
  override async acceptanceRules(context: CallContext): Promise<AcceptanceRules | null> {
    const rules = await super.acceptanceRules(context);
    return rules === null || this.unreadable ? null : { ...rules, ...this.changes };
  }
}

describe.each(TEST_MARKETS)('deadlines by the store hours in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'customer' | 'seller', sellerId: Id<'Seller'> | null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ACCOUNT,
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
    );
  const customer = actor('customer', null);
  const sellerA = actor('seller', SELLER_A);
  const system = testCallContext(market, 'system');

  let orders: MemoryOrders;
  let gateway: FakeGateway;
  let inventory: FakeInventory;
  let zones: FakeSellerZones;
  let schedules: FakeStoreSchedules;
  let policy: Rules;
  let deps: OrderingDependencies;

  /** The Market's rules with the switch and the seller's step on, unless said. */
  const use = (
    a: StoreSchedule | 'no-approved-seller' | 'unreadable',
    changes: Partial<AcceptanceRules> = {},
    b: StoreSchedule = onMarketWeek(),
  ) => {
    schedules.schedules.set(SELLER_A, a);
    schedules.schedules.set(SELLER_B, b);
    policy = new Rules({ enabled: true, storeHoursEnabled: true, ...changes });
    deps = { ...deps, policy };
  };
  const rules = async () => (await policy.acceptanceRules(customer))!;
  const setClock = (now: Temporal.Instant) => {
    deps = { ...deps, clock: new FixedClock(now) };
  };

  beforeEach(() => {
    orders = new MemoryOrders();
    gateway = new FakeGateway();
    gateway.intentPrefix = 'pi_test_';
    inventory = new FakeInventory();
    zones = new FakeSellerZones();
    for (const seller of [SELLER_A, SELLER_B]) zones.zones.set(seller, 'UTC');
    schedules = new FakeStoreSchedules();
    const shipping = new FakeShipping();
    shipping.quotedTotals.set(SELLER_A, money(500n, currency));
    shipping.quotedTotals.set(SELLER_B, money(0n, currency));
    shipping.pickupApproved = new Set([SELLER_A, SELLER_B]);
    const customers = new FakeCustomers();
    customers.addresses.set(ADDRESS, { accountId: ACCOUNT, address: TEST_DELIVERY_ADDRESS });
    const cart = new FakeCart();
    cart.lines = [
      [SELLER_A, 0x01],
      [SELLER_B, 0x02],
    ].map(([sellerId, offer]) => ({
      offerId: id<'Offer'>(offer as number),
      variantId: id<'Variant'>(0x10),
      quantity: 1,
      state: 'buyable' as const,
      sellerId: sellerId as Id<'Seller'>,
      unitPrice: money(1000n, currency),
      taxInclusive: true,
      addedAt: at('2020-01-01T00:00:00Z'),
    }));
    const clock = new FixedClock(T0);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      orders,
      refunds: NO_REFUNDS,
      audit: NO_AUDIT,
      gateway,
      wallet: new FakeOrderWallet(),
      identity: new FakeCreditGuard(),
      policy: new Rules({}),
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
      goods: new FakeOrderGoods(),
      promotions: new FakePromotions(),
      orderSources: new FakeOrderSources(),
      outbox: { append: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
      labels: new FakeLabels(),
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new MemoryPickupCodes(),
      pickupVault: new FakePickupVault(),
      sellerZones: zones,
      storeSchedules: schedules,
      references: new FakeReferences(),
      attempts: {
        count: () => Promise.resolve({ count: 1, retryAfterSeconds: 0 }),
        giveBack: () => Promise.resolve(),
      },
    };
  });

  const PICKUP = { method: 'pickup' };
  const INSTANT = { method: 'instant' };
  const SCHEDULED = {
    method: 'scheduled',
    windowStart: '2026-10-20T14:00:00Z',
    windowEnd: '2026-10-20T16:00:00Z',
  };
  /**
   * A pending order of both sellers, placed while acceptance is Automatic and the switch is off:
   * what checkout refuses by the hours is tested with checkout, and they may change before payment.
   */
  const place = async (a: unknown, b: unknown = PICKUP) => {
    const chosen = deps;
    deps = { ...deps, policy: new Rules({ enabled: false }) };
    const result = await new PayByCard(gate, deps).execute(customer, {
      confirmationToken: 'ctoken_test_1',
      addressId: ADDRESS,
      deliveryMethods: { [SELLER_A]: a, [SELLER_B]: b },
    });
    deps = chosen;
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    inventory.calls = [];
    schedules.calls.length = 0;
    return result.value.orderId;
  };
  const confirm = (orderId: string, attempt = 1, captured = false) => {
    const order = orders.rows.get(orderId)!;
    return new ConfirmPayment(gate, deps).execute(system, {
      orderId,
      paymentIntentId: order.stripePaymentIntentId ?? 'pi_test_1',
      amount: money(cardDueOf(order), currency),
      card: { methodType: 'card', brand: 'visa' },
      captured,
      attempt,
    });
  };
  const partOf = (orderId: string, sellerId = SELLER_A) =>
    orders.rows.get(orderId)!.sellerOrders.find((part) => part.sellerId === sellerId)!;
  /** A paid order, its part of store A. */
  const paid = async (a: unknown, b: unknown = PICKUP) => {
    const orderId = await place(a, b);
    expect(await confirm(orderId)).toEqual(ok('confirmed'));
    return orderId;
  };
  const accept = (orderId: string) =>
    new SellerAcceptOrder(gate, deps).execute(sellerA, { sellerOrderId: partOf(orderId).id });
  const ready = (orderId: string) =>
    new SellerMarkOrderReady(gate, deps).execute(sellerA, { sellerOrderId: partOf(orderId).id });

  describe('with the switch off', () => {
    it.each([true, false])(
      'reads no schedule and stores only until when the buyer can collect (seller step %s)',
      async (enabled) => {
        use('unreadable', { enabled, storeHoursEnabled: false });
        const { readyGraceHours } = await rules();
        const orderId = await paid(PICKUP);
        expect((await accept(orderId)).ok).toBe(true);
        expect((await ready(orderId)).ok).toBe(true);

        expect(partOf(orderId)).toMatchObject({
          acceptedAt: T0,
          readyAt: T0,
          readyDeadlineAt: null,
          collectDeadlineAt: T0.add({ hours: readyGraceHours }),
        });
        expect(schedules.calls).toEqual([]);
      },
    );
  });

  describe('a store without hours of its own', () => {
    /** Every deadline of one order that is paid, accepted and made ready at `now`. */
    const deadlines = async (now: Temporal.Instant, method: unknown, enabled: boolean) => {
      const { readyGraceHours } = await rules();
      setClock(now);
      const orderId = await paid(method);
      const { acceptBy, acceptTargetAt } = partOf(orderId);
      if (enabled) expect((await accept(orderId)).ok).toBe(true);
      const readyBy = readyDeadlineOf(partOf(orderId), readyGraceHours);
      expect((await ready(orderId)).ok).toBe(true);
      const collectBy = collectDeadlineOf(partOf(orderId), readyGraceHours);
      return [acceptBy, acceptTargetAt, readyBy, collectBy].map((d) => d?.toString() ?? null);
    };

    it.each([
      ['in the open time', '2026-10-14T10:00:00Z'],
      ['at the closing', '2026-10-14T17:00:00Z'],
      ['in the night', '2026-10-15T02:00:00Z'],
      ['on Saturday evening', '2026-10-17T20:00:00Z'],
    ])('gets exactly the deadlines of today %s', async (_when, instant) => {
      for (const enabled of [true, false]) {
        for (const method of [PICKUP, INSTANT, SCHEDULED]) {
          use(onMarketWeek(), { enabled, storeHoursEnabled: false });
          const today = await deadlines(at(instant), method, enabled);
          use(onMarketWeek(), { enabled });
          expect(await deadlines(at(instant), method, enabled)).toEqual(today);
        }
      }
    });

    it('waits out its own closed days', async () => {
      // Closed today and tomorrow: its minutes start on Friday.
      use(onMarketWeek(closedFrom(T0, 2)));
      const { businessMinutes } = await rules();
      const orderId = await paid(PICKUP);
      const opening = at(`2026-10-16T${TEST_ACCEPTANCE_RULES.businessHours.open}:00Z`);
      expect(partOf(orderId).acceptBy).toEqual(opening.add({ minutes: businessMinutes }));
    });

    it('gets a later automatic cancel only when its own closing touches the grace', async () => {
      // Closed today and tomorrow: both graces last to the end of Friday, its next working day.
      use(onMarketWeek(closedFrom(T0, 2)));
      const [, , readyBy, collectBy] = await deadlines(T0, PICKUP, true);
      const friday = at(`2026-10-16T${TEST_ACCEPTANCE_RULES.businessHours.close}:00Z`).toString();
      expect([readyBy, collectBy]).toEqual([friday, friday]);
    });
  });

  describe('the acceptance deadline', () => {
    it.each([
      ['pickup', PICKUP],
      ['scheduled', SCHEDULED],
    ])('counts the open minutes of each store (%s)', async (_name, method) => {
      use(store());
      const { businessMinutes, businessTargetMinutes } = await rules();
      const orderId = await paid(method);

      const opening = at('2026-10-14T12:00:00Z');
      expect(partOf(orderId)).toMatchObject({
        acceptedAt: null,
        acceptBy: opening.add({ minutes: businessMinutes }),
        acceptTargetAt: opening.add({ minutes: businessTargetMinutes }),
        readyDeadlineAt: null,
      });
      // The other store of the order is on the Market's week, open since 09:00.
      expect(partOf(orderId, SELLER_B).acceptBy).toEqual(T0.add({ minutes: businessMinutes }));
      expect(schedules.calls).toEqual([[SELLER_A, SELLER_B]]);
    });

    it('keeps the clock minutes of a fast order, without asking for its store', async () => {
      use('unreadable');
      const { fastMinutes } = await rules();
      const orderId = await paid(INSTANT);
      expect(partOf(orderId).acceptBy).toEqual(T0.add({ minutes: fastMinutes }));
      expect(schedules.calls).toEqual([[SELLER_B]]);
    });

    it('reaches past the 21 days of the Market week', async () => {
      use(store(closedFrom(T0, 30)));
      const { businessMinutes } = await rules();
      const orderId = await paid(PICKUP);
      expect(partOf(orderId).acceptBy).toEqual(
        at('2026-11-13T12:00:00Z').add({ minutes: businessMinutes }),
      );
    });

    it("goes on with the Market's week for a seller whose file is no longer approved", async () => {
      use('no-approved-seller');
      const { businessMinutes } = await rules();
      const orderId = await paid(PICKUP);
      expect(partOf(orderId).acceptBy).toEqual(T0.add({ minutes: businessMinutes }));
    });
  });

  describe('a deadline that cannot be worked out at payment', () => {
    it.each([true, false])(
      'retries unreadable hours at every try, before any stock or money moves (seller step %s)',
      async (enabled) => {
        use('unreadable', { enabled });
        const orderId = await place(PICKUP);
        for (const attempt of [1, NO_DEADLINE_ATTEMPTS, NO_DEADLINE_ATTEMPTS + 5]) {
          expect(await confirm(orderId, attempt)).toEqual(err({ code: 'ordering.try-again' }));
        }
        schedules.down = true;
        expect(await confirm(orderId)).toEqual(err({ code: 'ordering.try-again' }));
        expect(inventory.calls).toEqual([]);
        expect([gateway.captured, gateway.voided]).toEqual([[], []]);
        expect(orders.rows.get(orderId)!.status).toBe('pending-payment');

        schedules.down = false;
        use(store(), { enabled });
        expect(await confirm(orderId)).toEqual(ok('confirmed'));
      },
    );

    it('asks a store without a deadline a few times, then lets the money and the stock go', async () => {
      use(neverOpen());
      const orderId = await place(PICKUP);
      for (let attempt = 1; attempt < NO_DEADLINE_ATTEMPTS; attempt += 1) {
        expect(await confirm(orderId, attempt)).toEqual(err({ code: 'ordering.try-again' }));
      }
      expect([inventory.calls, gateway.voided]).toEqual([[], []]);

      expect(await confirm(orderId, NO_DEADLINE_ATTEMPTS)).toEqual(ok('voided'));
      expect(gateway.voided).toHaveLength(1);
      expect(gateway.captured).toEqual([]);
      expect(inventory.calls).toEqual(['release:cancelled']);
      expect(orders.rows.get(orderId)).toMatchObject({
        status: 'cancelled',
        paymentState: 'voided',
      });
    });

    it('tries again while the hold cannot be voided, with the stock untouched', async () => {
      use(neverOpen());
      const orderId = await place(PICKUP);
      gateway.voidFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(orderId, NO_DEADLINE_ATTEMPTS)).toEqual(
        err({ code: 'ordering.try-again' }),
      );
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.get(orderId)!.status).toBe('pending-payment');
    });

    it('gives back stock that an earlier try committed before its capture got no answer', async () => {
      use(store());
      const orderId = await place(PICKUP);
      gateway.captureFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(orderId, 1)).toEqual(err({ code: 'ordering.try-again' }));
      expect(inventory.calls).toEqual(['commit']);

      gateway.captureFails = null;
      inventory.releaseCommitted = true;
      use(neverOpen());
      expect(await confirm(orderId, NO_DEADLINE_ATTEMPTS)).toEqual(ok('voided'));
      expect(inventory.calls.slice(1)).toEqual([
        'release:cancelled',
        ...orders.rows.get(orderId)!.lines.map((line) => `cancel-line:${line.id}`),
      ]);
      expect(gateway.captured).toEqual([]);
      expect(orders.rows.get(orderId)!.status).toBe('cancelled');
    });

    it('gives stock back after a refused capture only once no money can be taken', async () => {
      use(store());
      const orderId = await place(PICKUP);
      gateway.captureFails = { code: 'payment.provider-rejected' };
      // The hold is still live, and cannot be let go now.
      gateway.intentStates.set('pi_test_1', 'money-moving');
      gateway.voidFails = { code: 'payment.provider-unavailable' };
      expect(await confirm(orderId, 1)).toEqual(err({ code: 'ordering.try-again' }));
      expect(inventory.calls).toEqual(['commit']);
      expect(orders.rows.get(orderId)!.status).toBe('pending-payment');

      gateway.voidFails = null;
      expect(await confirm(orderId, 2)).toEqual(ok('voided'));
      expect(gateway.voided).toHaveLength(1);
      expect(orders.rows.get(orderId)!.status).toBe('cancelled');
    });

    it('confirms after a refused capture when Stripe says that the money is taken', async () => {
      use(store());
      const orderId = await place(PICKUP);
      gateway.captureFails = { code: 'payment.provider-rejected' };
      // On its way: the void is refused, so nothing is given back.
      gateway.voidFails = { code: 'payment.provider-rejected' };
      gateway.intentStates.set('pi_test_1', 'money-moving');
      expect(await confirm(orderId, 1)).toEqual(err({ code: 'ordering.try-again' }));
      gateway.intentStates.set('pi_test_1', 'taken');
      expect(await confirm(orderId, 2)).toEqual(ok('confirmed'));
      expect(gateway.voided).toEqual([]);
      expect(inventory.calls).toEqual(['commit', 'commit']);
    });

    it('does not cancel an order while another unit holds its stock', async () => {
      use(store());
      const orderId = await place(PICKUP);
      const release = jest
        .spyOn(inventory, 'releaseReservation')
        .mockResolvedValueOnce(err({ code: 'conflict.retry' }) as never);
      const cancel = () =>
        new CancelPayment(gate, deps).execute(system, { orderId, cause: 'payment-failed' });
      expect(await cancel()).toEqual(err({ code: 'ordering.try-again' }));
      expect(orders.rows.get(orderId)!.status).toBe('pending-payment');
      release.mockRestore();
      expect(await cancel()).toEqual(ok('cancelled'));
    });

    // FE-20261224-void-then-crash-committed-stock: the money was let go, then the process stopped.
    describe('stopped between the void and the return of committed stock', () => {
      const cancelled = (orderId: string) =>
        new CancelPayment(gate, deps).execute(system, { orderId, cause: 'payment-failed' });
      const linesOf = (orderId: string) =>
        orders.rows.get(orderId)!.lines.map((line) => `cancel-line:${line.id}`);

      /** The stock is committed and the hold voided; nothing after that was written. */
      const stopped = async () => {
        use(store());
        const orderId = await place(PICKUP);
        gateway.captureFails = { code: 'payment.provider-unavailable' };
        await confirm(orderId, 1);
        gateway.captureFails = null;
        inventory.releaseCommitted = true;
        use(neverOpen());
        const release = jest
          .spyOn(inventory, 'releaseReservation')
          .mockRejectedValueOnce(new Error('stopped'));
        await expect(confirm(orderId, NO_DEADLINE_ATTEMPTS)).rejects.toThrow('stopped');
        release.mockRestore();
        expect(gateway.voided).toHaveLength(1);
        expect(orders.rows.get(orderId)!.status).toBe('pending-payment');
        inventory.calls = [];
        return orderId;
      };

      it("gives the stock back and cancels at Stripe's canceled event", async () => {
        const orderId = await stopped();
        expect(await cancelled(orderId)).toEqual(ok('cancelled'));
        expect(inventory.calls).toEqual(['release:payment-failed', ...linesOf(orderId)]);
        expect(orders.rows.get(orderId)).toMatchObject({
          status: 'cancelled',
          paymentState: 'voided',
        });
      });

      it('does so too when Stripe refuses a second cancel of the cancelled hold', async () => {
        const orderId = await stopped();
        gateway.voidFails = { code: 'payment.provider-rejected' };
        // Any other state (the money may have moved): nothing is given back.
        expect(await cancelled(orderId)).toEqual(err({ code: 'ordering.try-again' }));
        expect(inventory.calls).toEqual([]);

        gateway.intentStates.set(orders.rows.get(orderId)!.stripePaymentIntentId!, 'cancelled');
        expect(await cancelled(orderId)).toEqual(ok('cancelled'));
        expect(inventory.calls).toEqual(['release:payment-failed', ...linesOf(orderId)]);
      });

      it('leaves the order open until every line is given back', async () => {
        const orderId = await stopped();
        inventory.cancelLineFails = { code: 'conflict.retry' };
        expect(await cancelled(orderId)).toEqual(err({ code: 'ordering.try-again' }));
        expect(orders.rows.get(orderId)!.status).toBe('pending-payment');

        inventory.cancelLineFails = null;
        inventory.calls = [];
        expect(await cancelled(orderId)).toEqual(ok('cancelled'));
        expect(inventory.calls).toEqual(['release:payment-failed', ...linesOf(orderId)]);
      });
    });

    it.each([
      ['is confirmed when its card is charged already', 'taken', 'confirmed'],
      ['is cancelled when its card is not charged', 'unpaid', 'cancelled'],
    ] as const)(
      'an order with store credit the worker finishes %s',
      async (_name, intent, status) => {
        use(store());
        const orderId = await place(PICKUP);
        const order = { ...orders.rows.get(orderId)!, credit: 500n };
        orders.rows.set(order.id, order);
        const wallet = deps.wallet as FakeOrderWallet;
        wallet.holds.set(order.id, { amount: money(500n, currency), status: 'held' });
        // The credit is taken and the charge gets no answer; then the store closes for good.
        gateway.captureFails = { code: 'payment.provider-unavailable' };
        expect(await confirm(orderId)).toEqual(err({ code: 'ordering.try-again' }));
        expect(wallet.holds.get(order.id)?.status).toBe('captured');
        gateway.captureFails = null;
        gateway.intentStates.set(orders.rows.get(orderId)!.stripePaymentIntentId!, intent);
        inventory.releaseCommitted = true;
        use(neverOpen());

        for (let run = 1; run <= NO_DEADLINE_ATTEMPTS; run += 1) {
          setClock(deps.clock.now().add({ minutes: 15 }));
          await new FinishCreditOrders(gate, deps).execute(system, {});
        }
        expect(orders.rows.get(orderId)!.status).toBe(status);
        expect(gateway.voided).toHaveLength(status === 'cancelled' ? 1 : 0);
      },
    );

    it('cancels an order credit pays in full, also once the credit is taken: it goes back whole', async () => {
      use(store());
      const orderId = await place(PICKUP);
      const placed = orders.rows.get(orderId)!;
      orders.rows.set(orderId, {
        ...placed,
        credit: placed.total.amount,
        paymentState: 'authorised',
        stripePaymentIntentId: null,
      });
      const wallet = deps.wallet as FakeOrderWallet;
      wallet.holds.set(orderId, { amount: placed.total, status: 'captured' });
      inventory.releaseCommitted = true;
      use(neverOpen());
      const confirm = (attempt: number) =>
        new ConfirmCreditOrder(gate, deps).execute(system, { orderId, attempt });

      expect(await confirm(1)).toEqual(err({ code: 'ordering.try-again' }));
      expect(await confirm(NO_DEADLINE_ATTEMPTS)).toEqual(ok('voided'));
      expect(orders.rows.get(orderId)!.status).toBe('cancelled');
      expect(gateway.voided).toEqual([]);
      expect(await new SettleCancelledCredit(gate, deps).execute(system, { orderId })).toEqual(
        ok('returned'),
      );
      expect(wallet.returns.map((r) => r.request.amount)).toEqual([placed.total]);
    });

    it('keeps the deadline of the check when none is left at the payment instant', async () => {
      // Open once more, for exactly the minutes the seller has at the check.
      const { businessMinutes, businessTargetMinutes } = (await new Rules({}).acceptanceRules(
        customer,
      ))!;
      const today = T0.toZonedDateTimeISO('UTC').toPlainDate();
      use(
        store({
          week: [],
          specialDays: [
            {
              date: today,
              periods: [{ startMinute: 600, lengthMinutes: businessMinutes }],
              label: null,
            },
          ],
        }),
      );
      const orderId = await place(PICKUP);
      // A minute passes while the stock is committed, before the order is confirmed.
      const paidAt = T0.add({ minutes: 1 });
      const clock = new FixedClock(T0);
      deps = { ...deps, clock };
      const commit = inventory.commitReservation.bind(inventory);
      jest.spyOn(inventory, 'commitReservation').mockImplementation((context, request) => {
        clock.set(paidAt);
        return commit(context, request);
      });

      expect(await confirm(orderId)).toEqual(ok('confirmed'));
      expect(orders.rows.get(orderId)!.confirmedAt).toEqual(paidAt);
      expect(partOf(orderId)).toMatchObject({
        acceptBy: T0.add({ minutes: businessMinutes }),
        acceptTargetAt: T0.add({ minutes: businessTargetMinutes }),
      });
    });

    it("confirms an order whose money is already taken, on the Market's week", async () => {
      use(neverOpen());
      const { businessMinutes } = await rules();
      const orderId = await place(PICKUP);
      // The provider forgot the key of the first capture: a second one is refused.
      gateway.captureFails = { code: 'payment.provider-rejected' };
      gateway.intentStates.set(
        orders.rows.get(orderId)!.stripePaymentIntentId ?? 'pi_test_1',
        'taken',
      );
      expect(await confirm(orderId, 1, true)).toEqual(ok('confirmed'));
      expect(partOf(orderId).acceptBy).toEqual(T0.add({ minutes: businessMinutes }));
      expect(gateway.voided).toEqual([]);
    });
  });

  describe('the ready deadline', () => {
    /** The grace of the Market from the promise, or the end of the next working day if later. */
    const expected = async (orderId: string, promise: Temporal.Instant, dayEnd: string) => {
      const { readyGraceHours } = await rules();
      expect(partOf(orderId).readyDeadlineAt).toEqual(
        later(promise.add({ hours: readyGraceHours }), at(dayEnd)),
      );
      expect(readyDeadlineOf(partOf(orderId), readyGraceHours)).toEqual(
        partOf(orderId).readyDeadlineAt,
      );
    };

    it.each([true, false])(
      'is stored when the order is accepted (seller step %s)',
      async (enabled) => {
        // Closed today and tomorrow: Friday is the next working day.
        use(store(closedFrom(T0, 2)), { enabled });
        const orderId = await paid(INSTANT, INSTANT);
        if (enabled) {
          expect(partOf(orderId).readyDeadlineAt).toBeNull();
          expect((await accept(orderId)).ok).toBe(true);
        }
        const promise = T0.add({ minutes: partOf(orderId).readyPrepMinutes ?? 0 });
        await expected(orderId, promise, '2026-10-16T20:00:00Z');
      },
    );

    it('starts from the window of a scheduled order', async () => {
      use(store());
      const orderId = await paid(SCHEDULED);
      expect((await accept(orderId)).ok).toBe(true);
      await expected(orderId, at(SCHEDULED.windowStart), '2026-10-21T20:00:00Z');
    });

    it('keeps the calendar grace of a seller whose file is no longer approved', async () => {
      use('no-approved-seller', { enabled: false });
      const orderId = await paid(INSTANT);
      const { readyGraceHours } = await rules();
      expect(partOf(orderId).readyDeadlineAt).toEqual(
        T0.add({ minutes: partOf(orderId).readyPrepMinutes ?? 0, hours: readyGraceHours }),
      );
    });
  });

  describe('the collect deadline', () => {
    it('is stored with the ready mark of a pickup', async () => {
      use(store(closedFrom(T0, 2)), { enabled: false });
      const { readyGraceHours } = await rules();
      const orderId = await paid(PICKUP);
      expect((await ready(orderId)).ok).toBe(true);
      const deadline = later(T0.add({ hours: readyGraceHours }), at('2026-10-16T20:00:00Z'));
      expect(partOf(orderId).collectDeadlineAt).toEqual(deadline);
      expect(collectDeadlineOf(partOf(orderId), readyGraceHours)).toEqual(deadline);
    });

    it('is not asked for an order that a courier collects', async () => {
      use(store(), { enabled: false });
      const orderId = await paid(INSTANT);
      schedules.calls.length = 0;
      expect((await ready(orderId)).ok).toBe(true);
      expect(partOf(orderId)).toMatchObject({ readyAt: T0, collectDeadlineAt: null });
      expect(schedules.calls).toEqual([]);
    });
  });

  it('never moves a stored deadline when the store closes or changes its hours (R19)', async () => {
    use(store());
    const waiting = await paid(PICKUP);
    const collected = await paid(PICKUP);
    expect((await accept(collected)).ok).toBe(true);
    expect((await ready(collected)).ok).toBe(true);
    const scheduled = await paid(SCHEDULED);
    expect((await accept(scheduled)).ok).toBe(true);
    const before = [waiting, collected, scheduled].map((orderId) => ({ ...partOf(orderId) }));
    expect(before[0]!.acceptBy).not.toBeNull();
    expect(before[1]!.collectDeadlineAt).not.toBeNull();
    expect(before[2]!.readyDeadlineAt).not.toBeNull();

    // Closes now for ten days; a repeat of each finished step changes nothing either.
    use(store({ ...closedFrom(T0, 10), version: 2 }));
    setClock(T0.add({ minutes: 1 }));
    await accept(scheduled);
    await ready(collected);
    expect(await confirm(waiting)).toEqual(ok('already-confirmed'));
    expect([waiting, collected, scheduled].map((orderId) => partOf(orderId))).toEqual(before);
  });

  describe('the orders a seller confirms before closing for days', () => {
    const openFrom = (from: Temporal.Instant) =>
      new OwnOpenOrdersBetween(gate, deps).execute(sellerA, { from, to: from.add({ hours: 72 }) });
    const count = async (from: Temporal.Instant) => {
      const result = await openFrom(from);
      return result.ok ? result.value.orders.length : result.error;
    };

    it('hold one whose deadline the store hours moved past the grace', async () => {
      // Closed today and tomorrow: its ready deadline is Friday's closing time.
      use(store(closedFrom(T0, 2)), { readyGraceHours: 1 });
      const orderId = await paid(INSTANT, INSTANT);
      const { fastMinutes } = await rules();
      expect(fastMinutes).toBeLessThan(60);
      expect(await count(at('2026-10-16T19:59:00Z'))).toBe(1);
      expect(await count(at('2026-10-16T20:00:00Z'))).toBe(0);
      expect((await accept(orderId)).ok).toBe(true);
      expect(await count(at('2026-10-16T19:59:00Z'))).toBe(1);
      expect(await count(at('2026-10-16T20:00:00Z'))).toBe(0);
    });

    it('go by the calendar grace, without a schedule, while the switch is off', async () => {
      use('unreadable', { storeHoursEnabled: false, readyGraceHours: 1 });
      await paid(INSTANT, INSTANT);
      expect(await count(T0.add({ minutes: 1 }))).toBe(1);
      expect(await count(at('2026-10-16T19:59:00Z'))).toBe(0);
      expect(schedules.calls).toEqual([]);
    });

    it('are unavailable, never empty, when the hours cannot be read', async () => {
      use('unreadable');
      expect(await openFrom(T0)).toEqual(err({ code: 'ordering.check-unavailable' }));
    });
  });

  it.each(['rules', 'hours'] as const)(
    'writes nothing when the %s cannot be read at the acceptance or the ready mark',
    async (part) => {
      use(store());
      const waiting = await paid(PICKUP);
      const accepted = await paid(PICKUP);
      expect((await accept(accepted)).ok).toBe(true);
      if (part === 'rules') policy.unreadable = true;
      else schedules.down = true;

      expect(await accept(waiting)).toEqual(err({ code: 'access.unavailable' }));
      expect(await ready(accepted)).toEqual(err({ code: 'access.unavailable' }));
      expect(partOf(waiting).acceptedAt).toBeNull();
      expect(partOf(accepted).readyAt).toBeNull();
    },
  );

  describe('the automatic cancels while a seller cannot answer', () => {
    let alerts: PendingEvent[];
    const expire = () => new ExpireUnansweredOrders(gate, deps).execute(system, {});
    const cancelUnready = () => new CancelUnreadyOrders(gate, deps).execute(system, {});
    const minutesLeft = (deadline: Temporal.Instant | null) =>
      deadline!.since(deps.clock.now()).total('minutes');

    beforeEach(() => {
      alerts = [];
      deps = {
        ...deps,
        outbox: {
          append: (_context, events, _causedBy, repeat) => {
            for (const event of events) {
              if (event.type !== 'ordering.automatic-cancels-held.v1') continue;
              expect(repeat).toBe('skip');
              const same = (one: PendingEvent) =>
                one.aggregateId === event.aggregateId &&
                one.aggregateVersion === event.aggregateVersion;
              if (!alerts.some(same)) alerts.push(event);
            }
            return Promise.resolve();
          },
        },
      };
    });

    /** An order of both stores, both unanswered at their deadline. */
    const overdue = async (changes: Partial<AcceptanceRules> = {}) => {
      use(onMarketWeek(), changes);
      policy.refundsOn = true;
      const orderId = await paid(INSTANT, INSTANT);
      setClock(partOf(orderId).acceptBy!);
      return orderId;
    };

    it('holds the orders of a store whose hours cannot be read, and only those', async () => {
      const orderId = await overdue();
      schedules.schedules.set(SELLER_A, 'unreadable');
      const other = partOf(orderId, SELLER_B);

      const run = await expire();

      // The other store's order goes on to the cancel (this spec has no refund behind it).
      expect(run).toEqual(
        ok({
          expired: 0,
          answered: 0,
          skipped: [{ sellerOrderId: other.id, code: 'ordering.seller-order-not-found' }],
          heldUnreadable: 1,
        }),
      );
      expect(minutesLeft(partOf(orderId).acceptBy)).toBeGreaterThanOrEqual(30);
      expect(partOf(orderId, SELLER_B).acceptBy).toEqual(other.acceptBy);
      expect(alerts).toMatchObject([
        { aggregateId: SELLER_A, payload: { sellerId: SELLER_A, cause: 'store-hours' } },
      ]);
    });

    it('holds every order while the rules cannot be read, also with the switch off', async () => {
      for (const storeHoursEnabled of [true, false]) {
        const orderId = await overdue({ storeHoursEnabled });
        policy.unreadable = true;
        alerts = [];

        expect(await expire()).toMatchObject({ value: { expired: 0, skipped: [] } });
        for (const seller of [SELLER_A, SELLER_B]) {
          expect(minutesLeft(partOf(orderId, seller).acceptBy)).toBeGreaterThanOrEqual(30);
        }
        expect(alerts).toMatchObject([{ payload: { cause: 'acceptance-rules' } }]);
      }
    });

    it('leaves the seller half an hour whenever the fault ends, and tells the admins once a day', async () => {
      const orderId = await overdue();
      schedules.down = true;
      let writes = 0;
      const postpone = orders.postponeDeadline.bind(orders);
      orders.postponeDeadline = (...args) => {
        if (args[1] === partOf(orderId).id) writes += 1;
        return postpone(...args);
      };
      for (let minute = 0; minute < 60; minute += 1) {
        await expire();
        expect(minutesLeft(partOf(orderId).acceptBy)).toBeGreaterThan(29);
        setClock(deps.clock.now().add({ minutes: 1 }));
      }
      expect(writes).toBeLessThanOrEqual(13);
      expect(alerts.map(({ aggregateId }) => aggregateId).sort()).toEqual([SELLER_A, SELLER_B]);

      schedules.down = false;
      expect(await expire()).toEqual(ok({ expired: 0, answered: 0, skipped: [] }));
      expect((await accept(orderId)).ok).toBe(true);

      schedules.down = true;
      setClock(deps.clock.now().add({ hours: 24 }));
      await expire();
      expect(alerts.filter(({ aggregateId }) => aggregateId === SELLER_B)).toHaveLength(2);
    });

    it('asks for no hours with the switch off', async () => {
      await overdue({ storeHoursEnabled: false });
      schedules.down = true;
      schedules.calls.length = 0;
      const run = await expire();
      expect(run.ok && run.value.skipped).toHaveLength(2);
      expect(schedules.calls).toEqual([]);
      expect(alerts).toEqual([]);
    });

    it('holds an accepted pickup that cannot be marked ready, not an order a courier collects', async () => {
      use(onMarketWeek());
      policy.refundsOn = true;
      const pickup = await paid(PICKUP);
      const instant = await paid(INSTANT);
      expect((await accept(pickup)).ok).toBe(true);
      expect((await accept(instant)).ok).toBe(true);
      const courierDeadline = partOf(instant).readyDeadlineAt;
      setClock(T0.add({ hours: 24 * 20 }));
      schedules.schedules.set(SELLER_A, 'unreadable');

      expect(await cancelUnready()).toMatchObject({
        value: { heldUnreadable: 1, skipped: [{ sellerOrderId: partOf(instant).id }] },
      });
      expect(minutesLeft(partOf(pickup).readyDeadlineAt)).toBeGreaterThanOrEqual(30);
      expect(partOf(instant).readyDeadlineAt).toEqual(courierDeadline);
      expect(alerts).toHaveLength(1);
    });

    it.each(['rules', 'store hours'])(
      'leaves half an hour to mark a pickup ready after its %s could not be read',
      async (part) => {
        use(onMarketWeek());
        policy.refundsOn = true;
        const orderId = await paid(PICKUP);
        expect((await accept(orderId)).ok).toBe(true);
        const deadline = partOf(orderId).readyDeadlineAt!;
        if (part === 'rules') policy.unreadable = true;
        else schedules.down = true;

        // The fault is over a minute before the deadline.
        setClock(deadline.subtract({ minutes: 1 }));
        expect(await cancelUnready()).toEqual(
          ok({ expired: 0, answered: 0, skipped: [], heldUnreadable: 1 }),
        );
        expect(minutesLeft(partOf(orderId).readyDeadlineAt)).toBeGreaterThanOrEqual(30);
        expect(alerts).toHaveLength(1);

        policy.unreadable = false;
        schedules.down = false;
        setClock(deadline.add({ minutes: 1 }));
        expect(await cancelUnready()).toEqual(ok({ expired: 0, answered: 0, skipped: [] }));
      },
    );
  });
});
