import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
} from '../support/ordering-promotions-fakes';
import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { SellerMarkOrderReady } from '../../src/modules/ordering/application/use-cases/seller-mark-order-ready.use-case';
import { ConfirmPayment } from '../../src/modules/ordering/application/use-cases/confirm-payment.use-case';
import {
  bookAcceptedCarrierDelivery,
  recordCarrierProgress,
} from '../../src/modules/ordering/application/carrier-flow';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import { holdBlockedOrders } from '../../src/modules/ordering/application/cancel-hold-flow';
import { ACCEPTANCE_RULES_HOLD, ORDERING_EVENTS } from '../../src/modules/ordering/domain/events';
import type { OrderState, ShipTo } from '../../src/modules/ordering/domain/order';
import {
  testAreas,
  testOrderingPolicy,
  testAcceptance,
  testPaymentWindow,
  testPickupDays,
} from '../support/ordering-policy';
import { ConfigOrderingPolicy } from '../../src/modules/ordering/infrastructure/config-ordering-policy';
import type { AcceptanceRules } from '../../src/modules/ordering/domain/acceptance';
import { SellerAcceptOrder } from '../../src/modules/ordering/application/use-cases/seller-accept-order.use-case';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaPickupCodeRepository } from '../../src/modules/ordering/infrastructure/prisma-pickup-code.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import {
  NO_PERMISSION_KEYS,
  OutboxWriteRefusedError,
  type OutboxWriter,
} from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import {
  FakeCreditGuard,
  FakeOrderWallet,
  FakeCart,
  FakeCommission,
  FakeCommissionRewards,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeLabels,
  AllowAllDeliveryMethods,
  FakeShipping,
  FakeShipToCipher,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  NO_AUDIT,
  NO_REFUNDS,
  FakeAttemptLimits,
  FakePickupVault,
  FakeSellerZones,
  FakeStoreSchedules,
  FakeReferences,
  testReference,
  FakeOrderSources,
} from '../support/ordering-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, modelMap, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';
import { FixedServiceAreaReader } from '../../src/platform/market-config/service-area-reader';

// Confirming a payment on PostgreSQL, as the application role, for both Market fixtures: the
// order becomes paid and `ordering.order-paid.v1` lands in the ordering outbox in the same unit,
// once, with ids only; and an outbox that refuses rolls the confirmation back (an order is never
// paid without its event).

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const WINDOW_START = T0.add({ hours: 24 });
const WINDOW_END = T0.add({ hours: 26 });
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)(
  'confirm payment writes the order-paid event in market %s (database)',
  (code) => {
    const market = marketOf(code);
    const currency = code === 'AU' ? 'AUD' : 'JPY';
    const clock = new FixedClock(T0);
    const ids = new UuidV7IdGenerator(clock);
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    let db: Persistence;
    let sql: Client;
    let orders: PrismaOrderRepository;
    let deps: OrderingDependencies;
    let system: CallContext;

    beforeAll(async () => {
      db = createPersistence();
      sql = new Client({ connectionString: testDatabaseUrl() });
      await sql.connect();
      orders = new PrismaOrderRepository(db.service);
      const catalogue = new EventCatalogue();
      catalogue.register('ordering', ORDERING_EVENTS);
      catalogue.seal();
      deps = {
        unitOfWork: db.unitOfWork,
        orders,
        refunds: NO_REFUNDS,
        audit: NO_AUDIT,
        gateway: new FakeGateway(),
        wallet: new FakeOrderWallet(),
        identity: new FakeCreditGuard(),
        policy: testOrderingPolicy(markets),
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
        outbox: new PrismaOutboxWriterFactory(
          modelMap,
          db.service,
          catalogue,
          ids,
          NO_PERMISSION_KEYS,
        ).forModule('ordering'),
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
      system = testCallContext(market, 'system', `order-paid-${ids.next()}`);
    });
    afterAll(async () => {
      await db.close();
      await sql.end();
    });

    /** The address every sealed address of these tests opens to. */
    const openedShipTo: ShipTo = {
      recipientFirstName: 'Aisha',
      recipientLastName: 'Rahman',
      phone: '0412345678',
      line1: '12 Example Street',
      line2: null,
      suburb: 'Sunnybank',
      region: 'QLD',
      postcode: '4109',
      deliveryNotes: null,
      countryCode: 'AU',
    };
    /** A paid-to-be order of two sellers, `instant` with no address unless `scheduled` is asked. */
    const placeOrder = async (scheduled = false): Promise<OrderState> => {
      const orderId = ids.next<'Order'>();
      const sellerOrderIds = [ids.next<'SellerOrder'>(), ids.next<'SellerOrder'>()];
      const sellerIds = [ids.next<'Seller'>(), ids.next<'Seller'>()];
      const accountId = ids.next<'Account'>();
      const order: OrderState = {
        id: orderId,
        reference: testReference(),
        marketId: market.marketId,
        accountId,
        status: 'pending-payment',
        cancelReason: null,
        paymentState: 'none',
        total: money(2500n, currency),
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
        // A ciphertext the database accepts; the carrier test opens it with {@link openedShipTo}.
        shipToSealed: scheduled ? `v1.ship-to-of-${orderId}` : null,
        sellerOrders: sellerOrderIds.map((id, index) => ({
          id,
          sellerId: sellerIds[index]!,
          position: index + 1,
          subtotal: 1250n,
          shipping: 0n,
          discount: 0n,
          shippingDiscount: 0n,
          freeDeliveryReason: null,
          shippingTaxRateBps: null,
          shippingTax: null,
          shippingTaxInclusive: null,
          sellerRegistered: null,
          registrationPeriodId: null,
          total: 1250n,
          fulfilment: 'to-ship' as const,
          carrier: null,
          trackingRef: null,
          shippedAt: null,
          deliveredAt: null,
          inventoryRecordedAt: null,
          cancelledAt: null,
          ledgerState: 'pending' as const,
          deliveryMethod: scheduled ? ('scheduled' as const) : ('instant' as const),
          deliveryWindow: scheduled ? { start: WINDOW_START, end: WINDOW_END } : null,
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
          deliveryQuote: null,
        })),
        lines: sellerOrderIds.map((sellerOrderId) => ({
          id: ids.next<'OrderLine'>(),
          sellerOrderId,
          offerId: ids.next<'Offer'>(),
          variantId: ids.next<'Variant'>(),
          quantity: 1,
          unitPrice: money(1250n, currency),
          lineAmount: 1250n,
          discountAmount: 0n,
          discountSellerShare: 0n,
          discountPlatformShare: 0n,
          taxInclusive: true,
          reservationLineId: ids.next<'ReservationLine'>(),
          commissionRateBps: 1500,
          commissionRateReason: 'standard',
          exclusiveSeller: false,
          taxRateBps: 1000,
          taxAmount: 114n,
          taxCategoryCode: 'taxable',
        })),
      };
      const stored = await db.unitOfWork.run(market, async () => {
        await orders.insert(market, order);
        return ok(undefined);
      });
      if (!stored.ok) throw new Error('could not store the order');
      return order;
    };

    const confirm = (use: OrderingDependencies, order: OrderState) =>
      new ConfirmPayment(gate, use).execute(system, {
        captured: false,
        attempt: 1,
        orderId: order.id,
        paymentIntentId: `pi_${order.id}`,
        card: { methodType: 'card', brand: 'visa' },
        amount: order.total,
      });
    const readyAsSeller = (use: OrderingDependencies, order: OrderState) => {
      const sellerOrder = order.sellerOrders[0]!;
      const seller = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: sellerOrder.sellerId,
        }),
        `ready-${ids.next()}`,
      );
      return {
        sellerOrder,
        result: new SellerMarkOrderReady(gate, use).execute(seller, {
          sellerOrderId: sellerOrder.id,
        }),
      };
    };
    const eventsOf = async (orderId: Id<'Order'>) =>
      (
        await sql.query<{
          type: string;
          payload: Record<string, unknown>;
          aggregate_version: number;
        }>(
          `SELECT type, payload, aggregate_version FROM ordering.outbox
          WHERE market_id = $1 AND aggregate_id = $2`,
          [market.marketId, orderId],
        )
      ).rows;
    const statusOf = async (orderId: Id<'Order'>) =>
      (
        await sql.query<{ status: string }>(
          'SELECT status FROM ordering.orders WHERE market_id = $1 AND id = $2',
          [market.marketId, orderId],
        )
      ).rows[0]?.status;

    it('writes one order-paid event with ids only in the unit that confirms the order', async () => {
      const order = await placeOrder();

      expect(await confirm(deps, order)).toEqual(ok('confirmed'));
      // A repeated delivery changes nothing and writes nothing.
      expect(await confirm(deps, order)).toEqual(ok('already-confirmed'));

      expect(await statusOf(order.id)).toBe('confirmed');
      const events = await eventsOf(order.id);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'ordering.order-paid.v1', aggregate_version: 3 });
      // The store returns seller orders in its own order; the two lists stay in step.
      const payload = events[0]!.payload as {
        orderId: string;
        sellerOrderIds: string[];
        sellerIds: string[];
      };
      expect(payload.orderId).toBe(order.id);
      expect(payload.sellerOrderIds.slice().sort()).toEqual(
        order.sellerOrders.map((sellerOrder) => sellerOrder.id).sort(),
      );
      for (const [index, sellerOrderId] of payload.sellerOrderIds.entries()) {
        const sellerOrder = order.sellerOrders.find((candidate) => candidate.id === sellerOrderId);
        expect(payload.sellerIds[index]).toBe(sellerOrder?.sellerId);
      }
      expect(JSON.stringify(events[0]!.payload)).not.toMatch(/@|email|amount/i);
    });

    it('tells the admins once a day that the cancels of a store stand still, once per Market for the rules', async () => {
      const rules = (await deps.policy.acceptanceRules(system))!;
      const orders = [1, 2].map(() => ({
        sellerOrderId: ids.next<'SellerOrder'>(),
        sellerId: ids.next<'Seller'>(),
      }));
      const held = (on: AcceptanceRules | null, clock = deps.clock) =>
        holdBlockedOrders({ ...deps, clock }, system, on, orders, {
          deadline: 'accept',
          until: clock.now(),
        });
      const alertsOf = async (aggregateId: Id) => {
        const { rows } = await sql.query<{ type: string; payload: object }>(
          `SELECT type, payload FROM ordering.outbox
            WHERE market_id = $1 AND aggregate_id = $2 AND type LIKE '%cancels-held%'`,
          [market.marketId, aggregateId],
        );
        return rows.map(({ payload }) => payload);
      };

      await held(rules);
      await held(rules);
      for (const { sellerId } of orders) {
        expect(await alertsOf(sellerId)).toEqual([{ sellerId, cause: 'store-hours' }]);
      }
      const tomorrow = new FixedClock(deps.clock.now().add({ hours: 24 }));
      await held(rules, tomorrow);
      expect(await alertsOf(orders[0]!.sellerId)).toHaveLength(2);

      await held(null);
      await held(null);
      expect(await alertsOf(ACCEPTANCE_RULES_HOLD)).toEqual([
        { sellerId: orders[0]!.sellerId, cause: 'acceptance-rules' },
      ]);
    });

    it('does not confirm the order when the outbox refuses the event', async () => {
      const order = await placeOrder();
      const refusing: OutboxWriter = {
        append: () => Promise.reject(new OutboxWriteRefusedError('payload-invalid')),
      };

      expect(await confirm({ ...deps, outbox: refusing }, order)).toEqual(
        err({ code: 'ordering.try-again' }),
      );

      expect(await statusOf(order.id)).not.toBe('confirmed');
      expect(await eventsOf(order.id)).toEqual([]);
    });

    describe('marking a seller order ready', () => {
      const readyAs = (
        use: OrderingDependencies,
        order: OrderState,
        sellerOverride?: Id<'Seller'>,
      ) => {
        const sellerOrder = order.sellerOrders[0]!;
        const seller = testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'seller',
            accountId: ids.next<'Account'>(),
            sessionId: ids.next<'Session'>(),
            sellerId: sellerOverride ?? sellerOrder.sellerId,
          }),
          `ready-${ids.next()}`,
        );
        return {
          sellerOrder,
          result: new SellerMarkOrderReady(gate, use).execute(seller, {
            sellerOrderId: sellerOrder.id,
          }),
        };
      };
      const readyAtOf = async (sellerOrderId: string) =>
        (
          await sql.query<{ ready_at: Date | null }>(
            'SELECT ready_at FROM ordering.seller_orders WHERE market_id = $1 AND id = $2',
            [market.marketId, sellerOrderId],
          )
        ).rows[0]?.ready_at;

      it('writes one seller-order-ready event with ids only, in the unit that records it', async () => {
        const order = await placeOrder();
        expect(await confirm(deps, order)).toEqual(ok('confirmed'));

        const { sellerOrder, result } = readyAs(deps, order);
        expect((await result).ok).toBe(true);

        expect(await readyAtOf(sellerOrder.id)).toBeInstanceOf(Date);
        const events = (await eventsOf(sellerOrder.id as unknown as Id<'Order'>)).filter(
          (event) => event.type === 'ordering.seller-order-ready.v1',
        );
        expect(events).toHaveLength(1);
        expect(events[0]!.payload).toEqual({
          orderId: order.id,
          sellerOrderId: sellerOrder.id,
          sellerId: sellerOrder.sellerId,
        });
      });

      it('writes the carrier pickup and the delivery after the ready event (no version is reused)', async () => {
        const order = await placeOrder();
        expect(await confirm(deps, order)).toEqual(ok('confirmed'));
        const { sellerOrder, result } = readyAs(deps, order);
        expect((await result).ok).toBe(true);

        const shipping = new FakeShipping();
        const carried = { ...deps, shipping };
        const progress = async (step: 'picked-up' | 'delivered') => {
          shipping.carrierShipments.set(sellerOrder.id, {
            sellerOrderId: sellerOrder.id,
            carrierName: 'Mondapac Drive',
            trackingRef: 'MD123',
            trackingUrl: null,
            progress: step,
          });
          return recordCarrierProgress(carried, system, {
            delivery: issueDelivery(
              {
                eventId: ids.next<'event'>(),
                subscriber: 'ordering.record-carrier-progress',
                attempt: 1,
              },
              market,
              () => clock.now(),
            ),
            orderId: order.id,
            sellerOrderId: sellerOrder.id,
          });
        };
        expect(await progress('picked-up')).toEqual(ok({ code: 'ordering.carrier.handled' }));
        expect(await progress('delivered')).toEqual(ok({ code: 'ordering.carrier.handled' }));

        const events = await eventsOf(sellerOrder.id as unknown as Id<'Order'>);
        expect(
          events
            .map((event) => [event.type, event.aggregate_version])
            .sort((a, b) => Number(a[1]) - Number(b[1])),
        ).toEqual([
          // Accepted at payment (the step off): the same event a seller's Accept writes.
          ['ordering.seller-order-accepted.v1', 1],
          ['ordering.seller-order-ready.v1', 2],
          ['ordering.order-shipped.v1', 3],
          ['ordering.seller-order-delivered.v1', 4],
        ]);
      });

      it('is idempotent: a second call writes no second event', async () => {
        const order = await placeOrder();
        expect(await confirm(deps, order)).toEqual(ok('confirmed'));

        const first = readyAs(deps, order);
        expect((await first.result).ok).toBe(true);
        const again = readyAs(deps, order);
        expect((await again.result).ok).toBe(true);

        const events = (await eventsOf(first.sellerOrder.id as unknown as Id<'Order'>)).filter(
          (event) => event.type === 'ordering.seller-order-ready.v1',
        );
        expect(events).toHaveLength(1);
      });

      it("answers not found for another shop's seller order and changes nothing", async () => {
        const order = await placeOrder();
        expect(await confirm(deps, order)).toEqual(ok('confirmed'));

        const { sellerOrder, result } = readyAs(deps, order, ids.next<'Seller'>());
        expect(await result).toEqual(err({ code: 'ordering.seller-order-not-found' }));

        expect(await readyAtOf(sellerOrder.id)).toBeNull();
      });

      it('leaves the seller order not ready and writes no event when the outbox refuses', async () => {
        const order = await placeOrder();
        expect(await confirm(deps, order)).toEqual(ok('confirmed'));
        const refusing: OutboxWriter = {
          append: () => Promise.reject(new OutboxWriteRefusedError('payload-invalid')),
        };

        const { sellerOrder, result } = readyAs({ ...deps, outbox: refusing }, order);
        expect(await result).toEqual(err({ code: 'ordering.fulfilment-conflict' }));

        expect(await readyAtOf(sellerOrder.id)).toBeNull();
        expect(
          (await eventsOf(sellerOrder.id as unknown as Id<'Order'>)).filter(
            (event) => event.type === 'ordering.seller-order-ready.v1',
          ),
        ).toEqual([]);
      });
    });
    describe("the seller's acceptance (seller accept flow, phase 1)", () => {
      class AcceptanceOn extends ConfigOrderingPolicy {
        override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
          const rules = await super.acceptanceRules(c);
          return rules === null ? null : { ...rules, enabled: true };
        }
      }
      let on: OrderingDependencies;
      beforeAll(() => {
        on = {
          ...deps,
          policy: new AcceptanceOn(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
        };
      });
      const sellerFor = (sellerId: Id<'Seller'>) =>
        testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'seller',
            accountId: ids.next<'Account'>(),
            sessionId: ids.next<'Session'>(),
            sellerId,
          }),
          `accept-${ids.next()}`,
        );
      const acceptAs = (
        use: OrderingDependencies,
        sellerOrder: OrderState['sellerOrders'][number],
      ) =>
        new SellerAcceptOrder(gate, use).execute(sellerFor(sellerOrder.sellerId), {
          sellerOrderId: sellerOrder.id,
        });
      const rowOf = async (sellerOrderId: string) =>
        (
          await sql.query<{
            accepted_at: Date | null;
            accept_by: Date | null;
            ready_at: Date | null;
            paid_at: Date | null;
          }>(
            `SELECT accepted_at, accept_by, ready_at, paid_at FROM ordering.seller_orders
            WHERE market_id = $1 AND id = $2`,
            [market.marketId, sellerOrderId],
          )
        ).rows[0]!;
      const versionsOf = async (sellerOrderId: string) =>
        (await eventsOf(sellerOrderId as unknown as Id<'Order'>)).map((e) => [
          e.type,
          e.aggregate_version,
        ]);

      it('is accepted at payment while the step is off, through the same accepted event (one process)', async () => {
        const order = await placeOrder();
        expect(await confirm(deps, order)).toEqual(ok('confirmed'));
        expect(await confirm(deps, order)).toEqual(ok('already-confirmed'));
        for (const sellerOrder of order.sellerOrders) {
          const row = await rowOf(sellerOrder.id);
          expect(row.accepted_at).toEqual(row.paid_at);
          expect(row.accept_by).toBeNull();
          // Written once, in the confirming unit, like a seller's Accept: the scheduled courier
          // and the rest of the flow follow from it.
          expect(await versionsOf(sellerOrder.id)).toEqual([
            ['ordering.seller-order-accepted.v1', 1],
          ]);
          const [event] = await eventsOf(sellerOrder.id as unknown as Id<'Order'>);
          expect(event!.payload).toEqual({
            orderId: order.id,
            sellerOrderId: sellerOrder.id,
            sellerId: sellerOrder.sellerId,
          });
        }
      });

      it('writes no accepted event at payment while the order waits for its seller', async () => {
        const order = await placeOrder();
        expect(await confirm(on, order)).toEqual(ok('confirmed'));
        for (const sellerOrder of order.sellerOrders) {
          expect(await versionsOf(sellerOrder.id)).toEqual([]);
        }
      });

      it('stores the deadline at payment, refuses ready, then accepts once and lets ready follow', async () => {
        const order = await placeOrder();
        expect(await confirm(on, order)).toEqual(ok('confirmed'));
        const sellerOrder = order.sellerOrders[0]!;
        const fast = (await on.policy.acceptanceRules(system))!.fastMinutes;
        expect(await rowOf(sellerOrder.id)).toMatchObject({
          accepted_at: null,
          accept_by: new Date(T0.add({ minutes: fast }).epochMilliseconds),
        });

        const { result } = readyAsSeller(on, order);
        expect(await result).toEqual(err({ code: 'ordering.seller-order-not-accepted' }));
        expect((await rowOf(sellerOrder.id)).ready_at).toBeNull();

        expect((await acceptAs(on, sellerOrder)).ok).toBe(true);
        expect((await acceptAs(on, sellerOrder)).ok).toBe(true);
        expect((await rowOf(sellerOrder.id)).accepted_at).toEqual(new Date(T0.epochMilliseconds));
        expect((await readyAsSeller(on, order).result).ok).toBe(true);
        expect(await versionsOf(sellerOrder.id)).toEqual(
          expect.arrayContaining([
            ['ordering.seller-order-accepted.v1', 1],
            ['ordering.seller-order-ready.v1', 2],
          ]),
        );
        expect(await versionsOf(sellerOrder.id)).toHaveLength(2);
      });

      it('books a scheduled courier only for the part its seller accepted, once per delivery', async () => {
        const shipping = new FakeShipping();
        const carried: OrderingDependencies = {
          ...on,
          shipping,
          shipTo: {
            seal: () => Promise.reject(new Error('not sealed here')),
            open: () => Promise.resolve(ok(openedShipTo)),
          },
        };
        const order = await placeOrder(true);
        expect(await confirm(carried, order)).toEqual(ok('confirmed'));
        const [first, second] = order.sellerOrders;
        for (const part of order.sellerOrders) shipping.carrierBookings.set(part.id, ok('booked'));
        const deliveryOf = (subscriber: string) =>
          issueDelivery({ eventId: ids.next<'event'>(), subscriber, attempt: 1 }, market, () =>
            clock.now(),
          );

        // Paid, waiting for both sellers: no acceptance, so nothing is handed over.
        expect(shipping.carrierRequests).toEqual([]);

        expect((await acceptAs(carried, first!)).ok).toBe(true);
        const accepted = deliveryOf('ordering.book-accepted-carrier-delivery');
        const bookFirst = () =>
          bookAcceptedCarrierDelivery(carried, system, {
            delivery: accepted,
            orderId: order.id,
            sellerOrderId: first!.id,
          });
        expect(await bookFirst()).toEqual(ok({ code: 'ordering.carrier.handled' }));
        expect(shipping.carrierRequests).toHaveLength(1);
        expect(shipping.carrierRequests[0]).toMatchObject({
          sellerOrderId: first!.id,
          dropoff: { contactName: 'Aisha Rahman', postcode: '4109' },
          service: {
            method: 'scheduled',
            window: { start: WINDOW_START.toString(), end: WINDOW_END.toString() },
          },
        });
        // The inbox keeps the delivery taken once.
        shipping.carrierBookings.set(first!.id, ok('already-booked'));
        expect(await bookFirst()).toEqual(ok({ code: 'ordering.carrier.already-handled' }));
        // The other part still waits for its seller.
        expect((await rowOf(second!.id)).accepted_at).toBeNull();
        expect(shipping.carrierRequests.map((r) => r.sellerOrderId)).not.toContain(second!.id);
      });

      it('loses to a cancellation that committed first, and writes nothing', async () => {
        const order = await placeOrder();
        expect(await confirm(on, order)).toEqual(ok('confirmed'));
        const sellerOrder = order.sellerOrders[0]!;
        await sql.query(
          "UPDATE ordering.seller_orders SET cancelled_at = $3, cancel_kind = 'admin' WHERE market_id = $1 AND id = $2",
          [market.marketId, sellerOrder.id, new Date(T0.epochMilliseconds)],
        );

        expect(await acceptAs(on, sellerOrder)).toEqual(
          err({ code: 'ordering.seller-order-refunded' }),
        );
        expect((await rowOf(sellerOrder.id)).accepted_at).toBeNull();
        expect(await versionsOf(sellerOrder.id)).toEqual([]);
      });

      it('lets the database refuse a ready or accepted row that the rules do not allow', async () => {
        const order = await placeOrder();
        const sellerOrder = order.sellerOrders[0]!;
        // Not paid yet: no acceptance and no deadline.
        await expect(
          sql.query(
            'UPDATE ordering.seller_orders SET accepted_at = now() WHERE market_id = $1 AND id = $2',
            [market.marketId, sellerOrder.id],
          ),
        ).rejects.toMatchObject({ constraint: 'seller_orders_accepted_check' });
        expect(await confirm(on, order)).toEqual(ok('confirmed'));
        // Paid but not accepted: never ready, and no deadline before the payment.
        await expect(
          sql.query(
            'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
            [market.marketId, sellerOrder.id],
          ),
        ).rejects.toMatchObject({ constraint: 'seller_orders_ready_accepted_check' });
        await expect(
          sql.query(
            `UPDATE ordering.seller_orders SET accept_by = paid_at - interval '1 minute'
            WHERE market_id = $1 AND id = $2`,
            [market.marketId, sellerOrder.id],
          ),
        ).rejects.toMatchObject({ constraint: 'seller_orders_accept_by_check' });
      });
    });
  },
);
