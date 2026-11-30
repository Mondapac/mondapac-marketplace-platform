import { FakeOrderProducts, FakePromotions } from '../support/ordering-promotions-fakes';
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
import { recordCarrierProgress } from '../../src/modules/ordering/application/carrier-flow';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import { ORDERING_EVENTS } from '../../src/modules/ordering/domain/events';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { testOrderingPolicy } from '../support/ordering-policy';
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
  FakeCart,
  FakeCommission,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeLabels,
  AllowAllDeliveryMethods,
  FakeShipping,
  FakeShipToCipher,
  FakeTax,
  FakeTaxCategories,
  NO_AUDIT,
  NO_REFUNDS,
  FakeAttemptLimits,
  FakePickupVault,
  FakeReferences,
  testReference,
} from '../support/ordering-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, modelMap, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Confirming a payment on PostgreSQL, as the application role, for both Market fixtures: the
// order becomes paid and `ordering.order-paid.v1` lands in the ordering outbox in the same unit,
// once, with ids only; and an outbox that refuses rolls the confirmation back (an order is never
// paid without its event).

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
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
        policy: testOrderingPolicy(markets),
        cart: new FakeCart(),
        customers: new FakeCustomers(),
        shipTo: new FakeShipToCipher(),
        inventory: new FakeInventory(),
        shipping: new FakeShipping(),
        commission: new FakeCommission(),
        tax: new FakeTax(),
        taxCategories: new FakeTaxCategories('taxable'),
        products: new FakeOrderProducts(),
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
        references: new FakeReferences(),
        attempts: new FakeAttemptLimits(),
      };
      system = testCallContext(market, 'system', `order-paid-${ids.next()}`);
    });
    afterAll(async () => {
      await db.close();
      await sql.end();
    });

    const placeOrder = async (): Promise<OrderState> => {
      const orderId = ids.next<'Order'>();
      const sellerOrderIds = [ids.next<'SellerOrder'>(), ids.next<'SellerOrder'>()];
      const sellerIds = [ids.next<'Seller'>(), ids.next<'Seller'>()];
      const order: OrderState = {
        id: orderId,
        reference: testReference(),
        marketId: market.marketId,
        accountId: ids.next<'Account'>(),
        status: 'pending-payment',
        cancelReason: null,
        paymentState: 'none',
        total: money(2500n, currency),
        reservationId: ids.next<'Reservation'>(),
        stripeIdempotencyKey: `checkout-${orderId}`,
        stripeSessionId: `cs_${orderId}`,
        stripePaymentIntentId: null,
        paymentExpiresAt: T0.add({ minutes: 30 }),
        createdAt: T0,
        confirmedAt: null,
        cancelledAt: null,
        version: 1,
        taxStrategyId: null,
        shipToSealed: null,
        sellerOrders: sellerOrderIds.map((id, index) => ({
          id,
          sellerId: sellerIds[index]!,
          position: index + 1,
          subtotal: 1250n,
          shipping: 0n,
          discount: 0n,
          shippingDiscount: 0n,
          shippingTaxRateBps: null,
          shippingTax: null,
          shippingTaxInclusive: null,
          total: 1250n,
          fulfilment: 'to-ship' as const,
          carrier: null,
          trackingRef: null,
          shippedAt: null,
          deliveredAt: null,
          inventoryRecordedAt: null,
          cancelledAt: null,
          ledgerState: 'pending' as const,
          deliveryMethod: 'instant' as const,
          deliveryWindow: null,
          readyAt: null,
          readyPrepMinutes: null,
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
        orderId: order.id,
        paymentIntentId: `pi_${order.id}`,
        sessionId: `cs_${order.id}`,
        amount: order.total,
      });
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
  },
);
